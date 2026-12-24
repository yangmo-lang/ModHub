// 系統匣：主視窗最小化 / 關閉時可以縮到系統匣，讓遊戲內面板的快捷鍵一直有效
//
// 設定（settings.json）：
//   trayOnMinimize  最小化時縮到系統匣（預設 true）
//   trayOnClose     按 ✕ 時縮到系統匣而不是結束（預設 true）
const DEFAULTS = { trayOnMinimize: true, trayOnClose: true };

const trayOptions = (settings) => ({
  trayOnMinimize: settings?.trayOnMinimize ?? DEFAULTS.trayOnMinimize,
  trayOnClose: settings?.trayOnClose ?? DEFAULTS.trayOnClose,
});

/** 系統匣選單內容（純資料，方便測試）；games = [{ id, name }]，onLaunch(gameId, { gui }) */
function menuTemplate({ hotkey, games = [], presets = [], onShow, onOverlay, onLaunch, onApplyPreset, onQuit }) {
  const launchItems = games.length && onLaunch ? [{
    label: '啟動遊戲',
    submenu: [
      ...games.map((g) => ({ label: g.name, click: () => onLaunch(g.id, { gui: false }) })),
      { type: 'separator' },
      ...games.map((g) => ({ label: `在 XXMI Launcher 開啟：${g.short || g.name}`, click: () => onLaunch(g.id, { gui: true }) })),
    ],
  }] : [];
  // presets = [{ gameId, name, items: [{ id, name, count, auto }] }]：有組合的遊戲才列
  const withPresets = presets.filter((g) => g.items?.length);
  const presetItems = withPresets.length && onApplyPreset ? [{
    label: '套用預設組合',
    submenu: withPresets.map((g) => ({
      label: g.name,
      submenu: g.items.map((p) => ({ label: `${p.name}${p.auto ? '（自動）' : ''}　${p.count} 個`, click: () => onApplyPreset(g.gameId, p.id, p.name) })),
    })),
  }] : [];
  return [
    { label: '開啟 ModHub', click: onShow },
    ...launchItems,
    ...presetItems,
    { label: hotkey ? `遊戲內面板（${hotkey}）` : '遊戲內面板', click: onOverlay },
    { type: 'separator' },
    { label: '結束 ModHub', click: onQuit },
  ];
}

/**
 * @param ctx { Tray, Menu, icon, getWindow(), showWindow?(), getSettings(), getHotkey(), games?, onLaunch?(gameId, { gui }) → Promise,
 *   getPresets?() → [{ gameId, name, items }], onApplyPreset?(gameId, id) → Promise<{ enabled, disabled, missing }>, onOverlay(), onQuit() }
 */
function createTray(ctx) {
  const tray = new ctx.Tray(ctx.icon);
  tray.setToolTip('ModHub');
  let hintShown = false;

  function showWindow() {
    // 主視窗可能已釋放，由呼叫端負責重新建立
    if (ctx.showWindow) { ctx.showWindow(); return; }
    const w = ctx.getWindow();
    if (!w || w.isDestroyed()) return;
    if (w.isMinimized()) w.restore();
    w.show();
    w.focus();
  }

  function balloon(title, content, iconType = 'info') {
    try { tray.displayBalloon({ iconType, title, content }); } catch { /* 部分系統不支援氣球提示 */ }
  }

  /** 透過 XXMI 啟動；失敗（找不到 XXMI、UAC 按了否）用氣球提示，主視窗可能是隱藏的 */
  function launch(gameId, opts) {
    return Promise.resolve()
      .then(() => ctx.onLaunch(gameId, opts))
      .catch((e) => balloon('無法啟動遊戲', String(e?.message || e), 'error'));
  }

  /** 從系統匣套用組合；結果用氣球提示（主視窗可能是隱藏的） */
  function applyPreset(gameId, id, name) {
    return Promise.resolve()
      .then(() => ctx.onApplyPreset(gameId, id))
      .then((r) => balloon(`已套用「${name}」`, `啟用 ${r?.enabled || 0} 個、停用 ${r?.disabled || 0} 個${r?.missing?.length ? `，${r.missing.length} 個找不到` : ''}。遊戲內按 F10 重新載入。`))
      .catch((e) => balloon('無法套用組合', String(e?.message || e), 'error'));
  }

  function refreshMenu() {
    let presets = [];
    try { presets = ctx.getPresets ? ctx.getPresets() : []; } catch { presets = []; }
    tray.setContextMenu(ctx.Menu.buildFromTemplate(menuTemplate({
      hotkey: ctx.getHotkey(),
      games: ctx.games || [],
      presets,
      onShow: showWindow,
      onOverlay: ctx.onOverlay,
      onLaunch: ctx.onLaunch ? launch : null,
      onApplyPreset: ctx.onApplyPreset ? applyPreset : null,
      onQuit: ctx.onQuit,
    })));
  }
  // 滑鼠移到圖示上時重建選單（組合可能在別處改過），最多 3 秒一次
  let lastRefresh = 0;
  tray.on('mouse-move', () => {
    if (Date.now() - lastRefresh < 3000) return;
    lastRefresh = Date.now();
    refreshMenu();
  });

  /** 第一次縮到系統匣時提示一次，避免以為程式被關掉了 */
  function hintOnce() {
    if (hintShown) return;
    hintShown = true;
    const hk = ctx.getHotkey();
    balloon('ModHub 仍在系統匣執行', `${hk ? `在遊戲中按 ${hk} 叫出 MOD 面板；` : ''}點系統匣圖示可重新開啟，右鍵可啟動遊戲或結束。`);
  }

  /** 接上主視窗的最小化 / 關閉；isQuitting() 為 true 時照常關閉 */
  function attach(win, isQuitting) {
    win.on('minimize', () => {
      if (!trayOptions(ctx.getSettings()).trayOnMinimize) return;
      win.hide();
      hintOnce();
    });
    win.on('close', (e) => {
      if (isQuitting() || !trayOptions(ctx.getSettings()).trayOnClose) return;
      e.preventDefault();
      win.hide();
      hintOnce();
    });
  }

  tray.on('click', showWindow);
  tray.on('double-click', showWindow);
  tray.on('balloon-click', showWindow);
  refreshMenu();

  return { attach, refreshMenu, showWindow, balloon, launch, applyPreset, destroy: () => tray.destroy() };
}

module.exports = { createTray, menuTemplate, trayOptions, DEFAULTS };

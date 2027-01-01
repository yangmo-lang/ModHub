// 系統匣：主視窗最小化 / 關閉時可以縮到系統匣，讓遊戲內面板的快捷鍵一直有效
//
// 設定（settings.json）：
//   trayOnMinimize  最小化時縮到系統匣（預設 true）
//   trayOnClose     按 ✕ 時縮到系統匣而不是結束（預設 true）
const { t } = require('./i18n/main.cjs');
const DEFAULTS = { trayOnMinimize: true, trayOnClose: true };

const trayOptions = (settings) => ({
  trayOnMinimize: settings?.trayOnMinimize ?? DEFAULTS.trayOnMinimize,
  trayOnClose: settings?.trayOnClose ?? DEFAULTS.trayOnClose,
});

const RELAUNCH_MS = 30000; // 提醒過「已經在執行」後，這段時間內再點一次就照樣啟動

/** 系統匣選單內容（純資料，方便測試）；games = [{ id, name }]，onLaunch(gameId, { gui }) */
function menuTemplate({ hotkey, games = [], presets = [], onShow, onOverlay, onLaunch, onApplyPreset, onRandomize, onQuit }) {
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
  const randomItems = games.length && onRandomize ? [{
    label: '隨機換裝',
    submenu: games.map((g) => ({ label: g.name, click: () => onRandomize(g.id, g.short || g.name) })),
  }] : [];
  return [
    { label: '開啟 ModHub', click: onShow },
    ...launchItems,
    ...presetItems,
    ...randomItems,
    { label: hotkey ? `遊戲內面板（${hotkey}）` : '遊戲內面板', click: onOverlay },
    { type: 'separator' },
    { label: '結束 ModHub', click: onQuit },
  ];
}

/**
 * @param ctx { Tray, Menu, icon, getWindow(), showWindow?(), getSettings(), getHotkey(), games?, onLaunch?(gameId, { gui }) → Promise,
 *   isRunning?(gameId) → Promise<boolean>, now?(),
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
    try { tray.displayBalloon({ iconType, title: t(title), content: t(content) }); } catch { /* 部分系統不支援氣球提示 */ }
  }

  const now = ctx.now || Date.now;
  const isRunning = ctx.isRunning || ((id) => require('./overlay.cjs').isGameRunning(id));
  const launching = new Set();
  const warned = new Map(); // 遊戲 → 提醒「已經在執行」的時間

  /** 透過 XXMI 啟動；主視窗可能是隱藏的，成功、失敗、已經在執行都用氣球提示 */
  async function launch(gameId, opts) {
    if (launching.has(gameId)) return;
    launching.add(gameId);
    const g = (ctx.games || []).find((x) => x.id === gameId);
    const name = g?.short || g?.name || '遊戲';
    try {
      // 只開 XXMI 視窗不會多開一個遊戲，不用檢查
      if (!opts?.gui && now() - (warned.get(gameId) || 0) > RELAUNCH_MS && await Promise.resolve(isRunning(gameId)).catch(() => false)) {
        warned.set(gameId, now());
        balloon(`${name}已經在執行`, '沒有再啟動一次。要照樣啟動的話，30 秒內再點一次。', 'warning');
        return;
      }
      warned.delete(gameId);
      await ctx.onLaunch(gameId, opts);
      balloon(opts?.gui ? `已開啟 XXMI Launcher（${name}）` : `已交給 XXMI 啟動${name}`, opts?.gui ? '請在 XXMI 視窗裡按開始。' : '遊戲視窗出現前要等一下。');
    } catch (e) {
      balloon('無法啟動遊戲', String(e?.message || e), 'error');
    } finally {
      launching.delete(gameId);
    }
  }

  /** 從系統匣套用組合；結果用氣球提示（主視窗可能是隱藏的） */
  function applyPreset(gameId, id, name) {
    return Promise.resolve()
      .then(() => ctx.onApplyPreset(gameId, id))
      .then((r) => {
        const counts = `啟用 ${r?.enabled || 0} 個、停用 ${r?.disabled || 0} 個${r?.missing?.length ? `，${r.missing.length} 個找不到` : ''}`;
        if (r?.errors?.length) balloon(`「${name}」沒有完全套用`, `${counts}，${r.errors.length} 個失敗：${r.errors[0]}`, 'error');
        else balloon(`已套用「${name}」`, `${counts}。遊戲內按 F10 重新載入。`);
      })
      .catch((e) => balloon('無法套用組合', String(e?.message || e), 'error'));
  }

  function randomize(gameId, label) {
    if (!ctx.onRandomize) return Promise.resolve();
    return Promise.resolve()
      .then(() => ctx.onRandomize(gameId))
      .then((r) => r?.errors?.length
        ? balloon(`${label}隨機換裝沒有全部完成`, `${r.categories || 0} 個角色換好了，${r.errors.length} 個失敗：${r.errors[0]}`, 'error')
        : balloon(`${label}隨機換裝完成`, r?.categories ? `${r.categories} 個角色換好了（啟用 ${r.enabled || 0}、停用 ${r.disabled || 0}）。遊戲內按 F10 重新載入。` : '沒有可以換裝的角色。'))
      .catch((e) => balloon('隨機換裝失敗', String(e?.message || e), 'error'));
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
      onRandomize: ctx.onRandomize ? randomize : null,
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
      if (isQuitting()) return;
      if (!trayOptions(ctx.getSettings()).trayOnClose) {
        if (ctx.canQuit && !ctx.canQuit()) e.preventDefault(); // 依序執行還沒跑完：視窗關掉後才問就來不及了
        return;
      }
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

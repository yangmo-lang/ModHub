// 崩壞：星穹鐵道自動每日（March7thAssistant 三月七小助手）的主程序：狀態、啟動、定時、完整任務設定讀寫、下載官方壓縮檔
const fs = require('node:fs');
const path = require('node:path');
const m7a = require('./m7a.cjs');
const m7aSettings = require('./m7a-settings.cjs');
const od = require('./onedragon.cjs'); // 共用 dueNow / nextRun / dateKey / scheduleKey
const auto = require('./automation.cjs');
const daily = require('./daily-result.cjs');
const queue = require('./daily-queue.cjs');
const dailyRetry = require('./daily-retry.cjs');

const { processRunning } = auto;
const TASK_NAME = 'March7thAssistant';

// dueNow / nextRun 使用 od* 欄位名稱
const schedule = (o) => auto.scheduleOf(o, 'm7a');

/**
 * @param ctx { getSettings(), saveSettings(patch), dialog, shell, BrowserWindow, downloadsDir(), xxmiRoot(),
 *              launchGame() → Promise（透過 XXMI 開星鐵）, startElevated(name, exe, args, dir) → Promise, emit(channel, payload) }
 */
function register(ipcMain, ctx) {
  const root = () => m7a.detect(m7a.options(ctx.getSettings()).m7aRoot);

  // 執行後監看三月七小助手的執行紀錄；沒有紀錄就不回報（見 daily-result.cjs summarizeM7a）
  let watchedSince = 0;
  let launched = false; // 正在監看的是這次自己啟動的（不是重開 ModHub 後接著看的）
  let leftoverSince = 0; // 本次工作階段由 ModHub 啟動且已跑完但視窗仍開著的那一次；關掉後即清零
  const report = daily.reporter(ctx, 'm7a', () => watchedSince);
  const watcher = daily.createWatcher({
    read: (since) => daily.summarizeM7a(root(), { since }),
    check: daily.processCheck((n) => n === m7a.EXE.toLowerCase(), auto.runningSet),
    isComplete: (s) => Boolean(s?.finished),
    onEnd: (summary, why, { seen } = {}) => {
      // 沒紀錄不一定有問題，但程序從頭到尾沒出現過就是沒開起來
      const reason = launched && !seen && why === 'exited' && (!summary || summary.none) ? 'nostart' : why;
      if (reason === 'nostart' && !ctx.chainBusy?.()) ctx.notify?.({ title: '三月七小助手：沒有啟動', body: '等了很久都沒有看到它的視窗，這次沒有執行。請手動開一次三月七小助手看看', level: 'error', gameId: 'SRMI' });
      if (reason === 'complete' && watchedSince > 0) leftoverSince = watchedSince;
      ctx.onRunEnd?.({ tool: 'm7a', summary, reason });
      if (summary) report(summary, reason); else { ctx.saveSettings({ m7aReportedAt: watchedSince }); ctx.emit('daily:changed'); }
    }, // 沒有紀錄不通知，但總覽的「執行中」要解除
  });

  auto.resumeWatch({
    since: Number(m7a.options(ctx.getSettings()).m7aLastRunAt) || 0,
    reported: Number(ctx.getSettings().m7aReportedAt) || 0,
    maxMs: daily.MAX_MS,
    match: m7a.EXE.toLowerCase(),
    read: (since) => daily.summarizeM7a(root(), { since }),
    watching: () => watcher.active(),
    start: (since) => { watchedSince = since; launched = false; watcher.start(since); },
  });

  /** 上次執行的結果；讀不到不影響其他狀態 */
  function lastResult(dir) {
    try {
      const r = daily.summarizeM7a(dir);
      // 剛啟動、紀錄檔還沒出現：讀到的是上一次的（或沒有），要說正在執行，不然總覽會讓人再開另一個工具
      if (watcher.active() && !(r?.startedAt >= watchedSince - 5000)) return { tool: 'm7a', startedAt: watchedSince, ok: 0, fail: 0, failed: [], tasks: [], none: true, watching: true };
      return r && { ...r, watching: watcher.active() && r.startedAt >= watchedSince - 5000 };
    } catch (e) {
      console.warn('讀取三月七小助手執行結果失敗：', e);
      return null;
    }
  }

  // 小助手跑完後視窗常停在「按 Enter 關閉」：僅在本次工作階段由 ModHub 啟動且跑完的殘留視窗，才不讓其他定時排隊空等
  const finishedLast = () => {
    const since = Number(m7a.options(ctx.getSettings()).m7aLastRunAt) || 0;
    return leftoverSince > 0 && leftoverSince === since && Boolean(daily.summarizeM7a(root(), { since })?.finished);
  };
  queue.setFinishedCheck('m7a', finishedLast);
  queue.setGoneHandler?.('m7a', () => { leftoverSince = 0; });

  function status() {
    const o = m7a.options(ctx.getSettings());
    const found = root();
    const exe = found && fs.existsSync(m7a.exePath(found)) ? m7a.exePath(found) : '';
    const launcherExe = found && fs.existsSync(m7a.launcherPath(found)) ? m7a.launcherPath(found) : '';
    const gameExe = m7a.findGameExe(ctx.xxmiRoot?.() || '');
    return {
      ...o,
      found,
      exe,
      launcherExe,
      pages: m7a.PAGES,
      lastResult: lastResult(found),
      tasks: m7a.TASKS,
      configuredButMissing: Boolean(o.m7aRoot && !found),
      gameExe,
      catchUp: Boolean(ctx.getSettings().dailyCatchUp),
      openAtLogin: Boolean(ctx.getSettings().openAtLogin),
      nextRun: od.nextRun(new Date(), schedule(o), od.windowFor(ctx.getSettings())),
      takeover: ctx.takeover?.('m7a') || null, powerNote: ctx.powerNote?.('m7a') || null,
    };
  }

  /** 工作排程用的命令列（找不到 March7th Assistant.exe 時不建立） */
  function taskEntry() {
    const o = m7a.options(ctx.getSettings());
    const found = root();
    if (!found || !fs.existsSync(m7a.exePath(found))) return null;
    const taskLabel = m7a.TASKS.find((t) => t.id === o.m7aTask)?.label || o.m7aTask;
    return { name: TASK_NAME, label: `三月七小助手（${taskLabel}）`, exe: m7a.exePath(found), args: m7a.launchArgs(o), dir: found };
  }

  let busy = false;
  async function run(reason = 'manual') {
    const o = m7a.options(ctx.getSettings());
    const found = root();
    if (!found) throw new Error('找不到三月七小助手（March7th Assistant.exe）。請到「星鐵 → 自動每日」指定資料夾，或先下載。');
    const exe = m7a.exePath(found);
    if (!fs.existsSync(exe)) throw new Error('這個資料夾裡找不到 March7th Assistant.exe（只有啟動器無法從命令列自動執行）');
    const args = m7a.launchArgs(o);
    if (busy) throw new Error('三月七小助手正在準備中');
    busy = true;
    let since = 0;
    try {
      if (await processRunning(m7a.EXE)) {
        // 開了「完成後暫停視窗」時，跑完的視窗會留著：定時與依序執行先正常關掉它（不強制），關不掉才放棄
        const left = dailyRetry.AUTO.has(reason) && finishedLast();
        try { if (left) await dailyRetry.closeGame(m7a.EXE, ctx.retryDeps); } catch { /* 下面會說 */ }
        if (!left || await processRunning(m7a.EXE)) throw new Error('三月七小助手正在執行中，請等目前任務完成或先關閉視窗');
      }
      leftoverSince = 0;

      // config.yaml 若還沒填 game_path，從 XXMI 自動補上（不覆蓋使用者既有設定）
      try {
        const gameExe = m7a.findGameExe(ctx.xxmiRoot?.() || '');
        if (gameExe) m7a.ensureGamePath(found, gameExe);
      } catch (e) { console.warn('三月七小助手自動填入遊戲路徑失敗：', e); }

      // 等遊戲視窗出現再交給三月七小助手，避免它重複開一個未載入 MOD 的遊戲
      if (o.m7aLaunchVia === 'xxmi') {
        await auto.launchGameAndWait({ ctx, prefix: 'm7a', gameExe: m7a.GAME_EXE, titles: m7a.GAME_TITLES, gameName: '星穹鐵道', toolName: '三月七小助手' });
      }
      ctx.emit('m7a:stage', { stage: 'm7a' });
      since = Date.now();
      ctx.saveSettings({ m7aLastRunAt: since }); // 啟動後才存的話，存檔失敗會說成沒有啟動，也不會監看
      try {
        await ctx.startElevated(TASK_NAME, exe, args, found);
      } catch (err) {
        ctx.saveSettings({ m7aLastRunAt: o.m7aLastRunAt });
        throw err;
      }
    } finally {
      busy = false;
      ctx.emit('m7a:stage', null);
    }
    ctx.saveSettings({ m7aLastRunDate: od.dateKey(new Date()) });
    ctx.emit('m7a:started', { reason, task: o.m7aTask });
    watchedSince = since;
    launched = true;
    watcher.start(since);
    return { args, task: o.m7aTask };
  }

  const need = () => {
    const dir = root();
    if (!dir) throw new Error('找不到三月七小助手');
    return dir;
  };

  /** 跑完留著的視窗關了沒；查不到程序清單時不算關了 */
  async function checkLeftover() {
    if (!leftoverSince) return;
    const set = await auto.runningSet();
    if (set && !set.has(m7a.EXE.toLowerCase())) leftoverSince = 0;
  }
  ipcMain.handle('m7a:status', async () => {
    const r = await auto.withRunning(status(), m7a.EXE.toLowerCase());
    // 看一次分頁就清掉的話，依序執行會把跑完留著的視窗當成還在忙：真的關了才清
    await checkLeftover();
    return r;
  });
  ipcMain.handle('m7a:run', async () => {
    try { await auto.assertFree(ctx, 'm7a'); return await run('manual'); } catch (err) { ctx.emit('m7a:error', { message: err.message, reason: 'manual' }); ctx.notify?.({ title: '三月七小助手：沒有啟動', body: err.message, level: 'error', gameId: 'SRMI' }); throw err; }
  });
  ipcMain.handle('m7a:openLauncher', async () => {
    const found = need();
    const target = fs.existsSync(m7a.launcherPath(found)) ? m7a.launcherPath(found) : m7a.exePath(found);
    if (!fs.existsSync(target)) throw new Error('資料夾裡找不到 March7th Launcher.exe');
    const err = await ctx.shell.openPath(target);
    if (err) throw new Error(`無法開啟啟動器：${err}`);
    return true;
  });
  ipcMain.handle('m7a:openConfigDir', async () => {
    const found = need();
    const file = m7a.configFile(found);
    if (fs.existsSync(file)) ctx.shell.showItemInFolder(file); else await ctx.shell.openPath(found);
  });
  ipcMain.handle('m7a:openLogs', async () => {
    const found = need();
    const dir = fs.existsSync(path.join(found, 'userdata', 'logs')) ? path.join(found, 'userdata', 'logs')
      : fs.existsSync(path.join(found, 'logs')) ? path.join(found, 'logs') : found;
    const err = await ctx.shell.openPath(dir);
    if (err) throw new Error(`無法開啟紀錄資料夾：${err}`);
  });
  ipcMain.handle('m7a:tasks', async () => m7aSettings.readAll(need()));
  // 查程序清單要 0.4 秒左右：和設定分開問，畫面先出來（寫入時會再擋一次）
  ipcMain.handle('m7a:running', async () => {
    const on = await processRunning(m7a.EXE);
    if (!on) await checkLeftover();
    return on;
  });
  const LOCKED = '三月七小助手正在執行任務中：請等任務結束或關閉視窗再修改設定';
  // 養成計算連動（farm-main.cjs）
  const farm = {
    context: () => ({ found: root() }),
    assertClosed: async () => { if (await processRunning(m7a.EXE)) throw new Error(LOCKED); },
  };
  ipcMain.handle('m7a:setSettings', async (_e, patch) => {
    const found = need();
    if (busy) throw new Error('三月七小助手正在準備啟動，請稍後再調整設定');
    if (await processRunning(m7a.EXE)) throw new Error(LOCKED);
    if (busy) throw new Error('三月七小助手正在準備啟動，請稍後再調整設定');
    return { ...m7aSettings.patchSettings(found, patch), running: false };
  });

  // 從 GitHub 下載官方 Windows 壓縮檔到「下載」資料夾，由使用者自己解壓縮（ModHub 不執行）
  ipcMain.handle('m7a:downloadPackage', (e) => auto.downloadRelease({
    ctx, sender: e.sender, prefix: 'm7a', repo: m7a.REPO, pick: m7a.pickPackage,
    title: '下載三月七小助手（March7thAssistant）',
    notFound: 'GitHub 最新版裡找不到 March7thAssistant 的 Windows 壓縮檔',
    howTo: 'ModHub 只下載，不會解壓縮或執行；請自己解壓縮到全英文路徑（例如 C:\\March7thAssistant），打開 March7th Launcher.exe 完成初次設定，再回來選資料夾。',
    license: 'March7thAssistant 是第三方工具（GPL-3.0），會模擬操作遊戲，可能違反遊戲條款，風險自負。',
  }));

  // 定時（排隊、先記下不重試）見 automation.cjs startSchedule
  const scheduler = auto.startSchedule({ ctx, id: 'm7a', options: m7a.options, run: () => run('schedule'), ownActive: () => (busy ? 'preparing' : watcher.active() ? 'watching' : '') });

  const stop = () => { scheduler.stop?.(); watcher.stop(); };
  // 一鍵依序執行用（daily-chain.cjs）
  const chain = {
    id: 'm7a',
    label: '三月七小助手',
    gameId: 'SRMI',
    ready: () => Boolean(taskEntry()),
    preparing: () => busy,
    run,
    powerAfter: () => (root() ? String(m7aSettings.readAll(root()).values.after_finish || '') : ''),
    result: () => lastResult(root()),
    // 今天只跑過模擬宇宙之類的單項，不算每日做完
    covers: (r) => r?.task === m7a.options(ctx.getSettings()).m7aTask,
  };
  return { status, run, taskEntry, stop, chain, farm, lastResult: () => lastResult(root()) };
}

module.exports = { register, TASK_NAME };

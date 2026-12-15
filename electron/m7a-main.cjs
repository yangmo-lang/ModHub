// 崩壞：星穹鐵道自動每日（March7thAssistant 三月七小助手）的主程序：狀態、啟動、定時、完整任務設定讀寫、下載官方壓縮檔
const fs = require('node:fs');
const path = require('node:path');
const m7a = require('./m7a.cjs');
const m7aSettings = require('./m7a-settings.cjs');
const od = require('./onedragon.cjs'); // 共用 dueNow / nextRun / dateKey / scheduleKey
const { waitFor, processRunning, gameWindowShown, sha256File, sleep } = require('./onedragon-main.cjs');
const net = require('./net.cjs');
const queue = require('./daily-queue.cjs');

const GAME_SETTLE_MS = 20000;
const TASK_NAME = 'March7thAssistant';

// dueNow / nextRun 使用 od* 欄位名稱
const schedule = (o) => ({ odScheduleEnabled: o.m7aScheduleEnabled, odScheduleTime: o.m7aScheduleTime, odLastScheduleKey: o.m7aLastScheduleKey });

/**
 * @param ctx { getSettings(), saveSettings(patch), dialog, shell, BrowserWindow, downloadsDir(), xxmiRoot(),
 *              launchGame() → Promise（透過 XXMI 開星鐵）, startElevated(name, exe, args, dir) → Promise, emit(channel, payload) }
 */
function register(ipcMain, ctx) {
  const root = () => m7a.detect(m7a.options(ctx.getSettings()).m7aRoot);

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
      tasks: m7a.TASKS,
      configuredButMissing: Boolean(o.m7aRoot && !found),
      gameExe,
      nextRun: od.nextRun(new Date(), schedule(o)),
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
    if (await processRunning(m7a.EXE)) throw new Error('三月七小助手正在執行中，請等目前任務完成或先關閉視窗');

    // config.yaml 若還沒填 game_path，從 XXMI 自動補上（不覆蓋使用者既有設定）
    try {
      const gameExe = m7a.findGameExe(ctx.xxmiRoot?.() || '');
      if (gameExe) m7a.ensureGamePath(found, gameExe);
    } catch (e) { console.warn('三月七小助手自動填入遊戲路徑失敗：', e); }

    busy = true;
    try {
      if (o.m7aLaunchVia === 'xxmi' && !(await processRunning(m7a.GAME_EXE))) {
        ctx.emit('m7a:stage', { stage: 'launching' });
        await ctx.launchGame();
        ctx.emit('m7a:stage', { stage: 'waiting' });
        // 等遊戲視窗出現再交給三月七小助手，避免它重複開一個未載入 MOD 的遊戲
        const ok = await waitFor(() => gameWindowShown(m7a.GAME_EXE, m7a.GAME_TITLES), 240000, 3000);
        if (!ok) throw new Error('4 分鐘內沒看到星穹鐵道的遊戲視窗（XXMI 沒開成功、被取消，或遊戲自己關掉了），沒有啟動三月七小助手');
        await sleep(GAME_SETTLE_MS);
      }
      ctx.emit('m7a:stage', { stage: 'm7a' });
      await ctx.startElevated(TASK_NAME, exe, args, found);
    } finally {
      busy = false;
      ctx.emit('m7a:stage', null);
    }
    ctx.saveSettings({ m7aLastRunDate: od.dateKey(new Date()) });
    ctx.emit('m7a:started', { reason, task: o.m7aTask });
    return { args, task: o.m7aTask };
  }

  const need = () => {
    const dir = root();
    if (!dir) throw new Error('找不到三月七小助手');
    return dir;
  };

  ipcMain.handle('m7a:status', () => status());
  ipcMain.handle('m7a:run', async () => {
    try { return await run('manual'); } catch (err) { ctx.emit('m7a:error', { message: err.message, reason: 'manual' }); throw err; }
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
  ipcMain.handle('m7a:tasks', async () => {
    const found = need();
    return { ...m7aSettings.readAll(found), running: await processRunning(m7a.EXE) };
  });
  ipcMain.handle('m7a:setSettings', async (_e, patch) => {
    const found = need();
    if (await processRunning(m7a.EXE)) throw new Error('三月七小助手正在執行任務中：請等任務結束或關閉視窗再修改設定');
    return { ...m7aSettings.patchSettings(found, patch), running: false };
  });

  // 從 GitHub 下載官方 Windows 壓縮檔到「下載」資料夾，由使用者自己解壓縮（ModHub 不執行）
  ipcMain.handle('m7a:downloadPackage', async (e) => {
    const rel = m7a.pickPackage(await net.fetchJson(`https://api.github.com/repos/${m7a.REPO}/releases/latest`, { headers: { Accept: 'application/vnd.github+json' } }));
    if (!rel) throw new Error('GitHub 最新版裡找不到 March7thAssistant 的 Windows 壓縮檔');
    const dest = path.join(ctx.downloadsDir(), net.safeFileName(rel.name));
    const r = await ctx.dialog.showMessageBox(ctx.BrowserWindow.fromWebContents(e.sender), {
      type: 'question',
      title: '下載三月七小助手（March7thAssistant）',
      message: `下載 ${rel.name}（v${rel.version}，${(rel.size / 1048576).toFixed(0)} MB）？`,
      detail: [
        `來源：${rel.page}`,
        `存到：${dest}`,
        rel.sha256 ? '下載後會比對 GitHub 提供的 SHA-256。' : '',
        '',
        'ModHub 只下載，不會解壓縮或執行；請自己解壓縮到全英文路徑（例如 C:\\March7thAssistant），打開 March7th Launcher.exe 完成初次設定，再回來選資料夾。',
        'March7thAssistant 是第三方工具（GPL-3.0），會模擬操作遊戲，可能違反遊戲條款，風險自負。',
      ].join('\n'),
      buttons: ['下載', '取消'],
      defaultId: 0,
      cancelId: 1,
      noLink: true,
    });
    if (r.response !== 0) return { cancelled: true };
    await net.download(rel.url, dest, { onProgress: (p) => ctx.emit('m7a:progress', p) });
    ctx.emit('m7a:progress', null);
    if (rel.sha256 && (await sha256File(dest)) !== rel.sha256) {
      fs.rmSync(dest, { force: true });
      throw new Error('下載的檔案 SHA-256 與 GitHub 不符，已刪除');
    }
    ctx.shell.showItemInFolder(dest);
    return { path: dest, version: rel.version };
  });

  // 定時：ModHub 開著時每 30 秒檢查一次；到時間（30 分鐘內）且今天還沒跑過就啟動。
  // 觸發時先記下，失敗也不重試；其他自動每日工具還在跑時先排隊（daily-queue.cjs）
  const scheduler = queue.createScheduler({
    id: 'm7a',
    due: () => od.dueNow(new Date(), schedule(m7a.options(ctx.getSettings()))),
    claim: () => ctx.saveSettings({ m7aLastScheduleKey: od.scheduleKey(new Date(), m7a.options(ctx.getSettings()).m7aScheduleTime) }),
    run: () => run('schedule'),
    onError: (err) => ctx.emit('m7a:error', { message: err.message, reason: 'schedule' }),
    onWaiting: (p) => ctx.emit('daily:waiting', p),
    onResume: (p) => ctx.emit('daily:resume', p),
  });

  return { status, run, taskEntry, stop: scheduler.stop };
}

module.exports = { register, TASK_NAME };

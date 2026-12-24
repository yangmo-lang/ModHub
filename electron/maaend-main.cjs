// 終末地自動每日（MaaEnd）的主程序：狀態、啟動、定時、下載官方壓縮檔
const fs = require('node:fs');
const me = require('./maaend.cjs');
const meTasks = require('./maaend-tasks.cjs');
const bypass = require('./maaend-bypass.cjs');
const zhtw = require('./maaend-zhtw.cjs');
const ocrfix = require('./maaend-ocrfix.cjs');
const eff = require('./eff.cjs');
const od = require('./onedragon.cjs'); // 共用 parseTime / dueNow / dateKey
const auto = require('./automation.cjs');
const daily = require('./daily-result.cjs');
const queue = require('./daily-queue.cjs');

const { processRunning } = auto;
const TASK_NAME = 'MaaEnd';

// dueNow / nextRun 用的是 od* 欄位名稱
const schedule = (o) => auto.scheduleOf(o, 'me');

/**
 * @param ctx { getSettings(), saveSettings(patch), dialog, shell, BrowserWindow, downloadsDir(), launchGame() → Promise（透過 XXMI 開終末地），
 *              startElevated(name, exe, args, dir) → Promise（工作排程或 UAC）, emit(channel, payload), notify?({ title, body, level }) }
 */
function register(ipcMain, ctx) {
  const root = () => me.detect(me.options(ctx.getSettings()).meRoot);

  function info() {
    const o = me.options(ctx.getSettings());
    const found = root();
    const cfg = found ? me.readInstances(found) : { instances: [], defaultName: '' };
    return { o, found, cfg, instance: me.resolveInstance(o.meInstance, cfg) };
  }

  /** 還原舊版 ModHub 改過的 OCR 字典（MaaEnd 原生支援繁中，不需要也不能轉換） */
  function restoreZhtw(dir) {
    try { if (dir && fs.existsSync(zhtw.backupFile(dir))) zhtw.remove(dir); } catch (e) { console.warn('MaaEnd 移除繁中補丁失敗：', e); }
  }

  /** 交給 MaaEnd 開遊戲用的伺服器：手動指定 → 依終末地資料夾判斷 → 沿用 MaaEnd 原本的設定 */
  function launchInfo(found, cfg, instance) {
    const gameDir = eff.resolveGameDir(ctx.getSettings());
    const guess = me.guessRegion(gameDir);
    const id = cfg.instances.find((i) => i.name === instance)?.id;
    let pretask = null;
    try { if (found && id) pretask = meTasks.readLaunchPretask(found, id); } catch (e) { console.warn('MaaEnd 讀取啟動前置任務失敗：', e); }
    const chosen = me.options(ctx.getSettings()).meRegion;
    return { gameDir, guess, pretask, region: (me.REGIONS.includes(chosen) && chosen) || guess || pretask?.region || '' };
  }

  // 執行後監看 MaaEnd 的執行紀錄，跑完（或停掉）時回報結果
  let watchedSince = 0;
  const report = daily.reporter(ctx, 'me', () => watchedSince);
  const watcher = daily.createWatcher({
    read: (since) => daily.summarizeMe(root(), { since }),
    check: daily.processCheck((n) => n === me.EXE.toLowerCase(), auto.runningSet),
    isComplete: daily.meComplete,
    onEnd: (summary, reason) => { ctx.onRunEnd?.({ tool: 'me', summary, reason }); report(summary, reason); },
  });

  auto.resumeWatch({
    since: Number(me.options(ctx.getSettings()).meLastRunAt) || 0,
    reported: Number(ctx.getSettings().meReportedAt) || 0,
    maxMs: daily.MAX_MS,
    match: me.EXE.toLowerCase(),
    read: (since) => daily.summarizeMe(root(), { since }),
    watching: () => watcher.active(),
    start: (since) => { watchedSince = since; watcher.start(since); },
  });

  /** 上次執行的結果（給介面看）；讀不到不影響其他狀態 */
  function lastResult(dir, o) {
    try {
      const r = daily.summarizeMe(dir, { since: Number(o.meLastRunAt) || 0 });
      return r && { ...r, watching: watcher.active() };
    } catch (e) {
      console.warn('讀取 MaaEnd 執行結果失敗：', e);
      return null;
    }
  }

  function status() {
    const { o, found, cfg, instance } = info();
    restoreZhtw(found);
    let bypassState = 'missing';
    try { bypassState = found ? bypass.status(found) : 'missing'; } catch (e) { console.warn('MaaEnd 讀取 MOD 檢查略過狀態失敗：', e); }
    return { ...o, found, exe: found ? me.exePath(found) : '', pages: me.PAGES, configuredButMissing: Boolean(o.meRoot && !found), ...cfg, instance, bypassState, launch: launchInfo(found, cfg, instance), lastResult: lastResult(found, o), catchUp: Boolean(ctx.getSettings().dailyCatchUp), openAtLogin: Boolean(ctx.getSettings().openAtLogin), nextRun: od.nextRun(new Date(), schedule(o), od.windowFor(ctx.getSettings())) };
  }

  // 沒勾「跑完關閉 MaaEnd」時視窗會一直開著：這次的紀錄已經完成就不讓其他定時排隊空等
  queue.setFinishedCheck('me', () => {
    const since = Number(me.options(ctx.getSettings()).meLastRunAt) || 0;
    return since > 0 && daily.meComplete(daily.summarizeMe(root(), { since }));
  });

  /** 工作排程用的命令列（找不到 MaaEnd 或沒有實例時不建立） */
  function taskEntry() {
    const { o, found, instance } = info();
    if (!found || !instance) return null;
    return { name: TASK_NAME, label: `MaaEnd 自動執行「${instance}」`, exe: me.exePath(found), args: me.launchArgs(instance, o), dir: found };
  }

  let busy = false;
  async function run(reason = 'manual') {
    const { o, found, cfg, instance } = info();
    if (!found) throw new Error('找不到 MaaEnd（MaaEnd.exe）。請到「終末地 → 自動每日」指定資料夾，或先下載。');
    if (cfg.error) throw new Error(cfg.error);
    const args = me.launchArgs(instance, o);
    if (busy) throw new Error('MaaEnd 正在準備中');
    // MaaEnd 只允許開一個：已經開著時再啟動只會把舊視窗叫到前面，不會自動執行
    if (await processRunning(me.EXE)) throw new Error('MaaEnd 已經開著：請先關閉 MaaEnd，或直接在 MaaEnd 裡按「開始」');
    // 繞過「隱藏 UID MOD」檢查：MaaEnd 更新資源會蓋掉，每次執行前重新套用；同時修正會遮擋選單標題的 $uid_extended_hider
    if (o.meBypassModCheck) {
      bypass.apply(found, true);
      try { bypass.fixHudTitleMask(ctx.modsDir?.()); } catch (e) { console.warn('MaaEnd 修正 HUD 標題遮罩失敗：', e); }
    }
    // MaaEnd 原生支援繁中遊戲畫面（比對文字裡繁簡都有），舊版 ModHub 的 OCR 字典繁轉簡反而會讓它比對不到，有備份就還原
    restoreZhtw(found);
    // 補上繁中 OCR 常見的誤讀寫法（例如「行動手册」），MaaEnd 更新資源會蓋掉，每次執行前重新套用；失敗不影響執行
    try { ocrfix.apply(found); } catch (e) { console.warn('MaaEnd OCR 補丁套用失敗：', e); }
    // 交給 MaaEnd 開遊戲：打開實例的「啟動遊戲」前置任務並設定伺服器（這兩項在 ModHub 的任務清單裡不顯示）
    if (o.meLaunchVia === 'maaend') {
      const id = cfg.instances.find((i) => i.name === instance)?.id;
      if (id) meTasks.ensureLaunchPretask(found, id, launchInfo(found, cfg, instance).region);
    }
    busy = true;
    let since = 0;
    try {
      // 等遊戲「視窗」出現（不只是程序），MaaEnd 才連得上
      if (o.meLaunchVia === 'xxmi') {
        await auto.launchGameAndWait({ ctx, prefix: 'me', gameExe: me.GAME_EXE, titles: ['Endfield*'], gameName: '終末地', toolName: 'MaaEnd' });
      }
      ctx.emit('me:stage', { stage: 'maaend' });
      // 結果只算這個時間之後的紀錄；交棒前先記下，沒啟動成功（例如 UAC 按了否）就改回上一次的
      since = Date.now();
      ctx.saveSettings({ meLastRunAt: since });
      try {
        await ctx.startElevated(TASK_NAME, me.exePath(found), args, found);
      } catch (err) {
        ctx.saveSettings({ meLastRunAt: o.meLastRunAt });
        throw err;
      }
    } finally {
      busy = false;
      ctx.emit('me:stage', null);
    }
    ctx.saveSettings({ meLastRunDate: od.dateKey(new Date()) });
    ctx.emit('me:started', { reason, instance });
    watchedSince = since;
    watcher.start(since);
    return { args, instance };
  }

  ipcMain.handle('me:status', () => auto.withRunning(status(), me.EXE.toLowerCase()));
  ipcMain.handle('me:setBypassModCheck', (_e, on) => {
    const dir = root();
    // MaaEnd 的檢查格式變了時沒有東西可還原：關掉設定就好，不要報錯讓勾勾看起來還開著。
    // 其他失敗（檔案被占用…）先改檔案再存設定，兩邊才不會不一致
    if (dir && (on || bypass.status(dir) !== 'unknown')) bypass.apply(dir, Boolean(on));
    ctx.saveSettings({ meBypassModCheck: Boolean(on) });
    if (on) { try { bypass.fixHudTitleMask(ctx.modsDir?.()); } catch (e) { console.warn('MaaEnd 修正 HUD 標題遮罩失敗：', e); } }
    return status();
  });
  ipcMain.handle('me:run', async () => {
    try { if (ctx.chainBusy?.()) throw new Error('正在依序執行自動每日：等它跑完，或在總覽按「跑完這個就停」'); return await run('manual'); } catch (err) { ctx.emit('me:error', { message: err.message, reason: 'manual' }); ctx.notify?.({ title: '終末地 MaaEnd：沒有啟動', body: err.message, level: 'error', gameId: 'EFMI' }); throw err; }
  });
  // ---- 任務清單與任務選項（讀寫 MaaEnd 的 config\mxu-MaaEnd.json） ----
  const need = () => {
    const dir = root();
    if (!dir) throw new Error('找不到 MaaEnd');
    return dir;
  };
  const LOCKED = 'MaaEnd 正在執行：它關閉時會用記憶體裡的設定蓋掉這裡的修改，請先關閉 MaaEnd 再調整';
  async function write(fn) {
    const dir = need();
    if (await processRunning(me.EXE)) throw new Error(LOCKED);
    return { ...fn(dir), running: false };
  }
  ipcMain.handle('me:tasks', async (_e, instanceId) => ({ ...meTasks.readDetail(need(), instanceId), running: await processRunning(me.EXE) }));
  ipcMain.handle('me:setTasks', (_e, instanceId, list) => write((dir) => meTasks.setTasks(dir, instanceId, Array.isArray(list) ? list.slice(0, 300) : [])));
  ipcMain.handle('me:setOption', (_e, instanceId, taskId, key, value) => write((dir) => meTasks.setOption(dir, instanceId, taskId, String(key), value)));
  ipcMain.handle('me:addTask', (_e, instanceId, name) => write((dir) => meTasks.addTask(dir, instanceId, String(name))));
  ipcMain.handle('me:removeTask', (_e, instanceId, taskId) => write((dir) => meTasks.removeTask(dir, instanceId, taskId)));

  ipcMain.handle('me:openConfigDir', async () => {
    const dir = root();
    if (!dir) throw new Error('找不到 MaaEnd');
    const file = me.configFile(dir);
    if (fs.existsSync(file)) ctx.shell.showItemInFolder(file); else await ctx.shell.openPath(dir);
  });

  // 從 GitHub 下載官方 Windows 壓縮檔到「下載」資料夾，由使用者自己解壓縮（ModHub 不執行）
  ipcMain.handle('me:downloadPackage', (e) => auto.downloadRelease({
    ctx, sender: e.sender, prefix: 'me', repo: me.REPO, pick: me.pickPackage,
    title: '下載 MaaEnd',
    notFound: 'GitHub 最新版裡找不到 MaaEnd 的 Windows 壓縮檔',
    howTo: 'ModHub 只下載，不會解壓縮或執行；請自己解壓縮到想放的資料夾（例如 C:\\MaaEnd），再回來選資料夾。',
    license: 'MaaEnd 是第三方工具（AGPL-3.0），會模擬操作遊戲，可能違反遊戲條款，風險自負。',
  }));

  // 定時（排隊、先記下不重試）見 automation.cjs startSchedule
  const scheduler = auto.startSchedule({ ctx, id: 'me', options: me.options, run: () => run('schedule') });

  const stop = () => { scheduler.stop?.(); watcher.stop(); };
  /**
   * 要執行的實例裡啟用中的「電腦操作」任務會不會讓電腦不能接著用：'shutdown' | 'restart' | 'hibernate' | 'sleep' | ''
   * 關螢幕、靜音不影響後面的工具；沒存選項或選項不認得時 MaaEnd 會用預設的關機
   */
  function powerAfter() {
    const { found, instance } = info();
    if (!found || !instance) return '';
    const cfg = JSON.parse(fs.readFileSync(me.configFile(found), 'utf8').replace(/^\uFEFF/, ''));
    const inst = cfg.instances.find((i) => String(i?.name) === instance);
    const actions = (inst?.tasks || []).filter((t) => {
      if (t?.taskName !== '__MXU_POWER__') return false;
      const byController = inst.controllerName ? t.enabledByController?.[inst.controllerName] : undefined;
      return Boolean(byController ?? t.enabled);
    }).map((t) => {
      const v = t.optionValues?.__MXU_POWER_OPTION__;
      const name = v?.type === 'select' ? v.caseName : '';
      return ['restart', 'hibernate', 'sleep', 'screenoff', 'mute', 'unmute'].includes(name) ? name : 'shutdown';
    });
    return ['shutdown', 'restart', 'hibernate', 'sleep'].find((a) => actions.includes(a)) || '';
  }

  // 一鍵依序執行用（daily-chain.cjs）
  const chain = {
    id: 'me',
    label: 'MaaEnd',
    gameId: 'EFMI',
    ready: () => Boolean(taskEntry()),
    preparing: () => busy,
    run,
    powerAfter,
  };
  return { status, run, taskEntry, stop, chain, lastResult: () => lastResult(root(), me.options(ctx.getSettings())) };
}

module.exports = { register, TASK_NAME, schedule };

// 終末地自動每日（MaaEnd）的主程序：狀態、啟動、定時、下載官方壓縮檔
const fs = require('node:fs');
const me = require('./maaend.cjs');
const meTasks = require('./maaend-tasks.cjs');
const bypass = require('./maaend-bypass.cjs');
const zhtw = require('./maaend-zhtw.cjs');
const ocrfix = require('./maaend-ocrfix.cjs');
const { createKeeper } = require('./maaend-keep.cjs');
const eff = require('./eff.cjs');
const od = require('./onedragon.cjs'); // 共用 parseTime / dueNow / dateKey
const auto = require('./automation.cjs');
const daily = require('./daily-result.cjs');
const queue = require('./daily-queue.cjs');
const dailyRetry = require('./daily-retry.cjs');
const evidence = require('./daily-evidence.cjs');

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

  // MaaEnd 更新會蓋掉補丁，而且裝完馬上重開、接著跑任務：一換新就補回去，直接打開 MaaEnd 也有效。沒用 ModHub 跑過的不動它
  let autoDir = ''; // 沒指定資料夾時找到就記著，不用每分鐘掃一次磁碟
  const keeper = createKeeper({
    root: () => {
      const o = me.options(ctx.getSettings());
      if (!(Number(o.meLastRunAt) > 0)) return '';
      if (o.meRoot) return root();
      if (!autoDir || !fs.existsSync(me.exePath(autoDir))) autoDir = root() || autoDir;
      return autoDir;
    },
    apply: (dir) => {
      const added = ocrfix.apply(dir);
      if (me.options(ctx.getSettings()).meBypassModCheck) { try { bypass.apply(dir, true); } catch (e) { console.warn('MaaEnd 更新後重新略過 MOD 檢查失敗：', e); } }
      return { added, left: ocrfix.status(dir).pending };
    },
  });

  // 執行後監看 MaaEnd 的執行紀錄，跑完（或停掉）時回報結果
  let watchedSince = 0;
  const report = daily.reporter(ctx, 'me', () => watchedSince);
  const read = (since) => daily.summarizeMe(root(), { since, startVersion: ctx.getSettings().meRunVersion });

  // ---- 只重跑沒完成的項目：暫時取消勾選做完的，跑完再勾回來。原本的勾選先存進設定，ModHub 中途關掉下次也會還原 ----
  const paused = () => ctx.getSettings().mePaused || null; // { instanceId, tasks }
  function restoreTasks() {
    const p = paused();
    const dir = root();
    if (!p || !dir) return;
    try {
      meTasks.resumeTasks(dir, p.instanceId, p.tasks);
      ctx.saveSettings({ mePaused: null });
    } catch (e) {
      console.warn('還原 MaaEnd 任務勾選失敗：', e);
      if (/找不到這個 MaaEnd 實例/.test(e.message)) ctx.saveSettings({ mePaused: null }); // 實例被刪了，沒有東西可還原
    }
  }
  /** 確定 MaaEnd 沒開著才還原：它關閉時會用記憶體裡的舊設定蓋回去，勾選就永遠回不來。查不到程序清單也當作可能開著 */
  async function meClosed() { const set = await auto.runningSet(); return Boolean(set) && !set.has(me.EXE.toLowerCase()); }
  async function restoreSafely() {
    if (!paused()) return;
    if (await meClosed()) restoreTasks(); else watchRestore();
  }
  // MaaEnd 開著時改它的設定會被蓋掉：等它確定關了才還原
  let restoreTimer = null;
  const stopRestore = () => { clearInterval(restoreTimer); restoreTimer = null; };
  function watchRestore() {
    if (restoreTimer || !paused()) return;
    restoreTimer = setInterval(async () => {
      if (!paused()) { stopRestore(); return; }
      if (busy || retry.active() || watcher.active()) return;
      const set = await auto.runningSet();
      if (set && !set.has(me.EXE.toLowerCase()) && !busy && !retry.active() && !watcher.active()) restoreTasks();
    }, 15000);
    restoreTimer.unref?.();
  }
  /** 做完的先取消勾選；紀錄和現在的清單對不起來就不動，也不重跑（不能亂關使用者的任務） */
  function pauseDone(summary) {
    const { found, cfg, instance } = info();
    const id = cfg.instances.find((i) => i.name === instance)?.id;
    if (!found || !id) throw new Error('找不到 MaaEnd 的實例');
    const list = meTasks.readDetail(found, id).tasks.filter((t) => t.enabled);
    if (list.length !== summary.tasks.length || list.some((t, i) => daily.cleanName(t.label) !== summary.tasks[i].name)) throw new Error('任務清單和這次的紀錄對不起來，請按一次執行');
    // 活躍度沒滿：補跑完要再領一次獎勵，所以領獎勵的不取消勾選
    const again = (t) => summary.lowActivity && daily.REWARD_TASK.test(daily.cleanName(t.label));
    const done = list.filter((t, i) => summary.tasks[i].status === 'ok' && !/^CloseGame/i.test(t.name) && !again(t)).map((t) => t.id);
    if (!done.length) return;
    meTasks.pauseTasks(found, id, done, (tasks) => ctx.saveSettings({ mePaused: { instanceId: id, tasks } }));
    watchRestore();
  }
  /** 只跑沒完成的；沒啟動成功就馬上勾回來 */
  async function runUnfinished(summary, reason, opts) {
    if (!(await meClosed())) throw new Error('MaaEnd 還開著，或查不到它是不是開著；請先關閉 MaaEnd 再重跑');
    restoreTasks();
    pauseDone(summary);
    // 等遊戲的這幾分鐘裡，使用者可能自己打開了 MaaEnd
    try { return await run(reason, opts, true); } catch (e) { await restoreSafely(); throw e; }
  }

  /** 重跑過的，和之前那幾次的結果合起來看 */
  function view(summary, since) {
    const r = retry.saved();
    if (!summary || !r.at || r.at !== since) return retry.mark(summary, since);
    const at = [...(r.prev || []), r.from, r.at];
    let all = null;
    for (let i = 0; i < at.length - 1; i++) {
      const one = daily.summarizeMe(root(), { since: at[i], until: at[i + 1] });
      all = all ? daily.mergeMe(all, one) || all : one;
    }
    return retry.mark(daily.mergeMe(all, summary), since);
  }

  let unfinished = null;
  // 定時或依序執行時 MaaEnd 剛好更新：它裝完馬上接著跑，ModHub 開跑前補的繁中寫法已經被蓋掉，重新補好再跑一次沒完成的
  const retry = dailyRetry.createRetry({
    id: 'me',
    ctx,
    watching: () => watcher.active(),
    // 新版要是已經把那些寫法都補齊了，或開跑前就補好了，重跑也不會不一樣
    why: (s) => (s?.finished && s.cause?.id === 'toolUpdated' && (keeper.late(s) || ocrfix.status(root()).pending > 0) ? 'MaaEnd 剛更新' : ''),
    guard: () => {
      if (powerAfter()) return '跑完會關機或睡眠';
      if (!me.options(ctx.getSettings()).meQuit) return '沒有勾「跑完關閉 MaaEnd」';
      return ctx.chainStopping?.() ? '你按了「跑完這個就停」' : '';
    },
    prepare: async (summary) => { unfinished = summary; await dailyRetry.waitToolExit((n) => n === me.EXE.toLowerCase(), 'MaaEnd', ctx.retryDeps); },
    rerun: (job) => runUnfinished(unfinished, job.reason, job.opts),
    done: (summary, reason) => {
      const s = view(summary, watchedSince);
      ctx.onRunEnd?.({ tool: 'me', summary: s, reason });
      report(s, reason);
    },
  });
  const watcher = daily.createWatcher({
    read,
    check: daily.processCheck((n) => n === me.EXE.toLowerCase(), auto.runningSet),
    isComplete: daily.meComplete,
    onEnd: (summary, reason) => { retry.end(summary, reason).catch((e) => console.warn('回報 MaaEnd 結果失敗：', e)); },
  });

  auto.resumeWatch({
    since: Number(me.options(ctx.getSettings()).meLastRunAt) || 0,
    reported: Number(ctx.getSettings().meReportedAt) || 0,
    maxMs: daily.MAX_MS,
    match: me.EXE.toLowerCase(),
    read,
    watching: () => watcher.active(),
    start: (since) => { watchedSince = since; watcher.start(since); },
  });

  /** 上次執行的結果（給介面看）；讀不到不影響其他狀態 */
  function lastResult(dir, o) {
    try {
      const since = Number(o.meLastRunAt) || 0;
      const r = view(daily.summarizeMe(dir, { since, startVersion: ctx.getSettings().meRunVersion }), since);
      return r && { ...r, watching: watcher.active(), ...(retry.active() && { retrying: true }) };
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
    return { ...o, found, exe: found ? me.exePath(found) : '', pages: me.PAGES, configuredButMissing: Boolean(o.meRoot && !found), ...cfg, instance, pendingUpdate: found ? me.pendingUpdate(found) : '', bypassState, launch: launchInfo(found, cfg, instance), lastResult: lastResult(found, o), catchUp: Boolean(ctx.getSettings().dailyCatchUp), openAtLogin: Boolean(ctx.getSettings().openAtLogin), nextRun: od.nextRun(new Date(), schedule(o), od.windowFor(ctx.getSettings())), takeover: ctx.takeover?.('me') || null };
  }

  // 沒勾「跑完關閉 MaaEnd」時視窗會一直開著：這次的紀錄已經完成就不讓其他定時排隊空等
  const finishedLast = () => {
    const since = Number(me.options(ctx.getSettings()).meLastRunAt) || 0;
    return since > 0 && daily.meComplete(daily.summarizeMe(root(), { since }));
  };
  queue.setFinishedCheck('me', finishedLast);

  /** 工作排程用的命令列（找不到 MaaEnd 或沒有實例時不建立） */
  function taskEntry() {
    const { o, found, instance } = info();
    if (!found || !instance) return null;
    return { name: TASK_NAME, label: `MaaEnd 自動執行「${instance}」`, exe: me.exePath(found), args: me.launchArgs(instance, o), dir: found };
  }

  let busy = false;
  /** @param isRetry 只重跑沒完成的那一次（清單已經先調好） */
  async function run(reason = 'manual', opts = {}, isRetry = false) {
    const { o, found, cfg, instance } = info();
    if (!found) throw new Error('找不到 MaaEnd（MaaEnd.exe）。請到「終末地 → 自動每日」指定資料夾，或先下載。');
    if (cfg.error) throw new Error(cfg.error);
    const args = me.launchArgs(instance, o);
    if (busy) throw new Error('MaaEnd 正在準備中');
    if (retry.active() && !isRetry) throw new Error('MaaEnd 正在自動重跑');
    // MaaEnd 只允許開一個：已經開著時再啟動只會把舊視窗叫到前面，不會自動執行
    if (await processRunning(me.EXE)) {
      // 沒勾「跑完關閉」時，上次跑完的視窗會留著：定時與依序執行先正常關掉它（不強制），關不掉才放棄
      const left = dailyRetry.AUTO.has(reason) && finishedLast();
      try { if (left) await dailyRetry.closeGame(me.EXE, ctx.retryDeps); } catch { /* 下面會說 */ }
      if (!left || await processRunning(me.EXE)) throw new Error('MaaEnd 已經開著：請先關閉 MaaEnd，或直接在 MaaEnd 裡按「開始」');
    }
    if (!isRetry && paused()) {
      if (!(await meClosed())) throw new Error('查不到 MaaEnd 是不是開著，上次重跑時取消的勾選還沒還原；請再按一次');
      restoreTasks();
    }
    const startVersion = me.version(found);
    const before = { meLastRunAt: o.meLastRunAt, meRunVersion: ctx.getSettings().meRunVersion || '' };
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
      ctx.saveSettings({ meLastRunAt: since, meRunVersion: startVersion });
      try {
        await ctx.startElevated(TASK_NAME, me.exePath(found), args, found);
      } catch (err) {
        ctx.saveSettings(before);
        throw err;
      }
    } finally {
      busy = false;
      ctx.emit('me:stage', null);
    }
    ctx.saveSettings({ meLastRunDate: od.dateKey(new Date()) });
    ctx.emit('me:started', { reason, instance });
    watchedSince = since;
    retry.begin(reason, opts, isRetry);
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
  /** 手動執行前：有下載好還沒裝的更新就先問（更新會蓋掉繁中補丁，那一次容易失敗）。回傳 false = 這次不跑 */
  async function askUpdate(e) {
    const dir = root();
    const v = dir ? me.pendingUpdate(dir) : '';
    if (!v || (await processRunning(me.EXE))) return true;
    const r = await ctx.dialog.showMessageBox(ctx.BrowserWindow.fromWebContents(e?.sender), {
      type: 'question',
      title: 'MaaEnd 有更新還沒安裝',
      message: `MaaEnd v${v} 已經下載好，下次打開就會安裝`,
      detail: '現在直接執行的話，更新會蓋掉 ModHub 補的繁體中文辨識，這一次可能有好幾項失敗。\n建議先打開 MaaEnd 讓它裝完，關掉之後再執行。',
      buttons: ['打開 MaaEnd 更新', '照樣執行', '取消'],
      defaultId: 0,
      cancelId: 2,
      noLink: true,
    });
    if (r.response === 1) return true;
    if (r.response === 0) await openTool();
    return false;
  }
  async function openTool() {
    const err = await ctx.shell.openPath(me.exePath(need()));
    if (err) throw new Error(`打不開 MaaEnd：${err}`);
    return true;
  }
  ipcMain.handle('me:openTool', openTool);
  // 只重跑沒完成的項目（剛更新完補丁沒套到、或個別項目失敗）
  ipcMain.handle('me:rerun', async (e) => {
    try {
      if (ctx.chainBusy?.()) throw new Error('正在依序執行自動每日：等它跑完，或在總覽按「跑完這個就停」');
      if (busy || retry.active() || watcher.active()) throw new Error('MaaEnd 還在執行或準備中');
      if (await processRunning(me.EXE)) throw new Error('MaaEnd 還開著：請先關閉 MaaEnd 再重跑');
      const since = Number(me.options(ctx.getSettings()).meLastRunAt) || 0;
      const last = lastResult(root(), me.options(ctx.getSettings()));
      if (!since || !last?.tasks?.some((t) => t.status !== 'ok')) throw new Error('上次沒有需要重跑的項目');
      if (!(await askUpdate(e))) return { cancelled: true };
      const r = await runUnfinished(last, 'manual', {});
      retry.link(since);
      return r;
    } catch (err) { ctx.emit('me:error', { message: err.message, reason: 'manual' }); throw err; }
  });
  // 失敗當下的畫面：只在這台電腦上打開，不會進診斷匯出
  ipcMain.handle('me:failShot', async (_e, from, at) => {
    const file = evidence.meShot(need(), Number(from), Number(at));
    if (!file) return { found: false };
    const err = await ctx.shell.openPath(file);
    if (err) throw new Error(`打不開圖片：${err}`);
    return { found: true };
  });
  ipcMain.handle('me:run', async (e) => {
    try { if (ctx.chainBusy?.()) throw new Error('正在依序執行自動每日：等它跑完，或在總覽按「跑完這個就停」'); if (!(await askUpdate(e))) return { cancelled: true }; return await run('manual'); } catch (err) { ctx.emit('me:error', { message: err.message, reason: 'manual' }); ctx.notify?.({ title: '終末地 MaaEnd：沒有啟動', body: err.message, level: 'error', gameId: 'EFMI' }); throw err; }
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
    if (!busy && !retry.active() && !watcher.active()) await restoreSafely();
    return { ...fn(dir), running: false };
  }
  ipcMain.handle('me:tasks', async (_e, instanceId) => meTasks.readDetail(need(), instanceId));
  // 查程序清單要 0.4 秒左右：和任務清單分開問，清單先出來（寫入時會再擋一次）
  ipcMain.handle('me:running', () => processRunning(me.EXE));
  ipcMain.handle('me:setTasks', (_e, instanceId, list) => write((dir) => meTasks.setTasks(dir, instanceId, Array.isArray(list) ? list.slice(0, 300) : [])));
  // 活躍度不滿的提醒旁邊：把領獎勵移到用理智的任務後面
  ipcMain.handle('me:rewardLast', () => write((dir) => {
    const { cfg, instance } = info();
    const id = cfg.instances.find((i) => i.name === instance)?.id;
    const next = daily.rewardAfterStamina(meTasks.readDetail(dir, id).tasks);
    if (!next) throw new Error('順序已經排好了，下次執行就會照新的順序');
    return meTasks.setTasks(dir, id, next.map((t) => ({ id: t.id, enabled: t.enabled })));
  }));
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

  watchRestore(); // 上次重跑途中 ModHub 被關掉
  keeper.start();
  const stop = () => { scheduler.stop?.(); watcher.stop(); stopRestore(); keeper.stop(); };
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
    preparing: () => busy || retry.active(),
    run,
    powerAfter,
    result: () => lastResult(root(), me.options(ctx.getSettings())),
    // 使用者可能只在 MaaEnd 裡跑了一兩項：現在勾選的每一項都成功才算今天做完
    covers: (r) => {
      const { found, cfg, instance } = info();
      const done = (r?.tasks || []).filter((t) => t.status === 'ok').map((t) => t.name);
      const list = meTasks.readDetail(found, cfg.instances.find((i) => i.name === instance)?.id).tasks.filter((t) => t.enabled && !/^CloseGame/i.test(t.name));
      return list.length > 0 && list.every((t) => { const i = done.indexOf(daily.cleanName(t.label)); if (i < 0) return false; done.splice(i, 1); return true; });
    },
  };
  return { status, run, taskEntry, stop, chain, lastResult: () => lastResult(root(), me.options(ctx.getSettings())) };
}

module.exports = { register, TASK_NAME, schedule };

// 絕區零一條龍（OneDragon）的主程序：狀態、啟動、定時、下載官方安裝程式
const od = require('./onedragon.cjs');
const tasks = require('./onedragon-tasks.cjs');
const apps = require('./onedragon-apps.cjs');
const zhtw = require('./onedragon-zhtw.cjs');
const odGame = require('./onedragon-game.cjs');
const odSettings = require('./onedragon-settings.cjs');
const { toTw } = require('./characters.cjs');
const auto = require('./automation.cjs');
const daily = require('./daily-result.cjs');
const dailyRetry = require('./daily-retry.cjs');
const chainMod = require('./daily-chain.cjs');

const TASK_NAME = 'OneDragon';
const CLOSE_TASK = 'OneDragon-Close'; // 跑完只關遊戲的那一個（見 taskEntries）
const GAME_TITLES = ['ZenlessZoneZero', '绝区零'];
// 跑完就關機、睡眠：不能再自動重跑
const POWER = { shutdown: '關機', sleep: '睡眠', hibernate: '休眠' };

/** OneDragon 是否在執行（啟動器與它帶起來的程序名稱都以 OneDragon 開頭） */
const oneDragonRunning = () => auto.processRunning((n) => n.startsWith('onedragon'));
const shellStart = (exe, args, spawnImpl) => auto.shellStart(exe, args, spawnImpl, 'OneDragon');

/**
 * @param ctx { getSettings(), saveSettings(patch), dialog, shell, BrowserWindow, downloadsDir(), launchGame() → Promise（透過 XXMI 開絕區零）, emit(channel, payload), notify?({ title, body, level }) }
 */
function register(ipcMain, ctx) {
  const root = () => od.detect(od.options(ctx.getSettings()).odRoot);

  /** 要檢查遊戲路徑的實例：OneDragon 的實例清單，沒有就用第一個（01） */
  const instanceIndices = (dir) => {
    const list = tasks.readInstances(dir).map((i) => i.idx);
    return list.length ? list : [1];
  };
  function gamePathStatus(dir) {
    if (!dir) return null;
    const exe = odGame.findGameExe(ctx.xxmiRoot?.() || '');
    const guess = odGame.guessRegion(exe, ctx.zzzUids?.() || []);
    return { exe, guess, labels: odGame.REGION_LABEL, instances: odGame.status(dir, instanceIndices(dir)) };
  }

  // 執行後監看 OneDragon 的紀錄，跑完（或停掉）時回報結果
  let watched = { since: 0, odInstance: '' };
  let warned = Number(ctx.getSettings().odWarnedAt) || 0; // 存檔：執行中重開 ModHub 不會再通知一次
  /** 跑到一半就一直失敗：只通知一次，不停掉也不重開（要不要介入由使用者決定） */
  function warnStuck(summary) {
    if (!daily.odStuck(summary) || warned === watched.since) return;
    warned = watched.since;
    ctx.saveSettings({ odWarnedAt: warned });
    const why = summary.cause ? summary.cause.text : '遊戲可能卡在登入、更新或公告畫面';
    // 跑完會自己重來一次的就不叫使用者動手（自己關掉 OneDragon 的話，就不會自動重跑）
    const message = summary.cause && retry.mayRetry() && !guard()
      ? `前 ${summary.fail} 項都失敗，${why}；這一輪跑完會自動重開遊戲再跑一次`
      : `前 ${summary.fail} 項都失敗（${summary.failed.slice(0, 3).join('、')}），${why}；請看一下遊戲，要重來的話，先處理好畫面、關掉 OneDragon，再按「重跑沒完成的項目」`;
    ctx.emit('od:error', { message, reason: 'early' });
    ctx.notify?.({ title: '絕區零一條龍：可能整輪都會失敗', body: message, level: 'error', gameId: 'ZZMI' });
  }
  const report = daily.reporter(ctx, 'od', () => watched.since);
  const gameDir = () => { const exe = odGame.findGameExe(ctx.xxmiRoot?.() || ''); return exe && require('node:path').dirname(exe); };
  const read = (since, odInstance) => daily.summarizeOd(root(), { since, odInstance, gameDir });

  let lastOpts = {}; // 這次執行的參數（依序執行會要求只關遊戲）
  let ranAfter = ''; // 這次跑完會做什麼
  /** 不能自動重跑的原因；空字串 = 可以 */
  function guard() {
    const after = lastOpts.after || od.options(ctx.getSettings()).odAfter;
    if (POWER[ranAfter] || POWER[after]) return `跑完會${POWER[ranAfter] || POWER[after]}`;
    return ctx.chainStopping?.() ? '你按了「跑完這個就停」' : '';
  }
  // 定時或依序執行時遊戲剛好更新：停在重新登入的畫面，整輪都會失敗。重開遊戲（已經更新好）再跑一次
  const retry = dailyRetry.createRetry({
    id: 'od',
    ctx,
    watching: () => watcher.active(),
    why: (s) => (s?.finished && s.cause?.id === 'gameUpdated' ? '遊戲剛更新' : ''),
    guard,
    prepare: async () => {
      await dailyRetry.waitToolExit((n) => n.startsWith('onedragon'), 'OneDragon', ctx.retryDeps);
      await dailyRetry.closeGame(od.GAME_EXE, ctx.retryDeps);
    },
    rerun: (job) => run(job.reason, job.opts, true),
    done: (summary, reason) => {
      const s = retry.mark(summary, watched.since);
      ctx.onRunEnd?.({ tool: 'od', summary: s, reason });
      report(s, reason);
    },
  });
  /** 今天早就全部做完、這次只是再跑一遍：一開始就「都完成」，要等 OneDragon 關掉才算，不然還在跑又能再開一個（最多等 20 分鐘；依序執行自己會等工具關掉，不用在這裡等） */
  const isComplete = (s) => daily.odComplete(s) && (s.tasks?.some((t) => t.status === 'ok' || t.status === 'fail') || ctx.chainBusy?.() || Date.now() - watched.since > 20 * 60000);
  const watcher = daily.createWatcher({
    read: (since) => read(since, watched.odInstance),
    check: daily.processCheck((n) => n.startsWith('onedragon'), auto.runningSet),
    isComplete,
    onTick: warnStuck,
    onEnd: (summary, reason) => { retry.end(summary, reason).catch((e) => console.warn('回報一條龍結果失敗：', e)); },
  });

  {
    const o = od.options(ctx.getSettings());
    auto.resumeWatch({
      since: Number(o.odLastRunAt) || 0,
      reported: Number(ctx.getSettings().odReportedAt) || 0,
      maxMs: daily.MAX_MS,
      match: (n) => n.startsWith('onedragon'),
      read: (since) => read(since, o.odInstance),
      watching: () => watcher.active(),
      start: (since) => { watched = { since, odInstance: o.odInstance }; watcher.start(since); },
    });
  }

  /** 上次執行的結果（給介面看）；讀不到不影響其他狀態 */
  function lastResult(dir, o) {
    try {
      const since = Number(o.odLastRunAt) || 0;
      const s = daily.summarizeOd(dir, { since, odInstance: o.odInstance, gameDir, ownRuns: !watcher.active() });
      const r = s?.startedAt > since ? s : retry.mark(s, since);
      return r && { ...r, watching: watcher.active(), ...(retry.active() && { retrying: true }) };
    } catch (e) {
      console.warn('讀取一條龍執行結果失敗：', e);
      return null;
    }
  }

  function status() {
    const o = od.options(ctx.getSettings());
    const found = root();
    return { ...o, found, exe: found ? od.launcherPath(found) : '', pages: od.PAGES, configuredButMissing: Boolean(o.odRoot && !found), zhtw: found ? zhtw.status(found) : { installed: false }, gamePath: gamePathStatus(found), lastResult: lastResult(found, o), catchUp: Boolean(ctx.getSettings().dailyCatchUp), openAtLogin: Boolean(ctx.getSettings().openAtLogin), nextRun: od.nextRun(new Date(), o, od.windowFor(ctx.getSettings())), takeover: ctx.takeover?.('od') || null };
  }

  let busy = false;
  /** @param opts { after?, closeFirst? }：只覆寫這一次的跑完動作（依序執行時用），不改使用者存的設定；isRetry：自動重跑的那一次 */
  async function run(reason = 'manual', opts = {}, isRetry = false) {
    const dir = root();
    if (!dir) throw new Error('找不到 OneDragon（OneDragon-Launcher.exe 或 OneDragon-RuntimeLauncher.exe）。請到「自動每日」指定資料夾，或先下載安裝。');
    if (busy) throw new Error('一條龍正在準備中');
    if (retry.active() && !isRetry) throw new Error('一條龍正在自動重跑');
    busy = true;
    const o = od.options(ctx.getSettings());
    const override = Boolean(opts.after) && opts.after !== o.odAfter;
    const args = od.launchArgs(override ? { ...o, odAfter: opts.after } : o);
    let since = 0;
    try {
      const isRunning = await oneDragonRunning();
      if (opts.closeFirst) {
        if (isRunning) throw new Error('OneDragon 還開著：請先關掉 OneDragon 再重跑');
        ctx.emit('od:stage', { stage: 'closing' });
        await dailyRetry.closeGame(od.GAME_EXE, ctx.retryDeps);
      } else {
        // 上一次由 ModHub 啟動的還沒跑完時再開一個，兩邊會搶滑鼠（只開著 OneDragon 設定畫面不擋）
        if (watcher.active() && isRunning) throw new Error('上一次的一條龍還在執行：請等它跑完，或先關掉 OneDragon 再執行');
      }
      // 沒打開過 OneDragon 設定的人沒有遊戲路徑與區服（預設國服 → 找「绝区零」視窗，國際服的遊戲找不到）：沒設定過的才補上（OneDragon 開著時不寫，它會蓋掉）
      if (!isRunning) {
        try {
          const exe = odGame.findGameExe(ctx.xxmiRoot?.() || '');
          const filled = odGame.fill(dir, instanceIndices(dir), exe, odGame.guessRegion(exe, ctx.zzzUids?.() || []).region);
          if (filled.length) ctx.emit('od:gamePathFilled', { instances: filled.map((f) => f.idx), path: filled.some((f) => f.path), region: filled.find((f) => f.region)?.region || '' });
        } catch { /* 寫不進去就交給 OneDragon 自己提示 */ }
      }
      // 先由 ModHub 透過 XXMI 開遊戲，遊戲畫面出來後再交給 OneDragon（太早交棒它會自己開一個沒有 Epic 登入參數的遊戲而失敗）
      if (o.odLaunchVia === 'xxmi') {
        await auto.launchGameAndWait({ ctx, prefix: 'od', gameExe: od.GAME_EXE, titles: GAME_TITLES, gameName: '絕區零', toolName: 'OneDragon' });
      }
      ctx.emit('od:stage', { stage: 'onedragon' });
      // 有設定免確認啟動（工作排程）就不跳 UAC；沒有就和雙擊一樣透過 Shell 啟動
      const exe = od.launcherPath(dir);
      // 結果只算這個時間之後的紀錄；交棒前先記下，沒啟動成功（例如 UAC 按了否）就改回上一次的
      since = Date.now();
      ctx.saveSettings({ odLastRunAt: since });
      try {
        // 工作排程的命令列是照存檔設定固定的（會照樣關機）：這次只關遊戲時走另外登記的那個工作
        const task = !override ? TASK_NAME : opts.after === 'close' ? CLOSE_TASK : '';
        if (ctx.startElevated && task) await ctx.startElevated(task, exe, args, dir, () => shellStart(exe, args));
        else await shellStart(exe, args);
      } catch (err) {
        ctx.saveSettings({ odLastRunAt: o.odLastRunAt });
        throw err;
      }
    } finally {
      busy = false;
      ctx.emit('od:stage', null);
    }
    ctx.saveSettings({ odLastRunDate: od.dateKey(new Date()) });
    ctx.emit('od:started', { reason, args });
    watched = { since, odInstance: o.odInstance };
    lastOpts = opts;
    ranAfter = opts.after || o.odAfter;
    retry.begin(reason, opts, isRetry);
    watcher.start(since);
    return { args };
  }

  ipcMain.handle('od:status', () => auto.withRunning(status(), (n) => n.startsWith('onedragon')));

  // 繁體中文遊戲畫面支援（ModHub 自己的 OneDragon 外掛）
  ipcMain.handle('od:zhtwInstall', () => {
    const dir = root();
    if (!dir) throw new Error('找不到 OneDragon');
    zhtw.install(dir);
    return status();
  });
  ipcMain.handle('od:zhtwRemove', async () => {
    const dir = root();
    const st = dir ? zhtw.status(dir) : null;
    if (st?.installed) await ctx.shell.trashItem(st.dir); // 移到資源回收筒
    return status();
  });
  ipcMain.handle('od:run', async () => {
    try { await auto.assertFree(ctx, 'od'); return await run('manual'); } catch (err) { ctx.emit('od:error', { message: err.message, reason: 'manual' }); ctx.notify?.({ title: '絕區零一條龍：沒有啟動', body: err.message, level: 'error', gameId: 'ZZMI' }); throw err; }
  });

  // 遊戲更新後卡住時的「關掉遊戲重跑」：遊戲還開著就先正常關掉（關不掉就請使用者自己關）
  ipcMain.handle('od:rerun', async () => {
    try {
      await auto.assertFree(ctx, 'od');
      return await run('manual', { closeFirst: true });
    } catch (err) { ctx.emit('od:error', { message: err.message, reason: 'manual' }); throw err; }
  });
  // 一條龍自己的紀錄檔（失敗原因通常在裡面）；只在這台電腦上開資料夾
  ipcMain.handle('od:openLogs', async () => {
    const dir = root();
    if (!dir) throw new Error('找不到 OneDragon');
    const err = await ctx.shell.openPath(require('node:path').join(dir, '.log'));
    if (err) throw new Error('打不開 OneDragon 的紀錄資料夾（可能還沒執行過）');
    return true;
  });
  ipcMain.handle('od:openGui', async () => {
    const dir = root();
    if (!dir) throw new Error('找不到 OneDragon');
    const exe = od.launcherPath(dir);
    if (!exe || !require('node:fs').existsSync(exe)) throw new Error('資料夾裡找不到 OneDragon 啟動器');
    const err = await ctx.shell.openPath(exe);
    if (err) throw new Error(`無法開啟 OneDragon：${err}`);
    return true;
  });
  ipcMain.handle('od:openConfigDir', async () => {
    const dir = root();
    if (!dir) throw new Error('找不到 OneDragon');
    const pathMod = require('node:path');
    const cfgDir = pathMod.join(dir, 'config');
    const target = require('node:fs').existsSync(cfgDir) ? cfgDir : dir;
    const err = await ctx.shell.openPath(target);
    if (err) throw new Error(`無法開啟設定檔位置：${err}`);
    return true;
  });

  // ---- 一條龍任務清單（讀寫 OneDragon 自己的 one_dragon\_group.yml） ----
  ipcMain.handle('od:tasks', (_e, idx) => {
    const dir = root();
    if (!dir) return { found: false, instances: [], idx: null, tasks: [] };
    const instances = tasks.readInstances(dir);
    const pick = idx != null && instances.some((i) => i.idx === Number(idx)) ? Number(idx) : tasks.pickInstance(instances, od.options(ctx.getSettings()).odInstance);
    if (pick == null) return { found: true, instances, idx: null, tasks: [], note: '還沒有帳號實例：請先打開 OneDragon 設定一次' };
    return { found: true, instances, idx: pick, ...tasks.readTasks(dir, pick) };
  });
  // 個別任務的設定（錄像店 / 咖啡店地點、體力刷本計畫）
  /** 計畫細項用的預備編隊與自動戰鬥設定（名稱轉繁體顯示，值維持 OneDragon 的原文） */
  function withBattleChoices(dir, idx, cfg) {
    const src = odSettings.readSources(dir, idx);
    return {
      ...cfg,
      teams: src.teams.map((t) => ({ value: t.value, label: toTw(t.label) })),
      autoBattle: src.autoBattle,
      labels: { ...(cfg.labels || {}), ...Object.fromEntries(src.autoBattle.map((a) => [a, toTw(a)])) },
    };
  }

  ipcMain.handle('od:appConfig', (_e, idx, appId) => {
    const dir = root();
    if (!dir) throw new Error('找不到 OneDragon');
    if (!apps.CONFIGURABLE.has(appId)) throw new Error('這個任務的設定請在 OneDragon 裡調整');
    return withBattleChoices(dir, Number(idx), apps.readAppConfig(dir, Number(idx), appId));
  });
  const assertEditable = async (msg = 'OneDragon 正在執行，請先關閉 OneDragon 再修改設定（否則它會蓋掉這裡的設定）') => {
    if (busy || retry.active()) throw new Error('OneDragon 正在準備或執行中，請稍後再調整設定');
    await auto.assertNotRunning((n) => n.startsWith('onedragon'), msg, ' OneDragon ');
    if (busy || retry.active()) throw new Error('OneDragon 正在準備或執行中，請稍後再調整設定');
  };
  ipcMain.handle('od:setAppConfig', async (_e, idx, appId, patch) => {
    const dir = root();
    if (!dir) throw new Error('找不到 OneDragon');
    if (!apps.CONFIGURABLE.has(appId)) throw new Error('這個任務的設定請在 OneDragon 裡調整');
    await assertEditable();
    const src = odSettings.readSources(dir, Number(idx));
    return withBattleChoices(dir, Number(idx), apps.writeAppConfig(dir, Number(idx), appId, patch, { autoBattle: src.autoBattle }));
  });

  // 各任務的細項設定（依 onedragon-settings 的定義表；兌換碼是全域設定）
  ipcMain.handle('od:settings', (_e, idx, appId) => {
    const dir = root();
    if (!dir) throw new Error('找不到 OneDragon');
    return odSettings.readSettings(dir, Number(idx), String(appId));
  });
  ipcMain.handle('od:setSettings', async (_e, idx, appId, patch) => {
    const dir = root();
    if (!dir) throw new Error('找不到 OneDragon');
    await assertEditable();
    return odSettings.writeSettings(dir, Number(idx), String(appId), patch);
  });

  // 養成計算連動（farm-main.cjs）：帳號實例和每日頁面顯示的一樣
  const farm = {
    context: () => {
      const dir = root();
      return { found: dir, idx: dir ? tasks.pickInstance(tasks.readInstances(dir), od.options(ctx.getSettings()).odInstance) : null };
    },
    assertClosed: async () => { await assertEditable(); },
  };

  ipcMain.handle('od:setTasks', async (_e, idx, list) => {
    const dir = root();
    if (!dir) throw new Error('找不到 OneDragon');
    await assertEditable('OneDragon 正在執行，請先關閉 OneDragon 再修改任務（否則它會蓋掉這裡的設定）');
    return tasks.writeTasks(dir, Number(idx), Array.isArray(list) ? list.slice(0, 100) : []);
  });

  // 從 GitHub 下載官方安裝程式到「下載」資料夾，由使用者自己雙擊安裝（需要系統管理員權限）
  ipcMain.handle('od:downloadInstaller', (e) => auto.downloadRelease({
    ctx, sender: e.sender, prefix: 'od', repo: od.REPO, pick: od.pickInstaller, sizeDigits: 1,
    title: '下載 OneDragon 安裝程式',
    notFound: 'GitHub 最新版裡找不到 OneDragon 安裝程式',
    howTo: 'ModHub 只下載，不會執行；請自己雙擊安裝（需要系統管理員權限）。',
    license: 'OneDragon 是第三方工具（GPL-3.0），會模擬操作遊戲，可能違反遊戲條款，風險自負。',
  }));

  /** 定時：設定了跑完關機，但後面還有別的定時、或這次是補跑（使用者多半在用電腦）時，這次只關遊戲 */
  function runScheduled({ late = false } = {}) {
    const s = ctx.getSettings();
    const power = POWER[od.options(s).odAfter];
    if (!power) return run('schedule');
    const now = new Date();
    const next = chainMod.timersAfter(s, 'od', now.getHours() * 60 + now.getMinutes(), { live: true, now });
    const why = chainMod.stayText(next, late || chainMod.isLate(s, 'od', now));
    if (!why) return run('schedule');
    ctx.notify?.({ title: `絕區零一條龍：這次跑完不${power}`, body: why, gameId: 'ZZMI' });
    return run('schedule', { after: 'close' });
  }
  // 定時（排隊、先記下不重試）見 automation.cjs startSchedule
  const scheduler = auto.startSchedule({ ctx, id: 'od', options: od.options, run: runScheduled, ownActive: () => (busy || retry.active() ? 'preparing' : watcher.active() ? 'watching' : '') });

  /** 工作排程用的命令列（找不到 OneDragon 時不建立） */
  function taskEntry() {
    const dir = root();
    if (!dir) return null;
    return { name: TASK_NAME, label: 'OneDragon 一條龍', exe: od.launcherPath(dir), args: od.launchArgs(od.options(ctx.getSettings())), dir };
  }
  /** 設定了跑完關機的，多登記一個「只關遊戲」的工作：依序執行、補跑時用它，才不會半夜跳詢問 */
  function taskEntries() {
    const main = taskEntry();
    if (!main) return [];
    const o = od.options(ctx.getSettings());
    return POWER[o.odAfter] ? [main, { ...main, name: CLOSE_TASK, label: 'OneDragon 一條龍（只關閉遊戲）', args: od.launchArgs({ ...o, odAfter: 'close' }) }] : [main];
  }

  const stop = () => { scheduler.stop?.(); watcher.stop(); };
  // 一鍵依序執行用（daily-chain.cjs）
  const chain = {
    id: 'od',
    label: 'OneDragon 一條龍',
    gameId: 'ZZMI',
    ready: () => Boolean(taskEntry()),
    preparing: () => busy || retry.active(),
    run,
    powerAfter: () => od.options(ctx.getSettings()).odAfter,
    result: () => lastResult(root(), od.options(ctx.getSettings())),
  };
  return { status, run, taskEntry, taskEntries, stop, chain, farm, lastResult: () => lastResult(root(), od.options(ctx.getSettings())) };
}

// 舊的匯出名稱保留（工具函式已搬到 automation.cjs）
const { waitFor, processRunning, gameWindowShown, csvFields, sha256File, sleep } = auto;
module.exports = { register, TASK_NAME, shellStart, waitFor, processRunning, gameWindowShown, csvFields, sha256File, sleep };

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
const { gameDay } = require('./daily-chain.cjs');
const evidence = require('./daily-evidence.cjs');
const bpImport = require('./maaend-import.cjs');
const essence = require('./essence.cjs');
const meEssence = require('./maaend-essence.cjs');
const extra = require('./maaend-extra.cjs');

const { processRunning } = auto;
const TASK_NAME = 'MaaEnd';
const WHOLE_ROUND_MS = 45 * 60000; // 平常一輪二十幾分鐘

// dueNow / nextRun 用的是 od* 欄位名稱
const schedule = (o) => auto.scheduleOf(o, 'me');

/**
 * @param ctx { getSettings(), saveSettings(patch), dialog, shell, BrowserWindow, downloadsDir(), userDataDir(), launchGame() → Promise（透過 XXMI 開終末地），
 *              startElevated(name, exe, args, dir) → Promise（工作排程或 UAC）, runAsAdmin(exe, args, dir) → Promise（一定跳 UAC）, emit(channel, payload), notify?({ title, body, level }) }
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
      if (!(Number(o.meLastRunAt) > 0) && !Object.keys(o.meExtraWeapons || {}).length && !o.meEssencePlaces?.length) return '';
      if (o.meRoot) return root();
      if (!autoDir || !fs.existsSync(me.exePath(autoDir))) autoDir = root() || autoDir;
      return autoDir;
    },
    apply: (dir) => {
      const stuck = keepExtra(dir) ? 0 : 1; // 先補這個：很快，而且 MaaEnd 更新完幾秒就會開始讀
      const on = me.options(ctx.getSettings()).meZhtw && Number(me.options(ctx.getSettings()).meLastRunAt) > 0;
      const added = on ? ocrfix.apply(dir) : 0;
      if (me.options(ctx.getSettings()).meBypassModCheck) { try { bypass.apply(dir, true); } catch (e) { console.warn('MaaEnd 更新後重新略過 MOD 檢查失敗：', e); } }
      return { added, left: (on ? ocrfix.status(dir).pending : 0) + stuck };
    },
  });

  /** 選來刷基質的四星、前瞻武器 { 編號: 武器資料 }；資料也存著，補回去時不用靠快取 */
  const extras = () => me.options(ctx.getSettings()).meExtraWeapons || {};
  const saveExtras = (next) => { if (JSON.stringify(next) !== JSON.stringify(extras())) ctx.saveSettings({ meExtraWeapons: next }); };
  /** 清單以外可以刷基質的武器（四星、還沒收錄的前瞻） */
  const extraChoices = (dir) => {
    let usable;
    try { usable = essence.usableIn(dir); } catch { return { four: {}, early: {} }; } // 舊版 MaaEnd 沒有這些資料
    return extra.candidates(dir, { listed: meEssence.listed(dir), online: essence.onlineWeapons(ctx.userDataDir()), usable });
  };
  /** 只放這個版本的 MaaEnd 認得詞條的；沒有實例在用「目標選擇」就不放（不然隨機刷也會鎖它們的基質） */
  const putExtras = (dir, weapons, wanted = meEssence.anyTargeting(dir)) => {
    const usable = wanted && Object.keys(weapons).length ? essence.usableIn(dir) : null;
    extra.apply(dir, usable ? Object.fromEntries(Object.entries(weapons).filter(([id, w]) => usable(id, w))) : {});
  };
  const places = () => me.options(ctx.getSettings()).meEssencePlaces || [];
  /** MaaEnd 更新會蓋掉，補回去。回傳有沒有都補好；失敗不影響其他的 */
  function keepExtra(dir) {
    if (!dir) return true;
    let ok = true; // 兩樣分開做：一樣失敗不能擋到另一樣
    try { if (places().length) extra.applyPlaces(dir, places()); } catch (e) { ok = false; console.warn('MaaEnd 刷取地點補回去失敗：', e); }
    try {
      if (Object.keys(extras()).length || extra.applied(dir).length) putExtras(dir, extras());
      return ok;
    } catch (e) { console.warn('MaaEnd 四星、前瞻武器補回去失敗：', e); return false; }
  }

  // 執行後監看 MaaEnd 的執行紀錄，跑完（或停掉）時回報結果
  let watchedSince = 0;
  let leftoverSince = 0; // 本次工作階段由 ModHub 啟動且已跑完但視窗仍開著的那一次；關掉後即清零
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
  let restorePolling = false;
  const stopRestore = () => { clearInterval(restoreTimer); restoreTimer = null; };
  function watchRestore() {
    if (restoreTimer || !paused()) return;
    restoreTimer = setInterval(async () => {
      if (!paused()) { stopRestore(); return; }
      if (restorePolling || busy || importing || retry.active() || watcher.active()) return;
      restorePolling = true;
      try {
        const set = await auto.runningSet();
        if (set && !set.has(me.EXE.toLowerCase()) && !busy && !importing && !retry.active() && !watcher.active()) {
          restoreTasks();
          if (!paused()) stopRestore();
        }
      } finally { restorePolling = false; }
    }, 15000);
    restoreTimer.unref?.();
  }
  /** 做完的先取消勾選；紀錄和現在的清單對不起來就不動，也不重跑（不能亂關使用者的任務） */
  function pauseDone(summary) {
    const { found, cfg, instance } = info();
    const id = cfg.instances.find((i) => i.name === instance)?.id;
    if (!found || !id) throw new Error('找不到 MaaEnd 的實例');
    const list = meTasks.readDetail(found, id).tasks.filter((t) => t.enabled);
    const runs = meTasks.matchRuns(found, list, summary.tasks);
    if (!runs) throw new Error('任務清單和這次的紀錄對不起來，請按一次執行');
    // 活躍度沒滿：補跑完要再領一次獎勵，所以領獎勵的不取消勾選
    const again = (t) => summary.lowActivity && daily.REWARD_TASK.test(daily.cleanName(t.label));
    const done = list.filter((t) => runs.get(t.id)?.status === 'ok' && !/^CloseGame/i.test(t.name) && !again(t)).map((t) => t.id);
    // 「等到指定時間」時間已過會等到明天：重跑時連同「等待」都先取消勾選。關機、通知照舊留著
    done.push(...list.filter((t) => /^__MXU_(?:WAITUNTIL|SLEEP)_/.test(t.name)).map((t) => t.id));
    if (!done.length) return;
    meTasks.pauseTasks(found, id, done, (tasks) => ctx.saveSettings({ mePaused: { instanceId: id, tasks } }));
    watchRestore();
  }
  /** 只跑沒完成的；沒啟動成功就馬上勾回來 */
  async function runUnfinished(summary, reason, opts, { holdBusy = false } = {}) {
    if (!(await meClosed())) throw new Error('MaaEnd 還開著，或查不到它是不是開著；請先關閉 MaaEnd 再重跑');
    restoreTasks();
    // 整輪都失敗、或任務開始前就失敗：沒有做完的可以略過，照原本的勾選全部再跑
    if (summary.cause?.id !== 'covered' && summary.tasks?.[0]?.id !== 'start') pauseDone(summary);
    // 等遊戲的這幾分鐘裡，使用者可能自己打開了 MaaEnd
    try { return await run(reason, opts, true, { holdBusy }); } catch (e) { await restoreSafely(); throw e; }
  }

  /** 重跑過的，和之前那幾次的結果合起來看 */
  function view(summary, since) {
    const r = retry.saved();
    // 使用者後來自己開 MaaEnd 跑的（隔天、或隔很久）不是那次重跑：混在一起的話，之前成功的會蓋掉這次的失敗
    const later = summary && r.at && (summary.startedAt - r.at > daily.MAX_MS || gameDay(summary.startedAt) !== gameDay(r.at));
    if (later) return summary;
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
  const toolUpdated = (s) => s.cause?.id === 'toolUpdated' && me.options(ctx.getSettings()).meZhtw && (keeper.late(s) || ocrfix.status(root()).pending > 0);
  // 每一項都失敗：多半是遊戲剛更新、斷線，停在要重新登入的畫面，重開遊戲再跑一次通常就好。
  // 拖很久才全部失敗的是卡在 MaaEnd 不認得的畫面，再跑也一樣，只會多占一兩個小時
  const wholeRound = (s) => s.cause?.id === 'covered' && Date.now() - s.startedAt < WHOLE_ROUND_MS;
  const retry = dailyRetry.createRetry({
    id: 'me',
    ctx,
    watching: () => watcher.active(),
    // 新版要是已經把那些寫法都補齊了，或開跑前就補好了，重跑也不會不一樣
    why: (s) => (!s?.finished ? '' : toolUpdated(s) ? 'MaaEnd 剛更新' : wholeRound(s) ? '每一項都失敗' : ''),
    guard: () => {
      if (powerAfter()) return '跑完會關機或睡眠';
      if (!me.options(ctx.getSettings()).meQuit) return '沒有勾「跑完關閉 MaaEnd」';
      return ctx.chainStopping?.() ? '你按了「跑完這個就停」' : '';
    },
    prepare: async (summary) => {
      unfinished = summary;
      await dailyRetry.waitToolExit((n) => n === me.EXE.toLowerCase(), 'MaaEnd', ctx.retryDeps);
      if (summary.cause?.id === 'covered') await dailyRetry.closeGame(me.GAME_EXE, ctx.retryDeps);
    },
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
    onEnd: (summary, reason) => {
      if (reason === 'complete' && watchedSince > 0) leftoverSince = watchedSince;
      retry.end(summary, reason).catch((e) => console.warn('回報 MaaEnd 結果失敗：', e));
    },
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
    return { ...o, found, exe: found ? me.exePath(found) : '', pages: me.PAGES, configuredButMissing: Boolean(o.meRoot && !found), ...cfg, instance, pendingUpdate: found ? me.pendingUpdate(found) : '', bypassState, zhtw: zhtwState(found, o), launch: launchInfo(found, cfg, instance), lastResult: lastResult(found, o), catchUp: Boolean(ctx.getSettings().dailyCatchUp), openAtLogin: Boolean(ctx.getSettings().openAtLogin), nextRun: od.nextRun(new Date(), schedule(o), od.windowFor(ctx.getSettings())), takeover: ctx.takeover?.('me') || null, powerNote: ctx.powerNote?.('me') || null };
  }

  /** 繁體中文支援：installed = 規則都補好了；MaaEnd 剛更新時是 false，下次執行會自動補 */
  function zhtwState(dir, o) {
    if (!dir || !o.meZhtw) return { enabled: Boolean(o.meZhtw), installed: false };
    try { const s = ocrfix.status(dir); return { enabled: true, installed: s.found && s.pending === 0 }; } catch (e) { console.warn('MaaEnd 讀取繁中支援狀態失敗：', e); return { enabled: true, installed: false }; }
  }

  /** 上次重跑取消的勾選還沒還原的話，啟動 MaaEnd 前先還原 */
  async function restorePaused() {
    if (!paused()) return;
    if (!(await meClosed())) throw new Error('查不到 MaaEnd 是不是開著，上次重跑時取消的勾選還沒還原；請再按一次');
    restoreTasks();
  }

  /** 啟動 MaaEnd 前要補的東西 */
  function prepareTool(found, o) {
    // 繞過「隱藏 UID MOD」檢查：MaaEnd 更新資源會蓋掉，每次執行前重新套用；同時修正會遮擋選單標題的 $uid_extended_hider
    if (o.meBypassModCheck) {
      bypass.apply(found, true);
      try { bypass.fixHudTitleMask(ctx.modsDir?.()); } catch (e) { console.warn('MaaEnd 修正 HUD 標題遮罩失敗：', e); }
    }
    // MaaEnd 原生支援繁中遊戲畫面（比對文字裡繁簡都有），舊版 ModHub 的 OCR 字典繁轉簡反而會讓它比對不到，有備份就還原
    restoreZhtw(found);
    // 補上繁中 OCR 常見的誤讀寫法（例如「行動手册」），MaaEnd 更新資源會蓋掉，每次執行前重新套用；失敗不影響執行
    if (o.meZhtw) try { ocrfix.apply(found); } catch (e) { console.warn('MaaEnd OCR 補丁套用失敗：', e); }
    keepExtra(found);
  }

  // ---- 匯入藍圖：在 MaaEnd 裡放一個暫時的實例只跑 ImportBluePrints，跑完拿掉。不算每日（不動 meLastRunAt 等） ----
  let importing = false;
  let importCount = 0;
  let importLast = null; // { state: 'done' | 'failed' | 'stopped', count }
  const IMPORTING = 'MaaEnd 正在匯入藍圖：等它跑完再執行';
  /** 上次沒拿掉的暫時實例（ModHub 中途關掉、MaaEnd 關得太慢）：確定 MaaEnd 沒開著才拿 */
  async function dropImport() {
    const dir = root();
    if (importing || !dir || !bpImport.hasInstance(dir)) return;
    if (!(await meClosed()) || importing) return;
    try { bpImport.removeInstance(dir); } catch (e) { console.warn('移除匯入藍圖的暫時實例失敗：', e); }
  }
  const importWatcher = daily.createWatcher({
    read: (since) => daily.summarizeMe(root(), { since, imports: true }),
    check: daily.processCheck((n) => n === me.EXE.toLowerCase(), auto.runningSet),
    isComplete: daily.meComplete,
    onEnd: (summary) => { finishImport(summary).catch((e) => console.warn('回報匯入藍圖結果失敗：', e)); },
  });
  async function finishImport(summary) {
    try {
      // MaaEnd 關閉時會用記憶體裡的設定蓋回去：等它真的關了才拿掉，關不掉就下次再清
      if (await dailyRetry.waitToolGone((n) => n === me.EXE.toLowerCase(), ctx.retryDeps)) bpImport.removeInstance(root());
    } catch (e) { console.warn('移除匯入藍圖的暫時實例失敗：', e); }
    importing = false;
    const ran = summary && !summary.none && summary.finished && summary.tasks.length > 0;
    const state = summary?.fail ? 'failed' : ran && summary.ok === summary.tasks.length ? 'done' : 'stopped';
    importLast = { state, count: importCount };
    ctx.emit('me:import', importLast);
    // 匯入時不能動滑鼠，跑完也要說一聲
    if (state === 'done') ctx.notify?.({ title: '終末地 MaaEnd：藍圖匯入跑完了', body: '可以動滑鼠了，請到遊戲的共享藍圖確認', gameId: 'EFMI' });
    else ctx.notify?.({ title: '終末地 MaaEnd：藍圖匯入沒有完成', body: 'MaaEnd 沒有跑完匯入，請到遊戲的共享藍圖確認，或打開 MaaEnd 看紀錄', level: 'error', gameId: 'EFMI' });
  }

  async function importBlueprints(e, text) {
    await auto.assertFree(ctx, 'me');
    if (importing) throw new Error(IMPORTING);
    if (busy || retry.active() || watcher.active()) throw new Error('MaaEnd 還在執行或準備中');
    importing = true; // 之後都是非同步的：先佔住，連按兩次或定時剛好到了才擋得住
    let started = false;
    try {
      const { o, found, cfg, instance } = info();
      if (!found) throw new Error('找不到 MaaEnd（MaaEnd.exe）。請到「終末地 → 自動每日」指定資料夾，或先下載。');
      if (cfg.error) throw new Error(cfg.error);
      me.checkInstance(instance);
      const launch = launchInfo(found, cfg, instance);
      const codes = bpImport.checkCodes(bpImport.parseCodes(text), launch.guess || launch.region);
      const ready = async () => {
        if (!(await processRunning(me.GAME_EXE))) throw new Error('請先開啟終末地並進入遊戲（站在能開工業模式的地方），再按匯入');
        if (!(await meClosed())) throw new Error('MaaEnd 已經開著，或查不到它是不是開著；請先關閉 MaaEnd 再匯入');
      };
      await ready();
      if (!(await askUpdate(e))) return { cancelled: true };
      await ready(); // 詢問視窗可能放了很久
      leftoverSince = 0; // 確定要匯入了才算：被擋下來時，跑完留著的視窗還是「跑完了」
      await restorePaused();
      prepareTool(found, o);
      bpImport.addInstance(found, cfg.instances.find((i) => i.name === instance).id, codes);
      const since = Date.now();
      try {
        await ctx.runAsAdmin(me.exePath(found), me.launchArgs(bpImport.IMPORT_NAME, { meQuit: true }), found);
      } catch (err) {
        try { bpImport.removeInstance(found); } catch (e2) { console.warn('移除匯入藍圖的暫時實例失敗：', e2); }
        throw err;
      }
      started = true;
      importCount = codes.length;
      importLast = null;
      importWatcher.start(since);
      return { count: codes.length };
    } finally {
      if (!started) importing = false;
    }
  }

  function importState() {
    const { found, cfg, instance } = info();
    const launch = found ? launchInfo(found, cfg, instance) : null;
    const reason = !found ? '找不到 MaaEnd：請先到「終末地 → 自動每日」下載或指定資料夾'
      : cfg.error || (!instance ? '還沒有 MaaEnd 實例：請先打開 MaaEnd 建立並設定任務' : '');
    return { running: importing, region: launch ? bpImport.serverOf(launch.guess || launch.region) : '', ready: !reason, reason, last: importLast };
  }

  // 沒勾「跑完關閉 MaaEnd」時視窗會一直開著：僅限本次工作階段由 ModHub 啟動且跑完的殘留視窗，才不讓其他定時排隊空等
  const finishedLast = () => {
    // 正在匯入藍圖（或 ModHub 重開前開始的匯入還沒收掉）：開著的 MaaEnd 不是跑完的每日，不能關它、也不能插隊
    if (importing || bpImport.hasInstance(root())) return false;
    const since = Number(me.options(ctx.getSettings()).meLastRunAt) || 0;
    return leftoverSince > 0 && leftoverSince === since && daily.meComplete(daily.summarizeMe(root(), { since }));
  };
  queue.setFinishedCheck('me', finishedLast);
  queue.setGoneHandler?.('me', () => { leftoverSince = 0; });

  /** 工作排程用的命令列（找不到 MaaEnd 或沒有實例時不建立） */
  function taskEntry() {
    const { o, found, instance } = info();
    if (!found || !instance) return null;
    return { name: TASK_NAME, label: `MaaEnd 自動執行「${instance}」`, exe: me.exePath(found), args: me.launchArgs(instance, o), dir: found };
  }

  let busy = false;
  /** @param isRetry 只重跑沒完成的那一次（清單已經先調好） */
  async function run(reason = 'manual', opts = {}, isRetry = false, { holdBusy = false } = {}) {
    const { o, found, cfg, instance } = info();
    if (!found) throw new Error('找不到 MaaEnd（MaaEnd.exe）。請到「終末地 → 自動每日」指定資料夾，或先下載。');
    if (cfg.error) throw new Error(cfg.error);
    const args = me.launchArgs(instance, o);
    if (!holdBusy && busy) throw new Error('MaaEnd 正在準備中');
    if (retry.active() && !isRetry) throw new Error('MaaEnd 正在自動重跑');
    if (importing) throw new Error(IMPORTING);
    if (!holdBusy) busy = true;
    let since = 0;
    try {
      // MaaEnd 只允許開一個：已經開著時再啟動只會把舊視窗叫到前面，不會自動執行
      if (await processRunning(me.EXE)) {
        // 沒勾「跑完關閉」時，上次跑完的視窗會留著：定時與依序執行先正常關掉它（不強制），關不掉才放棄
        const left = dailyRetry.AUTO.has(reason) && finishedLast();
        try { if (left) await dailyRetry.closeGame(me.EXE, ctx.retryDeps); } catch { /* 下面會說 */ }
        if (!left || await processRunning(me.EXE)) throw new Error('MaaEnd 已經開著：請先關閉 MaaEnd，或直接在 MaaEnd 裡按「開始」');
      }
      leftoverSince = 0;
      if (!isRetry) await restorePaused();
      await dropImport();
      const startVersion = me.version(found);
      const before = { meLastRunAt: o.meLastRunAt, meRunVersion: ctx.getSettings().meRunVersion || '' };
      prepareTool(found, o);
      // 交給 MaaEnd 開遊戲：打開實例的「啟動遊戲」前置任務並設定伺服器（這兩項在 ModHub 的任務清單裡不顯示）
      if (o.meLaunchVia === 'maaend') {
        const id = cfg.instances.find((i) => i.name === instance)?.id;
        if (id) meTasks.ensureLaunchPretask(found, id, launchInfo(found, cfg, instance).region);
      }
      if (importing) throw new Error(IMPORTING); // 上面等的時候剛好開始匯入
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
      if (!holdBusy) busy = false;
      ctx.emit('me:stage', null);
    }
    ctx.saveSettings({ meLastRunDate: od.dateKey(new Date()) });
    ctx.emit('me:started', { reason, instance });
    watchedSince = since;
    retry.begin(reason, opts, isRetry);
    watcher.start(since);
    return { args, instance };
  }

  /** 跑完留著的視窗關了沒；查不到程序清單時不算關了 */
  async function checkLeftover() {
    if (!leftoverSince) return;
    const set = await auto.runningSet();
    if (set && !set.has(me.EXE.toLowerCase())) leftoverSince = 0;
  }
  ipcMain.handle('me:status', async () => {
    await me.warm(root());
    const r = await auto.withRunning(status(), me.EXE.toLowerCase());
    // 看一次分頁就清掉的話，依序執行會把跑完留著的視窗當成還在忙：真的關了才清
    await checkLeftover();
    return r;
  });
  ipcMain.handle('me:setBypassModCheck', (_e, on) => {
    const dir = root();
    // MaaEnd 的檢查格式變了時沒有東西可還原：關掉設定就好，不要報錯讓勾勾看起來還開著。
    // 其他失敗（檔案被占用…）先改檔案再存設定，兩邊才不會不一致
    if (dir && (on || bypass.status(dir) !== 'unknown')) bypass.apply(dir, Boolean(on));
    ctx.saveSettings({ meBypassModCheck: Boolean(on) });
    if (on) { try { bypass.fixHudTitleMask(ctx.modsDir?.()); } catch (e) { console.warn('MaaEnd 修正 HUD 標題遮罩失敗：', e); } }
    return status();
  });
  ipcMain.handle('me:setZhtw', (_e, on) => {
    const dir = root();
    if (dir) { // 先改檔案，沒改完就不存設定
      if (on) ocrfix.apply(dir); else ocrfix.remove(dir);
      if (on ? ocrfix.status(dir).pending : ocrfix.leftover(dir)) throw new Error('有些 MaaEnd 檔案正在使用或是唯讀，沒有改完；請關掉 MaaEnd 再試一次');
    }
    ctx.saveSettings({ meZhtw: Boolean(on) });
    return status();
  });
  /** 手動執行前：有下載好還沒裝的更新就先問（更新會蓋掉繁中補丁，那一次容易失敗）。回傳 false = 這次不跑 */
  async function askUpdate(e) {
    const dir = root();
    const v = dir ? me.pendingUpdate(dir) : '';
    if (!v || !me.options(ctx.getSettings()).meZhtw || (await processRunning(me.EXE))) return true;
    const win = e?.sender ? ctx.BrowserWindow.fromWebContents(e.sender) : null;
    const opts = {
      type: 'question',
      title: 'MaaEnd 有更新還沒安裝',
      message: `MaaEnd v${v} 已經下載好，下次打開就會安裝`,
      detail: '現在直接執行的話，更新會蓋掉 ModHub 補的繁體中文辨識，這一次可能有好幾項失敗。\n建議先打開 MaaEnd 讓它裝完，關掉之後再執行。',
      buttons: ['打開 MaaEnd 更新', '照樣執行', '取消'],
      defaultId: 0,
      cancelId: 2,
      noLink: true,
    };
    const r = await (win ? ctx.dialog.showMessageBox(win, opts) : ctx.dialog.showMessageBox(opts));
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
      await auto.assertFree(ctx, 'me');
      if (importing) throw new Error(IMPORTING);
      if (busy || retry.active() || watcher.active()) throw new Error('MaaEnd 還在執行或準備中');
      busy = true;
      try {
        if (await processRunning(me.EXE)) throw new Error('MaaEnd 還開著：請先關閉 MaaEnd 再重跑');
        const since = Number(me.options(ctx.getSettings()).meLastRunAt) || 0;
        const last = lastResult(root(), me.options(ctx.getSettings()));
        if (!since || !last?.tasks?.some((t) => t.status !== 'ok')) throw new Error('上次沒有需要重跑的項目');
        if (!(await askUpdate(e))) return { cancelled: true };
        const r = await runUnfinished(last, 'manual', {}, { holdBusy: true });
        retry.link(since);
        return r;
      } finally {
        busy = false;
      }
    } catch (err) { ctx.emit('me:error', { message: err.message, reason: 'manual' }); throw err; }
  });
  ipcMain.handle('me:importBlueprints', importBlueprints);
  ipcMain.handle('me:importState', () => importState());
  // 失敗當下的畫面：只在這台電腦上打開，不會進診斷匯出
  ipcMain.handle('me:failShot', async (_e, from, at) => {
    const file = evidence.meShot(need(), Number(from), Number(at));
    if (!file) return { found: false };
    const err = await ctx.shell.openPath(file);
    if (err) throw new Error(`打不開圖片：${err}`);
    return { found: true };
  });
  ipcMain.handle('me:run', async (e) => {
    try {
      await auto.assertFree(ctx, 'me');
      if (busy) throw new Error('MaaEnd 正在啟動中');
      if (!(await askUpdate(e))) return { cancelled: true };
      await auto.assertFree(ctx, 'me');
      return await run('manual');
    } catch (err) { ctx.emit('me:error', { message: err.message, reason: 'manual' }); ctx.notify?.({ title: '終末地 MaaEnd：沒有啟動', body: err.message, level: 'error', gameId: 'EFMI' }); throw err; }
  });
  // ---- 任務清單與任務選項（讀寫 MaaEnd 的 config\mxu-MaaEnd.json） ----
  const need = () => {
    const dir = root();
    if (!dir) throw new Error('找不到 MaaEnd');
    return dir;
  };
  const LOCKED = 'MaaEnd 正在執行：它關閉時會用記憶體裡的設定蓋掉這裡的修改，請先關閉 MaaEnd 再調整';
  let writeChain = Promise.resolve();
  function write(fn) {
    const task = writeChain.then(async () => {
      const dir = need();
      if (busy || importing || retry.active()) throw new Error('MaaEnd 正在準備或執行中，請稍後再調整設定');
      await auto.assertNotRunning(me.EXE, LOCKED, ' MaaEnd ');
      if (!watcher.active()) await restoreSafely();
      if (busy || importing || retry.active()) throw new Error('MaaEnd 正在準備或執行中，請稍後再調整設定');
      return { ...fn(dir), running: false };
    });
    writeChain = task.catch(() => {});
    return task;
  }
  // 養成計算連動（farm-main.cjs）：同一個實例、同一把鎖
  const farm = {
    context: () => {
      const { found, cfg, instance } = info();
      return { found, instance, id: cfg.instances.find((i) => i.name === instance)?.id || '' };
    },
    assertClosed: () => auto.assertNotRunning(me.EXE, LOCKED, ' MaaEnd '),
  };
  ipcMain.handle('me:tasks', async (_e, instanceId) => meTasks.readDetail(need(), instanceId));
  // 查程序清單要 0.4 秒左右：和任務清單分開問，清單先出來（寫入時會再擋一次）
  ipcMain.handle('me:running', async () => {
    const on = await processRunning(me.EXE);
    if (!on) await checkLeftover();
    return on;
  });
  ipcMain.handle('me:setTasks', (_e, instanceId, list) => write((dir) => meTasks.setTasks(dir, instanceId, Array.isArray(list) ? list.slice(0, 300) : [])));
  // 活躍度不滿的提醒旁邊：把領獎勵移到用理智的任務後面
  ipcMain.handle('me:rewardLast', async () => {
    const r = await write((dir) => {
      const { cfg, instance } = info();
      const id = cfg.instances.find((i) => i.name === instance)?.id;
      const next = daily.rewardAfterStamina(meTasks.readDetail(dir, id).tasks);
      if (!next) throw new Error('順序已經排好了，下次執行就會照新的順序');
      return meTasks.setTasks(dir, id, next.map((t) => ({ id: t.id, enabled: t.enabled })));
    });
    ctx.emit('daily:changed');
    return r;
  });
  ipcMain.handle('me:setOption', (_e, instanceId, taskId, key, value) => write((dir) => meTasks.setOption(dir, instanceId, taskId, String(key), value)));
  ipcMain.handle('me:addTask', (_e, instanceId, name) => write((dir) => meTasks.addTask(dir, instanceId, String(name))));
  ipcMain.handle('me:removeTask', (_e, instanceId, taskId) => write((dir) => meTasks.removeTask(dir, instanceId, taskId)));

  // ---- 武器基質詞條 ----
  /** 目前實例的 id；沒裝 MaaEnd 或沒有實例回傳 null */
  function current() {
    const { found, cfg, instance } = info();
    const id = cfg.instances.find((i) => i.name === instance)?.id;
    return found && id ? { found, id, instance } : null;
  }
  const pickExtras = (choices, ids) => Object.fromEntries(ids.map((id) => [id, choices.four[id] || choices.early[id]]).filter(([, w]) => w));
  function essenceState(dir, id) {
    const choices = extraChoices(dir);
    const [four, early] = [Object.keys(choices.four), Object.keys(choices.early)];
    const s = meEssence.readEssence(dir, id, Object.keys(extras()));
    return { ...s, available: s.supported ? [...new Set([...s.available, ...four, ...early, ...s.selected])] : s.available, extra: { four, early }, places: places() };
  }
  /**
   * 看基質目標時順便整理（MaaEnd 沒開著才做）：前瞻武器的資料有更正就換新的；
   * MaaEnd 更新後自己收錄了的改用它清單裡的，任務有沒有勾照原本的
   */
  function tidyExtras(c) {
    const had = extras();
    const ids = Object.keys(had);
    if (!ids.length) return;
    try {
      const listed = meEssence.listed(c.found);
      const now = ids.filter((x) => listed.includes(x));
      const next = { ...Object.fromEntries(ids.filter((x) => !now.includes(x)).map((x) => [x, had[x]])), ...pickExtras(extraChoices(c.found), ids) };
      for (const i of now.length ? meTasks.readConfig(c.found).instances : []) {
        if (i?.id && meEssence.readEssence(c.found, i.id, ids).mode === 'Target') meEssence.changeEssence(c.found, i.id, { add: now }, { had: ids, extra: Object.keys(next), enable: false });
      }
      saveExtras(next);
    } catch (e) { console.warn('MaaEnd 整理四星、前瞻武器目標失敗：', e); }
  }
  const writeEssence = (fn) => write((dir) => {
    const c = current();
    if (!c) throw new Error('找不到 MaaEnd 的實例');
    return { found: true, instance: c.instance, ...fn(dir, c.id) };
  });
  ipcMain.handle('essence:get', () => essence.load({ root: root(), userDataDir: ctx.userDataDir() }));
  ipcMain.handle('me:essence', async () => {
    await me.warm(root());
    const c = current();
    if (!c) return { found: false, instance: '' };
    const running = await processRunning(me.EXE);
    if (!running) await checkLeftover();
    const using = running || busy || importing || retry.active(); // 準備中也不能改（write 會擋）
    if (!using) { tidyExtras(c); keepExtra(c.found); }
    return { found: true, instance: c.instance, running: using, ...essenceState(c.found, c.id) };
  });
  ipcMain.handle('me:changeEssence', (_e, change) => {
    const list = (v) => (Array.isArray(v) ? v.slice(0, 500).map(String) : []);
    return writeEssence((dir, id) => {
      const [add, remove] = [list(change?.add), list(change?.remove)];
      const choices = extraChoices(dir);
      const isExtra = (x) => Boolean(choices.four[x] || choices.early[x]);
      const saved = extras();
      const before = meEssence.snapshot(dir, id);
      const had = meEssence.anyTargeting(dir) ? saved : {}; // 都改成別的刷法了：以前選的不算
      const next = { ...had, ...pickExtras(choices, add) };
      for (const x of remove) delete next[x];
      putExtras(dir, next, true); // 先讓 MaaEnd 認得，才設成目標；沒設成就改回來
      try {
        meEssence.changeEssence(dir, id, { add: add.filter((x) => !isExtra(x)), remove }, { had: Object.keys(had), extra: Object.keys(next) });
      } catch (e) { putExtras(dir, saved); throw e; }
      saveExtras(next);
      essenceUndo = { id, before, extras: saved, after: JSON.stringify(meEssence.snapshot(dir, id)), ids: add.join() };
      return essenceState(dir, id);
    });
  });
  // 「帶到自動每日」的復原：只拿掉武器的話，原本是隨機刷或選地點刷的會變成沒有目標又沒勾選，基質就不刷了
  let essenceUndo = null;
  ipcMain.handle('me:undoEssence', (_e, ids) => writeEssence((dir, id) => {
    const u = essenceUndo;
    const mine = u && u.id === id && u.ids === (Array.isArray(ids) ? ids : []).map(String).join();
    // 之後又改過：不能整個蓋回去
    if (!mine || JSON.stringify(meEssence.snapshot(dir, id)) !== u.after) return { undone: false };
    meEssence.restore(dir, id, u.before);
    putExtras(dir, u.extras);
    saveExtras(u.extras);
    essenceUndo = null;
    return { undone: true, ...essenceState(dir, id) };
  }));
  /** 自選刷取地點（level_id）；空的就是讓 MaaEnd 自己選 */
  ipcMain.handle('me:essencePlaces', (_e, ids) => writeEssence((dir, id) => {
    const want = (Array.isArray(ids) ? ids : []).slice(0, 100).map(String);
    extra.applyPlaces(dir, want, { strict: true });
    ctx.saveSettings({ meEssencePlaces: want });
    return essenceState(dir, id);
  }));
  ipcMain.handle('me:essenceEnabled', (_e, on) => writeEssence((dir, id) => { meEssence.setEssenceEnabled(dir, id, Boolean(on), Object.keys(extras())); return essenceState(dir, id); }));
  ipcMain.handle('me:essencePrioritize', () => writeEssence((dir, id) => { meEssence.prioritizeEssence(dir, id, Object.keys(extras())); return essenceState(dir, id); }));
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
  const scheduler = auto.startSchedule({ ctx, id: 'me', options: me.options, run: () => run('schedule'), ownActive: () => (importing ? 'other' : busy || retry.active() ? 'preparing' : watcher.active() ? 'watching' : '') });

  watchRestore(); // 上次重跑途中 ModHub 被關掉
  keeper.start();
  const leftover = setTimeout(() => { dropImport().catch((e) => console.warn('清除匯入藍圖的暫時實例失敗：', e)); }, 5000);
  leftover.unref?.();
  const stop = () => { clearTimeout(leftover); importWatcher.stop(); scheduler.stop?.(); watcher.stop(); stopRestore(); keeper.stop(); };
  /**
   * 要執行的實例裡啟用中的「電腦操作」任務會不會讓電腦不能接著用：'shutdown' | 'restart' | 'hibernate' | 'sleep' | ''
   * 關螢幕、靜音不影響後面的工具；沒存選項或選項不認得時 MaaEnd 會用預設的關機
   */
  function powerAfter() {
    try {
      const { found, instance } = info();
      if (!found || !instance) return '';
      const cfg = JSON.parse(fs.readFileSync(me.configFile(found), 'utf8').replace(/^\uFEFF/, ''));
      const inst = Array.isArray(cfg?.instances) ? cfg.instances.find((i) => String(i?.name) === instance) : null;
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
    } catch { return ''; }
  }

  // 一鍵依序執行用（daily-chain.cjs）
  const chain = {
    id: 'me',
    label: 'MaaEnd',
    gameId: 'EFMI',
    ready: () => Boolean(taskEntry()),
    preparing: () => busy || importing || retry.active(),
    run,
    powerAfter,
    result: () => lastResult(root(), me.options(ctx.getSettings())),
    // 使用者可能只在 MaaEnd 裡跑了一兩項：現在勾選的每一項都成功才算今天做完
    covers: (r) => {
      const { found, cfg, instance } = info();
      const done = (r?.tasks || []).filter((t) => t.status === 'ok').map((t) => t.name);
      const list = meTasks.readDetail(found, cfg.instances.find((i) => i.name === instance)?.id).tasks.filter((t) => t.enabled && !/^CloseGame/i.test(t.name) && !meTasks.isBuiltin(t.name));
      return list.length > 0 && list.every((t) => { const i = done.findIndex((n) => meTasks.sameTask(t, n)); if (i < 0) return false; done.splice(i, 1); return true; });
    },
  };
  return { status, run, taskEntry, stop, chain, farm, lastResult: () => lastResult(root(), me.options(ctx.getSettings())) };
}

module.exports = { register, TASK_NAME, schedule };

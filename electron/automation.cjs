// 三套自動每日（絕區零 OneDragon、終末地 MaaEnd、星鐵 三月七小助手）共用的主程序工具：
// 程序 / 視窗偵測、透過 XXMI 開遊戲並等畫面出來、從 GitHub 下載官方壓縮檔、定時排程的欄位對應。
// 原本散在 onedragon-main.cjs，m7a-main / maaend-main 各抄一份下載與開遊戲流程。
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { spawn, execFile } = require('node:child_process');
const { parseTasklist } = require('./overlay.cjs');
const net = require('./net.cjs');
const queue = require('./daily-queue.cjs');
const od = require('./onedragon.cjs'); // dueNow / nextRun / scheduleKey / dateKey
const chain = require('./daily-chain.cjs'); // 依序定時接手哪幾套

const GAME_SETTLE_MS = 20000;
const GAME_WAIT_MS = 240000;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const inFuture = (t) => t > Date.now() + 60000;

/** 每 intervalMs 檢查一次，timeoutMs 內成立就回傳 true */
async function waitFor(check, timeoutMs, intervalMs) {
  const end = Date.now() + timeoutMs;
  while (Date.now() < end) {
    if (await check()) return true;
    await sleep(intervalMs);
  }
  return false;
}

/** 執行中的程序名稱（小寫 Set）；查不到回傳 null */
function runningSet(execFileImpl = execFile) {
  return new Promise((resolve) => {
    execFileImpl('tasklist', ['/fo', 'csv', '/nh'], { windowsHide: true, timeout: 5000 }, (err, out) => resolve(err ? null : parseTasklist(out)));
  });
}

/** 某個程序是否在執行（tasklist）；match 可以是程序名稱或 (小寫名稱) => boolean */
async function processRunning(match, execFileImpl) {
  const set = await runningSet(execFileImpl);
  if (!set) return false;
  if (typeof match === 'function') return [...set].some(match);
  return set.has(String(match).toLowerCase());
}

/**
 * 改工具的設定前：確定它沒開著。查不到程序清單（電腦很忙時 tasklist 會逾時）也不能寫：
 * 工具其實開著的話，關閉時會用記憶體裡的舊設定蓋掉，看起來像存好了卻不見
 */
async function assertNotRunning(match, lockedMsg, label) {
  const set = (await runningSet()) || (await runningSet());
  if (!set) throw new Error(`電腦忙碌中，查不到${label}是不是開著，沒有修改；請再試一次`);
  if (typeof match === 'function' ? [...set].some(match) : set.has(String(match).toLowerCase())) throw new Error(lockedMsg);
}

/** tasklist /v 的 CSV 一行 → 欄位 */
function csvFields(line) {
  return [...String(line).matchAll(/"((?:[^"]|"")*)"/g)].map((m) => m[1].replace(/""/g, '"'));
}

/**
 * 遊戲視窗是否已經出現：用 tasklist 的視窗標題篩選（和 OneDragon / MaaEnd 一樣看標題；系統管理員權限的程序也查得到、不受系統語言影響）
 * titles：可能的視窗標題，結尾可用 * 萬用字元
 */
async function gameWindowShown(exe, titles) {
  for (const title of titles) {
    const found = await new Promise((resolve) => {
      execFile('tasklist', ['/fo', 'csv', '/nh', '/fi', `IMAGENAME eq ${exe}`, '/fi', `WINDOWTITLE eq ${title}`], { windowsHide: true, timeout: 8000 }, (err, out) => {
        if (err) return resolve(false);
        resolve(String(out).split(/\r?\n/).some((line) => (csvFields(line)[0] || '').toLowerCase() === exe.toLowerCase()));
      });
    });
    if (found) return true;
  }
  return false;
}

function sha256File(file) {
  return new Promise((resolve, reject) => {
    const h = crypto.createHash('sha256');
    fs.createReadStream(file).on('data', (d) => h.update(d)).on('end', () => resolve(h.digest('hex'))).on('error', reject);
  });
}

/** 透過 Windows Shell 啟動（和雙擊一樣，需要系統管理員權限時會跳 UAC） */
function shellStart(exe, args, spawnImpl = spawn, toolName = 'OneDragon') {
  if (/["%^&|<>]/.test(exe) || args.some((a) => /["%^&|<>]/.test(a))) throw new Error(`路徑含有不支援的字元：${exe}`);
  const cmd = `start "" /D "${path.win32.dirname(exe)}" "${exe}" ${args.join(' ')}`;
  return new Promise((resolve, reject) => {
    const child = spawnImpl(process.env.ComSpec || 'cmd.exe', ['/d', '/s', '/c', `"${cmd}"`], { windowsVerbatimArguments: true, windowsHide: true, stdio: 'ignore' });
    child.on('error', (e) => reject(new Error(`無法啟動 ${toolName}：${e.message}`)));
    child.on('exit', (code) => (code === 0 ? resolve() : reject(new Error(`${toolName} 沒有啟動（可能是在系統管理員權限詢問視窗按了「否」）`))));
  });
}

/**
 * 先由 ModHub 透過 XXMI 開遊戲（和「▶ 啟動」相同，Epic 版需要這樣才有啟動參數），
 * 等遊戲「視窗」出現（不只是程序）再交給自動化工具：太早交棒時工具看不到視窗，會自己再開一個沒載入 MOD 的遊戲。
 * 遊戲已經開著就直接回傳。
 * @param p { ctx, prefix: 'od' | 'me' | 'm7a', gameExe, titles, gameName, toolName, deps? }
 */
async function launchGameAndWait({ ctx, prefix, gameExe, titles, gameName, toolName, deps = {} }) {
  const d = { processRunning, gameWindowShown, waitFor, sleep, waitMs: GAME_WAIT_MS, settleMs: GAME_SETTLE_MS, ...deps };
  if (await d.processRunning(gameExe)) return false;
  ctx.emit(`${prefix}:stage`, { stage: 'launching' });
  await ctx.launchGame();
  ctx.emit(`${prefix}:stage`, { stage: 'waiting' });
  const ok = await d.waitFor(() => d.gameWindowShown(gameExe, titles), d.waitMs, 3000);
  if (!ok) {
    // 分清楚是遊戲根本沒開起來，還是開了但沒有視窗，使用者才知道要去看哪裡
    const why = (await d.processRunning(gameExe))
      ? '遊戲程序在執行但沒有視窗，可能正在更新、跳出錯誤訊息或防作弊卡住，請看一下電腦畫面'
      : '遊戲沒有開起來：XXMI 沒開成功、跳出的詢問被取消或沒人按，或遊戲自己關掉了';
    throw new Error(`${Math.round(d.waitMs / 60000)} 分鐘內沒看到${gameName}的遊戲視窗（${why}），沒有啟動 ${toolName}`);
  }
  await d.sleep(d.settleMs); // 讓遊戲開始載入
  return true;
}

/**
 * 從 GitHub 最新版下載官方檔案到「下載」資料夾，先跳確認、下載後比對 SHA-256，由使用者自己解壓 / 安裝（ModHub 不執行）
 * @param p { ctx, sender, prefix, repo, pick(release) → { name, version, size, url, page, sha256 } | null,
 *            title, notFound, howTo（一行說明怎麼安裝）, license, sizeDigits? }
 */
async function downloadRelease({ ctx, sender, prefix, repo, pick, title, notFound, howTo, license, sizeDigits = 0, deps = {} }) {
  const d = { fetchJson: net.fetchJson, download: net.download, sha256File, ...deps };
  const rel = pick(await d.fetchJson(`https://api.github.com/repos/${repo}/releases/latest`, { headers: { Accept: 'application/vnd.github+json' } }));
  if (!rel) throw new Error(notFound);
  const dest = path.join(ctx.downloadsDir(), net.safeFileName(rel.name));
  const win = sender ? ctx.BrowserWindow.fromWebContents(sender) : null;
  const opts = {
    type: 'question',
    title,
    message: `下載 ${rel.name}（v${rel.version}，${(rel.size / 1048576).toFixed(sizeDigits)} MB）？`,
    detail: [
      `來源：${rel.page}`,
      `存到：${dest}`,
      rel.sha256 ? '下載後會比對 GitHub 提供的 SHA-256。' : '',
      '',
      howTo,
      license,
    ].join('\n'),
    buttons: ['下載', '取消'],
    defaultId: 0,
    cancelId: 1,
    noLink: true,
  };
  const r = await (win ? ctx.dialog.showMessageBox(win, opts) : ctx.dialog.showMessageBox(opts));
  if (r.response !== 0) return { cancelled: true };
  try {
    await d.download(rel.url, dest, { onProgress: (p) => ctx.emit(`${prefix}:progress`, p) });
  } finally {
    ctx.emit(`${prefix}:progress`, null);
  }
  if (rel.sha256 && (await d.sha256File(dest)) !== rel.sha256) {
    fs.rmSync(dest, { force: true });
    throw new Error('下載的檔案 SHA-256 與 GitHub 不符，已刪除');
  }
  ctx.shell.showItemInFolder(dest);
  return { path: dest, version: rel.version };
}

/**
 * ModHub 重開時工具還在跑：監看只在記憶體，不接回去的話跑完沒有任何通知，也能再按一次執行開出第二個
 * @param p { since（上次交棒時間）, reported（已經回報過結果的那次交棒時間）, maxMs, match(程序名稱), read(since) → 結果, watching() → boolean, start(since) }
 */
async function resumeWatch({ since, reported = 0, maxMs, match, read, watching, start, processRunningImpl = processRunning, now = Date.now }) {
  // 已經回報過的不接：之後使用者自己開著工具看設定，不能當成還在跑、又通知一次
  if (!(since > 0) || since <= reported || now() - since >= maxMs) return false;
  try {
    if (read(since)?.finished || !(await processRunningImpl(match)) || watching()) return false;
  } catch (e) {
    console.warn('接續監看自動每日失敗：', e);
    return false;
  }
  start(since);
  return true;
}

/** 手動執行前：別的自動每日工具在跑或正在準備就不開（總覽、各分頁、遊戲內面板都走這裡）；查不到程序清單時照常執行 */
async function assertFree(ctx, id) {
  if (ctx.chainBusy?.()) throw new Error('正在依序執行自動每日：等它跑完，或在總覽按「跑完這個就停」');
  const others = (await ctx.dailyOthers?.(id)) || [];
  if (others.length) throw new Error(`${others.join('、')}還在跑，同時執行會互搶滑鼠；等它跑完或關掉後再按`);
}

/** 上次結果停在「執行中」但不是 ModHub 在監看：工具真的開著就照樣算執行中，不要說成中斷、叫人重跑 */
async function withRunning(status, match, processRunningImpl = processRunning) {
  const r = status.lastResult;
  if (r && !r.watching && r.tasks?.some((t) => t.status === 'running')) {
    try { if (await processRunningImpl(match)) r.watching = true; } catch { /* 查不到就照原樣 */ }
  }
  return status;
}

/** 各工具自己的設定欄位（m7aScheduleTime、meScheduleTime…）→ onedragon.cjs dueNow / nextRun 用的 od* 欄位 */
function scheduleOf(o, prefix) {
  return { odScheduleEnabled: o[`${prefix}ScheduleEnabled`], odScheduleTime: o[`${prefix}ScheduleTime`], odLastScheduleKey: o[`${prefix}LastScheduleKey`] };
}

/**
 * 剛匯入設定：今天已經過了的定時當作跑過，不要匯入完就自己開遊戲（明天起照常）
 * @returns 要併進設定的欄位
 */
function skipToday(settings, now = new Date()) {
  const time = { od: od.options(settings).odScheduleTime, me: require('./maaend.cjs').options(settings).meScheduleTime, m7a: require('./m7a.cjs').options(settings).m7aScheduleTime, chain: chain.timeOf(settings) };
  return Object.fromEntries(Object.entries(time).map(([id, t]) => [`${id}LastScheduleKey`, settings[`${id}ScheduleEnabled`] && od.occurrence(now, t, od.CATCH_UP_MIN)?.key]).filter(([, key]) => key));
}

const SCHEDULE_NAME = { od: '絕區零一條龍', me: '終末地 MaaEnd', m7a: '三月七小助手', chain: '依序執行自動每日' };

/**
 * 定時：ModHub 開著時每 30 秒檢查一次；到時間（30 分鐘內，開了 dailyCatchUp 則當天都算）且這次還沒觸發過就啟動。
 * 定時有自己的紀錄（日期 + 時間），手動執行不影響；觸發時先記下，失敗也不重試（避免一直跳 UAC）。
 * 其他自動每日工具還在跑時先排隊（daily-queue.cjs）
 * 依序定時（id 'chain'）也用這套；它開著時，有參加的工具自己的定時暫停（設定不動）
 * @param p { ctx, id: 'od' | 'me' | 'm7a' | 'chain', options(settings) → o, run({ late }) → Promise, ownActive?（見 createScheduler）, createScheduler?, queueOpts?（多給 createScheduler 的選項） }
 */
function startSchedule({ ctx, id, options, run, ownActive, createScheduler = queue.createScheduler, queueOpts }) {
  const taken = () => chain.takes(ctx.getSettings(), id);
  const sched = () => scheduleOf(options(ctx.getSettings()), id);
  const pendingAt = () => Number(ctx.getSettings()[`${id}PendingAt`]) || 0;
  /** 排隊期間已經手動執行過：不用再跑一次 */
  const ranSince = (at) => {
    const t = Number(ctx.getSettings()[`${id}LastRunAt`]) || 0;
    return t > at && !inFuture(t); // 系統時間曾經調快時留下的紀錄不算，不然定時會每天無聲取消到那一天
  };
  const game = { od: 'ZZMI', me: 'EFMI', m7a: 'SRMI' }[id];
  const where = game ? { gameId: game } : {}; // 提示上的「看結果」要去哪一個遊戲；依序執行不只一個，沒有
  const fail = (message, reason) => {
    ctx.emit(`${id}:error`, { message, reason }); // 視窗開著時看這個，系統通知只在看不到視窗時跳
    ctx.notify?.({ title: `${SCHEDULE_NAME[id]}：定時沒有執行`, body: message, level: 'error', ...where });
  };
  /** 電腦睡著或 ModHub 沒開而錯過的定時：說一次。從定時打開、改時間之後才開始算（Since），說過就往後移 */
  function missed() {
    const s = ctx.getSettings();
    const { odScheduleEnabled: on, odScheduleTime: time } = sched();
    const key = `${id}ScheduleSince`;
    if (!on || taken()) { if (s[key]) ctx.saveSettings({ [key]: null }); return; }
    if (s[key]?.time !== time || inFuture(s[key].at)) { ctx.saveSettings({ [key]: { time, at: Date.now() } }); return; }
    // 開著補跑也要看：只補當天的，昨天深夜錯過的不會補，不說就沒人知道
    const m = od.missedRun(new Date(), sched(), s[key].at);
    if (!m) return;
    ctx.saveSettings({ [key]: { time, at: Date.now() } });
    if (!ranSince(m.at)) fail(`${m.yesterday ? '昨天' : '今天'} ${time} 的定時錯過了（電腦在睡眠、關機，或 ModHub 沒有開著）；要跑的話請按一次執行${s.dailyCatchUp ? '' : '，也可以到「設定」打開當天補跑'}`, 'missed');
  }
  return createScheduler({
    // 別套是手動按的、還在開遊戲（程序還沒出現）也算在忙，不然兩套會互搶滑鼠
    extraBusy: () => ctx.preparing?.(id) || [],
    ...queueOpts,
    id,
    // 換日（凌晨 4 點）前開始的手動不算今天的：先排隊，等它結束定時照跑（不排的話，超過 30 分鐘就會被當成錯過）
    ownActive: ownActive && (() => {
      const own = ownActive();
      const at = Number(ctx.getSettings()[`${id}LastRunAt`]) || 0;
      return own === 'watching' && at && chain.gameDay(at) !== chain.gameDay(Date.now()) ? 'other' : own;
    }),
    missed,
    due: () => !taken() && od.dueNow(new Date(), sched(), od.windowFor(ctx.getSettings())),
    claim: () => {
      const now = new Date();
      const time = sched().odScheduleTime;
      ctx.saveSettings({ [`${id}LastScheduleKey`]: od.occurrence(now, time, od.windowFor(ctx.getSettings()))?.key || od.scheduleKey(now, time), [`${id}PendingAt`]: Date.now() });
    },
    run,
    // 排隊中重開 ModHub 接著排（太久以前的不補，避免隔天突然啟動遊戲）
    restore: () => {
      const at = pendingAt();
      if (!at) return 0;
      if (taken() || ranSince(at)) { ctx.saveSettings({ [`${id}PendingAt`]: 0 }); return 0; }
      if (Date.now() - at < queue.MAX_WAIT_MS) return at;
      ctx.saveSettings({ [`${id}PendingAt`]: 0 });
      // 剛啟動時系統匣還沒好，等一下再通知
      setTimeout(() => fail('排隊等待時 ModHub 被關掉，現在已經隔太久，這次就不補跑了；需要的話請按一次執行', 'schedule'), 5000).unref?.();
      return 0;
    },
    cancelled: () => taken() || !sched().odScheduleEnabled || (pendingAt() > 0 && ranSince(pendingAt())),
    settle: () => ctx.saveSettings({ [`${id}PendingAt`]: 0 }),
    // 啟動失敗、等太久放棄都會走到這裡；視窗縮在系統匣時看不到介面上的提示，所以同時發系統通知
    onError: (err) => fail(String(err?.message || err), 'schedule'),
    onWaiting: (p) => {
      ctx.emit('daily:waiting', p);
      if (p.playing) ctx.notify?.({ title: `${p.tool}：定時到了，先不打擾你`, body: '偵測到你正在玩遊戲，停止操作 3 分鐘後才開始', ...where });
    },
    onLocked: ({ tool }) => ctx.notify?.({ title: `${tool}：電腦在鎖定畫面`, body: '鎖定時工具通常無法操作遊戲，解鎖後請確認這次的結果', level: 'error', ...where }),
    onResume: (p) => ctx.emit('daily:resume', p),
  });
}

module.exports = {
  GAME_SETTLE_MS, sleep, waitFor, runningSet, processRunning, assertNotRunning, csvFields, gameWindowShown, sha256File, shellStart,
  launchGameAndWait, downloadRelease, resumeWatch, assertFree, withRunning, skipToday, scheduleOf, startSchedule,
};

// 自動每日的執行結果：讀 OneDragon、MaaEnd、三月七小助手自己留下的紀錄（唯讀），讓 ModHub 告訴使用者這次成功幾項、失敗哪些
//   OneDragon：<root>\config\<idx 兩位數>\app_run_record\<app_id>.yml（run_status 0 等待、1 成功、2 失敗、3 執行中；run_time_float 秒）
//   MaaEnd：<root>\history\<實例 id>.json（執行紀錄陣列，每筆有 startedAt / endedAt 與逐項的 logs）
//   三月七：<root>\userdata\logs\runs\<執行編號>.json（格式見它隨附的 march7th-assistant/references/troubleshooting.md：
//           status = success / failed / blocked / stopped / interrupted / running，另有 task、error、started_at、ended_at）
// 共同格式：{ tool: 'od' | 'me' | 'm7a', startedAt, finished, tasks: [{ id, name, status, at }], ok, fail, failed: [名稱], none? }
//   status：'ok' 成功、'fail' 失敗、'running' 執行中、'already' 之前就完成（例如週常）、'notrun' 沒執行（interrupted = 開始了沒結束）、'skip' 依設定今天不用跑
const fs = require('node:fs');
const path = require('node:path');
const yaml = require('js-yaml');
const odTasks = require('./onedragon-tasks.cjs');
const odApps = require('./onedragon-apps.cjs');
const m7a = require('./m7a.cjs');
const { toTw } = require('./characters.cjs');

const POLL_MS = 30000;
const MAX_MS = 4 * 3600000;
// 工具一開就自己關掉（閃退、缺元件）時監看從頭到尾看不到程序：過這麼久還沒有任何紀錄就當作結束
const NEVER_SEEN_MS = 10 * 60000;
const ME_TOLERANCE_MS = 5000;
const TOOL_GAME = { od: 'ZZMI', me: 'EFMI', m7a: 'SRMI' };
const TOOL_NAME = { od: '絕區零一條龍', me: '終末地 MaaEnd', m7a: '三月七小助手' };
// 一條龍跑到一半時，幾項失敗且沒有任何一項成功就提早通知（通常是遊戲卡在登入、更新或公告，整輪都會白跑）
const STUCK_FAILS = 3;

const count = (tool, startedAt, tasks, finished) => ({
  tool,
  startedAt,
  finished,
  tasks,
  ok: tasks.filter((t) => t.status === 'ok').length,
  fail: tasks.filter((t) => t.status === 'fail').length,
  failed: tasks.filter((t) => t.status === 'fail').map((t) => t.name),
});

/** 有下達執行、但還沒看到任何紀錄 */
const noRecord = (tool, since) => ({ ...count(tool, since, [], false), none: true });

// ---- OneDragon ----

/** 一個任務的執行紀錄 { status, at(ms) }；沒有檔案或讀不懂回傳 null */
function readOdRecord(root, idx, appId) {
  try {
    const doc = yaml.load(fs.readFileSync(path.join(root, 'config', String(idx).padStart(2, '0'), 'app_run_record', `${appId}.yml`), 'utf8'));
    const at = Number(doc?.run_time_float) * 1000;
    return doc && typeof doc === 'object' ? { status: Number(doc.run_status), at: Number.isFinite(at) ? at : 0 } : null;
  } catch { return null; }
}

/** 這次執行用到的帳號實例 [{ idx, name }] */
function odInstances(root, odInstance) {
  let list = [];
  try { list = odTasks.readInstances(root); } catch { /* 清單讀不懂就只看指定的編號 */ }
  const wanted = String(odInstance || '').split(',').map((s) => s.trim()).filter((s) => /^\d+$/.test(s)).map(Number);
  const idxs = wanted.length ? [...new Set(wanted)] : [odTasks.pickInstance(list, '') ?? 1];
  return idxs.map((idx) => ({ idx, name: list.find((i) => i.idx === idx)?.name || String(idx).padStart(2, '0') }));
}

// OneDragon 每天（遊戲日，凌晨 4 點換日）重置任務紀錄，這幾個是每週（週一）重置。
// 舊的「成功」只有還在同一個週期內才算已完成；昨天成功、今天沒輪到的每日任務是沒執行
// 惡名狩獵可以設「開始日」（週一 = 1），遊戲日還沒到那天時 OneDragon 會直接跳過、不留紀錄
function huntNotStarted(root, idx, ref) {
  let start = 1;
  try { start = Number(yaml.load(fs.readFileSync(odApps.appFile(root, idx, 'notorious_hunt'), 'utf8'))?.weekly_challenge_start_weekday) || 1; } catch { /* 沒設定過 = 週一 */ }
  return (new Date(periodOf(ref, false)).getDay() || 7) < start;
}

const WEEKLY = new Set(['intel_board', 'notorious_hunt', 'lost_void', 'withered_domain']);
const RESET_HOUR = 4;
function periodOf(ms, weekly) {
  const d = new Date(ms);
  d.setHours(d.getHours() - RESET_HOUR);
  d.setHours(0, 0, 0, 0);
  if (weekly) d.setDate(d.getDate() - ((d.getDay() + 6) % 7));
  return d.getTime();
}

function odStatusOf(appId, rec, since, ref) {
  if (!rec) return 'notrun';
  const fresh = rec.at >= since;
  if (rec.status === 1) {
    if (fresh) return 'ok';
    const weekly = WEEKLY.has(appId);
    return periodOf(rec.at, weekly) === periodOf(ref, weekly) ? 'already' : 'notrun';
  }
  if (fresh && rec.status === 2) return 'fail';
  if (fresh && rec.status === 3) return 'running';
  return 'notrun';
}

/**
 * OneDragon 的結果；沒有任何紀錄回傳 null
 * @param opts { since: 這次執行的時間（ms，0 = 以最新紀錄那一天的零點起算）, odInstance }
 */
function summarizeOd(root, { since = 0, odInstance = '' } = {}) {
  if (!root) return null;
  const instances = odInstances(root, odInstance);
  const items = [];
  for (const inst of instances) {
    let list;
    try { list = odTasks.readTasks(root, inst.idx).tasks; } catch { continue; }
    for (const t of list.filter((x) => x.enabled)) {
      items.push({
        appId: t.id,
        idx: inst.idx,
        id: instances.length > 1 ? `${inst.idx}/${t.id}` : t.id,
        name: instances.length > 1 ? `${inst.name}：${t.name}` : t.name,
        rec: readOdRecord(root, inst.idx, t.id),
      });
    }
  }
  const newest = Math.max(0, ...items.map((i) => i.rec?.at || 0));
  let from = since;
  if (!from) {
    if (!newest) return null;
    from = new Date(newest).setHours(0, 0, 0, 0);
  }
  const ref = since || newest;
  const tasks = items.map((i) => {
    let status = odStatusOf(i.appId, i.rec, from, ref);
    if (status === 'notrun' && i.appId === 'notorious_hunt' && huntNotStarted(root, i.idx, ref)) status = 'skip';
    return { id: i.id, name: i.name, status, at: i.rec?.at || 0 };
  });
  // 這次之後沒有任何紀錄：全部早就完成（同一天再跑一次會全部跳過）不是問題，否則就是根本沒跑起來
  if (newest < from && !(tasks.length && tasks.every((t) => t.status === 'already' || t.status === 'skip'))) return noRecord('od', since);
  // 沒有記下開始時間（舊版 ModHub 或直接從 OneDragon 執行）：用第一筆紀錄的時間
  const startedAt = since || Math.min(...tasks.filter((t) => t.at >= from).map((t) => t.at));
  return count('od', startedAt, tasks, !tasks.some((t) => t.status === 'running' || t.status === 'notrun'));
}

/** 監看用：這次一條龍跑完了沒（每個啟用的任務都有結果，或這個週期已經完成） */
const odComplete = (summary) => Boolean(summary && !summary.none && summary.finished);

/** 跑到一半就看得出整輪會白跑：已經有好幾項失敗、沒有任何一項成功 */
const odStuck = (summary) => Boolean(summary && !summary.none && !summary.finished && summary.ok === 0 && summary.fail >= STUCK_FAILS);

// ---- MaaEnd ----

const EMOJI = /\p{Extended_Pictographic}|\p{Regional_Indicator}|\p{Emoji_Modifier}|\u200D|\uFE0F|\u20E3/gu;
const cleanName = (s) => String(s || '').replace(EMOJI, '').trim();

/** 一筆執行紀錄 → { startedAt, endedAt, tasks }；逐項結果只看 type 與 taskId */
function parseMeRun(run) {
  const byId = new Map();
  for (const log of Array.isArray(run?.logs) ? run.logs : []) {
    if (!log?.taskId || !['info', 'success', 'error'].includes(log.type)) continue;
    const id = String(log.taskId);
    const msg = String(log.message || '');
    const t = byId.get(id) || { id, name: cleanName(msg.slice(msg.search(/[:：]/) + 1)) || id, status: 'notrun', interrupted: true, at: Date.parse(log.timestamp) || 0 };
    if (log.type !== 'info') {
      t.status = log.type === 'success' ? 'ok' : 'fail';
      t.interrupted = false;
      t.at = Date.parse(log.timestamp) || t.at;
    }
    byId.set(id, t);
  }
  // 排定了但還沒輪到的任務（MaaEnd 中途停掉時 logs 裡沒有它們）
  for (const p of Array.isArray(run?.tasks) ? run.tasks : []) {
    const id = String(p?.maaTaskId ?? '');
    if (id && !byId.has(id)) byId.set(id, { id, name: cleanName(p.name) || id, status: 'notrun', at: 0 });
  }
  return { startedAt: Date.parse(run?.startedAt) || 0, endedAt: Date.parse(run?.endedAt) || 0, tasks: [...byId.values()] };
}

// 紀錄檔有一兩 MB，監看時每 30 秒讀一次：檔案沒變就用上次解析的結果
const meCache = new Map(); // 路徑 → { mtimeMs, size, runs }
function readMeFile(file) {
  const st = fs.statSync(file);
  const hit = meCache.get(file);
  if (hit && hit.mtimeMs === st.mtimeMs && hit.size === st.size) return hit.runs;
  const data = JSON.parse(fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, ''));
  const runs = (Array.isArray(data) ? data : []).map(parseMeRun);
  meCache.set(file, { mtimeMs: st.mtimeMs, size: st.size, runs });
  return runs;
}

function meRuns(root) {
  let names;
  try { names = fs.readdirSync(path.join(root, 'history')).filter((n) => /\.json$/i.test(n)); } catch { return []; }
  return names.flatMap((n) => {
    try { return readMeFile(path.join(root, 'history', n)); } catch { return []; } // 正在寫入或壞掉的檔案
  });
}

/**
 * MaaEnd 的結果；沒有任何紀錄回傳 null
 * @param opts { since: 這次執行的時間（ms，0 = 最新一次） }
 */
function summarizeMe(root, { since = 0 } = {}) {
  if (!root) return null;
  let last = null;
  for (const r of meRuns(root)) {
    if (since && r.startedAt < since - ME_TOLERANCE_MS) continue;
    if (!last || r.startedAt > last.startedAt) last = r;
  }
  if (!last) return since ? noRecord('me', since) : null;
  return count('me', last.startedAt, last.tasks.map((t) => ({ ...t })), Boolean(last.endedAt));
}

const meComplete = (summary) => Boolean(summary && !summary.none && summary.finished);

// ---- 三月七小助手 ----

const M7A_STATUS = { success: 'ok', failed: 'fail', blocked: 'fail', stopped: 'notrun', interrupted: 'notrun', running: 'running' };
const M7A_KEEP = 20; // 紀錄一次一個檔，只看最新幾個（檔名開頭是日期時間）

/**
 * 三月七小助手的結果（一次執行 = 一項）；沒有紀錄回傳 null。
 * 找不到紀錄時不當成失敗：從命令列啟動是否一定留下紀錄沒有保證，寧可不說也不要誤報
 * @param opts { since: 這次執行的時間（ms，0 = 最新一次） }
 */
function summarizeM7a(root, { since = 0 } = {}) {
  if (!root) return null;
  let dir = '';
  let names = [];
  for (const sub of [['userdata', 'logs', 'runs'], ['logs', 'runs']]) {
    dir = path.join(root, ...sub);
    try { names = fs.readdirSync(dir).filter((n) => /^[\w-]+\.json$/i.test(n)).sort().slice(-M7A_KEEP); } catch { names = []; }
    if (names.length) break;
  }
  let last = null;
  for (const n of names) {
    let r;
    try { r = JSON.parse(fs.readFileSync(path.join(dir, n), 'utf8').replace(/^\uFEFF/, '')); } catch { continue; } // 正在寫入或壞掉的檔案
    const startedAt = Date.parse(r?.started_at) || 0;
    // 多帳號輪流時子紀錄掛在父紀錄底下，整輪只看父紀錄
    if (!startedAt || r.parent_run_id || !M7A_STATUS[r.status]) continue;
    if (since && startedAt < since - ME_TOLERANCE_MS) continue;
    if (!last || startedAt > last.startedAt) last = { ...r, startedAt };
  }
  if (!last) return null;
  const status = M7A_STATUS[last.status];
  const name = m7a.TASKS.find((t) => t.id === last.task)?.label.replace(/（.*）$/, '') || String(last.task || '任務');
  const task = { id: String(last.run_id || last.startedAt), name, status, at: Date.parse(last.ended_at) || last.startedAt, ...(status === 'notrun' && { interrupted: true }) };
  const summary = count('m7a', last.startedAt, [task], status !== 'running');
  return status === 'fail' && last.error ? { ...summary, error: toTw(String(last.error).slice(0, 200)) } : summary;
}

// ---- 通知與監看 ----

const unrun = (summary) => summary.tasks.filter((t) => t.status === 'notrun' || t.status === 'running').map((t) => t.name);
const listNames = (names) => (names.length > 3 ? `${names.slice(0, 3).join('、')}…等 ${names.length} 項` : names.join('、'));

/** 有問題時的系統通知內容 { title, body, level }；一切正常回傳 null */
function noticeOf(summary) {
  const tool = TOOL_NAME[summary.tool];
  if (summary.none) return { title: `${tool}：沒有執行紀錄`, body: '這次沒有留下執行紀錄，請確認遊戲和工具有沒有正常啟動', level: 'error' };
  const notrun = unrun(summary);
  if (!summary.fail && !notrun.length) return null;
  const parts = [summary.fail && `${summary.fail} 項失敗`, notrun.length && `${notrun.length} 項沒有執行`].filter(Boolean);
  return { title: `${tool}：${parts.join('、')}`, body: `${listNames([...summary.failed, ...notrun])}${summary.error ? `（${summary.error}）` : ''}`, level: 'error' };
}

/** 工具的程序是否在執行：true / false；查不到回傳 null（不能當成已經結束） */
const processCheck = (match, runningSet) => async () => {
  const set = await runningSet();
  return set ? [...set].some(match) : null;
};

/**
 * 執行後監看結果。結束條件：紀錄完整、工具程序出現過後（或從沒出現、也沒紀錄超過 neverSeenMs）連續兩次查不到、或超過 maxMs
 * @param opts { read(since) → summary, check() → true|false|null, isComplete(summary), onEnd(summary, reason: 'complete'|'exited'|'timeout'),
 *              onTick?(summary)：還沒結束時每次讀到的結果 }
 */
function createWatcher({ read, check, isComplete, onEnd, onTick, intervalMs = POLL_MS, maxMs = MAX_MS, neverSeenMs = NEVER_SEEN_MS, now = Date.now, setIntervalImpl = setInterval, clearIntervalImpl = clearInterval }) {
  let current = null;

  function stop() {
    if (current) clearIntervalImpl(current.timer);
    current = null;
  }

  async function tick(job) {
    if (job !== current || job.polling) return;
    job.polling = true;
    try {
      const safeRead = () => { try { return read(job.since); } catch (e) { console.warn('讀取執行結果失敗：', e); return null; } };
      const finish = (summary, reason) => { stop(); onEnd(summary, reason); };
      const summary = safeRead();
      if (isComplete(summary)) return finish(summary, 'complete');
      onTick?.(summary);
      let running = null;
      try { running = await check(); } catch { /* 查不到 */ }
      if (job !== current) return undefined;
      if (running === true) { job.seen = true; job.gone = 0; }
      else if (running === false && (job.seen || ((!summary || summary.none) && now() - job.startedAt >= neverSeenMs))) job.gone += 1;
      else job.gone = 0;
      if (job.gone >= 2) return finish(safeRead(), 'exited');
      if (now() - job.startedAt >= maxMs) return finish(safeRead(), 'timeout');
      return undefined;
    } finally {
      job.polling = false;
    }
  }

  /** 開始監看一次新的執行（取代上一次） */
  function start(since) {
    stop();
    const job = { since, startedAt: now(), seen: false, gone: 0, polling: false };
    current = job;
    job.timer = setIntervalImpl(() => tick(job).catch((e) => console.warn('監看執行結果失敗：', e)), intervalMs);
    job.timer?.unref?.();
  }

  return { start, stop, active: () => Boolean(current) };
}

/** 監看結束時：把結果送給介面，有問題再發系統通知 */
function reporter(ctx, tool, since) {
  return (summary, reason) => {
    ctx.saveSettings?.({ [`${tool}ReportedAt`]: since() }); // 重開 ModHub 時不用再監看這一次
    const result = { ...(summary || noRecord(tool, since())), reason };
    ctx.emit('daily:result', result);
    const notice = noticeOf(result);
    if (notice) ctx.notify?.({ ...notice, gameId: TOOL_GAME[tool] });
  };
}

module.exports = {
  POLL_MS, MAX_MS, readOdRecord, summarizeOd, odComplete, odStuck, parseMeRun, summarizeMe, meComplete, summarizeM7a,
  noticeOf, processCheck, createWatcher, reporter,
};

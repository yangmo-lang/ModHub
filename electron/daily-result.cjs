// 自動每日的執行結果：讀 OneDragon、MaaEnd、三月七小助手自己留下的紀錄（唯讀），讓 ModHub 告訴使用者這次成功幾項、失敗哪些
//   OneDragon：<root>\config\<idx 兩位數>\app_run_record\<app_id>.yml（run_status 0 等待、1 成功、2 失敗、3 執行中；run_time_float 秒）
//   MaaEnd：<root>\history\<實例 id>.json（執行紀錄陣列，每筆有 startedAt / endedAt 與逐項的 logs）
//   三月七：<root>\userdata\logs\runs\<執行編號>.json（格式見它隨附的 march7th-assistant/references/troubleshooting.md：
//           status = success / failed / blocked / stopped / interrupted / running，另有 task、error、started_at、ended_at）
// 共同格式：{ tool: 'od' | 'me' | 'm7a', startedAt, finished, tasks: [{ id, name, status, at }], ok, fail, failed: [名稱], none? }
//   另外可能有：warnings（工具自己的提醒，不算失敗）、streaks { 名稱: 連續失敗天數 }、step / stepCount（都卡在同一步）、
//   cause { id, short, text, todo }（看得出來的原因與做法）、error（工具寫的原因）、retried / retryNote（自動重跑，見 daily-retry.cjs）
//   status：'ok' 成功、'fail' 失敗、'running' 執行中、'already' 之前就完成（例如週常）、'notrun' 沒執行（interrupted = 開始了沒結束）、'skip' 依設定今天不用跑
const fs = require('node:fs');
const path = require('node:path');
const yaml = require('./yaml.cjs');
const odTasks = require('./onedragon-tasks.cjs');
const odApps = require('./onedragon-apps.cjs');
const m7a = require('./m7a.cjs');
const { toTw } = require('./characters.cjs');
const me = require('./maaend.cjs');
const evidence = require('./daily-evidence.cjs');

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

// 看得出來的失敗原因：short 給總覽，text 說明發生什麼，todo 說要做什麼
const CAUSES = {
  gameUpdated: { short: '遊戲剛更新', text: '遊戲啟動時下載了更新，之後很可能停在要重新登入的畫面', todo: '關掉遊戲重開，再跑一次通常就好' },
  toolUpdated: { short: 'MaaEnd 剛更新', text: 'MaaEnd 這次剛更新，任務可能被打斷，或繁體中文外掛還沒套上', todo: '再跑一次沒完成的項目通常就好' },
  covered: { short: '整輪失敗', text: '每一項都失敗，遊戲畫面可能被別的視窗擋住，或停在其他畫面', todo: '看一下失敗畫面，關掉擋住的視窗再跑' },
};
const causeOf = (id) => ({ id, ...CAUSES[id] });

/** 有下達執行、但還沒看到任何紀錄 */
const noRecord = (tool, since) => ({ ...count(tool, since, [], false), none: true });

// ---- OneDragon ----

/** 一個任務的執行紀錄 { status, at(ms) }；沒有檔案或讀不懂回傳 null */
function readOdRecord(root, idx, appId) {
  try {
    const doc = yaml.load(fs.readFileSync(path.join(root, 'config', String(idx).padStart(2, '0'), 'app_run_record', `${appId}.yml`), 'utf8'));
    const at = Number(doc?.run_time_float) * 1000;
    return doc && typeof doc === 'object' ? { status: Number(doc.run_status), at: Number.isFinite(at) ? at : 0, doc } : null;
  } catch { return null; }
}

/** 這次執行用到的帳號實例 [{ idx, name }] */
function odInstances(root, odInstance) {
  let list = [];
  let auto = [1];
  try { list = odTasks.readInstances(root); auto = odTasks.defaultInstances(root); } catch { /* 清單讀不懂就只看指定的編號 */ }
  const wanted = String(odInstance || '').split(',').map((s) => s.trim()).filter((s) => /^\d+$/.test(s)).map(Number);
  const idxs = wanted.length ? [...new Set(wanted)] : auto;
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
// 一次執行最多 4 小時（MAX_MS）：比這更久之後的紀錄一定不是同一次，跨過凌晨 4 點的那一次不會誤判
const OWN_RUN_MS = 6 * 3600000;
function periodOf(ms, weekly) {
  const d = new Date(ms);
  d.setHours(d.getHours() - RESET_HOUR);
  d.setHours(0, 0, 0, 0);
  if (weekly) d.setDate(d.getDate() - ((d.getDay() + 6) % 7));
  return d.getTime();
}

/**
 * 週任務這一週的目標達成了沒（和 OneDragon 各自的 is_finished_by_week 一樣，預設值也照它的）。
 * 這一週成功過不代表做完：沒達成的，OneDragon 之後每天還會再跑
 */
function weekDone(root, idx, appId, doc) {
  let cfg = {};
  try { cfg = yaml.load(fs.readFileSync(odApps.appFile(root, idx, appId), 'utf8')) || {}; } catch { /* 沒設定過就是預設值 */ }
  const num = (v, d) => (Number.isFinite(Number(v ?? undefined)) ? Number(v) : d);
  const enough = () => num(doc.weekly_run_times, 0) >= num(cfg.weekly_plan_times, 2);
  if (appId === 'notorious_hunt') return num(doc.left_times, 3) <= 0;
  if (appId === 'intel_board') return cfg.exp_grind_mode ? num(doc.base_exp, 0) + 500 * num(doc.notorious_hunt_count, 0) + 250 * num(doc.expert_challenge_count, 0) >= 5000 : Boolean(doc.progress_complete);
  if (appId === 'lost_void') {
    const goal = { 刷满业绩点: 'eval_point_complete', 刷满周期奖励: 'period_reward_complete', 完成周计划次数: '' }[cfg.extra_task];
    return goal === '' ? enough() : Boolean(doc[goal || 'bounty_commission_complete']);
  }
  if (!enough()) return false; // withered_domain
  return cfg.extra_task === '不进行' || Boolean(doc[cfg.extra_task === '刷满业绩点' ? 'no_eval_point' : 'period_reward_complete']);
}

function odStatusOf(appId, rec, since, ref, weekly = () => true) {
  if (!rec) return 'notrun';
  const fresh = rec.at >= since;
  if (rec.status === 1) {
    if (fresh) return 'ok';
    if (!WEEKLY.has(appId)) return periodOf(rec.at, false) === periodOf(ref, false) ? 'already' : 'notrun';
    if (periodOf(rec.at, true) !== periodOf(ref, true)) return 'notrun';
    // 空洞有每日次數：同一天做過就不會再跑
    const today = /void|domain/.test(appId) && periodOf(rec.at, false) === periodOf(ref, false);
    return today || weekly() ? 'already' : 'notrun';
  }
  if (fresh && rec.status === 2) return 'fail';
  if (fresh && rec.status === 3) return 'running';
  return 'notrun';
}

/**
 * OneDragon 的結果；沒有任何紀錄回傳 null
 * @param opts { since: 這次執行的時間（ms，0 = 以最新紀錄那一天的零點起算）, odInstance, gameDir?() → 絕區零資料夾（整輪失敗時才會問）,
 *   ownRuns: 之後又直接從 OneDragon 跑過（換了一個遊戲日）時，改看那一天的 }
 */
function summarizeOd(root, { since = 0, odInstance = '', gameDir, ownRuns = false } = {}) {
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
  } else if (ownRuns && newest - since > OWN_RUN_MS && periodOf(newest, false) > periodOf(since, false)) {
    since = 0;
    from = new Date(periodOf(newest, false)).setHours(RESET_HOUR);
  }
  const ref = since || newest;
  const tasks = items.map((i) => {
    let status = odStatusOf(i.appId, i.rec, from, ref, () => weekDone(root, i.idx, i.appId, i.rec.doc));
    if (status === 'notrun' && i.appId === 'notorious_hunt' && huntNotStarted(root, i.idx, ref)) status = 'skip';
    return { id: i.id, name: i.name, status, at: i.rec?.at || 0 };
  });
  // 這次之後沒有任何紀錄：全部早就完成（同一天再跑一次會全部跳過）不是問題，否則就是根本沒跑起來
  if (newest < from && !(tasks.length && tasks.every((t) => t.status === 'already' || t.status === 'skip'))) return noRecord('od', since);
  // 沒有記下開始時間（舊版 ModHub 或直接從 OneDragon 執行）：用第一筆紀錄的時間
  const startedAt = since || Math.min(...tasks.filter((t) => t.at >= from).map((t) => t.at));
  return odDetail(root, count('od', startedAt, tasks, !tasks.some((t) => t.status === 'running' || t.status === 'notrun')), since, gameDir);
}

/** 有失敗時補上線索：卡在哪一步、失敗前的紀錄、是不是遊戲剛更新 */
function odDetail(root, summary, since, gameDir) {
  if (!summary.fail) return summary;
  const ev = evidence.odEvidence(root, summary.startedAt, summary.tasks.filter((t) => t.status === 'fail'));
  const tasks = summary.tasks.map((t) => (t.status === 'fail' && ev.lines[t.id] ? { ...t, lines: ev.lines[t.id] } : t));
  let updated = false;
  try { updated = since > 0 && summary.ok === 0 && evidence.zzzUpdated(gameDir?.(), since); } catch { /* 找不到遊戲就不判斷 */ }
  return { ...summary, tasks, ...(ev.step && { step: ev.step, stepCount: ev.count }), ...(updated && { cause: causeOf('gameUpdated') }) };
}

/** 監看用：這次一條龍跑完了沒（每個啟用的任務都有結果，或這個週期已經完成） */
const odComplete = (summary) => Boolean(summary && !summary.none && summary.finished);

/** 跑到一半就看得出整輪會白跑：已經有好幾項失敗、沒有任何一項成功 */
const odStuck = (summary) => Boolean(summary && !summary.none && !summary.finished && summary.ok === 0 && summary.fail >= STUCK_FAILS);

// ---- MaaEnd ----

const EMOJI = /\p{Extended_Pictographic}|\p{Regional_Indicator}|\p{Emoji_Modifier}|\u200D|\uFE0F|\u20E3/gu;
const cleanName = (s) => String(s || '').replace(EMOJI, '').trim();

/** MaaEnd 訊息 → 純文字（去掉標籤與表情符號） */
const plainMsg = (s) => toTw(cleanName(String(s || '').replace(/<[^>]*>/g, ' ')).replace(/\s+/g, ' '));

// 只認這一句：「當前遊戲語言不是簡體中文…任務可能會失敗」這種每次都有，看關鍵字會天天誤報
const LOW_ACTIVITY = /活[躍跃]度不[滿满]/;
const REWARD_TASK = /日常[獎奖][勵励]/;
const STAMINA_TASK = /[協协][議议]空[間间]|基[質质]刷取|培[養养][幹干][員员]/;

// 失敗前遊戲視窗卡頓（類型是 agent，不是一般訊息）：和失敗那一筆幾乎同時
const LAG = /[遊游][戲戏][視视]窗[回響响][應应][緩缓]慢/;
const LAG_NEAR_MS = 5000;
// 每次都有的語言警告，和失敗無關，不要當成線索
const LANG_NOTE = /不是[簡简][體体]中文/;

/** 執行順序裡，領每日獎勵之後才跑的理智任務（沒有就是 undefined） */
function staminaAfterReward(names) {
  const reward = names.findIndex((n) => REWARD_TASK.test(n));
  return reward < 0 ? undefined : names.slice(reward + 1).findLast((n) => STAMINA_TASK.test(n));
}
/** 把第一個領獎勵的任務移到最後一個理智任務後面；已經排好就回傳 null。list：[{ label, enabled }]，只看有勾選的 */
function rewardAfterStamina(list) {
  const is = (re) => (t) => t.enabled && re.test(cleanName(t.label));
  const from = list.findIndex(is(REWARD_TASK));
  const to = list.findLastIndex(is(STAMINA_TASK));
  if (from < 0 || to < from) return null;
  const next = [...list];
  next.splice(to, 0, ...next.splice(from, 1));
  return next;
}
const runOrder = (tasks) => [...tasks].sort((a, b) => (Number(a.id) || 0) - (Number(b.id) || 0)).map((t) => t.name);

/** 工具自己的提醒：活躍度不滿（順便說可以怎麼排）、失敗前視窗卡頓 */
function warningsOf(tasks, low, order = runOrder(tasks)) {
  const lag = tasks.filter((t) => t.lag && t.status === 'fail').map((t) => `「${t.name}」`);
  return [
    ...(low ? [activityWarning(order)] : []),
    ...(lag.length ? [`${lag.join('、')}失敗前遊戲反應很慢，點擊可能沒生效；關掉占用記憶體或顯示卡的程式再重跑`] : []),
  ];
}

/** 活躍度提醒的文字；用掉理智的任務排在領獎勵後面時，順便說可以怎麼排 */
function activityWarning(order) {
  const reward = order.findIndex((n) => REWARD_TASK.test(n));
  const after = staminaAfterReward(order);
  return `今天的活躍度不滿 100，獎勵可能沒領完${after ? `；把「${after}」排到「${order[reward]}」前面可能有幫助` : ''}`;
}

const ME_STATUS = { succeeded: 'ok', success: 'ok', failed: 'fail' };

/** 一筆執行紀錄 → { startedAt, endedAt, tasks, warnings }；逐項結果只看 type 與 taskId */
function parseMeRun(run) {
  const byId = new Map();
  const said = new Map(); // taskId → 這一項裡它說過的話
  let low = false;
  const lags = [];
  for (const log of Array.isArray(run?.logs) ? run.logs : []) {
    if (log?.type === 'focus') {
      if (LOW_ACTIVITY.test(String(log.message))) low = true;
      const id = String(log.taskId || '');
      if (id) { if (!said.has(id)) said.set(id, []); said.get(id).push(log.message); } // 只有失敗的要整理，先存原文（紀錄很長時快三倍）
    }
    if (log?.type === 'agent' && LAG.test(String(log.message))) lags.push(Date.parse(log.timestamp) || 0);
    if (!log?.taskId || !['info', 'success', 'error'].includes(log.type)) continue;
    const id = String(log.taskId);
    const msg = String(log.message || '');
    const t = byId.get(id) || { id, name: cleanName(msg.slice(msg.search(/[:：]/) + 1)) || id, status: 'notrun', interrupted: true, from: Date.parse(log.timestamp) || 0, at: Date.parse(log.timestamp) || 0 };
    if (log.type !== 'info') {
      t.status = log.type === 'success' ? 'ok' : 'fail';
      t.interrupted = false;
      t.at = Date.parse(log.timestamp) || t.at;
      if (t.status === 'fail' && said.has(id)) t.lines = evidence.lastLines(said.get(id).slice(-31).map(plainMsg).filter((s) => s && !LANG_NOTE.test(s)));
    }
    byId.set(id, t);
  }
  // 排定了但還沒輪到的任務（MaaEnd 中途停掉時 logs 裡沒有它們）
  for (const p of Array.isArray(run?.tasks) ? run.tasks : []) {
    const id = String(p?.maaTaskId ?? '');
    // 紀錄只留最後 3000 行：跑很久時前面的任務沒有紀錄，要看它自己存的結果，不能當成沒執行
    if (id && !byId.has(id)) byId.set(id, { id, name: cleanName(p.name) || id, status: ME_STATUS[p.status] || 'notrun', at: 0 });
  }
  // 任務開始前就失敗（例如元件開不起來）：一項都沒有，不說的話會變成「跑完了，成功 0 項」
  if (!byId.size && run?.endedAt && run.result && run.result !== 'succeeded') {
    const why = [...(Array.isArray(run.logs) ? run.logs : [])].reverse().find((l) => l?.type === 'error' && l.message);
    byId.set('start', { id: 'start', name: '啟動任務', status: run.result === 'failed' ? 'fail' : 'notrun', at: 0, ...(why && { lines: [plainMsg(why.message)] }) });
  }
  // 照 MaaEnd 排的順序：「重跑沒完成的」是依順序對回任務清單的
  const order = new Map((Array.isArray(run?.tasks) ? run.tasks : []).map((p, i) => [String(p?.maaTaskId ?? ''), i]));
  const tasks = [...byId.values()];
  if (tasks.every((t) => order.has(t.id))) tasks.sort((a, b) => order.get(a.id) - order.get(b.id));
  for (const t of tasks) if (t.status === 'fail' && lags.some((at) => Math.abs(at - t.at) < LAG_NEAR_MS)) t.lag = true;
  return { startedAt: Date.parse(run?.startedAt) || 0, endedAt: Date.parse(run?.endedAt) || 0, tasks, low, warnings: warningsOf(tasks, low) };
}

// 「匯入藍圖」也會寫進 MaaEnd 的紀錄，不能當成每日的結果。紀錄裡的任務名稱是 MaaEnd 介面語言的顯示名稱
const IMPORT_TASK = /^(?:ImportBluePrints|(?:一[鍵键])?(?:導入|匯入|导入)(?:藍圖|蓝图)|Import Blueprints|設計図を一括インポート|청사진 일괄 가져오기)$/i;
/** 暫時實例的紀錄檔一定是匯入（剛開始、還沒有任務時也認得出來）；使用者自己跑的看任務是不是全部都是匯入 */
const isImport = (run, file) => path.basename(file, '.json') === me.IMPORT_ID || (run.tasks.length > 0 && run.tasks.every((t) => IMPORT_TASK.test(t.name)));

// 紀錄檔有一兩 MB，監看時每 30 秒讀一次：檔案沒變就用上次解析的結果
const meCache = new Map(); // 路徑 → { mtimeMs, size, runs }
function readMeFile(file) {
  const st = fs.statSync(file);
  const hit = meCache.get(file);
  if (hit && hit.mtimeMs === st.mtimeMs && hit.size === st.size) return hit.runs;
  const data = JSON.parse(fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, ''));
  const runs = (Array.isArray(data) ? data : []).map((r) => { const run = parseMeRun(r); return { ...run, imported: isImport(run, file) }; });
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

// 收尾用的任務，成功失敗都和遊戲裡有沒有做完無關
const CLOSE_TASK = /[關关][閉闭][遊游][戲戏]/;
const gameTasks = (run) => run.tasks.filter((t) => !CLOSE_TASK.test(t.name));
const allFailed = (run) => { const list = gameTasks(run); return list.length >= STUCK_FAILS && list.every((t) => t.status === 'fail'); };

/**
 * 這次失敗的項目已經連續幾天失敗（2 天以上才列）。
 * 遊戲日要相鄰才算連續（中間停用過的不接起來）；同一天有一次成功就算成功；整輪都失敗的那次是畫面問題，不算進個別項目
 */
function meStreaks(runs, last) {
  if (allFailed(last)) return {};
  const dayNo = (ms) => Math.round(periodOf(ms, false) / 86400000);
  const days = new Map(); // 第幾天 → { 名稱: 'ok' | 'fail' | … }
  for (const r of runs) {
    if (r.startedAt > last.startedAt || allFailed(r)) continue;
    const day = days.get(dayNo(r.startedAt)) || {};
    const now = {};
    for (const t of gameTasks(r)) if (now[t.name] !== 'fail') now[t.name] = t.status; // 同名的有一個失敗就算失敗
    for (const [n, s] of Object.entries(now)) if (day[n] !== 'ok') day[n] = s;
    days.set(dayNo(r.startedAt), day);
  }
  const out = {};
  for (const t of gameTasks(last)) {
    if (t.status !== 'fail') continue;
    let n = 0;
    for (let d = dayNo(last.startedAt); days.get(d)?.[t.name] === 'fail'; d--) n++;
    if (n >= 2) out[t.name] = n;
  }
  return out;
}

/** MaaEnd 是不是在這次啟動後、任務開始前才裝好更新（跑完才裝的不影響這次） */
function meUpdated(root, last, startVersion) {
  if (!startVersion) return false;
  const now = me.version(root);
  if (!now || now === startVersion) return false;
  try { return fs.statSync(path.join(root, 'interface.json')).mtimeMs <= last.startedAt + ME_TOLERANCE_MS; } catch { return false; }
}

/**
 * MaaEnd 的結果；沒有任何紀錄回傳 null
 * @param opts { since: 這次執行的時間（ms，0 = 最新一次）, until?: 只看這之前開始的, startVersion?: 啟動前的 MaaEnd 版本,
 *   imports?: 只看「匯入藍圖」的紀錄（預設反過來，略過它們） }
 */
function summarizeMe(root, { since = 0, until = Infinity, startVersion = '', imports = false } = {}) {
  if (!root) return null;
  const runs = meRuns(root).filter((r) => r.imported === imports);
  let last = null;
  for (const r of runs) {
    if (since && r.startedAt < since - ME_TOLERANCE_MS) continue;
    if (r.startedAt >= until - ME_TOLERANCE_MS) continue;
    if (!last || r.startedAt > last.startedAt) last = r;
  }
  if (!last) return since ? noRecord('me', since) : null;
  const summary = count('me', last.startedAt, last.tasks.map((t) => ({ ...t })), Boolean(last.endedAt));
  const streaks = meStreaks(runs, last);
  const unfinished = summary.fail > 0 || summary.tasks.some((t) => t.status === 'notrun');
  const cause = unfinished && meUpdated(root, last, startVersion) ? 'toolUpdated' : allFailed(last) ? 'covered' : '';
  return {
    ...summary,
    ...(last.warnings.length && { warnings: last.warnings }),
    ...(last.low && { lowActivity: true, ...(staminaAfterReward(runOrder(last.tasks)) && { reorder: true }) }),
    ...(Object.keys(streaks).length && { streaks }),
    ...(cause && { cause: causeOf(cause) }),
  };
}

/** 只重跑沒完成的之後，和第一次的結果合在一起：第一次成功的照留，其他換成重跑的結果 */
function mergeMe(first, second) {
  if (!first || first.none || !second || second.none) return second;
  if (first.tasks[0]?.id === 'start') return second; // 第一次一項都沒開始：只看重跑的
  const left = [...second.tasks];
  const tasks = first.tasks.map((t) => {
    if (t.status === 'ok') return t;
    const i = left.findIndex((x) => x.name === t.name);
    return i < 0 ? t : left.splice(i, 1)[0];
  });
  // 重跑時也有領獎勵，活躍度就看那一次的
  const { lowActivity, reorder } = second.tasks.some((t) => REWARD_TASK.test(t.name)) ? second : first;
  const warnings = warningsOf(tasks, lowActivity, tasks.map((t) => t.name));
  const { warnings: _w, lowActivity: _l, reorder: _r, ...rest } = second;
  return { ...rest, ...count('me', second.startedAt, tasks, second.finished), ...(warnings.length && { warnings }), ...(lowActivity && { lowActivity }), ...(reorder && { reorder }) };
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
  const summary = { ...count('m7a', last.startedAt, [task], status !== 'running'), task: String(last.task || '') };
  return status === 'fail' && last.error ? { ...summary, error: toTw(String(last.error).slice(0, 200)) } : summary;
}

// ---- 通知與監看 ----

const unrun = (summary) => summary.tasks.filter((t) => t.status === 'notrun' || t.status === 'running').map((t) => t.name);
const listNames = (names) => (names.length > 3 ? `${names.slice(0, 3).join('、')}…等 ${names.length} 項` : names.join('、'));

/** 哪些沒完成、為什麼、要做什麼（通知與依序執行的總結共用）；沒什麼好說的回傳空字串 */
function detailOf(summary) {
  if (!summary || summary.none) return '';
  const days = (n) => (summary.streaks?.[n] ? `${n}（連續 ${summary.streaks[n]} 天）` : n);
  const names = [...(summary.failed || []).map(days), ...unrun(summary)];
  const bad = names.length > 0;
  const c = bad ? summary.cause : null;
  return [
    `${listNames(names)}${summary.error ? `（${summary.error}）` : ''}`,
    c ? c.text : bad && summary.step && `有 ${summary.stepCount} 項都卡在「${summary.step}」`,
    c && c.todo,
    summary.retried && (bad ? `因為「${summary.retried}」已經自動重跑過一次` : `第一次因為「${summary.retried}」沒跑完，自動重跑後都完成了`),
    summary.retryNote && `沒有自動重跑：${summary.retryNote}`,
    ...(summary.warnings || []),
  ].filter(Boolean).join('；');
}

/** 有問題時的系統通知內容 { title, body, level }；一切正常回傳 null */
function noticeOf(summary) {
  const tool = TOOL_NAME[summary.tool];
  if (summary.none) return { title: `${tool}：沒有執行紀錄`, body: '這次沒有留下執行紀錄，請確認遊戲和工具有沒有正常啟動', level: 'error' };
  const notrun = unrun(summary);
  if (!summary.fail && !notrun.length) {
    if (summary.retried) return { title: `${tool}：自動重跑後完成了`, body: detailOf(summary), level: 'info' };
    return summary.warnings?.length ? { title: `${tool}：跑完了，有事要留意`, body: summary.warnings.join('；'), level: 'info' } : null;
  }
  const parts = [summary.fail && `${summary.fail} 項失敗`, notrun.length && `${notrun.length} 項沒有執行`].filter(Boolean);
  return { title: `${tool}：${parts.join('、')}`, body: detailOf(summary), level: 'error' };
}

/** 工具的程序是否在執行：true / false；查不到回傳 null（不能當成已經結束） */
const processCheck = (match, runningSet) => async () => {
  const set = await runningSet();
  return set ? [...set].some(match) : null;
};

// 兩次檢查隔這麼久：電腦睡著過（和 daily-queue.cjs 一樣）
const SLEPT_MS = 10 * 60000;
/** 醒著的時間（ms）：睡眠那一段不算，其他照算，真的卡住的還是會逾時。要固定呼叫（間隔比 SLEPT_MS 短很多） */
function awakeClock(now = Date.now) {
  let at = now();
  let total = 0;
  return () => {
    const gap = now() - at;
    at = now();
    if (gap > 0 && gap < SLEPT_MS) total += gap;
    return total;
  };
}

/**
 * 執行後監看結果。結束條件：紀錄完整、工具程序出現過後（或從沒出現、也沒紀錄超過 neverSeenMs）連續兩次查不到、或超過 maxMs
 * @param opts { read(since) → summary, check() → true|false|null, isComplete(summary), onEnd(summary, reason: 'complete'|'exited'|'timeout', { seen：有沒有看過它的程序 }),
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
    const ran = job.awake(); // 一開始就看：這次檢查本身花的時間不會被當成睡眠
    try {
      const safeRead = () => { try { return read(job.since); } catch (e) { console.warn('讀取執行結果失敗：', e); return null; } };
      const finish = (summary, reason) => { stop(); onEnd(summary, reason, { seen: job.seen }); };
      const summary = safeRead();
      if (isComplete(summary)) return finish(summary, 'complete');
      onTick?.(summary);
      let running = null;
      try { running = await check(); } catch { /* 查不到 */ }
      if (job !== current) return undefined;
      if (running === true) { job.seen = true; job.gone = 0; }
      else if (running === false && (job.seen || ((!summary || summary.none) && ran >= neverSeenMs))) job.gone += 1;
      else job.gone = 0;
      if (job.gone >= 2) return finish(safeRead(), 'exited');
      if (ran >= maxMs) return finish(safeRead(), 'timeout');
      return undefined;
    } finally {
      job.polling = false;
    }
  }

  /** 開始監看一次新的執行（取代上一次） */
  function start(since) {
    stop();
    const job = { since, awake: awakeClock(now), seen: false, gone: 0, polling: false };
    current = job;
    job.timer = setIntervalImpl(() => tick(job).catch((e) => console.warn('監看執行結果失敗：', e)), intervalMs);
    job.timer?.unref?.();
  }

  return { start, stop, active: () => Boolean(current) };
}

/** 監看結束時：把結果送給介面，有問題再發系統通知；依序執行中只更新畫面，最後由它統一通知一則 */
function reporter(ctx, tool, since) {
  return (summary, reason) => {
    ctx.saveSettings?.({ [`${tool}ReportedAt`]: since() }); // 重開 ModHub 時不用再監看這一次
    const inChain = Boolean(ctx.chainBusy?.());
    const result = { ...(summary || noRecord(tool, since())), reason, ...(inChain && { chain: true }) };
    ctx.emit('daily:result', result);
    const notice = inChain ? null : noticeOf(result);
    if (notice) ctx.notify?.({ ...notice, gameId: TOOL_GAME[tool] });
  };
}

module.exports = { REWARD_TASK, rewardAfterStamina,
  POLL_MS, MAX_MS, readOdRecord, summarizeOd, odComplete, odStuck, parseMeRun, summarizeMe, mergeMe, meComplete, summarizeM7a,
  cleanName, detailOf, noticeOf, processCheck, awakeClock, createWatcher, reporter,
};

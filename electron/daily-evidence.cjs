// 自動每日失敗時的線索（全部唯讀）：遊戲或工具是不是剛更新、一條龍都卡在哪一步、失敗前的紀錄、MaaEnd 的失敗畫面
//   一條龍：<root>\.log\log.txt（當天）、log.txt.YYYY-MM-DD（之前的，只留幾天），每行「[時:分:秒.毫秒] [檔案 行號] [等級]: 內容」
//   MaaEnd：<root>\debug\on_error\YYYY.MM.DD-HH.MM.SS.毫秒_節點.png（舊的會被它自己清掉）
//   絕區零：<遊戲>\ZenlessZoneZero_Data\Persistent\data_revision 等，登入時下載完更新才會改寫
const fs = require('node:fs');
const path = require('node:path');
const { toTw } = require('./characters.cjs');

const GAME_UPDATE_MS = 10 * 60000;
const SAME_STEP = 3; // 幾項卡在同一步才說「都卡在」
const LINES = 3;
const MAX_LOG_BYTES = 4 * 1024 * 1024;

const two = (n) => String(n).padStart(2, '0');
const ymd = (ms) => { const d = new Date(ms); return `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())}`; };
/** 紀錄裡可能有遊戲 UID：長數字一律遮掉再顯示 */
const mask = (s) => String(s || '').replace(/\d{8,}/g, '…');

/** 絕區零在這次開始後不久下載了更新 */
function zzzUpdated(gameDir, since) {
  if (!gameDir || !since) return false;
  return ['data_revision', 'res_revision'].some((n) => {
    try {
      const at = fs.statSync(path.join(gameDir, 'ZenlessZoneZero_Data', 'Persistent', n)).mtimeMs;
      return at >= since && at <= since + GAME_UPDATE_MS;
    } catch { return false; }
  });
}

/** 這次執行那一天的一條龍紀錄檔；找不到回傳 '' */
function odLogFile(root, since) {
  const dir = path.join(root, '.log');
  const day = ymd(since);
  const old = path.join(dir, `log.txt.${day}`);
  if (fs.existsSync(old)) return old;
  const now = path.join(dir, 'log.txt');
  try { return ymd(fs.statSync(now).mtimeMs) === day ? now : ''; } catch { return ''; }
}

const cache = new Map(); // 紀錄檔 → { key, lines }
function odLines(file) {
  const st = fs.statSync(file);
  const key = `${st.mtimeMs}|${st.size}`;
  if (cache.get(file)?.key === key) return cache.get(file).lines;
  if (st.size > MAX_LOG_BYTES) return [];
  const lines = [];
  for (const l of fs.readFileSync(file, 'utf8').split(/\r?\n/)) {
    const m = /^\[(\d\d):(\d\d):(\d\d)\.(\d+)\] \[[^\]]*\] \[\w+\]: (.*)$/.exec(l);
    if (m) lines.push({ ms: (Number(m[1]) * 3600 + Number(m[2]) * 60 + Number(m[3])) * 1000 + Number(m[4].slice(0, 3).padEnd(3, '0')), text: m[5] });
  }
  cache.clear(); // 只留最近看的那一個檔
  cache.set(file, { key, lines });
  return lines;
}

/** 最後幾句，連續重複的併成一句 */
function lastLines(texts) {
  const out = [];
  for (const t of texts) {
    if (out.at(-1)?.t === t) out.at(-1).n += 1;
    else out.push({ t, n: 1 });
  }
  return out.slice(-LINES).map((x) => mask(`${x.t}${x.n > 1 ? `（重複 ${x.n} 次）` : ''}`).slice(0, 160));
}

/**
 * 一條龍失敗任務的線索。成功的任務過程中也常有失敗的小步驟（例如換地圖時等不到畫面、下一次就過了），
 * 所以只看失敗任務結束前、中間沒有任何成功的那一串失敗，取最裡面（最先失敗）的一步
 * @param failed [{ id, at }]（at：任務紀錄的時間，和紀錄檔裡那一行幾乎同時）
 * @returns { step, count, lines: { id: [文字] } }；讀不到就沒有內容
 */
function odEvidence(root, since, failed) {
  const none = { step: '', count: 0, lines: {} };
  if (!root || !since || !failed.length) return none;
  let lines;
  try { const f = odLogFile(root, since); lines = f ? odLines(f) : []; } catch { return none; }
  const midnight = new Date(since).setHours(0, 0, 0, 0);
  const steps = new Map();
  const out = {};
  const time = (l) => midnight + l.ms;
  let from = lines.findIndex((l) => time(l) >= since - 2000);
  if (from < 0) return none;
  for (const t of [...failed].sort((a, b) => a.at - b.at)) {
    // 任務紀錄比紀錄檔那一行慢幾毫秒；下一個任務也緊接著開始，不能抓太寬
    if (ymd(t.at) !== ymd(since)) continue; // 過了午夜：那一段在隔天的檔案裡，拿這個檔會對到別的任務
    let end = -1;
    for (let i = from; i < lines.length && time(lines[i]) <= t.at + 200; i++) if (/^指令\[ .+? \] 执行失败/.test(lines[i].text)) end = i;
    if (end < 0) continue;
    let chain = [];
    for (let i = from; i <= end; i++) {
      const m = /^指令\[ (.+?) \] 执行(成功|失败)/.exec(lines[i].text);
      if (m) chain = m[2] === '成功' ? [] : [...chain, { name: m[1], i }];
    }
    if (chain.length > 1) steps.set(chain[0].name, (steps.get(chain[0].name) || 0) + 1);
    // 最裡面那一步失敗之後只是一層層往外回報，不用看
    const seg = lines.slice(from, chain[0].i + 1);
    from = end + 1;
    const text = lastLines(seg.filter((l) => /^指令\[/.test(l.text) && !/^指令\[ 执行应用组/.test(l.text)).map((l) => toTw(l.text.replace(/^指令\[ (.+?) \]/, '$1'))));
    if (text.length) out[t.id] = text;
  }
  const [step = '', count = 0] = [...steps].sort((a, b) => b[1] - a[1])[0] || [];
  return { step: count >= SAME_STEP ? toTw(step) : '', count: count >= SAME_STEP ? count : 0, lines: out };
}

/** MaaEnd 某一項失敗當下的畫面（那段時間裡最後一張）；找不到回傳 '' */
function meShot(root, from, at) {
  if (!root || !(from > 0) || !(at >= from)) return '';
  const dir = path.join(root, 'debug', 'on_error');
  let names = [];
  try { names = fs.readdirSync(dir); } catch { return ''; }
  let best = null;
  for (const n of names) {
    const m = /^(\d{4})\.(\d\d)\.(\d\d)-(\d\d)\.(\d\d)\.(\d\d)\.(\d+)_[\w-]+\.png$/.exec(n);
    if (!m || /IconRecognitionDiagnostic/.test(n)) continue; // 平常就會存的辨識診斷圖，不是失敗
    const t = new Date(m[1], m[2] - 1, m[3], m[4], m[5], m[6], m[7]).getTime();
    if (t >= from && t <= at + 2000 && (!best || t >= best.t)) best = { t, n };
  }
  return best ? path.join(dir, best.n) : '';
}

module.exports = { zzzUpdated, odLogFile, odEvidence, lastLines, mask, meShot };

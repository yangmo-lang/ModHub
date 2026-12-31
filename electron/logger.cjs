// 錯誤紀錄：寫到 %APPDATA%\modhub\logs\modhub.log（超過 1 MB 換成 modhub.1.log，只留一份舊的）
// 記錄：主程序未處理的例外、IPC 丟出的錯誤、介面的錯誤、console.warn / console.error、子程序意外結束
// 寫入前會把 authkey、ltoken、cookie_token、account_token、cred 等帳號憑證換成 ***，檔名裡的 UID 換成 #（scrubSecrets）
// 「設定 → 匯出診斷資訊」把版本、系統、設定（去掉金鑰、使用者名稱換成 %USERNAME%）與最近的紀錄存成一個文字檔
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { readableError } = require('./err-text.cjs');

const MAX_BYTES = 1024 * 1024;
let logDir = null;
const pending = []; // init 之前的紀錄先放這裡

const file = () => path.join(logDir, 'modhub.log');

/** 錯誤物件 / 任意值 → 一行文字（含堆疊） */
function describe(v) {
  if (v instanceof Error) return v.stack || `${v.name}: ${v.message}`;
  if (typeof v === 'string') return v;
  try { return JSON.stringify(v); } catch { return String(v); }
}

/** 把使用者資料夾換成 %USERNAME%，避免診斷資訊帶出真名 */
function redact(text, home = os.homedir(), user = os.userInfo?.().username) {
  let s = String(text);
  const esc = (v) => v.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  if (home) {
    // 涵蓋一般路徑、JSON.stringify 產生的雙反斜線路徑，以及正斜線路徑（Windows 不分大小寫）
    const forms = [...new Set([home, home.replace(/\\/g, '\\\\'), home.replace(/\\/g, '/')])];
    for (const form of forms) s = s.replace(new RegExp(esc(form), 'gi'), '%USERPROFILE%');
  }
  if (user && user.length > 2) s = s.replace(new RegExp(esc(user), 'gi'), '%USERNAME%');
  return s;
}

// 帳號憑證：網址參數、Cookie、JSON 欄位、HTTP 標頭裡出現就換成 ***（錯誤訊息常帶著完整網址或回應內容）
const SECRET_NAMES = [
  'authkey', 'auth_key', 'ltoken', 'ltoken_v2', 'cookie_token', 'cookie_token_v2', 'account_token', 'stoken',
  'ltuid', 'ltuid_v2', 'ltmid_v2', 'account_id', 'account_id_v2', 'account_mid_v2', 'login_ticket',
  'cred', 'token', 'access_token', 'refresh_token', 'game_token', 'apikey', 'api_key', 'x-rpc-cred', 'authorization',
];
// 最後一段：各家自己加前後綴的 token（u8_token、stoken_v2、e_hkrpg_token…）
const NAME_ALT = `${SECRET_NAMES.map((n) => n.replace(/[-]/g, '\\-')).join('|')}|[\\w-]{0,40}token(?:_v\\d)?`;
const SECRET_PATTERNS = [
  // name=value（網址參數、Cookie）
  new RegExp(`\\b(${NAME_ALT})=([^&;\\s"',}]+)`, 'gi'),
  // "name": "value"（JSON）
  new RegExp(`(["'](?:${NAME_ALT})["']\\s*:\\s*["'])([^"']+)`, 'gi'),
  // Name: value（HTTP 標頭）
  new RegExp(`^(\\s*(?:${NAME_ALT}|cookie)\\s*:\\s*)(.+)$`, 'gim'),
];

/** 把文字裡的帳號憑證換成 *** */
function scrubSecrets(text) {
  let s = String(text);
  s = s.replace(SECRET_PATTERNS[0], (_m, k) => `${k}=***`);
  s = s.replace(SECRET_PATTERNS[1], (_m, k) => `${k}***`);
  s = s.replace(SECRET_PATTERNS[2], (_m, k) => `${k}***`);
  s = s.replace(/\bBearer\s+[A-Za-z0-9._~+/=-]+/g, 'Bearer ***');
  s = s.replace(/(?<!\d)\d{6,}(?!\d)(?=[\w.-]*\.json\b)/gi, '#'); // 抽卡紀錄的檔名是 UID
  return s;
}

function line(level, parts, now = new Date()) {
  return `${now.toISOString()} [${level}] ${scrubSecrets(parts.map(describe).join(' '))}\n`;
}

function rotate() {
  try {
    if (fs.statSync(file()).size > MAX_BYTES) fs.renameSync(file(), path.join(logDir, 'modhub.1.log'));
  } catch {}
}

function write(level, ...parts) {
  const text = line(level, parts);
  if (!logDir) { pending.push(text); if (pending.length > 200) pending.shift(); return; }
  try {
    rotate();
    fs.appendFileSync(file(), text, 'utf8');
  } catch {}
}

function init(dir) {
  logDir = dir;
  try { fs.mkdirSync(dir, { recursive: true }); } catch {}
  if (pending.length) {
    try { fs.appendFileSync(file(), pending.join(''), 'utf8'); } catch {}
    pending.length = 0;
  }
}

/** 最近 n 行（含上一份紀錄的尾巴） */
function tail(n = 400) {
  if (!logDir) return [];
  const read = (f) => { try { return fs.readFileSync(path.join(logDir, f), 'utf8').split('\n').filter(Boolean); } catch { return []; } };
  return [...read('modhub.1.log'), ...read('modhub.log')].slice(-n);
}

const wrapped = new Set(); // wrapIpc 包過的頻道

/** console.warn / console.error 也寫進紀錄（原本的輸出照舊） */
function captureConsole(c = console) {
  for (const level of ['warn', 'error']) {
    const orig = c[level].bind(c);
    c[level] = (...args) => {
      // Electron 自己會再用 console.error 印一次 IPC 錯誤；wrapIpc 已經記過了，不重複寫
      const m = typeof args[0] === 'string' && /^Error occurred in handler for '([^']+)'/.exec(args[0]);
      if (!m || !wrapped.has(m[1])) write(level.toUpperCase(), ...args);
      orig(...args);
    };
  }
}

function captureProcess(proc = process) {
  proc.on('uncaughtException', (e) => write('FATAL', 'uncaughtException', e));
  proc.on('unhandledRejection', (e) => write('ERROR', 'unhandledRejection', e));
}

/** ipcMain.handle 包一層：處理函式丟錯時記下頻道名稱再照常丟回介面 */
function wrapIpc(ipcMain) {
  const orig = ipcMain.handle.bind(ipcMain);
  ipcMain.handle = (channel, fn) => {
    wrapped.add(channel);
    return orig(channel, async (...args) => {
      try {
        return await fn(...args);
      } catch (e) {
        write('WARN', `ipc ${channel}:`, e);
        throw readableError(e); // 紀錄留原文，畫面給看得懂的話
      }
    });
  };
  return ipcMain;
}

const SECRET = /(Enc|Key|Token|token|cookie|Cookie|secret|password)$|^nexusUser$/;

/** 診斷資訊文字檔 */
function diagnostics({ version, electron, settings, games, extra } = {}, now = new Date()) {
  const safeSettings = Object.fromEntries(Object.entries(settings || {}).filter(([k]) => !SECRET.test(k)).map(([k, v]) => [k, k === 'manualMap' ? `${Object.values(v || {}).reduce((s, m) => s + Object.keys(m || {}).length, 0)} 筆` : v]));
  const out = [
    `ModHub 診斷資訊 · ${now.toISOString()}`,
    `版本：${version || '?'} · Electron ${electron || '?'} · ${os.type()} ${os.release()} ${os.arch()} · 記憶體 ${Math.round(os.totalmem() / 1073741824)} GB`,
    '',
    '== 遊戲 ==',
    ...(games || []).map((g) => `${g.id}  ${g.available ? 'Mods 資料夾存在' : '找不到 Mods 資料夾'}  ${g.modsDir || ''}`),
    '',
    '== 設定（不含金鑰） ==',
    JSON.stringify(safeSettings, null, 2),
    ...(extra ? ['', '== 其他 ==', JSON.stringify(extra, null, 2)] : []),
    '',
    '== 最近的紀錄 ==',
    ...tail(400),
  ].join('\n');
  return redact(scrubSecrets(out)); // 舊版寫下的紀錄可能還沒遮蔽，匯出時再過一次
}

module.exports = { init, write, tail, describe, redact, scrubSecrets, captureConsole, captureProcess, wrapIpc, diagnostics, MAX_BYTES, _dir: () => logDir };

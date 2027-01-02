// 崩壞：星穹鐵道自動每日：啟動第三方工具 March7thAssistant（https://github.com/moesnow/March7thAssistant，GPL-3.0）
//
// ModHub 不包含 March7thAssistant 的任何程式碼，只用它公開的命令列入口啟動：
//   "March7th Assistant.exe" <task>（例如 main / daily / power / fight / universe）
// 設定檔優先讀取 userdata\config.yaml（新版），相容舊版根目錄 config.yaml；首次寫入前備份為 .modhub-bak。
const fs = require('node:fs');
const { badConfig } = require('./err-text.cjs');
const path = require('node:path');
const { isolated } = require('./auto-detect.cjs');
// 小助手只在 Windows 上跑：路徑偵測一律用 Windows 規則（在其他系統跑測試時結果也一樣）
const wpath = path.win32;
const yaml = require('./yaml.cjs');
const epic = require('./epic.cjs');

const EXE = 'March7th Assistant.exe';
const LAUNCHER_EXE = 'March7th Launcher.exe';
const GAME_EXE = 'StarRail.exe';
const GAME_TITLES = ['崩坏：星穹铁道', '崩壞：星穹鐵道', 'Honkai: Star Rail', 'StarRail*'];
const REPO = 'moesnow/March7thAssistant';
const PAGES = {
  github: `https://github.com/${REPO}`,
  releases: `https://github.com/${REPO}/releases`,
  home: 'https://m7a.top/',
};

// 常用命令列任務（對應 March7thAssistant main.py 的子指令）
const TASKS = [
  { id: 'main', label: '完整運行（依下方勾選項目執行）' },
  { id: 'daily', label: '每日實訓' },
  { id: 'power', label: '清理開拓力' },
  { id: 'routine', label: '日常項目' },
  { id: 'currencywars', label: '貨幣戰爭' },
  { id: 'divergent', label: '差分宇宙' },
  { id: 'universe', label: '模擬宇宙' },
  { id: 'fight', label: '鋤大地（清怪）' },
  { id: 'forgottenhall', label: '忘卻之庭（混沌回憶）' },
  { id: 'purefiction', label: '虛構敘事' },
  { id: 'apocalyptic', label: '末日幻影' },
  { id: 'redemption', label: '兌換碼' },
];

// config.yaml 的 after_finish（完成後動作）
const AFTER_FINISH = [
  { value: 'None', label: '無動作' },
  { value: 'Exit', label: '關閉遊戲並退出' },
  { value: 'Loop', label: '循環執行' },
  { value: 'Shutdown', label: '關機' },
  { value: 'Sleep', label: '睡眠' },
  { value: 'Hibernate', label: '休眠' },
  { value: 'Restart', label: '重新啟動' },
  { value: 'Logoff', label: '登出' },
  { value: 'TurnOffDisplay', label: '關閉螢幕' },
  { value: 'RunScript', label: '執行腳本' },
];

// m7aLaunchVia：'xxmi' = ModHub 先透過 XXMI 開星鐵（載入 MOD）；'m7a' = 交給三月七小助手開遊戲
const DEFAULTS = {
  m7aRoot: '',
  m7aTask: 'main',
  m7aLaunchVia: 'xxmi',
  m7aScheduleEnabled: false,
  m7aScheduleTime: '05:30',
  m7aLastRunDate: '',
  m7aLastRunAt: 0,
  m7aLastScheduleKey: '',
};

const options = (s) => ({
  ...DEFAULTS,
  ...Object.fromEntries(Object.keys(DEFAULTS).filter((k) => s?.[k] !== undefined).map((k) => [k, s[k]])),
});

const exePath = (root) => (root ? wpath.join(root, EXE) : '');
const launcherPath = (root) => (root ? wpath.join(root, LAUNCHER_EXE) : '');

/** 找出實際的 config.yaml 路徑：新版在 userdata\config.yaml，舊版在根目錄 config.yaml */
function configFile(root, { exists = fs.existsSync } = {}) {
  if (!root) return '';
  const ud = path.join(root, 'userdata', 'config.yaml');
  if (exists(ud)) return ud;
  const legacy = path.join(root, 'config.yaml');
  if (exists(legacy)) return legacy;
  // 還沒建立時：有 userdata 資料夾就指到 userdata\config.yaml
  return exists(path.join(root, 'userdata')) ? ud : legacy;
}

function checkTask(task) {
  const s = String(task || 'main').trim();
  if (!/^[a-z0-9_-]{1,32}$/i.test(s)) throw new Error(`三月七小助手任務名稱不合法：${s}`);
  return s;
}

/** 啟動參數 */
function launchArgs({ m7aTask = 'main' } = {}) {
  return [checkTask(m7aTask)];
}

/** 從 %LOCALAPPDATA%\March7thAssistant\installs.json 讀取小助手自己登記的安裝路徑（最近使用的優先） */
function readRegisteredInstalls({ localAppData = process.env.LOCALAPPDATA || '', exists = fs.existsSync, readFile = (p) => fs.readFileSync(p, 'utf8') } = {}) {
  if (!localAppData) return [];
  const file = wpath.join(localAppData, 'March7thAssistant', 'installs.json');
  if (!exists(file)) return [];
  try {
    const data = JSON.parse(readFile(file));
    const arr = Array.isArray(data) ? data : (Array.isArray(data?.installs) ? data.installs : []);
    return arr.map((x) => (typeof x === 'string' ? x : x?.path || x?.dir || x?.install_dir || '')).filter(Boolean);
  } catch {
    return [];
  }
}

/** 找 March7thAssistant：設定的資料夾 → installs.json 登記路徑 → 各磁碟與使用者目錄（含桌面／下載，往下兩層） */
function detect(
  settingsRoot,
  {
    home = process.env.USERPROFILE || '',
    localAppData = process.env.LOCALAPPDATA || '',
    drives = ['C', 'D', 'E', 'F'],
    exists = fs.existsSync,
    readdir = (d) => fs.readdirSync(d, { withFileTypes: true }),
    readFile = (p) => fs.readFileSync(p, 'utf8'),
  } = {},
) {
  const validDir = (dir) => Boolean(dir) && (exists(exePath(dir)) || exists(launcherPath(dir)));
  if (settingsRoot) return validDir(settingsRoot) ? settingsRoot : '';
  if (isolated()) return '';
  for (const reg of readRegisteredInstalls({ localAppData, exists, readFile })) {
    if (validDir(reg)) return reg;
  }
  const bases = [
    ...drives.map((d) => `${d}:\\`),
    home,
    home && wpath.join(home, 'Desktop'),
    home && wpath.join(home, '桌面'),
    home && wpath.join(home, 'Documents'),
    home && wpath.join(home, 'Downloads'),
    home && wpath.join(home, 'Games'),
  ].filter(Boolean);
  for (const base of bases) {
    let entries;
    try { entries = readdir(base); } catch { continue; }
    for (const e of entries) {
      if (!e.isDirectory() || !/march\s*7th|m7a|三月七/i.test(e.name)) continue;
      const dir = wpath.join(base, e.name);
      if (validDir(dir)) return dir;
      let inner = [];
      try { inner = readdir(dir); } catch {}
      for (const s of inner) {
        if (s.isDirectory() && validDir(wpath.join(dir, s.name))) return wpath.join(dir, s.name);
      }
    }
  }
  return '';
}

/** 找星鐵 StarRail.exe（優先從 XXMI 設定的 SRMI 遊戲資料夾） */
function findGameExe(xxmiRoot, { exists = fs.existsSync } = {}) {
  const dir = epic.xxmiGameFolder(xxmiRoot, 'SRMI');
  if (dir) {
    const p = path.join(dir, GAME_EXE);
    if (exists(p)) return p;
  }
  return '';
}

/** 讀取完整 YAML 物件 */
function readYamlDoc(root) {
  const file = configFile(root);
  if (!file || !fs.existsSync(file)) return { file, exists: false, doc: null };
  try {
    const doc = yaml.load(fs.readFileSync(file, 'utf8'), { schema: getSchema() });
    if (!doc || typeof doc !== 'object') return { file, exists: true, doc: null, error: 'config.yaml 格式異常' };
    return { file, exists: true, doc };
  } catch (e) {
    return { file, exists: true, doc: null, error: badConfig(e, 'config.yaml', '三月七小助手') };
  }
}

// 日期（例如 2026-12-01）照原文寫回，不要變成 2026-12-01T00:00:00.000Z（懶初始化，未讀寫 YAML 時不載入 js-yaml）
class RawDate { constructor(raw) { this.raw = raw; } }
let _schema = null;
const getSchema = () => (_schema ||= yaml.DEFAULT_SCHEMA.extend({ implicit: [new yaml.Type('tag:yaml.org,2002:timestamp', {
  kind: 'scalar',
  resolve: (s) => s !== null && /^\d{4}-\d\d?-\d\d?(?:(?:[Tt]|[ \t]+)\d\d?:\d\d:\d\d(?:\.\d*)?(?:[ \t]*(?:Z|[-+]\d\d?(?::\d\d)?))?)?$/.test(s),
  construct: (s) => new RawDate(s),
  instanceOf: RawDate,
  represent: (d) => d.raw,
})] }));
const dump = (v) => yaml.dump(v, { lineWidth: -1, noRefs: true, schema: getSchema() });

/**
 * 只換掉有改的最外層欄位，其他行（註解、排版）原封不動；做不到就回 null，由呼叫端整份重寫
 */
/** 只改了清單裡某幾個副本：換那幾行就好，其他行和註解不動。結構變了回 false（整段重寫） */
function patchInner(lines, from, to, was, now, noteOf) {
  const flat = (o) => o && typeof o === 'object' && !Array.isArray(o) && !(o instanceof Date);
  if (!flat(was) || !flat(now) || Object.keys(was).join('\n') !== Object.keys(now).join('\n')) return false;
  const edits = [];
  for (const key of Object.keys(now)) {
    if (dump({ [key]: was[key] }) === dump({ [key]: now[key] })) continue;
    const [next, ...more] = dump({ [key]: now[key] }).trimEnd().split('\n');
    const head = next.slice(0, next.indexOf(':') + 1);
    const hits = lines.slice(from, to).map((l, i) => [l, from + i]).filter(([l]) => l.trimStart().startsWith(head));
    if (more.length || hits.length !== 1) return false;
    const [line, at] = hits[0];
    const indent = /^\s*/.exec(line)[0];
    edits.push([at, `${indent}${next}${noteOf(line.trimStart(), key, was[key])}`]);
  }
  for (const [at, line] of edits) lines[at] = line;
  return true;
}

function patchYaml(text, doc) {
  const schema = getSchema();
  const old = yaml.load(text, { schema });
  if (!old || typeof old !== 'object' || Object.keys(old).some((k) => !(k in doc))) return null;
  const nl = text.includes('\r\n') ? '\r\n' : '\n';
  const lines = text.split(/\r?\n/);
  for (const [k, v] of Object.entries(doc)) {
    if (k in old && dump(old[k]) === dump(v)) continue;
    const block = dump({ [k]: v }).trimEnd().split('\n');
    const at = lines.findIndex((l) => l.startsWith(`${k}:`));
    if (at < 0) {
      if (k in old) return null;
      while (lines.length && !lines.at(-1).trim()) lines.pop();
      lines.push(...block, '');
      continue;
    }
    let end = at + 1;
    while (end < lines.length && (!lines[end].trim() || /^(?:\s|- |-$)/.test(lines[end]))) end++;
    while (end > at + 1 && !lines[end - 1].trim()) end--; // 後面的空行留著
    // 行尾註解留著；引號裡的「 #」不是註解，拿掉後值還一樣才算
    const noteOf = (line, key, val) => {
      for (const m of line.matchAll(/\s+#/g)) {
        try { if (dump(yaml.load(line.slice(0, m.index), { schema })) === dump({ [key]: val })) return line.slice(m.index); } catch { /* 切在引號中間 */ }
      }
      return '';
    };
    const note = end === at + 1 ? noteOf(lines[at], k, old[k]) : noteOf(lines[at], k, null);
    if (patchInner(lines, at + 1, end, old[k], v, noteOf)) continue;
    lines.splice(at, end - at, block[0] + note, ...block.slice(1));
  }
  const out = lines.join(nl);
  return dump(yaml.load(out, { schema })) === dump({ ...old, ...doc }) ? out : null;
}

/** 寫回 YAML 物件（首次修改前備份為 .modhub-bak，原子替換） */
function writeYamlDoc(file, doc) {
  const bak = `${file}.modhub-bak`;
  if (!fs.existsSync(bak)) fs.copyFileSync(file, bak);
  const tmp = `${file}.modhub-tmp`;
  let text = null;
  try { text = patchYaml(fs.readFileSync(file, 'utf8'), doc); } catch { /* 讀不懂就整份重寫 */ }
  fs.writeFileSync(tmp, text ?? dump(doc), 'utf8');
  fs.renameSync(tmp, file);
}

/** 若 config.yaml 的 game_path 為空且 XXMI 找得到 StarRail.exe，自動補上（不覆蓋已設定的路徑） */
function ensureGamePath(root, gameExe) {
  if (!root || !gameExe) return false;
  const r = readYamlDoc(root);
  if (!r.exists || !r.doc || r.doc.game_path) return false;
  r.doc.game_path = gameExe;
  writeYamlDoc(r.file, r.doc);
  return true;
}

/** GitHub 最新版的 Windows 壓縮檔（優先挑含 Full 的完整包，支援 .zip / .7z） */
function pickPackage(release) {
  const assets = release?.assets || [];
  const archives = assets.filter((a) => /\.(zip|7z)$/i.test(a.name || ''));
  const asset = archives.find((a) => /full/i.test(a.name)) || archives[0];
  if (!asset) return null;
  const digest = /^sha256:([0-9a-f]{64})$/i.exec(asset.digest || '');
  return {
    version: String(release.tag_name || '').replace(/^v/, ''),
    name: asset.name,
    url: asset.browser_download_url,
    size: asset.size || 0,
    sha256: digest ? digest[1].toLowerCase() : '',
    page: release.html_url || PAGES.releases,
  };
}

module.exports = {
  EXE,
  LAUNCHER_EXE,
  GAME_EXE,
  GAME_TITLES,
  REPO,
  PAGES,
  TASKS,
  AFTER_FINISH,
  DEFAULTS,
  options,
  exePath,
  launcherPath,
  configFile,
  checkTask,
  launchArgs,
  readRegisteredInstalls,
  detect,
  findGameExe,
  readYamlDoc,
  writeYamlDoc,
  ensureGamePath,
  pickPackage,
};

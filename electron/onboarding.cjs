// 第一次使用：找 XXMI Launcher 裝在哪裡（預設 %APPDATA%\XXMI Launcher，但很多人裝在別的磁碟）
const fs = require('node:fs');
const path = require('node:path');

const GAME_IDS = ['SRMI', 'WWMI', 'ZZMI', 'EFMI', 'GIMI'];
const NAMES = ['XXMI Launcher', 'XXMI-Launcher', 'XXMI'];

/** 一個資料夾像不像 XXMI：有啟動器 exe，或至少有一個 <遊戲>\Mods；回傳有 Mods 的遊戲 */
function inspect(root, exists = fs.existsSync) {
  const exe = exists(path.join(root, 'Resources', 'Bin', 'XXMI Launcher.exe'));
  const games = GAME_IDS.filter((g) => exists(path.join(root, g, 'Mods')));
  return exe || games.length ? { root, exe, games } : null;
}

/**
 * 使用者選的或貼上的路徑：去掉引號（檔案總管「複製路徑」會帶），選到裡面或外面一層也找得到
 * @returns { root, exe, games } | null（都不像 XXMI）
 */
function resolve(input, exists = fs.existsSync, readdir = (d) => fs.readdirSync(d, { withFileTypes: true }).filter((e) => e.isDirectory()).map((e) => e.name)) {
  const dir = cleanPath(input);
  if (!dir) return null;
  let up = dir;
  for (let i = 0; i < 4; i++) {
    const r = inspect(up, exists);
    if (r) return r;
    const parent = path.dirname(up);
    if (parent === up) break;
    up = parent;
  }
  let subs = [];
  try { subs = readdir(dir); } catch { /* 不存在 */ }
  const hits = subs.slice(0, 200).map((n) => inspect(path.join(dir, n), exists)).filter(Boolean);
  return hits.length === 1 ? hits[0] : null; // 底下有好幾個就不猜
}
const cleanPath = (p) => String(p || '').trim().replace(/^"(.*)"$/, '$1').trim();

/** 常見的安裝位置 */
function candidates(env = process.env, drives = 'CDEFGH') {
  const bases = [env.APPDATA, env.LOCALAPPDATA, env.USERPROFILE, env.ProgramFiles, env.USERPROFILE && path.join(env.USERPROFILE, 'Desktop'), env.USERPROFILE && path.join(env.USERPROFILE, 'Documents')];
  for (const d of drives) bases.push(`${d}:\\`, `${d}:\\Games`, `${d}:\\Program Files`);
  const out = [];
  for (const b of bases.filter(Boolean)) for (const n of NAMES) out.push(path.join(b, n));
  return [...new Set(out)];
}

/** 找到的 XXMI 資料夾：有 MOD 的遊戲多的排前面 */
function detect({ env = process.env, exists = fs.existsSync, drives } = {}) {
  const found = [];
  for (const c of candidates(env, drives)) {
    const r = inspect(c, exists);
    if (r && !found.some((f) => f.root.toLowerCase() === r.root.toLowerCase())) found.push(r);
  }
  return found.sort((a, b) => b.games.length - a.games.length || Number(b.exe) - Number(a.exe));
}

module.exports = { resolve, cleanPath, inspect, candidates, detect, GAME_IDS };

// 遊戲截圖當 MOD 預覽圖：找遊戲與 Windows 常見的截圖資料夾，列出最近的圖片
const fs = require('fs');
const path = require('path');

const SHOT_EXT = new Set(['.png', '.jpg', '.jpeg', '.webp']);
// 遊戲資料夾裡已知的截圖位置（相對 XXMI 設定的 game_folder）
const GAME_SUBDIRS = {
  GIMI: ['ScreenShot'],
  SRMI: ['StarRail_Data/ScreenShots', 'ScreenShots'],
  ZZMI: ['ScreenShot', 'ZenlessZoneZero_Data/ScreenShot'],
  EFMI: ['Screenshots', 'ScreenShot'],
};
const SHOT_DIR_RE = /^screen ?shots?$/i;

function isDir(p) {
  try { return fs.statSync(p).isDirectory(); } catch { return false; }
}

/** 遊戲資料夾往下 2 層找名字像 ScreenShot(s) 的資料夾 */
function findShotDirs(root, depth = 0, out = []) {
  if (!root || depth > 2) return out;
  let entries = [];
  try { entries = fs.readdirSync(root, { withFileTypes: true }); } catch { return out; }
  for (const e of entries) {
    if (!e.isDirectory()) continue;
    const p = path.join(root, e.name);
    if (SHOT_DIR_RE.test(e.name)) out.push(p);
    else if (depth < 2 && !/^(mods|shaderfixes|\.|__)/i.test(e.name)) findShotDirs(p, depth + 1, out);
  }
  return out;
}

/**
 * 可能的截圖資料夾（只回傳存在的，去重）
 * gameFolder：XXMI 設定的遊戲資料夾；home：使用者資料夾；custom：設定裡自己指定的
 */
function candidateDirs({ gameId, gameFolder, home, custom } = {}) {
  const list = [];
  if (custom) list.push(custom);
  if (gameFolder) {
    for (const rel of GAME_SUBDIRS[gameId] || []) list.push(path.join(gameFolder, rel));
    list.push(...findShotDirs(gameFolder));
  }
  if (home) {
    list.push(
      path.join(home, 'Pictures', 'Screenshots'),
      path.join(home, 'Videos', 'Captures'),
      path.join(home, 'OneDrive', 'Pictures', 'Screenshots'),
      path.join(home, 'OneDrive', '圖片', '螢幕擷取畫面'),
    );
  }
  const seen = new Set();
  return list.filter((d) => {
    const k = path.resolve(d).toLowerCase();
    if (seen.has(k) || !isDir(d)) return false;
    seen.add(k);
    return true;
  });
}

/** 這些資料夾裡最近的圖片（不往下層找），新的在前 */
function listRecent(dirs, { limit = 40 } = {}) {
  const files = [];
  for (const dir of dirs) {
    let entries = [];
    try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { continue; }
    for (const e of entries) {
      if (!e.isFile() || !SHOT_EXT.has(path.extname(e.name).toLowerCase())) continue;
      const p = path.join(dir, e.name);
      try { files.push({ path: p, name: e.name, dir, mtime: fs.statSync(p).mtimeMs }); } catch {}
    }
  }
  files.sort((a, b) => b.mtime - a.mtime);
  return files.slice(0, limit);
}

// 列過的截圖資料夾：modimg:// 只給這些資料夾（與 MOD 資料夾）裡的圖片
const known = new Set();
const remember = (dirs) => { for (const d of dirs) known.add(d); };
const knownDirs = () => [...known];

module.exports = { candidateDirs, listRecent, findShotDirs, GAME_SUBDIRS, remember, knownDirs };

// 遊戲定義與使用者設定
const fs = require('node:fs');
const path = require('node:path');
const { readJson, writeJson, isObject } = require('./json-store.cjs');
const os = require('node:os');

const APPDATA = process.env.APPDATA || path.join(os.homedir(), 'AppData', 'Roaming');
const LOCALAPPDATA = process.env.LOCALAPPDATA || path.join(os.homedir(), 'AppData', 'Local');

const GAMES = [
  { id: 'SRMI', name: '崩壞：星穹鐵道', short: '星鐵', qaqId: 'honkai-star-rail', gamebananaId: 18366 },
  { id: 'WWMI', name: '鳴潮', short: '鳴潮', qaqId: 'wuwa', gamebananaId: 20357 },
  { id: 'ZZMI', name: '絕區零', short: '絕區零', qaqId: 'zzz', gamebananaId: 19567 },
  { id: 'EFMI', name: '明日方舟：終末地', short: '終末地', qaqId: 'endfield', gamebananaId: null },
  // features：只開放這些分頁（沒寫 = 全部）。原神只有本機 MOD、線上下載、圖鑑 / 前瞻、養成計算、抽卡紀錄、戰績
  { id: 'GIMI', name: '原神', short: '原神', qaqId: 'genshin', gamebananaId: 8552, features: ['local', 'online', 'codex', 'planner', 'gacha', 'records'] },
];

/** 這個遊戲有沒有開放某個分頁（local / online / codex / planner / gacha / daily …） */
function hasFeature(gameId, feature) {
  const list = GAMES.find((g) => g.id === gameId)?.features;
  return !list || list.includes(feature);
}

// 測試用的資料夾開的（auto-detect.cjs）：預設位置也放在測試資料夾裡，不會動到真的 MOD
const TEST_DIR = process.env.MODHUB_USER_DATA;
const DEFAULT_SETTINGS = {
  xxmiRoot: TEST_DIR ? path.join(TEST_DIR, 'XXMI') : path.join(APPDATA, 'XXMI Launcher'),
  qaqRoot: TEST_DIR ? path.join(TEST_DIR, 'QAQ') : path.join(LOCALAPPDATA, 'Programs', 'QAQManagerV4'),
  lastGame: 'SRMI',
};

function settingsFile(userDataDir) {
  return path.join(userDataDir, 'settings.json');
}

function loadSettings(userDataDir) {
  // 壞檔會先試 settings.json.bak，再另存成 .corrupt-* 保留，不會被預設值蓋掉
  const raw = readJson(settingsFile(userDataDir), {}, { validate: isObject });
  // 資料夾設定一定要是文字：手動改壞或匯入奇怪的檔案時，不然會一直停在載入中，連設定都進不去
  const ok = Object.fromEntries(Object.entries(raw).filter(([k, v]) => !/(Root|Dir)$/.test(k) || typeof v === 'string'));
  return { ...DEFAULT_SETTINGS, ...ok };
}

function saveSettings(userDataDir, settings) {
  writeJson(settingsFile(userDataDir), settings, { space: 2, backup: true });
}

function modsDirFor(settings, gameId) {
  return path.join(settings.xxmiRoot, gameId, 'Mods');
}

/** 若有安裝 QAQ Manager，借用它的角色名單來辨識分類資料夾（唯讀） */
function loadKnownCategories(settings, game) {
  const set = new Set(['npc', 'ui', 'character', 'object', 'weapon', '其他', '大世界', '功能', '光錐', '光锥', '武器']);
  const file = path.join(settings.qaqRoot, 'resources', 'games', game.qaqId, 'character-config.json');
  try {
    const cfg = JSON.parse(fs.readFileSync(file, 'utf8'));
    for (const n of cfg.defaultCharacters || []) set.add(String(n).toLowerCase());
    for (const v of Object.values(cfg.manualMappings || {})) {
      if (v && v.displayName) set.add(String(v.displayName).toLowerCase());
    }
  } catch {}
  return set;
}

/** QAQ 的別名表：[{ alias, displayName, en }]（唯讀，沒裝 QAQ 就回傳空陣列） */
function loadQaqAliases(settings, game) {
  const file = path.join(settings.qaqRoot, 'resources', 'games', game.qaqId, 'character-config.json');
  try {
    const cfg = JSON.parse(fs.readFileSync(file, 'utf8'));
    return Object.entries(cfg.manualMappings || {})
      .filter(([, v]) => v && v.displayName)
      .map(([alias, v]) => ({ alias, displayName: v.displayName, en: v.canonicalEnName || '' }));
  } catch {
    return [];
  }
}

module.exports = {
  loadQaqAliases, GAMES, hasFeature, DEFAULT_SETTINGS, loadSettings, saveSettings, modsDirFor, loadKnownCategories };

// 展示櫃的對照表（id → 名稱、圖示、稀有度）：需要時向 EnkaNetwork/API-docs 下載，只留要用的語言和欄位，
// 存在 <userData>/showcase/<遊戲>.json。原始資料沒有授權聲明，所以不放進專案
const path = require('node:path');
const { readJson, writeJsonQuiet, isObject } = require('./json-store.cjs');

const BASE = 'https://raw.githubusercontent.com/EnkaNetwork/API-docs/master/store';
/** 欄位有增減就加 1，舊的本機檔案會重抓 */
const VERSION = 1;
const MAX_AGE_MS = 7 * 24 * 3600 * 1000;
const MISSING_GAP_MS = 3600 * 1000;
const LANGS = ['zh-tw', 'zh-cn', 'en'];

const map = (obj, fn) => Object.fromEntries(Object.entries(obj || {}).map(([k, v]) => [k, fn(v || {})]));
const pick = (...keys) => (v) => Object.fromEntries(keys.filter((k) => v[k] !== undefined).map((k) => [k, v[k]]));
const rows = (...keys) => (j) => map(j, pick(...keys));
const locs = (j) => Object.fromEntries(LANGS.map((l) => [l, j?.[l] || {}]));

/** 每個遊戲：資料夾、要抓的檔案、整理方式 */
const GAMES = {
  GIMI: {
    dir: 'gi', files: ['avatars', 'affixes', 'relics', 'locs'],
    build: (f) => ({ avatars: rows('Element', 'QualityType', 'NameTextMapHash', 'SideIconName')(f.avatars), affixes: map(f.affixes, (v) => v.PropType), sets: rows('Name')(f.relics?.Sets), locs: locs(f.locs) }),
  },
  SRMI: {
    dir: 'hsr', files: ['avatars', 'weapons', 'relics', 'hsr'],
    build: (f) => ({
      avatars: rows('AvatarName', 'Rarity', 'Element', 'AvatarSideIconPath')(f.avatars), weapons: rows('EquipmentName', 'Rarity', 'ImagePath')(f.weapons),
      relics: rows('Rarity', 'SetID')(f.relics?.Items), locs: locs(f.hsr),
    }),
  },
  ZZMI: {
    dir: 'zzz', files: ['avatars', 'weapons', 'equipments', 'property', 'locs'],
    build: (f) => ({
      avatars: rows('Name', 'Rarity', 'ElementTypes', 'CircleIcon')(f.avatars), weapons: rows('ItemName', 'Rarity', 'ImagePath')(f.weapons),
      items: rows('Rarity', 'SuitId')(f.equipments?.Items), suits: rows('Name', 'Icon')(f.equipments?.Suits),
      property: rows('Name', 'Format')(f.property), locs: locs(f.locs),
    }),
  },
  EFMI: {
    dir: 'ef', files: ['avatars', 'weapons', 'equips', 'locs'],
    build: (f) => ({
      avatars: rows('NameHash', 'Rarity', 'Element')(f.avatars), weapons: rows('NameHash', 'Rarity', 'Icon')(f.weapons),
      equips: rows('Rarity', 'Icon', 'SuitId', 'AttrModifiers')(f.equips?.Items), suits: rows('NameHash')(f.equips?.Suits), locs: locs(f.locs),
    }),
  },
};

/**
 * @param userData () => 資料夾
 * @param fetchJson (url) => Promise<json>
 * @returns load(gameId, { missing }) → 對照表；missing：有查不到的 id，一小時內最多為此重抓一次
 */
function createTables({ userData, fetchJson, now = Date.now }) {
  const memory = new Map();
  const triedMissing = new Map();
  const failedAt = new Map();
  const running = new Map();
  const fileOf = (gameId) => path.join(userData(), 'showcase', `${GAMES[gameId].dir}.json`);

  const read = (gameId) => {
    if (!memory.has(gameId)) {
      const saved = readJson(fileOf(gameId), () => null, { validate: isObject, soft: true });
      if (saved?.version === VERSION) memory.set(gameId, saved);
    }
    return memory.get(gameId);
  };

  async function download(gameId) {
    const { dir, files, build } = GAMES[gameId];
    const got = await Promise.all(files.map((f) => fetchJson(`${BASE}/${dir}/${f}.json`)));
    if (got.some((x) => !isObject(x))) throw new Error('資料格式不對');
    const table = { version: VERSION, savedAt: now(), ...build(Object.fromEntries(files.map((f, i) => [f, got[i]]))) };
    memory.set(gameId, table);
    writeJsonQuiet(fileOf(gameId), table);
    return table;
  }

  async function load(gameId, { missing = false } = {}) {
    const old = read(gameId);
    if (old) {
      const stale = now() - old.savedAt > MAX_AGE_MS;
      // 剛下載的表一定是最新的，不用為了查不到的 id 再抓
      const retry = missing && now() - Math.max(old.savedAt, triedMissing.get(gameId) || 0) >= MISSING_GAP_MS;
      // 剛失敗過就先用舊的，不要每次查詢都等下載逾時
      if ((!stale && !retry) || now() - (failedAt.get(gameId) ?? -Infinity) < MISSING_GAP_MS) return old;
      if (missing) triedMissing.set(gameId, now());
    }
    if (!running.has(gameId)) running.set(gameId, download(gameId).finally(() => running.delete(gameId)));
    try {
      return await running.get(gameId);
    } catch (e) {
      failedAt.set(gameId, now());
      if (old) return old;
      throw new Error(`下載角色資料對照表失敗，請檢查網路後再試（${e.message}）`);
    }
  }

  return { load, clearMemory: () => memory.clear() };
}

module.exports = { createTables, GAMES, VERSION };

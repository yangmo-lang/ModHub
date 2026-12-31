// 養成資料的磁碟快取：離線、或資料來源掛掉時仍算得出來
//
// 每個遊戲一個檔案 <dir>/<gameId>.json：{ entries: { key: { version, at, data } } }
// 版本相同且未過期直接用；版本更新或過期就重抓，抓不到才退回舊的（回傳 staleAt 讓畫面講明）
const path = require('node:path');
const { readJson, writeJson, isObject } = require('../json-store.cjs');

const DAY = 24 * 3600 * 1000;
const SCHEMA = 1; // nanoka.cjs 轉出的模型格式有變時加 1，舊快取才會重抓

function createCache(dirOf, { now = Date.now, freshMs = 7 * DAY, maxStaleMs = 90 * DAY, maxEntries = 300, maxBytes = 8 * 1024 * 1024 } = {}) {
  const fileOf = (gameId) => path.join(dirOf(), `${String(gameId).replace(/[^\w-]/g, '_')}.json`);
  const mem = new Map(); // gameId → entries 記憶體快取，避免每次查詢重讀數 MB JSON
  const read = (gameId) => {
    if (mem.has(gameId)) return mem.get(gameId);
    const data = readJson(fileOf(gameId), () => null, { validate: isObject, soft: true });
    const entries = data?.schema === SCHEMA && isObject(data.entries) ? data.entries : {};
    mem.set(gameId, entries);
    return entries;
  };
  // 超過上限時丟最舊的
  const write = (gameId, entries) => {
    const kept = {};
    let bytes = 0;
    let count = 0;
    for (const [key, e] of Object.entries(entries).sort((a, b) => b[1].at - a[1].at)) {
      const size = Buffer.byteLength(JSON.stringify(e));
      if (count >= maxEntries || bytes + size > maxBytes) continue;
      kept[key] = e;
      bytes += size;
      count++;
    }
    mem.set(gameId, kept);
    // 快取寫不進去（磁碟滿、被鎖住）不該讓計算失敗
    try { writeJson(fileOf(gameId), { schema: SCHEMA, entries: kept }); } catch {}
  };

  /** 回傳 { data, staleAt? }；load() 抓不到又沒有可用的舊資料時丟出 load 的錯誤 */
  async function get(gameId, key, version, load) {
    const old = read(gameId)[key];
    if (old && old.version === version && now() - old.at < freshMs) return { data: old.data };
    let data;
    try {
      data = await load();
    } catch (e) {
      if (old && now() - old.at < maxStaleMs) return { data: old.data, staleAt: old.at };
      throw e;
    }
    // 下載期間可能有別的項目寫進去，用最新記憶體狀態合併
    write(gameId, { ...read(gameId), [key]: { version, at: now(), data } });
    return { data };
  }

  /** 手動重新整理：下次一定重抓，但保留舊資料當離線備援 */
  function expire(gameId) {
    const entries = read(gameId);
    if (!Object.keys(entries).length) return;
    for (const e of Object.values(entries)) e.version = null;
    write(gameId, entries);
  }

  /** 釋放記憶體快取（不刪磁碟檔） */
  function clear() { mem.clear(); }

  return { get, expire, clear };
}

module.exports = { createCache };

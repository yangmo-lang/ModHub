// 養成資料的磁碟快取：離線、或資料來源掛掉時仍算得出來
//
// 每個遊戲一個檔案 <dir>/<gameId>.json：{ entries: { key: { version, at, data } } }
// 版本相同且未過期直接用；版本更新或過期就重抓，抓不到、或等太久才退回舊的（回傳 staleAt 讓畫面講明），
// 等太久的在背景抓完再寫進快取
const path = require('node:path');
const { isTransient } = require('../net.cjs');
const { readJson, writeJson, isObject } = require('../json-store.cjs');

const DAY = 24 * 3600 * 1000;
const SCHEMA = 1; // nanoka.cjs 轉出的模型格式有變時加 1，舊快取才會重抓

function createCache(dirOf, { now = Date.now, freshMs = 7 * DAY, maxStaleMs = 90 * DAY, maxEntries = 300, maxBytes = 8 * 1024 * 1024, staleWaitMs = 4000, waitMs = 10000 } = {}) {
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

  // 有舊資料的項目合起來最多等 staleWaitMs：幾十個目標各等一次，加起來還是會等很久。
  // 抓到任何一個就重新計算；過一分鐘也重來，網路恢復後才會再等新的
  let waitingSince = 0;
  const waitLeft = () => {
    if (!waitingSince || now() - waitingSince > 60000) waitingSince = now();
    return staleWaitMs - (now() - waitingSince);
  };
  const jobs = new Map(); // 進行中的下載：同一項不重複抓
  let queue = []; // 等背景抓的：同時最多 4 個
  const pump = () => { while (queue.length && jobs.size < 4) queue.shift()(); };
  /** @param job (id) => 下載並寫進快取 */
  const start = (id, job) => {
    if (jobs.has(id)) return jobs.get(id);
    const p = job()
      .catch((e) => { if (isTransient(e)) queue = []; throw e; }) // 網路不通：排隊的也別試了，下次要用時再說
      .finally(() => { if (jobs.get(id) === p) jobs.delete(id); pump(); });
    p.catch(() => {}); // 等太久先走了的話，失敗沒有人接
    jobs.set(id, p);
    return p;
  };
  const LATE = Symbol('late');
  const within = async (p, ms) => {
    let timer;
    try { return await Promise.race([p, new Promise((r) => { timer = setTimeout(r, ms, LATE); })]); } finally { clearTimeout(timer); }
  };

  /**
   * 回傳 { data, staleAt? }；load() 抓不到又沒有可用的舊資料時丟出 load 的錯誤
   * @param onFresh 先給了舊資料、背景才抓到新的時呼叫
   */
  async function get(gameId, key, version, load, { onFresh } = {}) {
    const old = read(gameId)[key];
    if (old && old.version === version && now() - old.at < freshMs) return { data: old.data };
    const job = async () => {
      const data = await load();
      waitingSince = 0;
      // 下載期間可能有別的項目寫進去，用最新記憶體狀態合併
      write(gameId, { ...read(gameId), [key]: { version, at: now(), data } });
      return data;
    };
    if (!old || now() - old.at >= maxStaleMs) {
      const data = await within(start(`${gameId}:${key}`, job), waitMs); // 逾時後按重試會接上同一個下載，不用從頭來
      if (data === LATE) throw Object.assign(new Error(`連線逾時（遊戲資料 超過 ${Math.round(waitMs / 1000)} 秒沒有回應）`), { code: 'ETIMEDOUT', timeout: true });
      return { data };
    }
    const stale = { data: old.data, staleAt: old.at };
    const id = `${gameId}:${key}`;
    const later = () => { start(id, job).then(() => onFresh?.(), () => {}); };
    const left = waitLeft();
    if (left <= 0) { queue.push(later); pump(); return stale; }
    try {
      const data = await within(start(id, job), left);
      if (data !== LATE) return { data };
    } catch { return stale; }
    later(); // 接著等同一個下載
    return stale;
  }

  /** 手動重新整理：下次一定重抓，但保留舊資料當離線備援 */
  function expire(gameId) {
    const entries = read(gameId);
    if (!Object.keys(entries).length) return;
    for (const e of Object.values(entries)) e.version = null;
    write(gameId, entries);
    // 卡住的舊下載不要接著等，重新連一次
    jobs.clear();
    queue = [];
    waitingSince = 0;
  }

  /** 釋放記憶體快取（不刪磁碟檔） */
  function clear() { mem.clear(); }

  return { get, expire, clear };
}

module.exports = { createCache };

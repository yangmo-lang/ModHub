// 網路讀不到時的後備：把最近一次成功的結果存在本機，失敗時改回傳那份並標記時間
const fs = require('node:fs');
const path = require('node:path');
const { isTransient } = require('./net.cjs');

/** file：JSON 檔；max：最多留幾筆（最舊的先丟） */
function createCache(file, { max = 40 } = {}) {
  const read = () => { try { return JSON.parse(fs.readFileSync(file, 'utf8')) || {}; } catch { return {}; } };
  return {
    get(key) { return read()[key] || null; },
    put(key, value, at = Date.now()) {
      const all = read();
      all[key] = { at, value };
      const keys = Object.keys(all).sort((a, b) => all[b].at - all[a].at);
      for (const k of keys.slice(max)) delete all[k];
      try {
        fs.mkdirSync(path.dirname(file), { recursive: true });
        fs.writeFileSync(file, JSON.stringify(all));
      } catch {}
    },
  };
}

/**
 * 先試網路；成功就存起來。網路類錯誤（斷線、逾時、5xx）且有存過 → 回傳舊資料並加上
 * stale: { at, error }，畫面可以註明「這是 X 時候的資料」。其他錯誤照樣丟出。
 */
async function withFallback(cache, key, fn, { canStore = true } = {}) {
  try {
    const value = await fn();
    if (canStore) cache.put(key, value);
    return value;
  } catch (e) {
    const hit = isTransient(e) ? cache.get(key) : null;
    if (!hit) throw e;
    return { ...hit.value, stale: { at: hit.at, error: e.message || String(e) } };
  }
}

module.exports = { createCache, withFallback };

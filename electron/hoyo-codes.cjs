// 自動尋找米哈遊（星鐵 / 絕區零 / 原神）有效兌換碼
//
// 同時查詢兩個社群維護的開源 JSON 來源並合併去重，任一來源暫時異常時仍可正常運作：
// 1. https://hoyo-codes.seria.moe/codes?game={hkrpg|nap|genshin}（會定期驗證有效狀態 status === 'OK'）
// 2. https://db.hashblen.com/codes（單一 JSON 包含 genshin / hsr / zzz）
const net = require('./net.cjs');

const SERIA_GAME = { SRMI: 'hkrpg', ZZMI: 'nap', GIMI: 'genshin' };
const HASHBLEN_GAME = { SRMI: 'hsr', ZZMI: 'zzz', GIMI: 'genshin' };
const CODE_RE = /^[A-Z0-9]{5,20}$/;
const CACHE_MS = 15 * 60 * 1000;
const FETCH_OPTS = { timeout: 10000, headers: { Accept: 'application/json' } };

/** 整理獎勵文字：把分號與多餘空白整理成易讀字串 */
function formatRewards(raw) {
  return String(raw || '')
    .replace(/\u00a0/g, ' ')
    .replace(/\s*;\s*/g, '、')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 140);
}

/** 解析 seria.moe 回傳的 JSON → [{ code, rewards, source }] */
function parseSeria(json) {
  const list = Array.isArray(json?.codes) ? json.codes : [];
  const out = [];
  for (const item of list) {
    if (!item || (item.status && String(item.status).toUpperCase() !== 'OK')) continue;
    const code = String(item.code || '').trim().toUpperCase();
    if (!CODE_RE.test(code)) continue;
    out.push({ code, rewards: formatRewards(item.rewards), source: 'seria.moe' });
  }
  return out;
}

/** 解析 db.hashblen.com/codes 回傳的 JSON → [{ code, rewards, source }] */
function parseHashblen(json, gameId) {
  const key = HASHBLEN_GAME[gameId];
  const list = key && Array.isArray(json?.[key]) ? json[key] : [];
  const out = [];
  for (const item of list) {
    const code = String(item?.code || '').trim().toUpperCase();
    if (!CODE_RE.test(code)) continue;
    out.push({ code, rewards: formatRewards(item.description || item.rewards), source: 'hashblen.com' });
  }
  return out;
}

/** 合併多來源清單並以 code 去重（優先保留有獎勵說明的那筆） */
function mergeCodes(...lists) {
  const byCode = new Map();
  for (const list of lists) {
    for (const item of list || []) {
      if (!item?.code || !CODE_RE.test(item.code)) continue;
      const prev = byCode.get(item.code);
      if (!prev) {
        byCode.set(item.code, { code: item.code, rewards: item.rewards || '', sources: [item.source].filter(Boolean) });
      } else {
        if (!prev.rewards && item.rewards) prev.rewards = item.rewards;
        if (item.source && !prev.sources.includes(item.source)) prev.sources.push(item.source);
      }
    }
  }
  return [...byCode.values()];
}

const cache = new Map(); // gameId → { at, data }
let hashblenCache = { at: 0, json: null };

/**
 * 抓取某款遊戲目前網路上有效的兌換碼
 * @returns Promise<{ gameId, codes: [{ code, rewards, sources }], fetchedAt, sources: string[], partialError?: string }>
 */
async function fetchActiveCodes(gameId, { force = false, fetchJson = net.fetchJson, now = Date.now() } = {}) {
  const seriaKey = SERIA_GAME[gameId];
  if (!seriaKey) throw new Error('這個遊戲不支援自動搜尋兌換碼');
  const hit = cache.get(gameId);
  if (!force && hit && now - hit.at < CACHE_MS) return hit.data;

  const getHashblen = async () => {
    if (!force && hashblenCache.json && now - hashblenCache.at < CACHE_MS) return hashblenCache.json;
    const j = await fetchJson('https://db.hashblen.com/codes', FETCH_OPTS);
    hashblenCache = { at: now, json: j };
    return j;
  };

  const [seriaRes, hashRes] = await Promise.allSettled([
    fetchJson(`https://hoyo-codes.seria.moe/codes?game=${seriaKey}`, FETCH_OPTS),
    getHashblen(),
  ]);

  const seriaList = seriaRes.status === 'fulfilled' ? parseSeria(seriaRes.value) : [];
  const hashList = hashRes.status === 'fulfilled' ? parseHashblen(hashRes.value, gameId) : [];
  const sources = [
    ...(seriaRes.status === 'fulfilled' ? ['seria.moe'] : []),
    ...(hashRes.status === 'fulfilled' ? ['hashblen.com'] : []),
  ];
  if (!sources.length) {
    const err = seriaRes.reason || hashRes.reason;
    throw new Error(`無法取得最新兌換碼（${err?.message || '網路連線失敗'}）`);
  }

  const data = {
    gameId,
    codes: mergeCodes(seriaList, hashList),
    fetchedAt: now,
    sources,
    ...(sources.length < 2 && { partialError: '部分來源暫時連不上，已由備援來源補齊' }),
  };
  cache.set(gameId, { at: now, data });
  return data;
}

function clearCache() {
  cache.clear();
  hashblenCache = { at: 0, json: null };
}

module.exports = { SERIA_GAME, HASHBLEN_GAME, formatRewards, parseSeria, parseHashblen, mergeCodes, fetchActiveCodes, clearCache };

// 終末地武器基質詞條：每把武器要哪三個詞條、哪個重度能量淤積點刷得到
// 資料是 MaaEnd（AGPL-3.0）的，不放進 ModHub：執行時讀使用者安裝的 MaaEnd，沒有才從它的 GitHub 下載、存進快取
const fs = require('node:fs');
const path = require('node:path');
const net = require('./net.cjs');
const { writeJsonQuiet } = require('./json-store.cjs');
const { toTw } = require('./characters.cjs');
const { parseJsonc } = require('./maaend.cjs');

const RAW = 'https://raw.githubusercontent.com/MaaEnd/MaaEnd/v2/assets/data/EssenceFilter/';
const FILES = ['weapons_output.json', 'skill_pools.json', 'locations.json'];
const VERSION_FILE = 'matcher_config.json';
const MAX_BYTES = 8 * 1024 * 1024;
const MAX_AGE = 7 * 24 * 3600 * 1000;
const FAIL = '讀不到基質詞條資料：請確認網路，或安裝 / 更新 MaaEnd 後再試';

const str = (s) => String(s ?? '').trim();

// 詞條名稱常比技能名稱短（「寒冷傷害提升」→「寒冷」、「終結技蓄能效率提升」→「終結技蓄能」）
const SUFFIX = /(提升|提高|傷害|伤害|效率)$/;

/** 武器技能名稱（例如「攻擊提升·小」）對應到哪個詞條：取「·」前面，先原樣比，對不到就一次去掉一個字尾再比 */
function findTerm(pool, key, skill) {
  for (let name = str(str(skill).split(/[·・：:]/)[0]); name; name = name.replace(SUFFIX, '')) {
    const hit = pool.find((t) => t[key] === name);
    if (hit) return hit;
    if (!SUFFIX.test(name)) break;
  }
  return null;
}

/** 三個原始檔 → 整理好的資料；complete = 4★ 以上的武器全部對得到三個詞條。幾乎讀不懂就丟錯 */
function build(weapons, pools, locations, config) {
  // 原始編號每一欄各自從 1 開始，會重號：前面加上欄位
  const slots = [1, 2, 3].map((n) => (pools?.[`slot${n}`] || []).map((t) => ({ id: `${n}-${t.id}`, raw: t.id, tc: str(t.tc), cn: str(t.cn), en: str(t.en) })));
  if (slots.some((s) => !s.length) || !Array.isArray(locations) || !locations.length) throw new Error('基質詞條資料格式不對');
  const spots = locations.map((l) => {
    const cn = str(l.name).replace(/^重度能量淤积点[·・]\s*/, '');
    return { tc: toTw(cn), cn, slot2: l.slot2_ids || [], slot3: l.slot3_ids || [] };
  }).filter((l) => l.cn && l.slot2.length && l.slot3.length);

  const list = [];
  let high = 0;
  let missed = 0;
  for (const [id, w] of Object.entries(weapons || {})) {
    const rarity = Number(w?.rarity) || 0;
    const count = w?.skills?.CN?.length || w?.skills?.TC?.length || 0;
    const where = count === 2 ? [0, 2] : [0, 1, 2]; // 3★ 只有兩個技能：第一、第三欄
    const terms = where.map((slot, i) => findTerm(slots[slot], 'tc', w?.skills?.TC?.[i]) || findTerm(slots[slot], 'cn', w?.skills?.CN?.[i]));
    const ok = count >= 2 && terms.every(Boolean);
    if (rarity >= 4) {
      high++;
      if (!ok || count !== 3) missed++;
    }
    if (!ok) continue;
    const cn = str(w.names?.CN);
    list.push({
      id, cn, tc: str(w.names?.TC) || toTw(cn), en: str(w.names?.EN), rarity, type: str(w.weapon_type), terms: terms.map((t) => t.id),
      places: count === 3 ? spots.flatMap((p, i) => (p.slot2.includes(terms[1].raw) && p.slot3.includes(terms[2].raw) ? [i] : [])) : [],
    });
  }
  if (!spots.length || !list.length || missed * 2 > high) throw new Error('基質詞條資料格式不對');
  return {
    complete: !missed && spots.length === locations.length,
    data: { version: str(config?.data_version), slots: slots.map((s) => s.map(({ raw, ...t }) => t)), places: spots.map(({ tc, cn }) => ({ tc, cn })), weapons: list },
  };
}

const memo = new Map(); // root → { key, data }

/** 讀安裝好的 MaaEnd；沒有或讀不懂回傳 null */
function fromInstalled(root) {
  if (!root) return null;
  const dir = path.join(root, 'data', 'EssenceFilter');
  const mtime = (f) => { try { return fs.statSync(path.join(dir, f)).mtimeMs; } catch { return 0; } };
  const key = [...FILES, VERSION_FILE].map(mtime).join('|');
  const hit = memo.get(root);
  if (hit?.key === key) return hit.data;
  const read = (f) => parseJsonc(fs.readFileSync(path.join(dir, f), 'utf8'));
  let data = null;
  try {
    let config = null;
    try { config = read(VERSION_FILE); } catch {}
    data = build(...FILES.map(read), config).data;
  } catch {}
  memo.set(root, { key, data });
  return data;
}

async function fetchLimited(url) {
  const r = await net.retryFetch(url, { headers: { 'User-Agent': net.UA } }, { tries: 2, timeoutMs: 20000 });
  if (!r.ok) throw new Error(`HTTP ${r.status}`);
  const chunks = [];
  let size = 0;
  for await (const c of r.body) {
    size += c.length;
    if (size > MAX_BYTES) throw new Error('基質詞條資料太大');
    chunks.push(c);
  }
  return Buffer.concat(chunks).toString('utf8');
}

const cacheFile = (userDataDir) => path.join(userDataDir, 'codex', 'essence.json');

function readCache(file) {
  try {
    const j = JSON.parse(fs.readFileSync(file, 'utf8'));
    return j.data?.slots?.length === 3 && j.data.places?.length && j.data.weapons?.length ? j : null;
  } catch { return null; }
}

async function download(fetchText) {
  const get = async (f) => parseJsonc(await fetchText(RAW + f));
  const [weapons, pools, locations, config] = await Promise.all([...FILES.map(get), get(VERSION_FILE).catch(() => null)]);
  return build(weapons, pools, locations, config);
}

const pending = new Map(); // 快取檔 → 下載中的 promise

/**
 * 依序：安裝的 MaaEnd → 7 天內的快取 → GitHub → 舊快取
 * @returns { source: 'maaend'|'github'|'cache', version, slots, places, weapons }
 */
async function load({ root, userDataDir, fetchText = fetchLimited, now = Date.now() }) {
  const installed = fromInstalled(root);
  if (installed) return { source: 'maaend', ...installed };
  const file = cacheFile(userDataDir);
  const cached = readCache(file);
  if (cached && now - cached.fetchedAt < MAX_AGE) return { source: 'cache', ...cached.data };
  let job = pending.get(file);
  if (!job) {
    job = download(fetchText).then((r) => {
      if (r.complete) writeJsonQuiet(file, { fetchedAt: now, data: r.data });
      return r;
    }).finally(() => pending.delete(file));
    pending.set(file, job);
  }
  try {
    const r = await job;
    // 新資料有缺：有舊的完整快取就先用舊的
    if (!r.complete && cached) return { source: 'cache', ...cached.data };
    return { source: 'github', ...r.data };
  } catch (e) {
    if (cached) return { source: 'cache', ...cached.data };
    throw new Error(`${FAIL}（${e.message}）`);
  }
}

module.exports = { load, build };

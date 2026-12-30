// 終末地武器基質詞條：每把武器要哪三個詞條、哪個重度能量淤積點刷得到
// 資料是 MaaEnd（AGPL-3.0）的，不放進 ModHub：執行時讀使用者安裝的 MaaEnd 和它 GitHub 上最新的（存進快取），用比較新的那份
// GitHub 上的常常先有前瞻武器，安裝的要等下一版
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
const MAX_AGE = 24 * 3600 * 1000;
const RETRY_AFTER = 10 * 60 * 1000; // 連不上時這段時間內不再試
const WAIT = 5000; // 有安裝的可以用時，最多等 GitHub 這麼久
const FAIL = '讀不到基質詞條資料：請確認網路，或安裝 / 更新 MaaEnd 後再試';

const str = (s) => String(s ?? '').trim();

const UNKNOWN = /^(未知|unknown)?$/i; // 前瞻武器還沒公布的技能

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
  const slots = [1, 2, 3].map((n) => (pools?.[`slot${n}`] || []).map((t) => ({ id: `${n}-${t.id}`, raw: t.id, tc: str(t.tc), cn: str(t.cn), en: str(t.en) })).filter((t) => !UNKNOWN.test(t.tc))); // MaaEnd 把「未知」也列成一種詞條
  if (slots.some((s) => !s.length) || !Array.isArray(locations) || !locations.length) throw new Error('基質詞條資料格式不對');
  const spots = locations.map((l) => {
    const cn = str(l.name).replace(/^重度能量淤积点[·・]\s*/, '');
    return { id: str(l.level_id).replace(/^modhub_off_/, ''), tc: toTw(cn), cn, slot2: l.slot2_ids || [], slot3: l.slot3_ids || [] };
  }).filter((l) => l.cn && l.slot2.length && l.slot3.length);

  const list = [];
  let high = 0;
  let missed = 0;
  for (const [id, w] of Object.entries(weapons || {})) {
    if (id.startsWith('wpn_modhub_')) continue; // 我們加的副本（maaend-extra.cjs）
    const rarity = Number(w?.rarity) || 0;
    const count = w?.skills?.CN?.length || w?.skills?.TC?.length || 0;
    const where = count === 2 ? [0, 2] : [0, 1, 2]; // 3★ 只有兩個技能：第一、第三欄
    const terms = where.map((slot, i) => findTerm(slots[slot], 'tc', w?.skills?.TC?.[i]) || findTerm(slots[slot], 'cn', w?.skills?.CN?.[i]));
    // 還沒公布的詞條記成 null，其他的照樣列；至少要知道一個
    const hidden = where.map((slot, i) => UNKNOWN.test(str(w?.skills?.TC?.[i])) && UNKNOWN.test(str(w?.skills?.CN?.[i])));
    const ok = count >= 2 && terms.some(Boolean) && terms.every((t, i) => t || hidden[i]);
    if (rarity >= 4) {
      high++;
      if (!ok || count !== 3) missed++;
    }
    if (!ok) continue;
    const cn = str(w.names?.CN);
    list.push({
      id, cn, tc: str(w.names?.TC) || toTw(cn), en: str(w.names?.EN), rarity, type: str(w.weapon_type), terms: terms.map((t) => t?.id ?? null),
      places: count === 3 && terms[1] && terms[2] ? spots.flatMap((p, i) => (p.slot2.includes(terms[1].raw) && p.slot3.includes(terms[2].raw) ? [i] : [])) : [],
    });
  }
  if (!spots.length || !list.length || missed * 2 > high) throw new Error('基質詞條資料格式不對');
  return {
    complete: !missed && spots.length === locations.length,
    data: { version: str(config?.data_version), slots: slots.map((s) => s.map(({ raw, ...t }) => t)), places: spots.map(({ id, tc, cn }) => ({ id, tc, cn })), weapons: list },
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
  // raw：五星以上的原文，安裝的 MaaEnd 還沒收錄時可以補進去（maaend-extra.cjs）
  const raw = Object.fromEntries(Object.entries(weapons || {}).filter(([, w]) => Number(w?.rarity) >= 5));
  return { ...build(weapons, pools, locations, config), raw };
}

/** GitHub 上的武器原文（快取裡的，不連網） */
const onlineWeapons = (userDataDir) => readCache(cacheFile(userDataDir))?.raw || {};

/** 用安裝的 MaaEnd 的詞條與地點資料看這把能不能刷：三個詞條都認得、有地方掉。資料讀不到會丟錯，不能當成「都不能刷」 */
function usableIn(root) {
  const dir = path.join(root, 'data', 'EssenceFilter');
  const [pools, locations] = ['skill_pools.json', 'locations.json'].map((f) => parseJsonc(fs.readFileSync(path.join(dir, f), 'utf8')));
  return (id, w) => {
    try {
      const got = build({ [id]: w }, pools, locations).data.weapons[0];
      return got.terms.every(Boolean) && got.places.length > 0;
    } catch { return false; }
  };
}

const pending = new Map(); // 快取檔 → 下載中的 promise

/**
 * version 是「2026-11-25 09:47:47 UTC」這種格式，照字比就是照時間比；沒有版本的當作最舊。
 * MaaEnd 補前瞻武器時不一定會改版本，版本一樣就看誰已知的詞條多
 */
const knownTerms = (d) => d.weapons.reduce((n, w) => n + w.terms.filter((t) => t != null).length, 0);
const newer = (a, b) => (a.version || '') > (b.version || '') || ((a.version || '') === (b.version || '') && knownTerms(a) > knownTerms(b));
const failedAt = new Map(); // 快取檔 → 上次連不上的時間

/**
 * 安裝的 MaaEnd 和 GitHub 最新的（一天內的快取就不重抓），用比較新的
 * @returns { source: 'maaend'|'github'|'cache', version, slots, places, weapons }
 */
async function load({ root, userDataDir, fetchText = fetchLimited, now = Date.now(), waitMs = WAIT }) {
  const installed = fromInstalled(root);
  if (!installed) return loadOnline({ userDataDir, fetchText, now });
  const mine = { source: 'maaend', ...installed };
  const file = cacheFile(userDataDir);
  const pick = (r) => (r && newer(r, installed) ? r : mine);
  const cached = readCache(file);
  if (now - (failedAt.get(file) ?? -Infinity) < RETRY_AFTER) return pick(cached && { source: 'cache', ...cached.data });
  const online = loadOnline({ userDataDir, fetchText, now }).then((r) => { if (r.source === 'github') failedAt.delete(file); return r; }).catch(() => { failedAt.set(file, now); return null; });
  let timer;
  const late = new Promise((r) => { timer = setTimeout(() => { failedAt.set(file, now); r(cached && { source: 'cache', ...cached.data }); }, waitMs); }); // 沒回應的也先別再等
  return pick(await Promise.race([online, late]).finally(() => clearTimeout(timer)));
}

/** 一天內的快取 → GitHub → 舊快取 */
async function loadOnline({ userDataDir, fetchText, now }) {
  const file = cacheFile(userDataDir);
  const cached = readCache(file);
  if (cached?.raw && cached.data.places[0].id && now - cached.fetchedAt < MAX_AGE) return { source: 'cache', ...cached.data };
  let job = pending.get(file);
  if (!job) {
    job = download(fetchText).then((r) => {
      if (r.complete) writeJsonQuiet(file, { fetchedAt: now, data: r.data, raw: r.raw });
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
    if (cached) { failedAt.set(file, now); return { source: 'cache', ...cached.data }; }
    throw new Error(`${FAIL}（${e.message}）`);
  }
}

module.exports = { load, build, onlineWeapons, usableIn };

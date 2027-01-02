// MOD 衝突偵測：讀啟用中 MOD 的 ini，找出 [TextureOverride…] 用到同一個 hash 的 MOD
// 3DMigoto 同一個 hash 只會套用一個（或互相覆蓋），兩個 MOD 改到同一個模型 / 貼圖時就會打架。
// 只看 TextureOverride：ShaderOverride 常是共用的修正，算進來會誤報太多。
// 只算「會搶」的區段（見 parseOverrideHashes 的 exclusive）：設了 match_priority 的、只設變數的偵測區段不算，
// 同一個 hash 但 match_first_index / match_index_count 不同（不同部位）也不算；其中一邊沒寫就是整個 hash 都套用，和每個部位都會搶。
// 略過 DISABLED 開頭的 ini 與資料夾（3DMigoto 也略過），依檔案大小 + 修改時間快取。只讀不寫。
const fs = require('node:fs');
const dirCache = require('./dir-cache.cjs');
const { decodeIni, listAllInis } = require('./keybinds.cjs');

const MAX_SIZE = 16 * 1024 * 1024;
const MAJOR_RATIO = 0.25; // 比較小的那個 MOD 有這個比例以上被搶，才算嚴重

// 不算「改到東西」的行：比對條件、變數、流程控制（其他像 this / ib / vb0 / ps-t0 / handling / run / draw… 才算）
const PASSIVE_LINE = /^(?:(?:hash|match_\w+|filter_index|allow_duplicate_hash|checktextureoverride|if|elif|else|endif)\b|(?:(?:pre|post|local)\s+)*\$[^=]+=|local\s+\$)/i; // namespace 裡可以有空白和中文

/**
 * 一個 ini 的 TextureOverride 區段
 * @returns [{ section, hash, key, exclusive }]
 *   key：hash + match_first_index + match_index_count（同一個 hash 的不同部位不算同一個）
 *   exclusive：會跟別的 MOD 搶的區段 —— 有實際替換或繪製，而且沒有設 match_priority / allow_duplicate_hash
 *   （有設的是作者安排好可以並存的，例如終末地 EFMI 的共用貼圖、光錐動畫的偵測區段；只設變數的是偵測用，不會互相蓋掉）
 */
function parseOverrideHashes(text) {
  const out = [];
  let cur = null;
  const finish = () => {
    if (!cur || !cur.hash) return;
    const key = [cur.hash, cur.firstIndex ?? '', cur.indexCount ?? ''].join('|');
    out.push({ section: cur.section, hash: cur.hash, key, exclusive: cur.acts && !cur.coexist });
  };
  for (const raw of String(text || '').split(/\r?\n/)) {
    const line = raw.replace(/;.*$/, '').trim();
    if (!line) continue;
    const sec = /^\[([^\]]+)/.exec(line); // 沒有「]」時 3DMigoto 用整行當名稱
    if (sec) {
      finish();
      cur = /^textureoverride/i.test(sec[1].trim()) ? { section: sec[1].trim(), hash: null, acts: false, coexist: false } : null;
      continue;
    }
    if (!cur) continue;
    const kv = /^([\w$.\\-]+)\s*=\s*(.*)$/.exec(line);
    const k = kv ? kv[1].toLowerCase() : '';
    if (k === 'hash') {
      const h = /^([0-9a-f]{6,16})\b/i.exec(kv[2]);
      if (h) cur.hash = h[1].toLowerCase();
    } else if (k === 'match_first_index') cur.firstIndex = kv[2].trim();
    else if (k === 'match_index_count') cur.indexCount = kv[2].trim();
    else if (k === 'match_priority' || k === 'allow_duplicate_hash') cur.coexist = true;
    if (!PASSIVE_LINE.test(line)) cur.acts = true;
  }
  finish();
  return out;
}

/** 一個 MOD 資料夾用到的所有 hash（Set） */
function modHashes(modDir, cache = new Map()) {
  const set = new Set();
  for (const file of listAllInis(modDir)) {
    let st;
    try { st = dirCache.stat(file); } catch { continue; }
    if (st.size > MAX_SIZE) continue;
    const sig = `${st.size}:${st.mtimeMs}`;
    let c = cache.get(file);
    if (!c || c.sig !== sig) {
      let hashes = [];
      try { hashes = [...new Set(parseOverrideHashes(decodeIni(fs.readFileSync(file))).filter((h) => h.exclusive).map((h) => h.key))]; } catch {}
      c = { sig, hashes };
      cache.set(file, c);
    }
    for (const h of c.hashes) set.add(h);
  }
  return set;
}

/** key 裡的 [match_first_index, match_index_count]，沒寫是空字串 */
function partOf(key) {
  const a = key.indexOf('|');
  if (a < 0) return ['', ''];
  const b = key.indexOf('|', a + 1);
  if (b < 0) return [key.slice(a + 1), ''];
  const c = key.indexOf('|', b + 1);
  return [key.slice(a + 1, b), key.slice(b + 1, c < 0 ? key.length : c)];
}
/** 兩個 key（同一個 hash）會不會套到同一次繪製：match_first_index、match_index_count 各自相同，或有一邊沒寫 */
const overlaps = ([fa, ca], [fb, cb]) => (!fa || !fb || fa === fb) && (!ca || !cb || ca === cb);

/**
 * 找衝突
 * @param mods [{ path, name, category, enabled }]
 * @param hashesOf (modPath) => Set<hash>
 * @returns { pairs: [{ a, b, shared, major }], byMod: { [path]: [{ path, name, category, shared, major }] } }
 *   a / b 是 { path, name, category }；shared 是互相搶到的部位數：兩邊各自被搶的取少的那邊
 *   （一邊只寫 hash、另一邊把它拆成 5 個部位時算 1 個，不會因為拆得細就變成嚴重）
 *   major：其中一個 MOD 有相當一部分被蓋掉（同一個角色的兩套衣服）；否則只是少數部位重疊（例如兩個角色共用的小零件）
 */
function findConflicts(mods, hashesOf) {
  const enabled = mods.filter((m) => m.enabled && !m.parentDisabled); // 分類整個停用的，遊戲不會載入
  // 絕大多數 hash 只有一個 MOD 用到：先只記 { key, i }，出現第二個才展開成 Map(key → [mod index])
  const owners = new Map(); // hash → { key, i } | Map
  const sizes = [];
  for (let i = 0; i < enabled.length; i++) {
    const hashes = hashesOf(enabled[i].path);
    sizes[i] = hashes.size ?? hashes.length;
    for (const key of hashes) {
      const bar = key.indexOf('|');
      const hash = bar < 0 ? key : key.slice(0, bar);
      let keys = owners.get(hash);
      if (keys === undefined) { owners.set(hash, { key, i }); continue; }
      if (!(keys instanceof Map)) { keys = new Map([[keys.key, [keys.i]]]); owners.set(hash, keys); }
      const list = keys.get(key);
      if (list) list.push(i); else keys.set(key, [i]);
    }
  }
  const hits = new Map(); // i * 總數 + j（i < j）→ [i 被搶的 key, j 被搶的 key]
  const hit = (i, ki, j, kj) => {
    const id = i < j ? i * enabled.length + j : j * enabled.length + i;
    let pair = hits.get(id);
    if (!pair) hits.set(id, pair = [new Set(), new Set()]);
    pair[i < j ? 0 : 1].add(ki);
    pair[i < j ? 1 : 0].add(kj);
  };
  const mark = new Int32Array(enabled.length); // 數「幾個不同的 MOD」用
  let round = 0;
  const distinct = (list) => {
    let n = 0;
    for (const i of list) if (mark[i] !== round) { mark[i] = round; n++; }
    return n;
  };
  for (const keys of owners.values()) {
    if (!(keys instanceof Map) || (keys.size === 1 && keys.values().next().value.length === 1)) continue;
    const names = [...keys.keys()];
    const lists = [...keys.values()];
    const parts = names.length > 1 ? names.map(partOf) : null;
    for (let x = 0; x < names.length; x++) {
      for (let y = x; y < names.length; y++) {
        const ix = lists[x];
        const iy = lists[y];
        if (ix.length + iy.length > 30) { // 30 個以上都用到的通常是共用資源，不算
          round++;
          if (distinct(ix) + distinct(iy) > 30) continue;
        }
        if (x !== y && !overlaps(parts[x], parts[y])) continue;
        for (const i of ix) for (const j of iy) if (i !== j && (x !== y || i < j)) hit(i, names[x], j, names[y]);
      }
    }
  }
  const brief = (m) => ({ path: m.path, name: m.name, category: m.category });
  const pairs = [];
  const byMod = {};
  for (const [k, [ha, hb]] of hits) {
    const n = Math.min(ha.size, hb.size);
    const i = Math.floor(k / enabled.length);
    const j = k % enabled.length;
    const a = enabled[i];
    const b = enabled[j];
    const major = n >= MAJOR_RATIO * Math.min(sizes[i], sizes[j]);
    pairs.push({ a: brief(a), b: brief(b), shared: n, major });
    (byMod[a.path] ||= []).push({ ...brief(b), shared: n, major });
    (byMod[b.path] ||= []).push({ ...brief(a), shared: n, major });
  }
  pairs.sort((p, q) => q.major - p.major || q.shared - p.shared || p.a.name.localeCompare(q.a.name));
  return { pairs, byMod };
}

module.exports = { parseOverrideHashes, modHashes, findConflicts };

// MOD 通常只換掉角色的一部分，其餘是遊戲原本的模型。社群倉庫有原版零件（3DMigoto dump 文字檔），
// 這裡建索引、認出 MOD 是哪個角色、缺哪些零件，下載後轉成精簡快取放在 <userData>/game-parts
const fs = require('node:fs');
const path = require('node:path');
const { readJson, writeJsonQuiet, isObject } = require('./json-store.cjs');

const SOURCES = {
  ZZMI: 'leotorrez/ZZ-Model-Importer-Assets',
  SRMI: 'SilentNightSound/SR-Model-Importer-Assets',
  GIMI: 'SilentNightSound/GI-Model-Importer-Assets',
};
const supported = (gameId) => Object.hasOwn(SOURCES, gameId);

const ROOT = 'PlayerCharacterData';
const MAX_AGE_MS = 7 * 24 * 3600 * 1000;
const RETRY_GAP_MS = 3600 * 1000;
const FIRST_GAP_MS = 60 * 1000; // 一次都沒成功過：很快就能再試，但批次補圖時不要每個 MOD 都等逾時
const MAX_VERTICES = 400000;
const MAX_INDICES = 3000000;
const MAX_DDS = 32 * 1024 * 1024;
const PARALLEL = 4;
const MAGIC = Buffer.from('MHPT1\0\0\0', 'latin1');
const HASH = /^[0-9a-f]{8}$/;

const safe = (s) => String(s ?? '').replace(/[^A-Za-z0-9_-]/g, '');
const flat = (s) => String(s ?? '').toLowerCase().replace(/[^a-z0-9]/g, '');

// ───────── 索引 ─────────

/** 檔名去掉角色名：大小寫可能不一致（Huohuo/HuoHuo），地區版沿用原名（RosariaCN/Rosaria） */
function stripChar(base, char) {
  for (const c of [char, char.replace(/CN$/, '')]) {
    if (c && base.length > c.length && base.toLowerCase().startsWith(c.toLowerCase())) return base.slice(c.length);
  }
  return '';
}

function buildIndex(tree) {
  const files = new Map();
  for (const x of tree?.tree || []) {
    if (x?.type === 'blob' && typeof x.path === 'string' && x.path.startsWith(`${ROOT}/`)) files.set(x.path, x.size || 0);
  }
  const groups = new Map(); // 資料夾/零件檔名 → { ib, vb }
  const faces = new Map();
  for (const [p, size] of files) {
    const seg = p.split('/');
    if (seg.length < 3) continue;
    const char = safe(seg[1]);
    const file = seg[seg.length - 1];
    if (!char) continue;
    if (/^Face(A|Head)?Diffuse\.dds$/i.test(stripChar(file, char))) { faces.set(char, { path: p, size }); continue; }
    const m = /^(.+)-(ib|vb0)=([0-9a-f]{8})\.txt$/.exec(file);
    if (!m) continue;
    const folder = p.slice(0, -file.length);
    // 倉庫裡 ib 與 vb0 檔名大小寫可能不同（HuohuoBodyA / HuoHuoBodyA）
    const key = `${folder}${m[1]}`.toLowerCase();
    const g = groups.get(key) || { char, key };
    if (m[2] === 'ib') g.base = m[1]; // 貼圖跟 ib 檔同名
    g[m[2] === 'ib' ? 'ib' : 'vb'] = { path: p, size, hash: m[3], folder };
    groups.set(key, g);
  }
  const out = {};
  for (const { char, base, ib, vb } of [...groups.values()].sort((a, b) => (a.key < b.key ? -1 : 1))) {
    if (!ib || !vb) continue;
    const rest = safe(stripChar(base, char));
    if (!rest) continue;
    // 結尾單一大寫字母是分段編號（HairA）；GI 的 Head/Body/Dress 沒有編號
    const m = /^(.*[a-z0-9])([A-Z])$/.exec(rest);
    const [name, letter] = m ? [m[1], m[2]] : [rest, ''];
    out[char] ||= { face: faces.get(char) || null, parts: [] };
    let part = out[char].parts.find((x) => x.name === name && x.vb === vb.hash && x.ib === ib.hash);
    if (!part) out[char].parts.push(part = { name, ib: ib.hash, vb: vb.hash, vbPath: vb.path, vbSize: vb.size, items: [] });
    const dds = `${ib.folder}${base}Diffuse.dds`;
    const extra = (kind) => { const f = `${ib.folder}${base}${kind}Map.dds`; return !/hair|head|face/i.test(name) && files.has(f) ? { path: f, size: files.get(f) } : null; };
    const [normal, light] = [extra('Normal'), extra('Light')]; // 頭髮和臉畫的時候用不到，省下載
    part.items.push({ letter, ibPath: ib.path, ibSize: ib.size, diffuse: files.has(dds) ? { path: dds, size: files.get(dds) } : null, ...(normal && { normal }), ...(light && { light }) });
  }
  return out;
}

const loading = new Map();
const failedAt = new Map();

async function loadIndex({ gameId, dir, fetchJson, now = Date.now }) {
  if (!supported(gameId)) throw new Error('這個遊戲沒有原版零件資料');
  const file = path.join(dir, `${gameId}.json`);
  const old = readJson(file, () => null, { validate: (v) => isObject(v) && isObject(v.chars), soft: true });
  // 剛失敗過就先用舊的，不要每次都等逾時
  if (old && (now() - old.at < MAX_AGE_MS || now() - (failedAt.get(file) ?? -Infinity) < RETRY_GAP_MS)) return old.chars;
  if (!old && now() - (failedAt.get(file) ?? -Infinity) < FIRST_GAP_MS) throw new Error('下載原版零件清單失敗，請一分鐘後再試');
  if (!loading.has(file)) {
    loading.set(file, (async () => {
      const tree = await fetchJson(`https://api.github.com/repos/${SOURCES[gameId]}/git/trees/HEAD?recursive=1`);
      const chars = buildIndex(tree);
      if (tree?.truncated || !Object.keys(chars).length) throw new Error('資料格式不對');
      fs.mkdirSync(dir, { recursive: true });
      writeJsonQuiet(file, { at: now(), chars });
      return chars;
    })().finally(() => loading.delete(file)));
  }
  try {
    return await loading.get(file);
  } catch (e) {
    failedAt.set(file, now());
    if (old) return old.chars;
    throw new Error(`下載原版零件清單失敗，請檢查網路後再試（${e.message}）`);
  }
}

// ───────── 認角色、找缺的零件 ─────────

const lower = (set) => new Set([...(set || [])].map((h) => String(h).toLowerCase()));

function whoIs(chars, hashes) {
  const have = lower(hashes);
  let best = '';
  let top = 0;
  for (const [name, c] of Object.entries(chars || {})) {
    const hit = new Set(c.parts.flatMap((p) => [p.ib, p.vb]).filter((h) => have.has(h))).size;
    if (hit > top || (hit && hit === top && name.length < best.length)) { best = name; top = hit; }
  }
  return best;
}

// 只要穿在身上的；武器、道具、特效不要
const WEARABLE = /hair|body|head|leg|arm|hand|foot|feet|shoe|cape|jacket|coat|skirt|tail|ear|hat|cloth|dress|bow|ribbon|braid|sleeve|extra|torso|bang|eye|shirt|neck|wing|horn|mask|glasses|belt|fur|shoulder|halo|helmet/i;
const PROP = /kama|bottle|hammer|coin|phone|weapon|sword|gun|effect|transparent/i;
// 零件名稱後面只能接：結束、分段編號，或緩衝區／貼圖字樣（hair 不能算到 hairpin）
const SUFFIX = /^[a-h]?\d*(?:$|position|blend|texcoord|ib|vb|draw|vertex|limit|diffuse|lightmap|normalmap|materialmap)/;

/** ini 區段名稱指的是哪個零件：取最長的那個 */
function sectionPart(section, char, names) {
  const s = flat(section).replace(/textureoverride|resource/g, '').split(flat(char) || '\0').join('');
  for (const n of names) {
    for (let i = s.indexOf(n); i >= 0; i = s.indexOf(n, i + 1)) {
      if (SUFFIX.test(s.slice(i + n.length))) return n;
    }
  }
  return '';
}

function missing(chars, who, { hashes, names } = {}) {
  const c = chars?.[who];
  if (!c) return { face: null, parts: [] };
  const have = lower(hashes);
  // 舊版遊戲的 MOD hash 對不上，改看區段名稱
  const all = [...new Set(c.parts.map((p) => flat(p.name)))].sort((a, b) => b.length - a.length);
  const named = new Set((names || []).map((s) => sectionPart(s, who, all)));
  const parts = c.parts.filter((p) => WEARABLE.test(p.name) && !PROP.test(p.name)
    && !have.has(p.ib) && !have.has(p.vb) && !named.has(flat(p.name)));
  // MOD 自己有臉部貼圖就不用下載原版的
  return { face: (names || []).some((n) => /face(?!shadow)/i.test(n)) ? null : c.face, parts };
}

const IMAGES = ['diffuse', 'normal', 'light'];
/** 文字檔傳輸時有 gzip，算四分之一 */
const weight = (p, size) => (/\.txt$/i.test(p) ? Math.ceil((size || 0) / 4) : size || 0);

function sizeOf({ face, parts } = {}) {
  const seen = new Map();
  const add = (p, size) => seen.set(p, weight(p, size));
  if (face) add(face.path, face.size);
  for (const part of parts || []) {
    if (!part.textureOnly) seen.set(part.vb, weight(part.vbPath, part.vbSize)); // 同一個 vb 只抓一次
    for (const it of part.items) {
      if (!part.textureOnly) add(it.ibPath, it.ibSize);
      for (const k of IMAGES) if (it[k] && !(part.textureOnly && k !== 'diffuse')) add(it[k].path, it[k].size);
    }
  }
  return [...seen.values()].reduce((a, b) => a + b, 0);
}

// ───────── 解析 dump 文字 ─────────

const bad = (what) => new Error(`模型資料格式不對（${what}）`);

function parseIb(text) {
  const at = text.indexOf('format:');
  let i = at < 0 ? -1 : text.indexOf('\n', at);
  if (i < 0) throw bad('索引沒有表頭');
  const head = text.slice(0, i);
  if (/topology:(?!\s*trianglelist)/.test(head)) throw bad('不是三角形清單');
  const declared = Number(/index count:\s*(\d+)/.exec(head)?.[1] ?? NaN);
  let out = new Uint32Array(4096);
  let n = 0;
  let v = -1;
  for (; i <= text.length; i++) {
    const c = i < text.length ? text.charCodeAt(i) : 32;
    if (c >= 48 && c <= 57) {
      v = (v < 0 ? 0 : v * 10) + c - 48;
      if (v > 0xffffffff) throw bad('索引太大');
    } else if (c === 32 || c === 10 || c === 13 || c === 9) {
      if (v < 0) continue;
      if (n >= MAX_INDICES) throw bad('索引太多');
      if (n === out.length) { const bigger = new Uint32Array(n * 2); bigger.set(out); out = bigger; }
      out[n++] = v;
      v = -1;
    } else throw bad('索引有怪字元');
  }
  if (!n || n % 3 || (!Number.isNaN(declared) && declared !== n)) throw bad('索引數量不對');
  return out.slice(0, n);
}

function parseVb(text) {
  const start = text.indexOf('vertex-data:');
  const count = Number(/vertex count:\s*(\d+)/.exec(text.slice(0, Math.max(0, start)))?.[1] ?? NaN);
  if (start < 0 || !(count > 0) || count > MAX_VERTICES) throw bad('頂點數量不對');
  const read = (semantic, size) => {
    const out = new Float32Array(count * size);
    const key = ` ${semantic}: `;
    let k = 0;
    for (let i = text.indexOf(key, start); i >= 0; i = text.indexOf(key, i), k++) {
      const open = text.lastIndexOf('[', i);
      if (k >= count || parseInt(text.slice(open + 1, open + 12), 10) !== k) throw bad(`${semantic} 頂點順序不對`);
      i += key.length;
      let end = text.indexOf('\n', i);
      if (end < 0) end = text.length;
      const v = text.slice(i, end).split(',');
      for (let j = 0; j < size; j++) {
        const x = j < v.length && v[j].trim() ? Number(v[j]) : NaN;
        out[k * size + j] = x;
        if (!Number.isFinite(out[k * size + j])) throw bad(`${semantic} 數值不對`);
      }
    }
    if (k !== count) throw bad(`${semantic} 數量不符`);
    return out;
  };
  return { position: read('POSITION', 3), normal: read('NORMAL', 3), uv: read('TEXCOORD', 2) };
}

// ───────── 精簡檔 ─────────

/** 只留這一段用到的頂點，索引重新編號 */
function packPart(vb, ib) {
  const total = vb.position.length / 3;
  const remap = new Int32Array(total).fill(-1);
  const used = [];
  const index = new Uint32Array(ib.length);
  for (let i = 0; i < ib.length; i++) {
    const v = ib[i];
    if (v >= total) throw bad('索引超出頂點範圍');
    if (remap[v] < 0) remap[v] = used.push(v) - 1;
    index[i] = remap[v];
  }
  const buf = Buffer.alloc(16 + used.length * 32 + index.length * 4);
  MAGIC.copy(buf);
  buf.writeUInt32LE(used.length, 8);
  buf.writeUInt32LE(index.length, 12);
  let o = 16;
  for (const [src, size] of [[vb.position, 3], [vb.normal, 3], [vb.uv, 2]]) {
    for (const v of used) for (let j = 0; j < size; j++) o = buf.writeFloatLE(src[v * size + j], o);
  }
  for (const v of index) o = buf.writeUInt32LE(v, o);
  return buf;
}

const touch = (file) => { const t = new Date(); try { fs.utimesSync(file, t, t); } catch { /* 時間改不了沒關係 */ } };

function readPart(file) {
  let buf;
  try { buf = fs.readFileSync(file); } catch { return null; }
  const corrupt = () => { try { fs.rmSync(file, { force: true }); } catch { /* 下次再刪 */ } return null; };
  if (buf.length < 16 || !buf.subarray(0, 8).equals(MAGIC)) return corrupt();
  const n = buf.readUInt32LE(8);
  const m = buf.readUInt32LE(12);
  if (!n || n > MAX_VERTICES || !m || m % 3 || buf.length !== 16 + n * 32 + m * 4) return corrupt();
  let o = 16;
  const take = (Type, len) => {
    const copy = new Uint8Array(buf.subarray(o, o + len * 4)).slice(); // 對齊 4 bytes
    o += len * 4;
    return new Type(copy.buffer);
  };
  const out = { position: take(Float32Array, n * 3), normal: take(Float32Array, n * 3), uv: take(Float32Array, n * 2), index: take(Uint32Array, m) };
  if (out.index.some((v) => v >= n) || [out.position, out.normal, out.uv].some((a) => !a.every(Number.isFinite))) return corrupt();
  touch(file);
  return out;
}

// ───────── 下載與快取 ─────────

/** 快取裡每個檔案的位置；名稱來自倉庫，不合格的整段略過 */
function layout(gameId, want, dir) {
  if (!supported(gameId)) throw new Error('這個遊戲沒有原版零件資料');
  const root = path.join(dir, gameId);
  const items = [];
  for (const p of want?.parts || []) {
    if (!HASH.test(p.vb) || !HASH.test(p.ib)) continue;
    for (const it of p.items || []) {
      const letter = safe(it.letter);
      // GI 的 Head/Body 共用 vb 又沒有編號，改用零件名稱分開
      const stem = path.join(root, `${p.vb}-${letter || safe(p.name)}`);
      items.push({ name: p.name, letter, ib: p.ib, textureOnly: Boolean(p.textureOnly), vb: p.vb, vbPath: p.vbPath, vbSize: p.vbSize, item: it, file: `${stem}.part`, dds: `${stem}.dds`, none: `${stem}.nodds`, bad: `${stem}.nopart` });
    }
  }
  let face = null;
  const char = safe(want?.face?.path?.split('/')[1]);
  if (char) {
    const stem = path.join(root, `face-${char}`);
    face = { path: want.face.path, size: want.face.size, dds: `${stem}.dds`, none: `${stem}.nodds` };
  }
  return { root, items, face };
}

const exists = (file) => fs.promises.access(file).then(() => true, () => false);

/** 同步：預覽畫面組模型時直接用 */
function cached({ gameId, want, dir }) {
  const { items, face } = layout(gameId, want, dir);
  const out = { parts: [], textures: new Map(), face: null, complete: true }; // textures：MOD 換了模型、沒換貼圖的，索引檔雜湊值 → 貼圖
  const ready = (file) => { if (!fs.existsSync(file)) return false; touch(file); return true; };
  for (const x of items) {
    if (!x.textureOnly && !ready(x.file)) { if (!fs.existsSync(x.bad)) out.complete = false; continue; }
    const image = ready(x.dds) ? x.dds : null;
    if (!image && x.item.diffuse && !fs.existsSync(x.none)) out.complete = false;
    const more = {};
    for (const k of ['normal', 'light']) if (x.item[k] && !x.textureOnly) { const f = x.dds.replace(/\.dds$/, `-${k}.dds`); if (ready(f)) more[k] = f; else if (!fs.existsSync(x.none.replace(/\.nodds$/, `-${k}.nodds`))) out.complete = false; }
    if (x.textureOnly) { if (!out.textures.has(x.ib)) out.textures.set(x.ib, []); out.textures.get(x.ib).push(image); } else out.parts.push({ name: x.name, letter: x.letter, vb: x.vb, file: x.file, image, ...more });
  }
  if (face) {
    if (ready(face.dds)) out.face = face.dds;
    else if (!fs.existsSync(face.none)) out.complete = false;
  }
  return out;
}

let tmpSeq = 0;
async function writeAtomic(file, data) {
  const tmp = `${file}.${process.pid}.${++tmpSeq}.tmp`;
  try {
    await fs.promises.writeFile(tmp, data);
    await fs.promises.rename(tmp, file);
  } catch (e) {
    await fs.promises.rm(tmp, { force: true }).catch(() => {});
    throw e;
  }
}

/** 最多 n 個同時進行 */
function limiter(n) {
  let active = 0;
  const queue = [];
  return async (fn) => {
    if (active >= n) await new Promise((r) => queue.push(r));
    else active++;
    try { return await fn(); } finally {
      if (queue.length) queue.shift()();
      else active--;
    }
  };
}

async function ensure({ gameId, want, dir, fetchBuffer, signal, onProgress }) {
  const { root, items, face } = layout(gameId, want, dir);
  await fs.promises.mkdir(root, { recursive: true });

  const groups = new Map(); // vb hash → 還缺模型的分段（GI 的 Head/Body 檔名不同但內容相同）
  const textures = [];
  for (const x of items) {
    if (!x.textureOnly && !await exists(x.file) && !await exists(x.bad)) (groups.get(x.vb) || groups.set(x.vb, []).get(x.vb)).push(x);
    const d = x.item.diffuse;
    if (d && !await exists(x.dds) && !await exists(x.none)) textures.push({ ...d, dds: x.dds, none: x.none });
    for (const k of ['normal', 'light']) {
      const [dds, none] = [x.dds.replace(/\.dds$/, `-${k}.dds`), x.none.replace(/\.nodds$/, `-${k}.nodds`)];
      if (x.item[k] && !x.textureOnly && !await exists(dds) && !await exists(none)) textures.push({ ...x.item[k], dds, none });
    }
  }
  if (face && !await exists(face.dds) && !await exists(face.none)) textures.push(face);

  const total = [...groups.values()].reduce((n, list) => n + weight(list[0].vbPath, list[0].vbSize) + list.reduce((m, x) => m + weight(x.item.ibPath, x.item.ibSize), 0), 0)
    + textures.reduce((n, t) => n + weight(t.path, t.size), 0);
  let done = 0;
  const errors = [];
  const run = limiter(PARALLEL);
  const get = (p, size) => run(async () => {
    signal?.throwIfAborted();
    const data = await fetchBuffer(`https://raw.githubusercontent.com/${SOURCES[gameId]}/HEAD/${encodeURI(p)}`, { signal });
    done += weight(p, size);
    onProgress?.({ done, total });
    return Buffer.from(data);
  });
  const fail = (e) => { errors.push(e); };

  const meshJobs = [...groups.values()].map(async (list) => {
    const text = (await get(list[0].vbPath, list[0].vbSize)).toString('latin1');
    // 內容讀不懂的記下來，不要每次都重新下載
    const giveUp = (x) => writeAtomic(x.bad, '');
    let vb = null;
    try { vb = parseVb(text); } catch (e) { console.warn('原版零件讀不懂，略過：', e); await Promise.all(list.map(giveUp)); return; }
    await Promise.all(list.map(async (x) => {
      const raw = (await get(x.item.ibPath, x.item.ibSize)).toString('latin1');
      let part = null;
      try { part = packPart(vb, parseIb(raw)); } catch (e) { console.warn('原版零件讀不懂，略過：', e); return giveUp(x); }
      return writeAtomic(x.file, part);
    }).map((job) => job.catch(fail)));
  });
  const textureJobs = textures.map(async (t) => {
    const none = () => writeAtomic(t.none, '');
    if (t.size > MAX_DDS) return none();
    let data;
    try { data = await get(t.path, t.size); } catch (e) {
      if (e.status === 404) return none();
      throw e;
    }
    if (data.length > MAX_DDS || data.toString('latin1', 0, 4) !== 'DDS ') return none();
    return writeAtomic(t.dds, data);
  });
  await Promise.all([...meshJobs, ...textureJobs].map((job) => job.catch(fail)));
  signal?.throwIfAborted();

  const out = cached({ gameId, want, dir });
  if (errors.length && !out.parts.length && !out.face && !out.textures.size) throw new Error(`下載原版零件失敗，請檢查網路後再試（${errors[0].message}）`);
  return out;
}

/** 超過上限就從最久沒用的刪起 */
async function trim(dir, maxBytes = 1.5e9) {
  const files = [];
  const walk = async (d) => {
    let entries;
    try { entries = await fs.promises.readdir(d, { withFileTypes: true }); } catch { return; }
    for (const e of entries) {
      const p = path.join(d, e.name);
      if (e.isDirectory()) await walk(p);
      else if (e.isFile() && !/\.json$/i.test(e.name)) {
        try {
          const s = await fs.promises.stat(p);
          files.push({ p, size: s.size, at: Math.max(s.atimeMs, s.mtimeMs) });
        } catch { /* 剛好被刪掉 */ }
      }
    }
  };
  await walk(dir);
  let total = files.reduce((n, f) => n + f.size, 0);
  for (const f of files.sort((a, b) => a.at - b.at)) {
    if (total <= maxBytes) break;
    try { await fs.promises.rm(f.p, { force: true }); total -= f.size; } catch { /* 使用中，下次再刪 */ }
  }
}

module.exports = { SOURCES, supported, buildIndex, loadIndex, whoIs, missing, sizeOf, parseIb, parseVb, ensure, cached, readPart, trim };

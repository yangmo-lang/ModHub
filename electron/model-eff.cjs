// EFF（Endfield Framework）格式的 MOD 讀出 3D 模型。只依公開文件與檔案本身的內容解讀，不含 EFF 的程式碼
//
// mod.ini 寫關係：[Part…] mesh=、material=、visible=；[Mesh…] path=；[Material…] texture._BaseMap=；[Texture…] dds=
// 模型檔（*.effres）後半段是 EFFMESH 快照：
//   "EFFMESH\0"、版本、三個字串（前面一個位元組是長度）、頂點數，接著一個個「數量（float 有幾個）＋內容」：
//   座標 3、法線 3、切線 4、顏色 4、貼圖座標 8 組各 2（沒有的數量是 0），最後是索引數與索引
const fs = require('node:fs');
const path = require('node:path');
const m3 = require('./model3d.cjs');
const { decodeIni } = require('./keybinds.cjs');
const { clearPart, isMaterial, isNormal, look, notColor } = require('./texture-look.cjs');

const MAX_FILE = 256 * 1024 * 1024;
const MAX_VERTS = 2e6;
const MAGIC = Buffer.from('EFFMESH\0');

const iniOf = (modDir) => {
  const file = path.join(modDir, 'mod.ini');
  const text = decodeIni(fs.readFileSync(file));
  return /^\s*\[Mod\][^[]*^\s*format\s*=\s*3\b/im.test(text) ? m3.parseIni(text) : null;
};
const fields = (sections, name) => { const s = name && sections.get(String(name).toLowerCase()); return s ? Object.fromEntries(s.lines.filter((l) => l.k).map((l) => [l.k, l.v])) : null; };

/** EFFMESH 快照 → { position, normal, uv, index }；版本太新（壓縮過）或內容不對就丟錯 */
function readMesh(buf) {
  let o = buf.indexOf(MAGIC);
  if (o < 0) throw new Error('沒有 EFFMESH');
  o += MAGIC.length;
  const version = buf.readUInt32LE(o);
  o += 4;
  if (version > 6) throw new Error(`EFFMESH ${version} 還讀不懂`);
  for (let i = 0; i < 3; i++) o += 1 + buf[o];
  const n = buf.readUInt32LE(o);
  o += 4;
  if (!n || n > MAX_VERTS) throw new Error('頂點數不對');
  const floats = (size, need) => {
    const c = buf.readUInt32LE(o);
    o += 4;
    if (c !== 0 && c !== size * n) throw new Error('欄位長度不對');
    if (o + c * 4 > buf.length) throw new Error('檔案不完整');
    const at = o;
    o += c * 4;
    if (!need || !c) return null;
    return new Float32Array(buf.buffer.slice(buf.byteOffset + at, buf.byteOffset + o));
  };
  const position = floats(3, true);
  const normal = floats(3, true);
  floats(4);
  floats(4);
  const uv = floats(2, true);
  for (let i = 0; i < 7; i++) {
    const c = buf.readUInt32LE(o);
    if (c > 4 * n || c % n) throw new Error('欄位長度不對');
    o += 4 + c * 4;
  }
  const count = buf.readUInt32LE(o);
  o += 4;
  if (!position || count < 3 || count % 3 || o + count * 4 > buf.length) throw new Error('索引不對');
  const index = new Uint32Array(buf.buffer.slice(buf.byteOffset + o, buf.byteOffset + o + count * 4));
  for (let i = 0; i < count; i++) if (index[i] >= n) throw new Error('索引超出頂點');
  for (let i = 0; i < position.length; i++) if (!Number.isFinite(position[i])) throw new Error('座標不對');
  return { position, normal, uv, index };
}

/** 和 model3d.cjs 的 readModel 一樣的結果，多了 switches（面板上會改變外觀的選項） */
function readModel(modDir, { picked = {}, lazy = false, original = null } = {}) {
  const sections = iniOf(modDir);
  if (!sections) return { parts: [], images: [], truncated: false, switches: [] };
  const inside = (p) => { const f = path.resolve(modDir, String(p || '').replace(/["']/g, '')); return p && m3.usable(modDir, f) ? f : ''; };
  const vars = m3.constants(sections);
  for (const [k, v] of Object.entries(picked)) if (vars.has(k.toLowerCase()) && Number.isFinite(Number(v))) vars.set(k.toLowerCase(), Number(v));
  const images = [];
  const at = new Map();
  const put = (name, ok) => {
    const file = inside(fields(sections, name)?.dds);
    if (!file || !/\.dds$/i.test(file) || !ok(look(file))) return -1;
    if (!at.has(file)) at.set(file, images.push({ name: path.basename(file), ext: 'dds', ...(lazy ? { id: m3.idOf(modDir, file) } : { data: m3.shrinkDds(fs.readFileSync(file)) }) }) - 1);
    return at.get(file);
  };
  const parts = [];
  const used = new Set(); // 顯示與否用到的變數
  for (const [key] of sections) {
    if (!/^part/.test(key)) continue;
    const part = fields(sections, key);
    if (!part?.mesh) continue;
    for (const v of String(part.visible || '').match(/\$[\w.]+/g) || []) used.add(v.toLowerCase());
    if (part.visible !== undefined && !m3.evaluate(part.visible, vars)) continue;
    try {
      const file = inside(fields(sections, part.mesh)?.path);
      if (!file || fs.statSync(file).size > MAX_FILE) continue;
      const mesh = readMesh(fs.readFileSync(file));
      const mat = fields(sections, part.material) || {};
      const image = mesh.uv ? put(mat['texture._basemap'] || mat['texture._maintex'] || mat['texture._basecolormap'], (l) => !notColor(l)) : -1;
      const bump = image >= 0 ? put(mat['texture._bumpmap'] || mat['texture._normalmap'], isNormal) : -1;
      const gloss = image >= 0 ? put(mat['texture._metallicglossmap'] || mat['texture._maskmap'], isMaterial) : -1;
      const clear = image >= 0 ? clearPart(fs.readFileSync([...at].find(([, i]) => i === image)[0]), mesh.uv) : 0;
      parts.push({
        ...mesh, image, box: m3.boxOf(mesh.position), ...(bump >= 0 && { bump }), ...(gloss >= 0 && { mat: gloss }), ...(clear > 0.004 && clear < 0.4 && { cut: true }),
        ...(/hair/.test(key) && { hair: true }),
      });
    } catch (e) { console.warn(`EFF 部位 ${key} 讀不懂，略過：`, e.message); }
  }
  const switches = [];
  for (const [key] of sections) {
    const c = /^control/.test(key) && fields(sections, key);
    const name = c?.variable;
    if (!name || !used.has(name.toLowerCase())) continue;
    const [lo, hi] = [Number(c.min) || 0, Number.isFinite(Number(c.max)) ? Number(c.max) : 1];
    if (hi <= lo || hi - lo > 15) continue;
    switches.push({ name, label: c.label || name.slice(1), keys: [], values: Array.from({ length: Math.floor(hi - lo) + 1 }, (_, i) => String(lo + i)), current: String(vars.get(name.toLowerCase()) ?? lo), files: [] });
  }
  const shown = m3.tidy(parts);
  const outside = ({ file }) => (original?.donor ? images.push({ name: path.basename(file), ext: 'dds', ...(lazy ? { id: m3.outsideId(file) } : { data: m3.shrinkDds(fs.readFileSync(file)) }) }) - 1 : -1);
  m3.addFace(shown, [], outside, new Map([...at].map(([file, i]) => [i, file])), true, original);
  return { parts: shown, images, truncated: false, faceless: shown.some((p) => p.made || p.donor), switches };
}

const hasModel = (modDir) => { try { const s = iniOf(modDir); return Boolean(s) && [...s.keys()].some((k) => /^part/.test(k)); } catch { return false; } };

module.exports = { readModel, readMesh, hasModel };

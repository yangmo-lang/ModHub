// 從 3DMigoto 格式的 MOD 讀出 3D 模型（原神、星鐵、絕區零）：只讀檔案，不執行也不改任何東西
//
// 格式是看 MOD 自己的 ini 與檔案大小得出的：
//   位置 stride 40：座標 float3、法線 float3、切線 float4；貼圖座標另一個檔；索引 R32_UINT
// ini 裡有很多套衣服和開關：照 [Constants] 的預設值走一遍，只留遊戲一開始會畫出來的部分
const fs = require('node:fs');
const path = require('node:path');
const { listInis, decodeIni } = require('./keybinds.cjs');

const MAX_FILE = 160 * 1024 * 1024;
const MAX_INDEX = 6e6; // 一個 MOD 最多畫這麼多個索引
const MAX_PARTS = 120;
const POS_STRIDE = 40;

/** ini → { sections: Map(小寫名稱 → { name, lines: [{ k, v } | { cmd }] }), vars: Map }；只留看得懂的行 */
function parseIni(text) {
  const sections = new Map();
  let cur = null;
  for (const raw of String(text || '').split(/\r?\n/)) {
    const s = raw.trim();
    if (!s || s[0] === ';') continue;
    const m = /^\[([^\]]+)\]?/.exec(s);
    if (m) { cur = { name: m[1].trim(), lines: [] }; sections.set(cur.name.toLowerCase(), cur); continue; }
    if (!cur) continue;
    if (/^(?:if|elif|else\s*if|else|endif)\b/i.test(s)) { cur.lines.push({ cmd: s }); continue; }
    const kv = /^([^=]+?)\s*=\s*(.*)$/.exec(s);
    if (kv) cur.lines.push({ k: kv[1].trim().toLowerCase(), v: kv[2].replace(/\s;.*$/, '').trim() });
  }
  return sections;
}

/** [Constants] 的初始值 */
function constants(sections, saved = null) {
  const vars = new Map();
  for (const { k, v } of sections.get('constants')?.lines || []) {
    const name = /(\$[\w.]+)$/.exec(k || '')?.[1];
    if (name && Number.isFinite(Number(v))) vars.set(name.toLowerCase(), Number(v));
  }
  if (saved) for (const [k, v] of saved) if (vars.has(k)) vars.set(k, v);
  return vars;
}

/** 條件式：$a == 1 && ($b != 0 || !$c)；看不懂的當成不成立（active 之類的變數當 1） */
function evaluate(expr, vars) {
  const tokens = String(expr).match(/\$[\w.\\]+|\d+(?:\.\d+)?|&&|\|\||===?|!==?|<=|>=|[<>!()+\-*/%]|[A-Za-z_][\w.\\]*/g) || [];
  let i = 0;
  const peek = () => tokens[i];
  const prim = () => {
    const t = tokens[i++];
    if (t === undefined) throw new Error('end');
    if (t === '(') { const v = or(); if (tokens[i++] !== ')') throw new Error('paren'); return v; }
    if (t === '!') return prim() ? 0 : 1;
    if (t === '-') return -prim();
    if (/^\d/.test(t)) return Number(t);
    if (t[0] === '$') { const n = t.toLowerCase(); return vars.has(n) ? vars.get(n) : /active/.test(n) ? 1 : 0; }
    return 0; // 遊戲裡才有的值（time、cursor…）
  };
  const bin = (next, ops) => () => { let a = next(); while (ops[peek()]) { const f = ops[tokens[i++]]; a = f(a, next()); } return a; };
  const mul = bin(prim, { '*': (a, b) => a * b, '/': (a, b) => a / b, '%': (a, b) => a % b });
  const add = bin(mul, { '+': (a, b) => a + b, '-': (a, b) => a - b });
  const cmp = bin(add, { '==': (a, b) => +(a === b), '===': (a, b) => +(a === b), '!=': (a, b) => +(a !== b), '!==': (a, b) => +(a !== b), '<': (a, b) => +(a < b), '>': (a, b) => +(a > b), '<=': (a, b) => +(a <= b), '>=': (a, b) => +(a >= b) });
  const and = bin(cmp, { '&&': (a, b) => +(Boolean(a) && Boolean(b)) });
  const or = bin(and, { '||': (a, b) => +(Boolean(a) || Boolean(b)) });
  try { const v = or(); return i === tokens.length && Boolean(v); } catch { return false; }
}

/** 依條件把一個區段會執行到的行列出來；run = CommandList… 展開 */
function* active(sections, name, vars, budget = { left: 20000 }, depth = 0) {
  const sec = sections.get(String(name).toLowerCase());
  if (!sec || depth > 6) return;
  const stack = []; // { on: 這一段要不要執行, done: 已經有一段成立 }
  const live = () => stack.every((x) => x.on);
  for (const l of sec.lines) {
    if (--budget.left < 0) return; // 互相呼叫很多次的壞 ini：不要卡住
    if (l.cmd) {
      const c = l.cmd.toLowerCase();
      if (/^endif/.test(c)) stack.pop();
      else if (/^(?:elif|else\s*if)\b/.test(c)) { const t = stack.at(-1); if (t) { const ok = !t.done && evaluate(l.cmd.replace(/^(?:elif|else\s*if)/i, ''), vars); t.on = ok; t.done = t.done || ok; } } else if (/^else/.test(c)) { const t = stack.at(-1); if (t) { t.on = !t.done; t.done = true; } } else { const ok = evaluate(l.cmd.replace(/^if/i, ''), vars); stack.push({ on: ok, done: ok }); }
      continue;
    }
    if (!live()) continue;
    if (/^\$[\w.]+$/.test(l.k)) continue; // 執行中才會改的變數，照初始值
    if (l.k === 'run' && /^commandlist/i.test(l.v)) { yield* active(sections, l.v, vars, budget, depth + 1); continue; }
    yield l;
  }
}

const resName = (v) => /^(?:(?:ref|copy|reference)\s+)?(Resource[^\s]+)$/i.exec(String(v || '').trim())?.[1].toLowerCase() || '';
const common = (a, b) => { let i = 0; while (i < a.length && i < b.length && a[i] === b[i]) i++; return i; };
const plain = (s) => path.basename(s).toLowerCase().replace(/\.[^.]+$/, '');

/** 一個 ini 預設會畫的部分：[{ ib, start, count, image }]，加上可用的位置、貼圖座標檔 */
function readDraws(sections, dir, vars) {
  const res = new Map();
  for (const [key, s] of sections) {
    if (!key.startsWith('resource')) continue;
    const o = Object.fromEntries(s.lines.filter((l) => l.k).map((l) => [l.k, l.v]));
    if (o.filename) res.set(key, { file: path.resolve(dir, o.filename.replace(/^["']|["']$/g, '').replace(/^\.[\\/]/, '')), stride: Number(o.stride) || 0, format: String(o.format || '').toUpperCase(), key });
  }
  const draws = [];
  const swapped = []; // 用雜湊換掉的貼圖（[TextureOverrideXDiffuse] this = ResourceXDiffuse）：靠名稱對回索引檔
  for (const key of sections.keys()) {
    if (!key.startsWith('textureoverride')) continue;
    let ib = null;
    let image = null;
    let any = false;
    const push = (start, count) => { if (ib && draws.length < MAX_PARTS) { draws.push({ ib, start, count, image }); any = true; } };
    for (const { k, v } of active(sections, key, vars)) {
      const r = res.get(resName(v));
      if (k === 'this' && r && /diffuse/.test(r.key)) swapped.push(r);
      if (k === 'ib') { ib = r && /\.(ib|buf|assets)$/i.test(r.file) ? r : null; any = false; } else if (r && (/^ps-t\d+$/.test(k) || /^resource/.test(k)) && /\.(dds|png|jpe?g)$/i.test(r.file)) {
        // 貼圖有好幾種（法線、光照…）：只要顏色那一張
        if (/diffuse|albedo|basecolor|colou?r/i.test(r.key + plain(r.file)) || (!image && k === 'ps-t0' && !/normal|light|shadow|metal|glow|emis|ramp/i.test(r.key + plain(r.file)))) image = r;
      } else if (k === 'drawindexed') {
        const m = /^(\d+)\s*,\s*(\d+)/.exec(v);
        if (m) push(Number(m[2]), Number(m[1])); else if (/^auto/i.test(v)) push(0, 0);
      }
    }
    if (ib && !any) push(0, 0); // 只換掉索引檔、沒寫要畫幾個的：整個畫
  }
  for (const d of draws) d.image = d.image || imageFor(d.ib, swapped.length ? swapped : [...res.values()].filter((r) => /diffuse/.test(r.key) && /\.(dds|png|jpe?g)$/i.test(r.file)));
  const list = [...res.values()];
  const pos = list.filter((r) => r.stride === POS_STRIDE && /position/i.test(r.key + plain(r.file)));
  const tex = list.filter((r) => r.stride >= 8 && r.stride <= 64 && /texcoord/i.test(r.key + plain(r.file)));
  return { draws, pos, tex };
}

/** 索引檔 ResourceXBodyBIB 的顏色貼圖：XBodyBDiffuse → 同一個部位的 XBodyADiffuse（A、B、C 常共用一張） */
function imageFor(ib, images) {
  const base = ib.key.replace(/\.\d+$/, '').replace(/ib$/, '');
  const nameOf = (r) => r.key.replace(/\.\d+$/, '').replace(/diffuse.*$/, '');
  const num = /\.(\d+)$/.exec(ib.key)?.[1];
  const pick = (name) => { const l = images.filter((r) => nameOf(r) === name); return l.find((r) => num && r.key.endsWith(`.${num}`)) || l[0]; };
  return pick(base) || (/[a-e]$/.test(base) ? pick(`${base.slice(0, -1)}a`) || images.find((r) => nameOf(r).slice(0, -1) === base.slice(0, -1)) : null) || null;
}

const MAX_SIDE = 1024;
/** DDS 附有縮小版（mipmap）：拿掉最大的幾層，預覽用不到 4K，傳給畫面也快很多；看不懂的格式原樣回傳 */
function shrinkDds(buf) {
  if (buf.length < 148 || buf.readUInt32LE(0) !== 0x20534444) return buf;
  let [h, w, mips] = [buf.readUInt32LE(12), buf.readUInt32LE(16), buf.readUInt32LE(28)];
  const four = buf.toString('latin1', 84, 88);
  const dx10 = four === 'DX10';
  const fmt = dx10 ? buf.readUInt32LE(128) : 0;
  const block = four === 'DXT1' || (fmt >= 70 && fmt <= 72) || (fmt >= 79 && fmt <= 81) ? 8 : four === 'DXT3' || four === 'DXT5' || (fmt >= 73 && fmt <= 78) || (fmt >= 82 && fmt <= 84) || (fmt >= 94 && fmt <= 99) ? 16 : 0;
  if (!block || mips < 2) return buf;
  const head = dx10 ? 148 : 128;
  let at = head;
  while (mips > 1 && Math.max(w, h) > MAX_SIDE) {
    at += Math.max(1, Math.ceil(w / 4)) * Math.max(1, Math.ceil(h / 4)) * block;
    w = Math.max(1, w >> 1); h = Math.max(1, h >> 1); mips--;
  }
  if (at === head || at >= buf.length) return buf;
  const top = Buffer.from(buf.subarray(0, head));
  top.writeUInt32LE(h, 12); top.writeUInt32LE(w, 16); top.writeUInt32LE(mips, 28);
  return Buffer.concat([top, buf.subarray(at)]);
}

const inside = (root, f) => { const r = path.relative(root, f); return Boolean(r) && !r.startsWith('..') && !path.isAbsolute(r); };
function reader(root) {
  const cache = new Map();
  return (file) => {
    if (cache.has(file)) return cache.get(file);
    let buf = null;
    try { if (inside(root, file) && fs.statSync(file).size <= MAX_FILE) buf = fs.readFileSync(file); } catch { /* 缺檔：那一部分不畫 */ }
    cache.set(file, buf);
    return buf;
  };
}

const half = (h) => { const s = h & 0x8000 ? -1 : 1; const e = (h >> 10) & 31; const f = h & 1023; return e === 0 ? s * f * 2 ** -24 : e === 31 ? NaN : s * (1 + f / 1024) * 2 ** (e - 15); };
/** 貼圖座標在哪個位置、是 float 還是 half：ini 沒寫，看數值像不像（多半落在 0～1，而且有變化） */
function findUv(buf, stride) {
  const n = Math.floor(buf.length / stride);
  const step = Math.max(1, Math.floor(n / 400));
  let best = null;
  for (const type of ['f', 'h']) {
    const size = type === 'f' ? 8 : 4;
    for (let off = 0; off + size <= stride; off += 4) {
      let good = 0;
      let all = 0;
      let [u0, u1, v0, v1] = [9, -9, 9, -9];
      for (let i = 0; i < n; i += step) {
        const p = i * stride + off;
        const u = type === 'f' ? buf.readFloatLE(p) : half(buf.readUInt16LE(p));
        const v = type === 'f' ? buf.readFloatLE(p + 4) : half(buf.readUInt16LE(p + 2));
        all++;
        if (!(u > -1.5 && u < 2.5 && v > -1.5 && v < 2.5) || (u !== 0 && Math.abs(u) < 1e-6)) continue;
        good++;
        u0 = Math.min(u0, u); u1 = Math.max(u1, u); v0 = Math.min(v0, v); v1 = Math.max(v1, v);
      }
      const score = all ? (good / all) * Math.min(1, (u1 - u0) * 4) * Math.min(1, (v1 - v0) * 4) : 0;
      if (good / all <= 0.9 || score < 0.2) continue;
      // 常有兩三組：第一組才是顏色貼圖用的，後面是描邊、陰影。夠像的取最前面，都不太像才比分數
      const sure = score >= 0.6;
      if (!best || (sure && !best.sure) || (sure === best.sure && (sure ? off < best.off : score > best.score))) best = { off, type, score, sure };
    }
  }
  return best;
}

/**
 * 讀一個 MOD 的模型
 * @param saved 遊戲記住的選項 [[小寫變數名, 值]]（可省略）
 * @returns { parts: [{ position, normal, uv, index, image }], images: [{ name, ext, data }], truncated }；沒有看得懂的模型時 parts 是空的
 */
function readModel(modDir, { saved = null } = {}) {
  const read = reader(modDir);
  const parts = [];
  const images = [];
  const imageAt = new Map();
  let total = 0;
  let truncated = false;
  for (const ini of listInis(modDir)) {
    let sections;
    try { sections = parseIni(decodeIni(fs.readFileSync(ini))); } catch { continue; }
    const { draws, pos, tex } = readDraws(sections, path.dirname(ini), constants(sections, saved));
    if (!draws.length || !pos.length) continue;
    const seen = new Set();
    for (const d of draws) {
      const id = `${d.ib.file}|${d.start}|${d.count}`;
      if (seen.has(id)) continue;
      seen.add(id);
      const ibuf = read(d.ib.file);
      if (!ibuf) continue;
      const wide = !/R16/.test(d.ib.format);
      const size = wide ? 4 : 2;
      const have = Math.floor(ibuf.length / size);
      const end = d.count ? Math.min(have, d.start + d.count) : have;
      if (end - d.start < 3) continue;
      if (total + end - d.start > MAX_INDEX) { truncated = true; continue; }
      let max = 0;
      const index = new Uint32Array(Math.floor((end - d.start) / 3) * 3);
      for (let i = 0; i < index.length; i++) { const x = wide ? ibuf.readUInt32LE((d.start + i) * 4) : ibuf.readUInt16LE((d.start + i) * 2); index[i] = x; if (x > max) max = x; }
      // 一個 ini 可能有好幾個角色、好幾套：名稱最像、而且頂點夠多的那一個位置檔
      const near = (list, need) => list.filter((r) => { const b = read(r.file); return b && Math.floor(b.length / r.stride) > need; })
        .sort((a, b) => common(plain(b.file), plain(d.ib.file)) - common(plain(a.file), plain(d.ib.file)))[0];
      const p = near(pos, max);
      if (!p) continue;
      const pbuf = read(p.file);
      const count = Math.floor(pbuf.length / POS_STRIDE);
      const t = near(tex.filter((r) => Math.floor((read(r.file)?.length || 0) / r.stride) === count), max);
      // 只帶用到的頂點
      const remap = new Int32Array(count).fill(-1);
      const used = [];
      for (let i = 0; i < index.length; i++) { const x = index[i]; if (remap[x] < 0) { remap[x] = used.length; used.push(x); } index[i] = remap[x]; }
      const position = new Float32Array(used.length * 3);
      const normal = new Float32Array(used.length * 3);
      let ok = true;
      used.forEach((x, i) => {
        for (let k = 0; k < 3; k++) {
          const a = pbuf.readFloatLE(x * POS_STRIDE + k * 4);
          if (!Number.isFinite(a) || Math.abs(a) > 1e4) ok = false;
          position[i * 3 + k] = a;
          normal[i * 3 + k] = pbuf.readFloatLE(x * POS_STRIDE + 12 + k * 4) || 0;
        }
      });
      if (!ok) continue;
      let uv = null;
      const tbuf = t && read(t.file);
      const at = tbuf && findUv(tbuf, t.stride);
      if (at) {
        uv = new Float32Array(used.length * 2);
        used.forEach((x, i) => { const q = x * t.stride + at.off; uv[i * 2] = at.type === 'f' ? tbuf.readFloatLE(q) : half(tbuf.readUInt16LE(q)); uv[i * 2 + 1] = at.type === 'f' ? tbuf.readFloatLE(q + 4) : half(tbuf.readUInt16LE(q + 2)); });
      }
      let image = -1;
      if (d.image && uv) {
        if (!imageAt.has(d.image.file)) {
          const data = read(d.image.file);
          imageAt.set(d.image.file, data ? images.push({ name: path.basename(d.image.file), ext: path.extname(d.image.file).slice(1).toLowerCase(), data: shrinkDds(data) }) - 1 : -1);
        }
        image = imageAt.get(d.image.file);
      }
      total += index.length;
      parts.push({ position, normal, uv, index, image });
    }
  }
  return { parts, images, truncated };
}

/** 有沒有可能讀得出模型（只看 ini，不讀模型檔）：決定要不要顯示按鈕 */
function hasModel(modDir) {
  for (const ini of listInis(modDir)) {
    try { const t = decodeIni(fs.readFileSync(ini)); if (/^\s*stride\s*=\s*40\s*$/im.test(t) && /^\s*ib\s*=\s*(?:(?:ref|copy)\s+)?Resource/im.test(t)) return true; } catch { /* 讀不到就略過 */ }
  }
  return false;
}

module.exports = { shrinkDds, readModel, hasModel, parseIni, constants, evaluate, findUv };

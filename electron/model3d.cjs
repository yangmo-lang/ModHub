// 從 3DMigoto 格式的 MOD 讀出 3D 模型（原神、星鐵、絕區零、終末地）：只讀檔案，不執行也不改任何東西
//
// 格式是看 MOD 自己的 ini 與檔案大小得出的：
//   原神、星鐵、絕區零：位置 stride 40（座標 float3、法線 float3、切線 float4）；貼圖座標另一個檔；索引 R32_UINT
//     臉的貼圖、模型常沒附，拿不到遊戲原版的就不畫
//   終末地：每個部位各有自己的 vb0（前 12 位元組是座標）、vb1（貼圖座標）與索引，寫在同一個繪製清單裡
// ini 裡有很多套衣服和開關：照 [Constants] 的預設值走一遍，只留遊戲一開始會畫出來的部分
const fs = require('node:fs');
const path = require('node:path');
const { listInis, decodeIni } = require('./keybinds.cjs');
const { look, notColor } = require('./texture-look.cjs');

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
  // 終末地的 MOD 要等遊戲認出角色才畫：當作已經認出、離鏡頭最近的那一級
  for (const k of ['$mod_enabled', '$object_detected']) if (vars.has(k)) vars.set(k, 1);
  vars.set('draw_type', 4);
  settle(sections, vars);
  return vars;
}

const PASSES = [201, 202]; // 終末地畫顏色的兩個階段（另外還有陰影、描邊…）
const usesPass = (sections) => { for (const s of sections.values()) for (const l of s.lines) if (l.cmd && /\b20[0-5]\b/.test(l.cmd)) return true; return false; };
const RUNTIME = /active|enabled|detected|lod|^\$mod_id$/; // 遊戲執行中才知道的：照上面設好的
/** 有些 MOD 每一格都用運算式決定要畫哪些（$draw_legs = ($swapvar_legs == 0)）：照現在的選項先算一遍 */
function settle(sections, vars) {
  for (const l of active(sections, 'present', vars, undefined, 0, true)) {
    const name = l.k?.replace(/^(?:local|global|persist)\s+/, '');
    if (!/^\$[\w.]+$/.test(name || '') || RUNTIME.test(name) || !(l.inside || /\$/.test(l.v))) continue;
    const v = calc(l.v, vars);
    if (v !== null && vars.has(name)) vars.set(name, v);
  }
}

/** 條件式：$a == 1 && ($b != 0 || !$c)；看不懂的當成不成立（active 之類的變數當 1） */
const evaluate = (expr, vars) => Boolean(calc(expr, vars, true));
/** 算出數值；loose = 沒見過的名稱當 0，不然回 null */
function calc(expr, vars, loose = false) {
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
    if (t[0] === '$') { const n = t.toLowerCase(); if (vars.has(n)) return vars.get(n); if (n.includes('\\') && vars.has('vs')) return vars.get('vs'); if (!loose) throw new Error('unknown'); return /active/.test(n) ? 1 : 0; }
    if (!loose && !vars.has(t.toLowerCase())) throw new Error('unknown');
    return vars.get(t.toLowerCase()) ?? 0; // 遊戲裡才有的值（time、cursor…）當 0
  };
  const bin = (next, ops) => () => { let a = next(); while (ops[peek()]) { const f = ops[tokens[i++]]; a = f(a, next()); } return a; };
  const mul = bin(prim, { '*': (a, b) => a * b, '/': (a, b) => a / b, '%': (a, b) => a % b });
  const add = bin(mul, { '+': (a, b) => a + b, '-': (a, b) => a - b });
  const cmp = bin(add, { '==': (a, b) => +(a === b), '===': (a, b) => +(a === b), '!=': (a, b) => +(a !== b), '!==': (a, b) => +(a !== b), '<': (a, b) => +(a < b), '>': (a, b) => +(a > b), '<=': (a, b) => +(a <= b), '>=': (a, b) => +(a >= b) });
  const and = bin(cmp, { '&&': (a, b) => +(Boolean(a) && Boolean(b)) });
  const or = bin(and, { '||': (a, b) => +(Boolean(a) || Boolean(b)) });
  try { const v = or(); return i === tokens.length && Number.isFinite(Number(v)) ? Number(v) : null; } catch { return null; }
}

/** 依條件把一個區段會執行到的行列出來；run = CommandList… 展開 */
function* active(sections, name, vars, budget = { left: 20000 }, depth = 0, assigns = false) {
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
    const set = /^(?:local\s+)?(\$[\w.]+)$/.exec(l.k)?.[1];
    if (set) {
      if (assigns) yield { ...l, inside: stack.length > 0 };
      // 執行中才會改的變數照初始值；只有「現在是哪個階段」要跟著算
      else if (vars.has('vs') && /\bvs\b|\\/i.test(l.v)) { const v = calc(l.v, vars); if (v !== null) vars.set(set, v); }
      continue;
    }
    if (l.k === 'run' && /^commandlist/i.test(l.v)) { yield* active(sections, l.v, vars, budget, depth + 1, assigns); continue; }
    // EFMI：把要畫的清單交給它的框架去呼叫
    if (/^commandlist\\.*draw/i.test(l.k)) { const to = /(commandlist\S+)$/i.exec(l.v)?.[1]; if (to) yield* active(sections, to, vars, budget, depth + 1); continue; }
    yield l;
  }
}

const resName = (v) => /^(?:(?:ref|copy|reference)\s+)?(Resource[^\s]+)$/i.exec(String(v || '').trim())?.[1].toLowerCase() || '';
const common = (a, b) => { let i = 0; while (i < a.length && i < b.length && a[i] === b[i]) i++; return i; };
const plain = (s) => path.basename(s).toLowerCase().replace(/\.[^.]+$/, '');

/** 一個 ini 預設會畫的部分：[{ ib, start, count, image }]，加上可用的位置、貼圖座標檔 */
function readDraws(sections, dir, vars, root = dir) {
  const res = new Map();
  for (const [key, s] of sections) {
    if (!key.startsWith('resource')) continue;
    const o = Object.fromEntries(s.lines.filter((l) => l.k).map((l) => [l.k, l.v]));
    const file = o.filename && path.resolve(dir, o.filename.replace(/^["']|["']$/g, '').replace(/^\.[\\/]/, ''));
    // 只認 MOD 資料夾裡的：寫成網路路徑（\\\\主機\\…）的話，光是打開就會連出去
    if (file && inside(root, file)) res.set(key, { file, stride: Number(o.stride) || 0, format: String(o.format || '').toUpperCase(), key });
  }
  const draws = [];
  const passes = usesPass(sections) ? PASSES : [0];
  const swapped = []; // 用雜湊換掉的貼圖（[TextureOverrideXDiffuse] this = ResourceXDiffuse）：靠名稱對回索引檔
  for (const key of sections.keys()) {
    if (!key.startsWith('textureoverride')) continue;
    let ib = null;
    let image = null;
    let any = false;
    const vb = {};
    const slots = new Map();
    const push = (start, count, base = 0) => { if (ib && draws.length < MAX_PARTS) { draws.push({ ib, start, count, base, image, ...(vb.vb0 && { vb: { ...vb }, slots: [...slots.values()] }) }); any = true; } };
    for (const pass of passes) { if (pass) vars.set('vs', pass); ib = null; any = false; image = null; slots.clear(); for (const k of Object.keys(vb)) delete vb[k]; for (const { k, v } of active(sections, key, vars)) {
      const r = res.get(resName(v));
      if (/^vb\d$/.test(k)) { if (r) vb[k] = r; else delete vb[k]; continue; }
      if (/^ps-t\d+$/.test(k) || /^resource/.test(k)) { if (r) slots.set(k, r); else slots.delete(k); }
      if (k === 'this' && r && /diffuse/.test(r.key)) swapped.push(r);
      if (k === 'ib') { ib = r && /\.(ib|buf|assets)$/i.test(r.file) ? r : null; any = false; } else if (r && (/^ps-t\d+$/.test(k) || /^resource/.test(k)) && /\.(dds|png|jpe?g)$/i.test(r.file)) {
        // 貼圖有好幾種（法線、光照…）：只要顏色那一張
        if (/diffuse|albedo|basecolor|colou?r/i.test(r.key + plain(r.file)) || (!image && k === 'ps-t0' && !/normal|light|shadow|metal|glow|emis|ramp/i.test(r.key + plain(r.file)))) image = r;
      } else if (k === 'drawindexedinstanced') {
        const m = /^(\d+)\s*,[^,]*,\s*(\d+)\s*(?:,\s*(-?\d+))?/.exec(v);
        if (m) push(Number(m[2]), Number(m[1]), Number(m[3]) || 0);
      } else if (k === 'drawindexed') {
        const m = /^(\d+)\s*,\s*(\d+)/.exec(v);
        if (m) push(Number(m[2]), Number(m[1])); else if (/^auto/i.test(v)) push(0, 0);
      }
    }
    if (ib && !any && !(pass && vb.vb0)) push(0, 0); // 只換掉索引檔、沒寫要畫幾個的：整個畫
    }
  }
  const images = [...res.values()].filter((r) => /\.(dds|png|jpe?g)$/i.test(r.file));
  const sizes = new Map(); // 同一張圖很多部位都會問
  const looks = new Map();
  const sizeOf = (f) => { if (!sizes.has(f)) sizes.set(f, srgbSize(f)); return sizes.get(f); };
  for (const d of draws) if (d.vb) d.image = colorImage(d, images, sizeOf, looks);
  for (const d of draws) if (!d.vb) d.image = d.image || imageFor(d.ib, swapped.length ? swapped : [...res.values()].filter((r) => /diffuse/.test(r.key) && /\.(dds|png|jpe?g)$/i.test(r.file)));
  const list = [...res.values()];
  const pos = list.filter((r) => r.stride === POS_STRIDE && /position/i.test(r.key + plain(r.file)));
  const tex = list.filter((r) => r.stride >= 8 && r.stride <= 64 && /texcoord/i.test(r.key + plain(r.file)));
  return { draws, pos, tex };
}

const SRGB = new Set([29, 72, 75, 78, 91, 93, 99]);
/** 顏色貼圖標成 sRGB（法線、光照都不是）；不是 DDS、讀不到時回 null。回傳寬 × 高 */
function srgbSize(file) {
  let fd = null;
  try {
    fd = fs.openSync(file, 'r');
    const h = Buffer.alloc(148);
    fs.readSync(fd, h, 0, 148, 0);
    if (h.readUInt32LE(0) !== 0x20534444 || h.toString('latin1', 84, 88) !== 'DX10' || !SRGB.has(h.readUInt32LE(128))) return 0;
    return h.readUInt32LE(12) * h.readUInt32LE(16);
  } catch { return 0; } finally { if (fd !== null) fs.closeSync(fd); }
}
/** 終末地：這個部位的顏色貼圖。先看名稱，再看放進去的貼圖裡哪一張是 sRGB（同一張常放好幾格），最後看檔名寫的部位編號 */
function colorImage(d, images, sizeOf, looks) {
  const fine = (r) => { if (!looks.has(r.file)) looks.set(r.file, look(r.file)); return !notColor(looks.get(r.file)); };
  const gloom = (r) => (fine(r) && looks.get(r.file)?.dark > 0.3 ? 1 : 0); // 一半以上是黑的多半是發光圖，有別的就不用
  const named = d.slots.filter((r) => fine(r) && /diffuse|albedo|basecolor/i.test(r.key + plain(r.file)) && /\.(dds|png|jpe?g)$/i.test(r.file));
  const count = new Map();
  for (const r of d.slots) if (sizeOf(r.file) > 64 * 64 && fine(r)) count.set(r, (count.get(r) || 0) + 1);
  const best = [...count].sort((a, b) => b[1] - a[1])[0]?.[0];
  if (named.length) return named.find((r) => count.has(r)) || named[0];
  if (best) return best;
  // 65436-3444-Index.buf ↔ 65436-3444-DiffuseMap.dds
  const bare = (f) => plain(f).replace(/^[0-9a-f]{8}-/, ''); // 前面的雜湊值各檔不同
  const head = bare(d.ib.file).replace(/[-_ ]?(?:index|ib)$/, '');
  const twin = head.length > 3 && images.find((r) => bare(r.file).startsWith(head) && /^[-_ ]?diffuse/.test(bare(r.file).slice(head.length)));
  if (twin) return twin;
  const n = /component[_ ]?(\d+)/i.exec(d.ib.key + plain(d.ib.file))?.[1];
  if (n === undefined) return null;
  return images.filter((r) => new RegExp(`components?-(?:\\d+-)*${n}(?:-\\d+)*(?!\\d)`, 'i').test(path.basename(r.file)) && sizeOf(r.file) > 0 && fine(r)).sort((a, b) => gloom(a) - gloom(b) || sizeOf(b.file) - sizeOf(a.file))[0] || null;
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

const boxOf = (p) => { const b = [Infinity, Infinity, Infinity, -Infinity, -Infinity, -Infinity]; for (let i = 0; i < p.length; i++) { const k = i % 3; if (p[i] < b[k]) b[k] = p[i]; if (p[i] > b[k + 3]) b[k + 3] = p[i]; } return b; };
/**
 * 終末地：MOD 沒附貼圖的部位用的是遊戲原版，這裡拿不到。認得出來的臉和手用膚色，眼睛前面的遮罩片不畫
 * 座標是 x 左右、y 前後（前面是負的）、z 上下，單位公尺
 */
function tidy(parts) {
  const tops = parts.filter((p) => p.box).map((p) => p.box[5]);
  const top = Math.max(...tops);
  const out = [];
  for (const { box: b, ...p } of parts) {
    if (b && p.image < 0 && top > 1) {
      const faces = p.index.length / 3;
      const head = b[2] > top - 0.45;
      if (head && faces < 60) continue;
      if (head && b[3] - b[0] < 0.26 && b[4] < 0.045 && b[1] < -0.05) p.tint = faces > 1000 ? 'skin' : 'dark'; // 臉；眉毛、睫毛、眼睛
      else if (b[3] - b[0] > 0.8 && b[4] - b[1] < 0.2 && faces < 6000) p.tint = 'skin'; // 兩手張開的手和脖子
    }
    out.push(p);
  }
  return out;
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
    const { draws, pos, tex } = readDraws(sections, path.dirname(ini), constants(sections, saved), modDir);
    if (!draws.length || (!pos.length && !draws.some((d) => d.vb))) continue;
    const seen = new Set();
    for (const d of draws) {
      const id = `${d.ib.file}|${d.start}|${d.count}|${d.base}`;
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
      for (let i = 0; i < index.length; i++) { let x = wide ? ibuf.readUInt32LE((d.start + i) * 4) : ibuf.readUInt16LE((d.start + i) * 2); x += d.base; if (x < 0) { max = Infinity; break; } index[i] = x; if (x > max) max = x; }
      // 一個 ini 可能有好幾個角色、好幾套：名稱最像、而且頂點夠多的那一個位置檔
      const near = (list, need) => list.filter((r) => { const b = read(r.file); return b && Math.floor(b.length / r.stride) > need; })
        .sort((a, b) => common(plain(b.file), plain(d.ib.file)) - common(plain(a.file), plain(d.ib.file)))[0];
      const own = d.vb?.vb0.stride >= 12 ? d.vb.vb0 : null;
      const p = own ? near([own], max) : near(pos, max);
      if (!p) continue;
      const pbuf = read(p.file);
      const stride = p.stride;
      const count = Math.floor(pbuf.length / stride);
      const t = own ? near(['vb1', 'vb2'].map((k) => d.vb[k]).filter((r) => r && r.stride >= 4 && Math.floor((read(r.file)?.length || 0) / r.stride) >= count && findUv(read(r.file), r.stride)).slice(0, 1), max) : near(tex.filter((r) => Math.floor((read(r.file)?.length || 0) / r.stride) === count), max);
      // 只帶用到的頂點
      const remap = new Int32Array(count).fill(-1);
      const used = [];
      for (let i = 0; i < index.length; i++) { const x = index[i]; if (remap[x] < 0) { remap[x] = used.length; used.push(x); } index[i] = remap[x]; }
      const position = new Float32Array(used.length * 3);
      const normal = stride === POS_STRIDE ? new Float32Array(used.length * 3) : null; // 沒有的話畫面自己算
      let ok = true;
      used.forEach((x, i) => {
        for (let k = 0; k < 3; k++) {
          const a = pbuf.readFloatLE(x * stride + k * 4);
          if (!Number.isFinite(a) || Math.abs(a) > 1e4) ok = false;
          position[i * 3 + k] = a;
          if (normal) normal[i * 3 + k] = pbuf.readFloatLE(x * POS_STRIDE + 12 + k * 4) || 0;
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
      if (own) {
        if (index.length < 6) continue; // 作者用一個點大的三角形把原本的部位藏起來
        // 遠、近兩版各寫一次同樣的部位：疊在一起會閃，只留一份（有貼圖的那份）
        const box = boxOf(position);
        const twin = parts.findIndex((q) => q.box && q.index.length === index.length && q.position.length === position.length && q.box.every((v, i) => Math.abs(v - box[i]) < 0.005));
        if (twin >= 0) { if (parts[twin].image < 0 && image >= 0) parts[twin] = { position, normal, uv, index, image, box }; continue; }
        parts.push({ position, normal, uv, index, image, box });
      } else parts.push({ position, normal, uv, index, image });
      total += index.length;
    }
  }
  return { parts: tidy(parts), images, truncated };
}

/**
 * 哪些選項會改變畫出來的樣子（3D 預覽裡可以直接切換的）
 * @param options mod-options.cjs 的 modOptions；saved 同 readModel
 * @returns [{ name, label, keys, values, current, files: [{ file, values }] }]；同名的變數（合併包每個部位各一份）算一個
 */
function modelSwitches(modDir, options, saved = null) {
  const wanted = new Map();
  for (const o of options) {
    const key = o.name.toLowerCase();
    const had = wanted.get(key);
    if (had) { had.files.push({ file: o.file, values: o.values }); for (const v of o.values) if (!had.values.includes(v)) had.values.push(v); } else wanted.set(key, { name: o.name, label: o.label, keys: o.keys, values: [...o.values], current: o.current, files: [{ file: o.file, values: o.values }] });
  }
  if (!wanted.size) return [];
  const now = new Map(saved || []);
  for (const [key, o] of wanted) if (now.has(key)) o.current = String(now.get(key));
  const inis = [];
  for (const ini of listInis(modDir)) {
    try { const text = decodeIni(fs.readFileSync(ini)); inis.push({ dir: path.dirname(ini), text: text.toLowerCase(), sections: parseIni(text) }); } catch { /* 讀不到就略過 */ }
  }
  const look = ({ dir, sections }, map) => JSON.stringify(readDraws(sections, dir, constants(sections, [...map]), modDir).draws.map((d) => [d.ib.file, d.start, d.count, d.base, d.image?.file]));
  const base = new Map();
  const changes = (key, o) => inis.some((f) => {
    if (!f.text.includes(key)) return false;
    if (!base.has(f)) base.set(f, look(f, now));
    return o.values.slice(0, 16).some((v) => Number(v) !== Number(o.current) && look(f, new Map(now).set(key, Number(v))) !== base.get(f));
  });
  return [...wanted].filter(([key, o]) => changes(key, o)).map(([, o]) => o);
}

/** 有沒有可能讀得出模型（只看 ini，不讀模型檔）：決定要不要顯示按鈕 */
function hasModel(modDir) {
  for (const ini of listInis(modDir)) {
    try { const t = decodeIni(fs.readFileSync(ini)); if (/^\s*drawindexedinstanced\s*=\s*\d/im.test(t) && /^\s*vb0\s*=\s*(?:(?:ref|copy)\s+)?Resource/im.test(t)) return true; if (/^\s*stride\s*=\s*40\s*$/im.test(t) && /^\s*ib\s*=\s*(?:(?:ref|copy)\s+)?Resource/im.test(t)) return true; } catch { /* 讀不到就略過 */ }
  }
  return false;
}

module.exports = { readDraws, srgbSize, shrinkDds, readModel, modelSwitches, hasModel, parseIni, constants, evaluate, findUv };

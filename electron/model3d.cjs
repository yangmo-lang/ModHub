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
const { makeFace } = require('./face-maker.cjs');
const { sampler, gridOf, onEmpty, isMaterial, once, look, notColor, isNormal, clearPart } = require('./texture-look.cjs');

const MAX_FILE = 160 * 1024 * 1024;
const MAX_INDEX = 6e6; // 一個 MOD 最多畫這麼多個索引
const MAX_PARTS = 400;
const POS_STRIDE = 40;

/** ini → { sections: Map(小寫名稱 → { name, lines: [{ k, v } | { cmd }] }), vars: Map }；只留看得懂的行 */
function parseIni(text) {
  const sections = new Map();
  let cur = null;
  for (const raw of String(text || '').split(/\r?\n/)) {
    const s = raw.trim();
    if (!s || s[0] === ';') continue;
    const m = /^\[([^\]]+)\]?/.exec(s);
    const again = m && /^(?:constants|present)$/i.test(m[1].trim()) && sections.get(m[1].trim().toLowerCase()); // 這兩段常拆成好幾段寫
    if (again) { cur = again; continue; }
    if (m) { cur = { name: m[1].trim(), lines: [] }; sections.set(cur.name.toLowerCase(), cur); continue; }
    if (!cur) continue;
    if (/^(?:if|elif|else\s*if|else|endif)\b/i.test(s)) { cur.lines.push({ cmd: s }); continue; }
    const at = s.indexOf('=');
    if (at > 0) { const v = s.slice(at + 1).trim(); const note = v.search(/\s;/); cur.lines.push({ k: s.slice(0, at).trim().toLowerCase(), v: note < 0 ? v : v.slice(0, note).trim() }); }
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
  // 變數名改成亂碼的 MOD：if $v128 && DRAW_TYPE == 4 的那個就是總開關
  for (const [key, s] of sections) {
    if (!key.startsWith('textureoverride')) continue;
    for (const l of s.lines) { const gate = l.cmd && /^if\s+(\$[\w.]+)\s*&&\s*draw_type\s*==\s*4\s*$/i.exec(l.cmd)?.[1].toLowerCase(); if (gate && vars.has(gate)) vars.set(gate, 1); }
  }
  vars.set('draw_type', 4).set('rt_width', 1920).set('rt_height', 1080);
  settle(sections, vars);
  return vars;
}

/**
 * 終末地畫顏色的階段（另外還有陰影、描邊…）：vs 是作者給階段取的編號，t 是那時遊戲綁好的貼圖格式
 * （99 = 顏色 BC7 sRGB、98 = 光照 BC7、83 = 法線 BC5）。有些 MOD 看編號、有些看格式決定要換哪一格
 */
const PASSES = [{ vs: 201, t: { 0: 99, 1: 83 } }, { vs: 202, t: { 14: 99, 15: 83 } }, { vs: 202, t: { 16: 99, 17: 98, 18: 83 } }];
const STATE = /\b20[0-5]\b|->|\bvs\b/i;
const usesPass = (sections) => { for (const s of sections.values()) for (const l of s.lines) if (l.cmd && STATE.test(l.cmd)) return true; return false; };
/** 依階段才決定的變數：要跟著算，其他的照初始值 */
function stateVars(sections) {
  const out = new Set();
  for (const s of sections.values()) {
    const stack = [];
    for (const l of s.lines) {
      if (l.cmd) { if (/^endif/i.test(l.cmd)) stack.pop(); else if (/^if\b/i.test(l.cmd)) stack.push(STATE.test(l.cmd)); else if (stack.length && STATE.test(l.cmd)) stack[stack.length - 1] = true; continue; }
      const name = /^(?:local\s+)?(\$[\w.]+)$/.exec(l.k)?.[1];
      if (name && !RUNTIME.test(name) && (stack.some(Boolean) || /\bvs\b|\\/i.test(l.v))) out.add(name);
    }
  }
  return out;
}
const DXGI = { bc7_unorm_srgb: 99, bc7_unorm: 98, bc5_unorm: 83, bc3_unorm_srgb: 78, bc3_unorm: 77, bc1_unorm_srgb: 72, bc1_unorm: 71 };
/** 條件裡問「綁了什麼」的寫法換成看得懂的：ps-t0->Format == DXGI_FORMAT_BC7_UNORM_SRGB → __t0 == 99 */
const plainState = (expr) => (!/->|null/i.test(expr) ? expr : String(expr)
  .replace(/\bresource[\w.\\]*\s*!==?\s*null/gi, '1').replace(/\bresource[\w.\\]*\s*===?\s*null/gi, '0') // 執行中才有的資源：當作準備好了
  .replace(/\bps\s*->\s*cb_size\(\d+\)\s*[=!<>]=?\s*\w+/gi, '1').replace(/\bvs\s*->\s*cb_size\(\d+\)\s*[=!<>]=?\s*\w+/gi, '0').replace(/\bo\d\s*->\s*format\s*[=!]=\s*\w+/gi, '1')
  .replace(/\bps-t(\d+)\s*->\s*format/gi, '__t$1').replace(/dxgi_format_(\w+)/gi, (m, n) => DXGI[n.toLowerCase()] ?? 0));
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
  const tokens = String(plainState(expr)).match(/\$[\w.\\]+|\d+(?:\.\d+)?|&&|\|\||===?|!==?|<=|>=|[<>!()+\-*/%]|[A-Za-z_][\w.\\]*/g) || [];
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
      else if (vars.stateful?.has(set)) { const v = calc(l.v, vars); if (v !== null) vars.set(set, v); }
      continue;
    }
    if (l.k === 'run' && /^commandlist/i.test(l.v)) { yield* active(sections, l.v, vars, budget, depth + 1, assigns); continue; }
    // EFMI：把要畫的清單交給它的框架去呼叫
    if (/^commandlist\\.*draw/i.test(l.k)) { const to = /(commandlist\S+)$/i.exec(l.v)?.[1]; if (to) yield* active(sections, to, vars, budget, depth + 1); continue; }
    yield l;
  }
}

const SLOT = /^ps-t(?:\d+|\[.*\])$/;
/** 檔名寫的部位編號：Components-0-3-4 t=…、c=0-6 f=… */
const forPart = (r, n) => new RegExp(`(?:components?-|^c=)(?:\\d+-)*${n}(?:-\\d+)*(?!\\d)`, 'i').test(path.basename(r.file));
const resName = (v) => /^(?:(?:ref|copy|reference)\s+)?(Resource[^\s]+)$/i.exec(String(v || '').trim())?.[1].toLowerCase() || '';
const common = (a, b) => { let i = 0; while (i < a.length && i < b.length && a[i] === b[i]) i++; return i; };
const plain = (s) => path.basename(s).toLowerCase().replace(/\.[^.]+$/, '');

/** 一個 ini 預設會畫的部分：[{ ib, start, count, image }]，加上可用的位置、貼圖座標檔 */
function readDraws(sections, dir, base, root = dir, { bumps = true } = {}) {
  const res = new Map();
  for (const [key, s] of sections) {
    if (!key.startsWith('resource')) continue;
    const o = Object.fromEntries(s.lines.filter((l) => l.k).map((l) => [l.k, l.v]));
    const file = o.filename && path.resolve(dir, o.filename.replace(/^["']|["']$/g, '').replace(/^\.[\\/]/, ''));
    // 只認 MOD 資料夾裡的：寫成網路路徑（\\\\主機\\…）的話，光是打開就會連出去
    if (file && inside(root, file)) res.set(key, { file, stride: Math.max(0, Math.floor(Number(o.stride) || 0)), format: String(o.format || '').toUpperCase(), key });
  }
  const usedFaces = new Set(); // 現在的選項會用到的臉部貼圖
  const draws = [];
  const passes = usesPass(sections) ? PASSES : [null];
  const stateful = passes[0] && stateVars(sections);
  const replaced = new Set(); // 所有用雜湊換掉的貼圖（現在的選項會用到的）
  const swapped = []; // 用雜湊換掉的貼圖（[TextureOverrideXDiffuse] this = ResourceXDiffuse）：靠名稱對回索引檔
  for (const key of sections.keys()) {
    if (!key.startsWith('textureoverride')) continue;
    let ib = null;
    let image = null;
    let any = false;
    let bump = null;
    let spelledHere = false;
    const no = /component[_ ]?(\d+)/i.exec(key)?.[1]; // 鳴潮：編號寫在段落名稱上，所有部位共用同一個索引檔
    const vb = {};
    const slots = new Map();
    const about = (k) => sections.get(key).lines.find((l) => l.k === k)?.v?.trim().toLowerCase() || '';
    const of = { hash: about('hash'), first: Number(about('match_first_index')) || 0 }; // 換掉的是遊戲的哪一塊
    const push = (start, count, base = 0) => { if (ib && draws.length < MAX_PARTS) { draws.push({ ib, of, no, start, count, base, image, bump, spelled: spelledHere, slots: [...slots.values()], ...(vb.vb0 && { vb: { ...vb } }) }); any = true; } };
    for (const pass of passes) { const vars = new Map(base); if (pass) { vars.stateful = stateful; vars.set('vs', pass.vs); for (const [n, f] of Object.entries(pass.t)) vars.set(`__t${n}`, f); } ib = null; any = false; image = null; bump = null; slots.clear(); for (const k of Object.keys(vb)) delete vb[k]; for (const { k, v } of active(sections, key, vars)) {
      const r = res.get(resName(v));
      if (r && /face/i.test(r.key)) usedFaces.add(r);
      if (/^vb\d$/.test(k)) { if (r) vb[k] = r; else delete vb[k]; continue; }
      if (SLOT.test(k) || /^resource/.test(k)) { if (r) slots.set(k, r); else slots.delete(k); }
      // 交給框架的貼圖（Resource\ZZMI\Diffuse = ref …）：名稱怎麼取都算數
      const given = (/^resource\\.*\\(diffuse|normal)(?:map)?$/.exec(k) || /^ps-t\[\w*(diffuse|normal)\w*\]$/.exec(k))?.[1];
      if (given) { const good = r && /\.(dds|png|jpe?g)$/i.test(r.file) ? r : null; if (given === 'diffuse') { image = good; spelledHere = true; } else bump = good; continue; }
      if (k === 'this' && r) { replaced.add(r); if (/diffuse/.test(r.key)) swapped.push(r); }
      if (k === 'ib') { ib = r && /\.(ib|buf|assets)$/i.test(r.file) ? r : null; any = false; } else if (r && (SLOT.test(k) || /^resource/.test(k)) && /\.(dds|png|jpe?g)$/i.test(r.file)) {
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
  // 同一段在不同階段各畫一次：貼圖看有換的那一次
  const best = new Map();
  const drawId = (d) => `${d.ib.file}|${d.start}|${d.count}|${d.base}`;
  for (const d of draws) { const had = best.get(drawId(d)); if (!had) best.set(drawId(d), d); else { had.image ||= d.image; had.bump ||= d.bump; had.slots.push(...d.slots); } }
  draws.splice(0, draws.length, ...best.values());
  const images = [...res.values()].filter((r) => /\.(dds|png|jpe?g)$/i.test(r.file));
  const sizes = new Map(); // 同一張圖很多部位都會問
  const looks = new Map();
  const sizeOf = (f) => { if (!sizes.has(f)) sizes.set(f, srgbSize(f)); return sizes.get(f); };
  for (const d of draws) if (d.vb) d.image = (d.image && !notColor(look(d.image.file)) && d.image) || colorImage(d, images, sizeOf, looks);
  if (bumps) for (const d of draws) d.bump = (d.bump && (!/\.dds$/i.test(d.bump.file) || isNormal(look(d.bump.file))) && d.bump) || bumpImage(d, images, looks);
  if (bumps) for (const d of draws) if (d.vb) d.mat = materialImage(d, images, sizeOf);
  // 絕區零：別的部位都寫明用哪張圖、這個沒寫，表示用遊戲原版的；不要拿隔壁那張硬套
  const spelled = draws.some((d) => d.spelled);
  for (const d of draws) if (!d.vb && !d.bump && bumps) d.bump = namedMap(d, images, /normal/i); // 圖集有一大片底色，整張平均看不出是不是法線圖：先照名稱，readModel 再看用到的地方
  for (const d of draws) if (!d.vb && bumps) d.light = namedMap(d, images, /light/i);
  for (const d of draws) if (!d.vb && !d.image && spelled) { d.bump = null; d.light = null; }
  for (const d of draws) if (!d.vb && !spelled) d.image = d.image || imageFor(d.ib, swapped.length ? swapped : [...res.values()].filter((r) => /diffuse/.test(r.key) && /\.(dds|png|jpe?g)$/i.test(r.file)));
  const list = [...res.values()];
  const pos = list.filter((r) => r.stride === POS_STRIDE && /position/i.test(r.key + plain(r.file)));
  const tex = list.filter((r) => r.stride >= 8 && r.stride <= 64 && /texcoord/i.test(r.key + plain(r.file)));
  const face = [...new Set([...usedFaces, ...list])].filter((r) => /face/i.test(r.key + plain(r.file)) && /\.dds$/i.test(r.file) && !/light|normal|material|shadow|sdf|mask|glow/i.test(r.key + plain(r.file)) && sizeOf(r.file) >= 512 * 512);
  return { draws, pos, tex, face, loose: [...new Set([...replaced, ...draws.flatMap((d) => d.slots)])].filter((r) => sizeOf(r.file) >= 512 * 512 && !notColor(look(r.file))) };
}

const SRGB = new Set([29, 72, 75, 78, 91, 93, 99]);
/** 顏色貼圖標成 sRGB（法線、光照都不是）；不是 DDS、讀不到時回 null。回傳寬 × 高 */
const srgbSize = (file) => once('srgb', file, () => srgbSizeOf(file));
function srgbSizeOf(file) {
  let fd = null;
  try {
    fd = fs.openSync(file, 'r');
    const h = Buffer.alloc(148);
    fs.readSync(fd, h, 0, 148, 0);
    if (h.readUInt32LE(0) !== 0x20534444 || h.toString('latin1', 84, 88) !== 'DX10' || !SRGB.has(h.readUInt32LE(128))) return 0;
    return h.readUInt32LE(12) * h.readUInt32LE(16);
  } catch { return 0; } finally { if (fd !== null) fs.closeSync(fd); }
}
/** 終末地的材質圖：跟顏色圖同一套（3.dds 配 3L.dds）的優先，再看放進去的、檔名編號一樣的 */
function materialImage(d, images, sizeOf) {
  const ok = (r) => /\.dds$/i.test(r.file) && r !== d.image && r !== d.bump && !sizeOf(r.file) && isMaterial(look(r.file));
  const stem = d.image && plain(d.image.file).replace(/[_-]?(?:d|diffuse|diffusemap|color|base)$/, '');
  const used = d.slots.filter(ok);
  const hit = used.find((r) => stem && plain(r.file).startsWith(stem)) || used[0];
  if (hit) return hit;
  const n = partNo(d);
  return n === undefined ? null : images.find((r) => forPart(r, n) && ok(r)) || null;
}

const MAPS = { ZZMI: 'ZZ', SRMI: 'SR', GIMI: 'GI' };
/** 原神、星鐵、絕區零：名稱寫 LightMap／NormalMap 的那張。先看放進這個部位的，再照部位名稱找 */
function namedMap(d, images, what) {
  const is = (r) => what.test(r.key) || what.test(plain(r.file));
  const used = (d.slots || []).find((r) => /\.(dds|png|jpe?g)$/i.test(r.file) && r !== d.image && is(r));
  if (used) return used;
  return imageFor(d.ib, images.filter((r) => what.test(r.key)).map((r) => ({ ...r, key: r.key.replace(/(?:light|normal).*$/, 'diffuse') })));
}
/** 模型用到的地方是不是法線圖：多數的點紅綠都在正中間附近 */
function flatNormal(file, uv) {
  if (!/\.dds$/i.test(file)) return true;
  const at = uv && sampler(file);
  if (!at) return isNormal(look(file));
  try {
    let [ok, all] = [0, 0];
    const step = Math.max(2, Math.floor(uv.length / 2 / 240) * 2);
    for (let i = 0; i < uv.length; i += step) { const c = at(uv[i], uv[i + 1]); if (!c) continue; all++; if (Math.abs(c[0] - 127.5) < 42 && Math.abs(c[1] - 127.5) < 42) ok++; }
    return all > 0 && ok > all * 0.8;
  } finally { at.close(); }
}

/** 這個部位的法線圖：先看放進去的貼圖，再看名稱、檔名寫的部位編號 */
const partNo = (d) => /component[_ ]?(\d+)/i.exec(d.ib.key + plain(d.ib.file))?.[1] ?? d.no;
function bumpImage(d, images, looks) {
  const ok = (r) => {
    if (/\.(png|jpe?g)$/i.test(r.file)) return /normal/i.test(r.key + plain(r.file)); // 看不到內容：只能信名稱
    if (!looks.has(r.file)) looks.set(r.file, look(r.file));
    return isNormal(looks.get(r.file));
  };
  const used = (d.slots || []).filter((r) => /\.(dds|png|jpe?g)$/i.test(r.file) && r !== d.image);
  const hit = used.find((r) => /normal/i.test(r.key + plain(r.file)) && ok(r)) || used.find((r) => !/diffuse|light|shadow|metal|material|ramp|glow|emis|mask/i.test(r.key + plain(r.file)) && ok(r));
  if (hit) return hit;
  if (!d.vb) return imageFor(d.ib, images.filter((r) => /normal/i.test(r.key) && ok(r)).map((r) => ({ ...r, key: r.key.replace(/normal/, 'diffuse') })));
  const n = partNo(d);
  return n === undefined ? null : images.find((r) => forPart(r, n) && ok(r)) || null;
}

/** 終末地：這個部位的顏色貼圖。先看名稱，再看放進去的貼圖裡哪一張是 sRGB（同一張常放好幾格），最後看檔名寫的部位編號 */
function colorImage(d, images, sizeOf, looks) {
  const fine = (r) => { if (!looks.has(r.file)) looks.set(r.file, look(r.file)); return !notColor(looks.get(r.file)); };
  const gloom = (r) => (fine(r) && looks.get(r.file)?.dark > 0.3 ? 1 : 0); // 一半以上是黑的多半是發光圖，有別的就不用
  const named = d.slots.filter((r) => fine(r) && /diffuse|albedo|basecolor/i.test(r.key + plain(r.file)) && /\.(dds|png|jpe?g)$/i.test(r.file));
  const count = new Map();
  for (const r of d.slots) if (sizeOf(r.file) > 64 * 64 && fine(r)) count.set(r, (count.get(r) || 0) + 1);
  const best = [...count].sort((a, b) => gloom(a[0]) - gloom(b[0]) || b[1] - a[1] || sizeOf(b[0].file) - sizeOf(a[0].file))[0]?.[0];
  if (named.length) return named.find((r) => count.has(r)) || named[0];
  if (best) return best;
  // 65436-3444-Index.buf ↔ 65436-3444-DiffuseMap.dds
  const bare = (f) => plain(f).replace(/^[0-9a-f]{8}-/, ''); // 前面的雜湊值各檔不同
  const head = bare(d.ib.file).replace(/[-_ ]?(?:index|ib)$/, '');
  const twin = head.length > 3 && images.find((r) => bare(r.file).startsWith(head) && /^[-_ ]?diffuse/.test(bare(r.file).slice(head.length)));
  if (twin) return twin;
  const n = partNo(d);
  if (n === undefined) return null;
  return images.filter((r) => forPart(r, n) && sizeOf(r.file) > 0 && fine(r)).sort((a, b) => gloom(a) - gloom(b) || sizeOf(b.file) - sizeOf(a.file))[0] || null;
}

/** 索引檔 ResourceXBodyBIB 的顏色貼圖：XBodyBDiffuse → 同一個部位的 XBodyADiffuse（A、B、C 常共用一張） */
function imageFor(ib, images) {
  const base = ib.key.replace(/\.\d+$/, '').replace(/ib$/, '');
  const nameOf = (r) => r.key.replace(/\.\d+$/, '').replace(/diffuse.*$/, '');
  const num = /\.(\d+)$/.exec(ib.key)?.[1];
  const pick = (name) => { const l = images.filter((r) => nameOf(r) === name); return l.find((r) => num && r.key.endsWith(`.${num}`)) || l[0]; };
  return pick(base) || (/[a-e]$/.test(base) ? pick(`${base.slice(0, -1)}a`) || images.find((r) => nameOf(r).slice(0, -1) === base.slice(0, -1)) : null) || null;
}

const MAX_SIDE = 8192;
/** DDS 附有縮小版（mipmap）：太大的拿掉最大的幾層，傳給畫面快很多；看不懂的格式原樣回傳 */
function shrinkDds(buf, side = MAX_SIDE) {
  if (buf.length < 148 || buf.readUInt32LE(0) !== 0x20534444) return buf;
  let [h, w, mips] = [buf.readUInt32LE(12), buf.readUInt32LE(16), buf.readUInt32LE(28)];
  const four = buf.toString('latin1', 84, 88);
  const dx10 = four === 'DX10';
  const fmt = dx10 ? buf.readUInt32LE(128) : 0;
  const block = four === 'DXT1' || (fmt >= 70 && fmt <= 72) || (fmt >= 79 && fmt <= 81) ? 8 : four === 'DXT3' || four === 'DXT5' || (fmt >= 73 && fmt <= 78) || (fmt >= 82 && fmt <= 84) || (fmt >= 94 && fmt <= 99) ? 16 : 0;
  if (!block || mips < 2) return buf;
  const head = dx10 ? 148 : 128;
  let at = head;
  while (mips > 1 && Math.max(w, h) > side) {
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

const usable = (root, file) => { try { return inside(root, file) && fs.statSync(file).size <= MAX_FILE; } catch { return false; } };
const idOf = (root, file) => { let at = 0; try { at = Math.round(fs.statSync(file).mtimeMs); } catch { /* 剛被刪掉 */ } return `${path.relative(root, file)}|${at}`; };
/** lazy 時的貼圖內容；id 只能指到 MOD 資料夾裡的圖 */
function readImage(modDir, id) {
  const file = path.resolve(modDir, String(id).split('|')[0]);
  if (!inside(modDir, file) || !/\.(dds|png|jpe?g)$/i.test(file) || fs.statSync(file).size > MAX_FILE) throw new Error('讀不到這張貼圖');
  return shrinkDds(fs.readFileSync(file));
}

/**
 * 貼圖只寫了雜湊值、名稱對不上部位：看貼圖座標。圖集有一大塊沒用到的底色，真正屬於這個部位的圖，座標幾乎不會落在底色上
 * 原神這類同一個索引檔的部位用同一張，一起算比較準（終末地一個索引檔裡會混好幾張，分開算）；檔名寫了部位編號的圖已經說明是誰的，不拿來猜
 */
function matchLoose(parts, loose, put) {
  const list = loose.filter((r) => !/components?-\d|^c=\d|face|menu|slot|button|icon/i.test(`${path.basename(r.file)} ${r.key}`));
  const groups = new Map();
  for (const p of parts) if (p.image < 0 && p.uv) { const k = p.box ? p : p.src.ib.file; if (!groups.has(k)) groups.set(k, []); groups.get(k).push(p); }
  if (!list.length) return;
  for (const group of groups.values()) {
    const tries = [];
    for (const r of list) {
      const grid = gridOf(r.file);
      if (!grid || grid.share < 0.18 || grid.share > 0.96) continue;
      let [low, all, cells] = [0, 0, 0];
      for (const p of group) { const o = onEmpty(grid, p.uv); const w = p.index.length; low += (o.low / (o.n || 1)) * w; all += w; cells += o.cells; }
      const miss = low / all / grid.share; // 亂配的話大約是 1
      if (cells >= 150) tries.push({ r, miss, proof: (1 - miss) * grid.share });
    }
    tries.sort((a, b) => a.miss - b.miss);
    const clean = tries.filter((t) => t.miss < 0.08).sort((a, b) => b.proof - a.proof); // 都不碰底色：底色占越多的越不可能是碰巧
    const [best, next] = clean.length ? clean : tries;
    // 幾乎完全不碰底色，或明顯比其他張都好
    if (best && (best.miss < 0.08 || (best.miss < 0.3 && (!next || next.miss > Math.max(0.35, best.miss * 2.5))))) { const image = put(best.r); for (const p of group) p.image = image; }
  }
}

/** 沒有貼圖的頭髮：同一顆頭有貼圖的那一半是什麼顏色就用什麼顏色；都沒有就交給畫面看角色頭像 */
function hairColor(parts) {
  const plainHair = parts.filter((p) => p.hair && p.image < 0);
  if (!plainHair.length) return;
  const list = [];
  for (const p of parts) {
    if (!p.hair || p.image < 0 || !p.uv) continue;
    const step = Math.max(2, Math.floor(p.uv.length / 2 / 300) * 2);
    for (let i = 0; i < p.uv.length; i += step) { const c = p.sample?.(p.uv[i], p.uv[i + 1]); if (c) list.push(c); }
  }
  const mid = (k) => list.map((c) => c[k]).sort((a, b) => a - b)[Math.floor(list.length / 2)];
  for (const p of plainHair) if (list.length > 50) p.color = (Math.round(mid(0)) << 16) | (Math.round(mid(1)) << 8) | Math.round(mid(2)); else p.tint = 'hair';
}

/**
 * 這個 MOD 動到遊戲的哪些東西（game-parts.cjs 用來認角色、看缺哪些部位）
 * @returns { hashes: 提到的雜湊值, gone: 真的藏掉或換掉模型的, names: 換掉模型或貼圖的段落名稱 }。只換貼圖、只加標記的段落，遊戲還是會畫原版模型
 */
function traits(modDir) {
  const hashes = new Set();
  const gone = new Set();
  const names = [];
  for (const ini of listInis(modDir)) {
    let sections;
    try { sections = parseIni(decodeIni(fs.readFileSync(ini))); } catch { continue; }
    const swaps = (s, deep = 0) => s.lines.some((l) => /^(ib|vb0|drawindexed|drawindexedinstanced|draw)$/.test(l.k) || (l.k === 'handling' && /skip/i.test(l.v)) || (l.k === 'run' && deep < 3 && sections.has(l.v.trim().toLowerCase()) && swaps(sections.get(l.v.trim().toLowerCase()), deep + 1)));
    for (const [key, s] of sections) {
      if (!key.startsWith('textureoverride')) continue;
      const hash = s.lines.find((l) => l.k === 'hash')?.v?.trim().toLowerCase();
      const swapped = swaps(s);
      if (swapped || /face/.test(key)) names.push(key);
      if (!hash) continue;
      hashes.add(hash);
      if (swapped) gone.add(hash);
    }
  }
  return { hashes, gone, names };
}

const OUTSIDE = '*'; // 貼圖不在 MOD 資料夾裡，是下載的原版部位
const outsideId = (file) => `${OUTSIDE}${path.basename(path.dirname(file))}/${path.basename(file)}|${fs.statSync(file).size}`;

/** @param textures 索引檔雜湊值 → 原版貼圖（照 A、B、C 的順序） */
function wearOriginal(parts, textures, put) {
  for (const p of parts) {
    const files = p.image < 0 && p.bare && textures?.get(p.bare.hash);
    if (!files?.length) continue;
    const firsts = [...new Set(parts.filter((q) => q.bare?.hash === p.bare.hash).map((q) => q.bare.first))].sort((a, b) => a - b);
    const file = files[Math.min(firsts.indexOf(p.bare.first), files.length - 1)] || files.find(Boolean);
    if (file) p.image = put({ file, outside: true });
  }
}

const cellsOf = (p, size) => { const out = new Set(); for (let i = 0; i < p.length; i += 3) out.add(`${Math.round(p[i] / size)},${Math.round(p[i + 1] / size)},${Math.round(p[i + 2] / size)}`); return out; };
/** MOD 沒改的部位遊戲裡就是原版：拼上去。MOD 用別的名稱附了自己的頭髮時不要疊兩層 */
function fromGame(parts, original, put) {
  const hair = new Set();
  for (const p of parts) for (const c of cellsOf(p.position, 0.04)) hair.add(c);
  const out = [];
  for (const p of original.parts) {
    if (/hair/i.test(p.name)) {
      const mine = cellsOf(p.position, 0.04);
      let n = 0;
      for (const c of mine) if (hair.has(c)) n++;
      if (n > mine.size * 0.6) continue;
    }
    out.push({ position: p.position, normal: p.normal, uv: p.uv, index: p.index, image: p.image ? put({ file: p.image, outside: true }) : -1, ...(p.normalMap && { bump: put({ file: p.normalMap, outside: true }) }), ...(p.light && p.maps && { mat: put({ file: p.light, outside: true }), maps: p.maps }), game: true, ...(/hair/i.test(p.name) && { hair: true }), ...(/^head/i.test(p.name) && p.face && { face: true }) });
  }
  return out;
}

/** 臉的模型在遊戲裡、MOD 沒附的：補一張通用的（face-maker.cjs） */
function addFace(parts, faces, put, fileOfImage, own, original = null) {
  const { donor, face: spare } = original || {};
  const open = new Map();
  const pick = (file) => { if (!open.has(file)) open.set(file, sampler(file)); return open.get(file); };
  try {
    for (const p of parts) if (p.image >= 0) p.sample = (u, v) => pick(fileOfImage.get(p.image))?.(u, v);
    const made = makeFace(parts, { texture: faces[0]?.file, spare, grid: pick, put: (file) => put({ file, outside: file === donor?.image || file === spare || faces[0]?.outside }), own, donor });
    if (made) {
      // 只附眼珠、眉毛沒附臉的：改用補的臉上畫的，不然會疊兩層
      for (let i = parts.length - 1; i >= 0; i--) if (parts[i].face && parts[i].index.length < 4500) parts.splice(i, 1);
      parts.push(...made);
    }
    hairColor(parts);
  } catch (e) { console.warn('補臉失敗，照原樣顯示：', e); } finally {
    for (const p of parts) delete p.sample;
    for (const s of open.values()) s?.close();
  }
}

/** 只換圖片的 MOD（立繪、光錐、載入畫面）：有哪些圖可以看。動畫的幾千張只挑一些 */
function picturesOf(modDir, max = 24) {
  const all = [];
  const files = new Set();
  for (const ini of listInis(modDir)) {
    let sections;
    try { sections = parseIni(decodeIni(fs.readFileSync(ini))); } catch { continue; }
    for (const [key, s] of sections) {
      const name = key.startsWith('resource') && s.lines.find((l) => l.k === 'filename')?.v;
      if (!name || !/\.(dds|png|jpe?g)$/i.test(name.replace(/["']/g, ''))) continue;
      const file = path.resolve(path.dirname(ini), name.replace(/["']/g, ''));
      if (files.has(file) || !usable(modDir, file)) continue;
      files.add(file);
      const size = fs.statSync(file).size;
      if (size > 20000) all.push({ file, size });
    }
  }
  // 幾千張的動畫不用每張都打開看：先挑一些再看內容
  const every = Math.max(1, all.length / (max * 4));
  const some = all.length > max * 4 ? Array.from({ length: max * 4 }, (_, i) => all[Math.floor(i * every)]) : all;
  const list = some.filter(({ file }) => !(/\.dds$/i.test(file) && (notColor(look(file)) || isNormal(look(file)))));
  const step = Math.max(1, list.length / max);
  const few = list.length > max ? Array.from({ length: max }, (_, i) => list[Math.floor(i * step)]) : list.sort((a, b) => b.size - a.size);
  return few.map(({ file }) => ({ name: path.basename(file), ext: path.extname(file).slice(1).toLowerCase(), id: idOf(modDir, file) }));
}

const boxOf = (p) => { const b = [Infinity, Infinity, Infinity, -Infinity, -Infinity, -Infinity]; for (let i = 0; i < p.length; i++) { const k = i % 3; if (p[i] < b[k]) b[k] = p[i]; if (p[i] > b[k + 3]) b[k + 3] = p[i]; } return b; };
/**
 * 鳴潮的單位是公分、面向也不同：縮成公尺，再看腳尖朝哪邊轉成面向 -y
 */
function turnFront(parts) {
  const own = parts.filter((p) => p.box);
  const [lo, hi] = [Math.min(...own.map((p) => p.box[2])), Math.max(...own.map((p) => p.box[5]))];
  if (!own.length || hi - lo < 20) return;
  const [toe, heel] = [[0, 0, 0], [0, 0, 0]];
  for (const p of own) {
    for (let i = 0; i < p.position.length; i += 3) {
      const z = (p.position[i + 2] - lo) / (hi - lo);
      const t = z < 0.035 ? toe : z > 0.05 && z < 0.1 ? heel : null;
      if (t) { t[0] += p.position[i]; t[1] += p.position[i + 1]; t[2]++; }
    }
  }
  const [x, y] = toe[2] && heel[2] ? [toe[0] / toe[2] - heel[0] / heel[2], toe[1] / toe[2] - heel[1] / heel[2]] : [0, -1];
  // 腳尖方向轉到 -y：只會是四個方向之一
  const spin = Math.abs(x) > Math.abs(y) ? (x > 0 ? [0, 1, -1, 0] : [0, -1, 1, 0]) : y > 0 ? [-1, 0, 0, -1] : [1, 0, 0, 1];
  for (const p of own) {
    for (const [a, k] of [[p.position, 0.01], [p.normal, 1]]) {
      for (let i = 0; a && i < a.length; i += 3) { const [u, v] = [a[i], a[i + 1]]; a[i] = (spin[0] * u + spin[1] * v) * k; a[i + 1] = (spin[2] * u + spin[3] * v) * k; a[i + 2] *= k; }
    }
    p.box = boxOf(p.position);
  }
}

/**
 * 終末地：MOD 沒附貼圖的部位用的是遊戲原版，這裡拿不到。認得出來的臉和手用膚色，眼睛前面的遮罩片不畫
 * 座標是 x 左右、y 前後（前面是負的）、z 上下，單位公尺
 */
function tidy(parts) {
  for (const p of parts) delete p.src;
  turnFront(parts);
  const tops = parts.filter((p) => p.box).map((p) => p.box[5]);
  const top = Math.max(...tops);
  const out = [];
  for (const { box: b, ...p } of parts) {
    const faces = p.index.length / 3;
    const head = b && top > 1 && b[2] > top - 0.45;
    const front = head && b[3] - b[0] < 0.26 && b[4] < 0.045 && b[1] < -0.05;
    if (front) p.face = true; // 臉上不要有硬的陰影
    // 頭髮：蓋住頭頂、前後都有的那一大片
    else if (head !== false && b && top > 1 && b[5] > top - 0.2 && b[3] - b[0] < 0.75 && b[1] < -0.04 && b[4] > 0.05 && faces > 1500 && b[2] > top * 0.3) p.hair = true;
    if (b && p.image < 0 && top > 1) {
      if (head && faces < 60) continue;
      // 臉；眼珠（兩眼各用整張貼圖，寬約 10 公分、高約 2 公分）；眉毛、睫毛
      if (front) p.tint = faces > 1500 ? 'skin' : p.uv && b[3] - b[0] > 0.08 && b[3] - b[0] < 0.115 && b[5] - b[2] < 0.03 ? 'eye' : faces < 1000 ? 'dark' : undefined;
      else if (b[3] - b[0] > 0.8 && b[4] - b[1] < 0.2 && faces < 6000) p.tint = 'skin'; // 兩手張開的手和脖子
    }
    out.push(p);
  }
  return out;
}

const sign10 = (v) => (v & 512 ? v - 1024 : v) / 511;
const DECODE = [
  // 八面體：兩個 10 位元（EFMI）
  (b, o) => {
    const v = b.readUInt32LE(o);
    let [x, y] = [sign10(v & 1023), sign10((v >>> 10) & 1023)];
    const z = 1 - Math.abs(x) - Math.abs(y);
    if (z < 0) [x, y] = [(1 - Math.abs(y)) * (x < 0 ? -1 : 1), (1 - Math.abs(x)) * (y < 0 ? -1 : 1)];
    return [x, y, z];
  },
  (b, o) => [b.readInt8(o) / 127, b.readInt8(o + 1) / 127, b.readInt8(o + 2) / 127],
  (b, o) => [b[o] / 127.5 - 1, b[o + 1] / 127.5 - 1, b[o + 2] / 127.5 - 1],
];
/** 座標後面 4 個位元組的法線：試幾種寫法，和三角形算出來的方向最像的那一種；都不像就回 null，畫面自己算 */
function packedNormal(buf, stride, used, position, index, off = 12) {
  if (stride < off + 4) return null;
  const face = new Float32Array(position.length);
  for (let i = 0; i < index.length; i += 3) {
    const [a, b, c] = [index[i] * 3, index[i + 1] * 3, index[i + 2] * 3];
    const u = [0, 1, 2].map((k) => position[b + k] - position[a + k]);
    const w = [0, 1, 2].map((k) => position[c + k] - position[a + k]);
    const n = [u[1] * w[2] - u[2] * w[1], u[2] * w[0] - u[0] * w[2], u[0] * w[1] - u[1] * w[0]];
    for (const p of [a, b, c]) for (let k = 0; k < 3; k++) face[p + k] += n[k];
  }
  const step = Math.max(1, Math.floor(used.length / 500));
  let best = null;
  for (const f of DECODE) {
    let [sum, n] = [0, 0];
    for (let i = 0; i < used.length; i += step) {
      const v = f(buf, used[i] * stride + off);
      const l = Math.hypot(...v) * Math.hypot(face[i * 3], face[i * 3 + 1], face[i * 3 + 2]);
      if (l > 0) { sum += (v[0] * face[i * 3] + v[1] * face[i * 3 + 1] + v[2] * face[i * 3 + 2]) / l; n++; }
    }
    const fit = n ? Math.abs(sum / n) : 0;
    if (fit > 0.8 && fit > (best?.fit || 0)) best = { f, fit }; // 三角形可能是反的，法線以檔案寫的為準
  }
  if (!best) return null;
  const out = new Float32Array(position.length);
  used.forEach((x, i) => { const v = best.f(buf, x * stride + off); const l = Math.hypot(...v) || 1; for (let k = 0; k < 3; k++) out[i * 3 + k] = v[k] / l; });
  return out;
}

/** 兩個資源像不像同一個部位的：檔名，或 ini 裡的名稱（有些工具的檔名是亂碼） */
const keyText = (k) => k.toLowerCase().replace(/^resource|[^a-z0-9]/g, '');
const alike = (r, ib) => Math.max(common(plain(r.file), plain(ib.file)), common(keyText(r.key), keyText(ib.key)));

/**
 * 讀一個 MOD 的模型
 * @param saved 遊戲記住的選項 [[小寫變數名, 值]]（可省略）；lazy：貼圖只給 id，內容用 readImage 另外拿
 * @returns { parts: [{ position, normal, uv, index, image }], images: [{ name, ext, data }], truncated }；沒有看得懂的模型時 parts 是空的
 */
function readModel(modDir, { saved = null, lazy = false, original = null, game = '' } = {}) {
  const maps = MAPS[game] || null; // 光照圖各通道的意思每款遊戲不同，畫面要知道是哪一款
  const read = reader(modDir);
  const parts = [];
  const images = [];
  const imageAt = new Map();
  let total = 0;
  let truncated = false;
  const faces = new Map(); // 臉部貼圖，現在的選項用到的排前面
  const fileOfImage = new Map(); // 圖的編號 → 檔案
  const spare = new Map(); // 可能是某個部位的顏色圖、但沒寫清楚是哪個
  const put = (r) => {
    if (r.outside && !imageAt.has(r.file)) imageAt.set(r.file, images.push({ name: path.basename(r.file), ext: 'dds', ...(lazy ? { id: outsideId(r.file) } : { data: shrinkDds(fs.readFileSync(r.file)) }) }) - 1);
    if (!imageAt.has(r.file)) {
      // 內容另外拿的時候只確認檔案在，不要為了切換造型把幾百 MB 貼圖重讀一遍
      const data = lazy ? usable(modDir, r.file) : read(r.file);
      imageAt.set(r.file, data ? images.push({ name: path.basename(r.file), ext: path.extname(r.file).slice(1).toLowerCase(), ...(lazy ? { id: idOf(modDir, r.file) } : { data: shrinkDds(data) }) }) - 1 : -1);
    }
    fileOfImage.set(imageAt.get(r.file), r.file);
    return imageAt.get(r.file);
  };
  for (const ini of listInis(modDir)) {
    let sections;
    try { sections = parseIni(decodeIni(fs.readFileSync(ini))); } catch { continue; }
    const { draws, pos, tex, loose, face } = readDraws(sections, path.dirname(ini), constants(sections, saved), modDir);
    for (const r of face) faces.set(r.file, r);
    if (!draws.length || (!pos.length && !draws.some((d) => d.vb))) continue;
    const seen = new Set();
    for (const d of draws) try {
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
        .sort((a, b) => alike(b, d.ib) - alike(a, d.ib))[0];
      const own = d.vb?.vb0.stride >= 12 ? d.vb.vb0 : null;
      const p = own ? near([own], max) : near(pos, max);
      if (!p) continue;
      const pbuf = read(p.file);
      const stride = p.stride;
      const count = Math.floor(pbuf.length / stride);
      const t = own ? near(['vb1', 'vb2'].map((k) => d.vb[k]).sort((a, b) => /texcoord/.test(b?.key) - /texcoord/.test(a?.key)).filter((r) => r && r.stride >= 4 && Math.floor((read(r.file)?.length || 0) / r.stride) >= count && findUv(read(r.file), r.stride)).slice(0, 1), max) : near(tex.filter((r) => Math.floor((read(r.file)?.length || 0) / r.stride) === count), max);
      // 只帶用到的頂點
      const remap = new Int32Array(count).fill(-1);
      const used = [];
      for (let i = 0; i < index.length; i++) { const x = index[i]; if (remap[x] < 0) { remap[x] = used.length; used.push(x); } index[i] = remap[x]; }
      const position = new Float32Array(used.length * 3);
      let normal = stride === POS_STRIDE ? new Float32Array(used.length * 3) : null; // 沒有的話畫面自己算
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
      if (own && !normal) normal = packedNormal(pbuf, stride, used, position, index);
      const vec = own && !normal && d.vb.vb1?.stride === 8 && d.vb.vb1 !== t ? read(d.vb.vb1.file) : null; // 鳴潮：切線、法線另外一個檔
      if (vec && vec.length >= count * 8) normal = packedNormal(vec, 8, used, position, index, 4);
      let uv = null;
      const tbuf = t && read(t.file);
      const at = tbuf && findUv(tbuf, t.stride);
      if (at) {
        uv = new Float32Array(used.length * 2);
        used.forEach((x, i) => { const q = x * t.stride + at.off; uv[i * 2] = at.type === 'f' ? tbuf.readFloatLE(q) : half(tbuf.readUInt16LE(q)); uv[i * 2 + 1] = at.type === 'f' ? tbuf.readFloatLE(q + 4) : half(tbuf.readUInt16LE(q + 2)); });
      }
      const load = (r) => (!r || !uv ? -1 : put(r));

      const image = load(d.image);
      const bump = image >= 0 && d.bump && (own || flatNormal(d.bump.file, uv)) ? load(d.bump) : -1;
      const clear = own && image >= 0 && /\.dds$/i.test(d.image.file) ? once(`clear|${id}`, d.image.file, () => clearPart(read(d.image.file) || Buffer.alloc(0), uv)) : 0;
      const light = maps && image >= 0 && d.light && /\.dds$/i.test(d.light.file) ? load(d.light) : -1;
      const mat = image >= 0 && own ? load(d.mat) : light;
      // 星鐵的 Head 就是臉（原神的 Head 是頭髮）：臉上不要有硬的陰影
      const named = keyText(d.ib.key.replace(/\.\d+$/, ''));
      const isFace = game === 'SRMI' && /head[a-f]?(?:ib)?$|face/.test(named) && !/hair/.test(named);
      const extra = { ...(isFace && { face: true }), ...(bump >= 0 && { bump }), ...(mat >= 0 && { mat }), ...(light >= 0 && { maps }), ...(/hair/i.test(d.ib.key + plain(d.ib.file)) && { hair: true }), ...(clear > 0.004 && clear < 0.4 && { cut: true }) };
      if (own) {
        if (index.length < 6) continue; // 作者用一個點大的三角形把原本的部位藏起來
        // 遠、近兩版各寫一次同樣的部位：疊在一起會閃，只留一份（有貼圖的那份）
        const box = boxOf(position);
        const twin = parts.findIndex((q) => q.box && q.index.length === index.length && q.position.length === position.length && q.box.every((v, i) => Math.abs(v - box[i]) < 0.005));
        if (twin >= 0) { if (parts[twin].image < 0 && image >= 0) parts[twin] = { position, normal, uv, index, image, box, src: d, ...extra }; continue; }
        parts.push({ position, normal, uv, index, image, box, src: d, ...extra });
      } else parts.push({ position, normal, uv, index, image, src: d, ...(image < 0 && uv && d.of.hash && { bare: d.of }), ...extra });
      total += index.length;
    } catch (e) { console.warn('這個部位讀不懂，略過：', e); }
    for (const r of loose) spare.set(r.file, r);
  }
  matchLoose(parts, [...spare.values()], put);
  const own = parts.some((p) => p.box);
  // 換了模型、沒換貼圖的：遊戲裡用的是原版貼圖
  const bare = [...new Set(parts.filter((p) => p.bare && p.image < 0 && p.index.length > 900).map((p) => p.bare.hash))];
  if (original && parts.length) { wearOriginal(parts, original.textures, put); parts.push(...fromGame(parts, original, put)); }
  for (const p of parts) delete p.bare;
  // 附了臉卻沒有貼圖、也找不到原版的：灰灰一張沒有五官，換成借來的
  const blank = original?.donor ? parts.filter((p) => p.face && p.image < 0) : [];
  for (const p of blank) parts.splice(parts.indexOf(p), 1);
  const seat = blank.sort((a, b) => b.index.length - a.index.length)[0]?.position;
  const shown = tidy(parts);
  if (original?.face && !faces.size) faces.set(original.face, { file: original.face, outside: true });
  addFace(shown, [...faces.values()], put, fileOfImage, own, seat ? { ...original, donor: { ...original.donor, seat } } : original);
  const faceless = shown.some((p) => p.made || p.donor || (game === 'SRMI' && p.face && p.image < 0 && p.index.length > 4500));
  const noIris = shown.some((p) => p.noIris);
  return { parts: shown, images, truncated, bare, faceless, noIris, ...(!parts.length && { pictures: picturesOf(modDir) }) };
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
  const look = ({ dir, sections }, map) => JSON.stringify(readDraws(sections, dir, constants(sections, [...map]), modDir, { bumps: false }).draws.map((d) => [d.ib.file, d.start, d.count, d.base, d.image?.file]));
  const base = new Map();
  const changes = (key, o) => inis.some((f) => {
    if (!f.text.includes(key)) return false;
    if (!base.has(f)) base.set(f, look(f, now));
    return o.values.slice(0, 16).some((v) => Number(v) !== Number(o.current) && look(f, new Map(now).set(key, Number(v))) !== base.get(f));
  });
  return [...wanted].filter(([key, o]) => changes(key, o)).map(([, o]) => o);
}

/** 沒有模型、但有換圖片的 */
const hasPictures = (modDir) => listInis(modDir).some((ini) => { try { return /^[ \t]*filename[ \t]*=.*\.(?:dds|png|jpe?g)[ \t"']*\r?$/im.test(decodeIni(fs.readFileSync(ini))); } catch { return false; } });
/** 有沒有可能讀得出模型（只看 ini，不讀模型檔）：決定要不要顯示按鈕 */
function hasModel(modDir) {
  for (const ini of listInis(modDir)) {
    try { const t = decodeIni(fs.readFileSync(ini)); if (/^[ \t]*drawindexed(?:instanced)?[ \t]*=[ \t]*\d/im.test(t) && /^[ \t]*vb0[ \t]*=[ \t]*(?:(?:ref|copy)[ \t]+)?Resource/im.test(t)) return true; if (/^[ \t]*stride[ \t]*=[ \t]*40[ \t]*\r?$/im.test(t) && /^[ \t]*ib[ \t]*=[ \t]*(?:(?:ref|copy)[ \t]+)?Resource/im.test(t)) return true; } catch { /* 讀不到就略過 */ }
  }
  return false;
}

module.exports = { MAPS, traits, outsideId, readDraws, srgbSize, shrinkDds, addFace, boxOf, hasPictures, idOf, tidy, usable, readModel, readImage, modelSwitches, hasModel, parseIni, constants, evaluate, findUv };

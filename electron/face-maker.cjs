// 絕區零、星鐵、原神的 MOD 通常只換臉的貼圖，臉的模型在遊戲本體裡，3D 預覽會看到一個空洞。
// 這裡自己做一張通用的動漫臉（形狀是用公式畫的，不是遊戲的模型），放進空洞，再貼上 MOD 的臉部貼圖；
// 沒有臉部貼圖就用脖子的膚色。眼珠、睫毛、眉毛、嘴由 src/lib/modelShaders.js 畫
const { once } = require('./texture-look.cjs');

// 從下巴（0）到額頭（1）：半寬、最前面的深度，單位是臉高
const WIDTH = [[-0.16, 0.17], [-0.05, 0.085], [0, 0.07], [0.05, 0.145], [0.108, 0.222], [0.161, 0.266], [0.215, 0.312], [0.27, 0.348], [0.33, 0.374], [0.43, 0.398], [0.55, 0.408], [0.8, 0.4], [1, 0.31], [1.15, 0.15]];
const DEPTH = [[-0.16, 0.0], [-0.05, 0.27], [0, 0.372], [0.05, 0.405], [0.12, 0.405], [0.17, 0.418], [0.24, 0.415], [0.33, 0.432], [0.45, 0.428], [0.6, 0.468], [0.8, 0.46], [1, 0.36], [1.15, 0.16]];
const curve = (table, t) => {
  let i = 1;
  while (i < table.length - 1 && t > table[i][0]) i++;
  const [[a, x], [b, y]] = [table[i - 1], table[i]];
  const k = Math.min(1, Math.max(0, (t - a) / (b - a)));
  return x + (y - x) * (k * k * (3 - 2 * k) * 0.5 + k * 0.5);
};
const ROWS = 44;
const COLS = 41;
const [LOW, HIGH] = [-0.16, 1.15];
const HAIR_ROWS = 22;
const SIZE = 0.93;
const EYE_T = 0.44; // 眼睛在臉高的哪裡

/** 座標一律換成 x 左右、y 前後（前面是負的）、z 上下 */
const canon = (parts) => {
  // 看多數的點（頭尾各去掉一成）：長武器、披風往前後伸得再遠也不會把人看成躺著
  const span = (k) => {
    const a = [];
    for (const p of parts) for (let i = k; i < p.position.length; i += 21) a.push(p.position[i]);
    a.sort((x, y) => x - y);
    return a[Math.floor(a.length * 0.9)] - a[Math.floor(a.length * 0.1)];
  };
  const zUp = span(2) > span(1) * 1.3;
  return { zUp, at: zUp ? (a, i) => [a[i], a[i + 1], a[i + 2]] : (a, i) => [a[i], -a[i + 2], a[i + 1]], back: zUp ? (v) => v : ([x, y, z]) => [x, z, -y] };
};

/**
 * 頭的空洞：中軸上脖子頂到頭髮內側那一段沒有東西。脖子下面要有肩膀、脖子本身是細的一圈
 * @returns { neck, hasFace } | null（不是站著的人、找不到）
 */
function findHead(parts, at) {
  const near = [];
  const arms = [];
  let top = 0;
  const bins = new Map();
  for (const p of parts) {
    for (let i = 0; i < p.position.length; i += 3) {
      const v = at(p.position, i);
      if (v[2] > top) top = v[2];
      if (v[2] > 0.7 && v[2] < 2 && Math.abs(v[0]) > 0.22 && Math.abs(v[0]) < 0.3 && Math.abs(v[1]) < 0.07) arms.push(v[2]);
      if (v[2] < 0.9 || v[2] > 2.3 || Math.abs(v[0]) > 0.2 || Math.abs(v[1]) > 0.2) continue;
      near.push(v);
      if (Math.abs(v[0]) < 0.035 && Math.abs(v[1]) < 0.045) { const b = Math.floor(v[2] / 0.005); bins.set(b, (bins.get(b) || 0) + 1); }
    }
  }
  const full = [...bins].filter(([, n]) => n >= 2).map(([b]) => b).sort((a, b) => a - b);
  arms.sort((a, b) => a - b);
  // 頭頂正中央沒有頭髮的：用旁邊頭髮最高的地方當作蓋子
  let crown = 0;
  for (const [x, y, z] of near) if (z > crown && Math.hypot(x, y) < 0.12) crown = z;
  const open = full.length;
  if (open && crown > full[open - 1] * 0.005 + 0.08) full.push(Math.floor(crown / 0.005));
  let neck = 0;
  for (let i = 1; i < full.length; i++) {
    const d = (full[i] - full[i - 1]) * 0.005;
    const a = (full[i - 1] + 1) * 0.005;
    if (d < 0.08 || d > 0.23) continue;
    // 軀幹也是空心的：真的脖子比垂在兩旁的手臂中段高 20 公分以上，胸口差不多高
    const low = arms.filter((z) => z < a + 0.25);
    const gap = low.length ? a - low[Math.floor(low.length / 2)] : 0;
    if (gap < 0.185 || gap > 0.62) continue;
    let [shoulder, ring, beside] = [0, 0, 0];
    for (const [x, y, z] of near) {
      if (z > a - 0.16 && z < a - 0.06 && Math.abs(x) > 0.07) shoulder++;
      if (z > a - 0.03 && z <= a + 0.002 && Math.hypot(x, y) < 0.065) ring++;
      else if (z > a - 0.03 && z <= a + 0.002 && Math.hypot(x, y) < 0.12) beside++;
    }
    if (i === open && (neck || beside > ring * 0.7)) continue; // 已經找到脖子的不用； 有耳朵的頭頂也像這樣，但旁邊都是頭髮，不是細細的脖子
    if (shoulder > 60 && ring >= 6 && a < 1.85) neck = a; // 更高的是機甲
  }
  if (!neck || top > 2.8) return null; // 三公尺的機甲沒有人臉
  const chin = neck - 0.078;
  const mouth = near.filter(([x, y, z]) => Math.abs(x) < 0.03 && y < -0.04 && y > -0.16 && z > chin + 0.016 && z < chin + 0.08).length;
  return { neck, hasFace: mouth > 300 };
}

/** 脖子那一圈貼圖的顏色：沒有臉部貼圖時臉用同一個膚色 */
function neckColor(parts, at, neck, sample) {
  const list = [];
  for (const p of parts) {
    if (p.image < 0 || !p.uv) continue;
    for (let i = 0; i < p.position.length && list.length < 400; i += 3) {
      const [x, y, z] = at(p.position, i);
      if (z < neck - 0.035 || z > neck + 0.002 || Math.hypot(x, y) > 0.06) continue;
      const c = sample(p, p.uv[(i / 3) * 2], p.uv[(i / 3) * 2 + 1]);
      if (c && c[0] > 165 && c[0] - c[1] > 4 && c[0] - c[1] < 75 && c[0] - c[2] > 6 && c[0] - c[2] < 110) list.push(c); // 膚色才算，不要拿到衣領
    }
  }
  if (list.length < 5) return null;
  const mid = (k) => list.map((c) => c[k]).sort((a, b) => a - b)[Math.floor(list.length / 2)];
  return (Math.round(mid(0)) << 16) | (Math.round(mid(1)) << 8) | Math.round(mid(2));
}

/** 頭附近的三角形：頂點、邊的中點、中心都取（頭髮的三角形很長，只看頂點會漏） */
function around(parts, at, neck) {
  const out = [];
  const ok = ([x, y, z]) => Math.abs(x) < 0.2 && y > -0.25 && y < 0.1 && z > neck - 0.1 && z < neck + 0.25;
  for (const p of parts) {
    for (let i = 0; i < p.index.length; i += 3) {
      const a = at(p.position, p.index[i] * 3);
      if (!ok(a)) continue;
      const [b, c] = [at(p.position, p.index[i + 1] * 3), at(p.position, p.index[i + 2] * 3)];
      const mix = (u, v) => [(u[0] + v[0]) / 2, (u[1] + v[1]) / 2, (u[2] + v[2]) / 2];
      const [ab, bc, ca] = [mix(a, b), mix(b, c), mix(c, a)];
      out.push(a, ab, bc, ca, mix(ab, c));
    }
  }
  return out;
}

/**
 * 臉部貼圖裡眼白的位置：左右各一塊中性的亮色。找不到就用常見的位置
 * @param grid(u, v) → [r, g, b]
 */
function findEyes(grid) {
  const N = 128;
  const white = (x, y) => { const c = grid((x + 0.5) / N, (y + 0.5) / N); return Boolean(c) && Math.max(...c.slice(0, 3)) - Math.min(...c.slice(0, 3)) < 16 && c[1] > 200; };
  const box = [N, N, -1, -1];
  let n = 0;
  for (let y = Math.floor(N * 0.46); y < N * 0.72; y++) {
    for (let x = Math.floor(N * 0.2); x < N * 0.46; x++) {
      if (!white(x, y) || !white(N - 1 - x, y)) continue;
      n++;
      box[0] = Math.min(box[0], x); box[1] = Math.min(box[1], y); box[2] = Math.max(box[2], x + 1); box[3] = Math.max(box[3], y + 1);
    }
  }
  const [w, h] = [(box[2] - box[0]) / N, (box[3] - box[1]) / N];
  if (n < 20 || w < 0.05 || w > 0.22 || h < 0.03 || h > 0.2) return null;
  return { x: 0.5 - (box[0] / N + w / 2), y: box[1] / N + h / 2, w: w / 2, h: h / 2 };
}

/** 眼珠的圖在角落（右上角）：找那裡顏色鮮豔或很深的一塊 */
function findIris(grid) {
  const N = 256;
  const [xs, ys] = [[], []];
  for (let y = 0; y < N * 0.2; y++) {
    for (let x = Math.floor(N * 0.84); x < N; x++) {
      const c = grid((x + 0.5) / N, (y + 0.5) / N);
      if (!c) continue;
      const [hi, lo] = [Math.max(c[0], c[1], c[2]), Math.min(c[0], c[1], c[2])];
      if (hi - lo > 75 || hi < 95) { xs.push(x / N); ys.push(y / N); }
    }
  }
  if (xs.length < 250) return null;
  const cut = (a) => { a.sort((p, q) => p - q); return [a[Math.floor(a.length * 0.03)], a[Math.floor(a.length * 0.97)]]; };
  const [[l, r], [t, b]] = [cut(xs), cut(ys)];
  const [w, h] = [(r - l) / 2, (b - t) / 2];
  let vivid = 0;
  for (let i = 0; i < 64; i++) { const c = grid((l + r) / 2 + w * 0.6 * Math.cos(i), (t + b) / 2 + h * 0.6 * Math.sin(i * 1.7)); if (c && Math.max(...c.slice(0, 3)) - Math.min(...c.slice(0, 3)) > 40) vivid++; }
  return vivid > 22 && w > 0.03 && w < 0.09 && h > 0.03 && h < 0.1 ? { x: (l + r) / 2, y: (t + b) / 2, w, h } : null;
}

/** 一張通用的臉：@returns { position, normal, uv, index }（position 用 canon 的座標） */
function buildFace(neck, eye, scale = 1) {
  const H = 0.2 * scale;
  const chin = neck - 0.078 * scale;
  const n = ROWS * COLS;
  const position = new Float32Array(n * 3);
  const uv = new Float32Array(n * 2);
  const index = [];
  for (let r = 0; r < ROWS; r++) {
    const t = LOW + ((HIGH - LOW) * r) / (ROWS - 1);
    const drop = t < 0 ? 0.35 * t : t; // 下巴以下是往後收的底面，不是往下延伸
    const w = curve(WIDTH, t);
    const front = curve(DEPTH, t);
    let arc = 0;
    const mid = (COLS - 1) / 2;
    const at = (c) => {
      const a = ((c - mid) / mid) * 1.45;
      const x = Math.sin(a) * w;
      let y = -(front + 0.02) * Math.pow(Math.max(0, Math.cos(a)), 0.72) + 0.02;
      // 鼻子、嘴唇、眼窩
      y -= 0.07 * Math.exp(-((x / 0.042) ** 2)) * Math.exp(-(((t - 0.315) / 0.05) ** 2)) + 0.03 * Math.exp(-((x / 0.04) ** 2)) * Math.exp(-(((t - 0.40) / 0.07) ** 2));
      y -= 0.012 * Math.exp(-((x / 0.09) ** 2)) * Math.exp(-(((t - 0.17) / 0.035) ** 2));
      y += 0.022 * Math.exp(-(((Math.abs(x) - 0.17) / 0.085) ** 2)) * Math.exp(-(((t - EYE_T) / 0.07) ** 2));
      return [x, y];
    };
    const row = Array.from({ length: COLS }, (_, c) => at(c));
    const along = new Float32Array(COLS);
    for (let c = mid + 1; c < COLS; c++) { arc += Math.hypot(row[c][0] - row[c - 1][0], (row[c][1] - row[c - 1][1]) * 0.6); along[c] = arc; along[2 * mid - c] = -arc; }
    for (let c = 0; c < COLS; c++) {
      const i = r * COLS + c;
      position.set([row[c][0] * H, row[c][1] * H + 0.004, chin + drop * H], i * 3);
      uv[i * 2] = 0.5 + along[c] * (eye.x / 0.172);
      uv[i * 2 + 1] = eye.y + (t - EYE_T) * 0.74;
      if (r && c) { const [a, b, d, e] = [i - COLS - 1, i - COLS, i - 1, i]; index.push(a, b, d, b, e, d); }
    }
  }
  const normal = new Float32Array(n * 3);
  for (let i = 0; i < index.length; i += 3) {
    const [a, b, c] = [index[i] * 3, index[i + 1] * 3, index[i + 2] * 3];
    const u = [0, 1, 2].map((k) => position[b + k] - position[a + k]);
    const v = [0, 1, 2].map((k) => position[c + k] - position[a + k]);
    const f = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]];
    for (const p of [a, b, c]) for (let k = 0; k < 3; k++) normal[p + k] += f[k];
  }
  // 動漫的臉光影要很平順：大部分照橢圓球的方向，只留一點五官的起伏
  const across = (i) => { const l = Math.hypot(normal[i], normal[i + 1], normal[i + 2]) || 1; const r = [position[i] / 0.45, (position[i + 1] - 0.03 * scale) / 0.5, (position[i + 2] - chin - 0.5 * H) / 1.3]; const k = Math.hypot(...r) || 1; return r.map((v, j) => 0.78 * (v / k) + 0.22 * Math.sign(normal[(Math.floor(ROWS / 2) * COLS + Math.floor(COLS / 2)) * 3 + 1] || -1) * -(normal[i + j] / l)); };
  const round = new Float32Array(normal.length);
  for (let i = 0; i < normal.length; i += 3) round.set(across(i), i);
  normal.set(round);
  // 朝外：臉的正中央要朝前（y 是負的）
  const m = (Math.floor(ROWS / 2) * COLS + Math.floor(COLS / 2)) * 3;
  const flip = normal[m + 1] > 0 ? -1 : 1;
  for (let i = 0; i < normal.length; i += 3) { const l = (Math.hypot(normal[i], normal[i + 1], normal[i + 2]) || 1) * flip; for (let k = 0; k < 3; k++) normal[i + k] /= l; }
  return { position, normal, uv, index: new Uint32Array(index) };
}

/** 兩邊鬢角有沒有頭髮：從正面看有多少格子蓋到。只戴帽子、頭紗的至少有一邊是空的 */
function covered(near, chin, H) {
  const sides = [new Set(), new Set()];
  const [low, high] = [chin + H * 0.55, chin + H * 0.8];
  for (const [x, y, z] of near) {
    const a = Math.abs(x);
    if (z > low && z < high && a > 0.065 && a < 0.1 && y < 0.03 && y > -0.13) sides[x < 0 ? 0 : 1].add(Math.floor((a - 0.065) / 0.01) * 100 + Math.floor((z - low) / 0.01));
  }
  return Math.min(sides[0].size, sides[1].size) > 3.5 * ((high - low) / 0.01) * 0.85;
}

/** 補的頭髮戴在帽子、頭紗裡面：前面有東西蓋著的地方往後收。只有髮箍、髮夾就不動（收了會皺） */
function under(hair, near, from) {
  const CELL = 0.012;
  const last = new Map();
  const key = (x, z) => Math.round(x / CELL) * 1000 + Math.round(z / CELL);
  for (const [x, y, z] of near) { if (y > 0.02 || z < from - 0.03) continue; const k = key(x, z); if (!(last.get(k) > y)) last.set(k, y); }
  const p = hair.position;
  const move = new Float32Array(p.length / 3);
  let [seen, hit] = [0, 0];
  for (let i = 0; i < p.length; i += 3) {
    if (p[i + 2] < from || p[i + 1] > 0) continue;
    seen++;
    let y = null;
    for (const [a, b] of [[0, 0], [1, 0], [-1, 0], [0, 1], [0, -1]]) { const v = last.get(key(p[i] + a * CELL, p[i + 2] + b * CELL)); if (v !== undefined && (y === null || v > y)) y = v; }
    if (y !== null && y > p[i + 1] - 0.01) { hit++; move[i / 3] = Math.min(0.02, y + 0.006) - p[i + 1]; }
  }
  if (hit < seen * 0.6) return;
  for (let i = 0; i < move.length; i++) {
    let m = 0; // 相鄰的一起收，表面才平順
    for (const c of [-2, -1, 0, 1, 2]) for (const r of [-1, 0, 1]) m = Math.max(m, move[i + c * HAIR_ROWS + r] || 0);
    p[i * 3 + 1] += m;
  }
}

/** 一頂簡單的頭髮：蓋住頭頂、兩側和後腦，前面是一撮一撮的瀏海 */
function buildHair(chin, H) {
  const [rows, cols] = [HAIR_ROWS, 121];
  const position = [];
  const uv = [];
  const index = [];
  const mid = [0, 0.03 * H + 0.004, chin + 0.62 * H];
  for (let c = 0; c < cols; c++) {
    const az = (c / (cols - 1)) * Math.PI * 2; // 0 在正後方，π 在正前方
    const front = Math.max(0, -Math.cos(az));
    const lock = Math.abs(((c * 7 + 3 * Math.sin(c * 0.35)) / (cols - 1)) * 2 % 1 - 0.5) * 2; // 0～1：一撮的中間到兩邊
    const hem = front > 0.45 ? 0.585 + 0.075 * (1 - lock) - 0.12 * (1 - front) : 0.06 - 0.05 * lock - 0.1 * (1 - front);
    const ease = front > 0.45 ? 1 : 0;
    for (let r = 0; r < rows; r++) {
      const k = r / (rows - 1);
      const t = 1.25 - (1.25 - hem) * k ** 1.15;
      const up = Math.min(1, (t - 0.62) / 0.63);
      const wide = t > 0.62 ? Math.sqrt(Math.max(0, 1 - up * up)) : 1 - 0.10 * ((0.62 - t) / 0.6) ** 2;
      const puff = 1 + 0.02 * Math.cos(lock * Math.PI) * k + (ease ? 0.03 * (1 - k) : 0);
      position.push(mid[0] + Math.sin(az) * 0.50 * H * wide * puff, mid[1] + Math.cos(az) * 0.56 * H * wide * puff, chin + t * H);
      uv.push(c / (cols - 1), k);
      if (r && c) { const i = c * rows + r; index.push(i - rows - 1, i - 1, i - rows, i - 1, i, i - rows); }
    }
  }
  return { position: new Float32Array(position), normal: null, uv: new Float32Array(uv), index: new Uint32Array(index) };
}

/**
 * 讓臉待在頭髮後面：整張先往後移到多數地方都被瀏海蓋住，額頭和兩側再一點一點貼著頭髮內側收
 * @param near(頭附近的三角形取樣點)
 */
function tuck(face, near, chin) {
  const CELL = 0.009;
  const SPAN = 24; // 左右各幾格
  const front = new Map(); // 每一格最前面的那一層頭髮有多後面
  const first = new Map();
  const key = (x, z) => Math.round(x / CELL) + SPAN + Math.round((z - chin) / CELL) * 100;
  for (const [x, y, z] of near) { if (y > 0.03) continue; const k = key(x, z); if (!(first.get(k) < y)) first.set(k, y); }
  for (const [x, y, z] of near) { const k = key(x, z); if (y < first.get(k) + 0.012 && !(front.get(k) > y)) front.set(k, y); }
  const p = face.position;
  const cover = (x, z) => { // 附近幾格裡最靠後的：三角形之間的縫也算蓋住
    let y = null;
    for (const [a, b] of [[0, 0], [1, 0], [-1, 0], [0, 1], [0, -1]]) { const v = front.get(key(x + a * CELL, z + b * CELL)); if (v !== undefined && (y === null || v > y)) y = v; }
    return y;
  };
  const need = [];
  for (let i = 0; i < p.length; i += 3) { const y = cover(p[i], p[i + 2]); if (y !== null && p[i + 2] > chin + 0.09) need.push(y + 0.004 - p[i + 1]); }
  need.sort((a, b) => a - b);
  const back = need.length > 20 ? Math.min(0.03, Math.max(0, need[Math.floor(need.length * 0.5)])) : 0;
  for (let i = 1; i < p.length; i += 3) p[i] += back;
  const move = new Float32Array(p.length / 3);
  for (let i = 0; i < move.length; i++) {
    const [x, y, z] = [p[i * 3], p[i * 3 + 1], p[i * 3 + 2]];
    const c = cover(x, z);
    if (c !== null) move[i] = Math.max(0, Math.min(0.07, c + 0.005 - y));
  }
  // 抹平：相鄰的點一起收，不要一格一格凹下去。眼睛以下、臉中間不動（那裡本來就看得到）
  const grown = new Float32Array(move.length);
  const each = (r, c, n, fn) => { for (let a = Math.max(0, r - n); a <= Math.min(ROWS - 1, r + n); a++) for (let b = Math.max(0, c - n); b <= Math.min(COLS - 1, c + n); b++) fn(a * COLS + b); };
  for (let r = 0; r < ROWS; r++) for (let c = 0; c < COLS; c++) each(r, c, 2, (q) => { grown[r * COLS + c] = Math.max(grown[r * COLS + c], move[q]); });
  const wide = (r, c) => { let [sum, n] = [0, 0]; each(r, c, 2, (q) => { sum += grown[q]; n++; }); return sum / n; };
  const close = (r, c) => { let m = 0; each(r, c, 1, (q) => { m = Math.max(m, move[q]); }); return m; };
  for (let r = 0; r < ROWS; r++) {
    for (let c = 0; c < COLS; c++) {
      const i = (r * COLS + c) * 3;
      const high = Math.min(1, Math.max(0, (p[i + 2] - chin - 0.11) / 0.03));
      const side = Math.min(1, Math.max(0, (Math.abs(p[i]) - 0.045) / 0.025));
      const m = Math.max(wide(r, c) * high, close(r, c) * side); // 額頭抹得開一點，臉頰只收必要的，下巴才不會變方
      p[i + 1] += m;
      p[i] *= 1 - Math.min(0.12, m * 1.6) * side;
    }
  }
}

/** 淺膚色的脖子常在陰影裡、偏紅：整張臉照那個顏色會太粉 */
function mild(c) {
  const [r, g, b] = [c >> 16, (c >> 8) & 255, c & 255];
  return r < 205 ? c : (r << 16) | (Math.max(g, r - 32) << 8) | Math.max(b, r - 46);
}

/** 下載來的遊戲臉（星鐵的，瞳孔是獨立的一塊）放進空洞；瞳孔換成這個角色自己貼圖裡的那一顆 */
function wearDonor(donor, head, near, iris, texture, put) {
  const { at } = canon([donor]);
  const n = donor.position.length / 3;
  const [position, normal] = [new Float32Array(n * 3), new Float32Array(n * 3)];
  let chin = Infinity;
  for (let i = 0; i < n; i++) { const v = at(donor.position, i * 3); position.set(v, i * 3); normal.set(at(donor.normal, i * 3), i * 3); if (v[2] < chin) chin = v[2]; }
  // MOD 自己有臉、只是沒有貼圖：放在它原本的位置；沒有的話照脖子推算
  const low = (a, k) => { let m = Infinity; for (let i = k; i < a.length; i += 3) if (a[i] < m) m = a[i]; return m; };
  const seat = donor.seat && Float32Array.from({ length: donor.seat.length }, (_, i) => at(donor.seat, i - (i % 3))[i % 3]);
  const [fore, up] = seat ? [low(seat, 1) - low(position, 1), low(seat, 2) - chin] : [0, head.neck - 0.078 * SIZE - chin];
  for (let i = 0; i < position.length; i += 3) { position[i + 1] += fore; position[i + 2] += up; }
  if (!seat) settleBack(position, near, chin + up);
  // 瞳孔：貼圖左上角那個橢圓
  const [u, v] = [[Infinity, -Infinity], [Infinity, -Infinity]];
  const inIris = (i) => donor.uv[i * 2] < 0.27 && donor.uv[i * 2 + 1] < 0.31;
  const [eye, rest] = [[], []];
  for (let i = 0; i < donor.index.length; i += 3) {
    const t = donor.index.subarray(i, i + 3);
    const mine = iris && t.every(inIris);
    (mine ? eye : rest).push(...t);
    if (mine) for (const k of t) { const [a, b] = [donor.uv[k * 2], donor.uv[k * 2 + 1]]; u[0] = Math.min(u[0], a); u[1] = Math.max(u[1], a); v[0] = Math.min(v[0], b); v[1] = Math.max(v[1], b); }
  }
  const out = [{ position, normal, uv: donor.uv, index: new Uint32Array(rest), image: put(donor.image), face: true, donor: true }];
  if (eye.length) {
    const uv = new Float32Array(n * 2);
    const fit = (x, [a, b], c, r) => c + ((x - (a + b) / 2) / ((b - a) / 2)) * r * 0.97;
    for (let i = 0; i < n; i++) { uv[i * 2] = fit(donor.uv[i * 2], u, iris.x, iris.w); uv[i * 2 + 1] = fit(donor.uv[i * 2 + 1], v, iris.y, iris.h); }
    out.push({ position, normal, uv, index: new Uint32Array(eye), image: put(texture), face: true, donor: true });
  }
  return out;
}

/** 整張臉往後移到多數瀏海的後面（五官是一體的，不能一點一點收） */
function settleBack(p, near, chin) {
  const CELL = 0.009;
  const first = new Map();
  const key = (x, z) => Math.round(x / CELL) * 1000 + Math.round(z / CELL);
  for (const [x, y, z] of near) if (y < 0.03) { const k = key(x, z); if (!(first.get(k) < y)) first.set(k, y); }
  const need = [];
  for (let i = 0; i < p.length; i += 3) { const y = first.get(key(p[i], p[i + 2])); if (y !== undefined && p[i + 2] > chin + 0.09 && p[i + 1] < 0) need.push(y + 0.006 - p[i + 1]); }
  need.sort((a, b) => a - b);
  const back = need.length > 20 ? Math.min(0.02, Math.max(0, need[Math.floor(need.length * 0.6)])) : 0;
  for (let i = 1; i < p.length; i += 3) p[i] += back;
}

const PLAIN_EYE = { x: 0.168, y: 0.58, w: 0.062, h: 0.048 };
/**
 * 缺臉的話補一張
 * @param o { texture: 臉部貼圖檔（可以沒有）, grid(file) → (u, v) → [r, g, b], put(file) → 圖的編號 }
 * @returns 部位的陣列（臉，必要時加一頂頭髮）；不需要或找不到位置時 null
 */
function makeFace(parts, { texture, spare = null, grid, put, own = false, donor = null }) {
  const list = parts.filter((p) => p.index.length > 60);
  if (!list.length) return null;
  const { at, back } = canon(list);
  const head = findHead(list, at);
  if (!head || head.hasFace) return null;
  const study = (file) => file && once('eyes', file, () => { const g = grid(file); return { eye: g && findEyes(g), iris: g && findIris(g) }; });
  const colors = study(texture);
  // own：終末地：眼珠是另外的圖、臉部貼圖排法不同，只拿膚色
  const painted = Boolean(colors?.eye) && !own;
  const eye = (painted && colors.eye) || PLAIN_EYE;
  const face = buildFace(head.neck, eye, SIZE);
  const near = around(list, at, head.neck);
  const [chin, H] = [head.neck - 0.078 * SIZE, 0.2 * SIZE];
  // MOD 沒附頭髮（用遊戲原版）：補一頂，不然是光頭
  const hair = covered(near, chin, H) ? null : buildHair(chin, H);
  if (hair) under(hair, near, chin + 0.62 * H);
  // 有頭髮就貼著頭髮後面；補的頭髮也一樣，額頭才不會穿出來
  tuck(face, hair ? around([hair], (a, i) => [a[i], a[i + 1], a[i + 2]], head.neck) : near, chin);
  const turn = (list) => { for (const a of list) for (let i = 0; a && i < a.length; i += 3) a.set(back([a[i], a[i + 1], a[i + 2]]), i); };
  if (donor) {
    // MOD 的貼圖裡找不到瞳孔：用原版那張的
    const from = [texture, spare].find((f) => !own && study(f)?.iris);
    const worn = wearDonor(donor, head, near, from ? study(from).iris : null, from, put);
    const tone = neckColor(list, at, head.neck, (p, u, v) => p.sample?.(u, v));
    if (tone !== null) worn[0].tone = mild(tone);
    turn([worn[0].position, worn[0].normal, hair?.position]); // 瞳孔和臉共用同一份座標
    return hair ? [...worn, { ...hair, image: -1, hair: true, made: null }] : worn;
  }
  const color = neckColor(list, at, head.neck, (p, u, v) => p.sample?.(u, v));
  turn([face.position, face.normal, hair?.position]);
  // 星鐵的臉部貼圖眼睛那裡沒有眼白，位置也不同：只拿膚色
  const image = painted ? put(texture) : -1;
  const out = { ...face, noIris: !colors?.iris, image, face: true, made: { ...eye, painted, iris: (painted && colors.iris) || null }, ...(color !== null && { color }) };
  return hair ? [out, { ...hair, image: -1, hair: true, made: null }] : [out];
}

module.exports = { makeFace, findHead, findEyes, findIris, buildFace, canon };

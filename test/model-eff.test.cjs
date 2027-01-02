const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const E = require('../electron/model-eff.cjs');
const F = require('../electron/face-maker.cjs');

const tmp = (t) => { const d = fs.mkdtempSync(path.join(os.tmpdir(), 'mh-eff-')); t.after(() => fs.rmSync(d, { recursive: true, force: true })); return d; };
/** 一份 EFFMESH 快照：前面放別的資料，和真的檔案一樣 */
function mesh({ version = 6, index = [0, 1, 2, 0, 2, 3], uv = true } = {}) {
  const u32 = (n) => { const b = Buffer.alloc(4); b.writeUInt32LE(n); return b; };
  const text = (s) => Buffer.concat([Buffer.from([s.length]), Buffer.from(s)]);
  const floats = (a) => Buffer.concat([u32(a.length), Buffer.from(new Float32Array(a).buffer)]);
  return Buffer.concat([
    Buffer.from('EFF_AUTHOR_FILE3'), Buffer.alloc(77, 1), Buffer.from('EFFMESH\0'), u32(version), text('unity'), text('a/b.asset'), text('S_x'), u32(4),
    floats([0, 0, 0, 1, 0, 0, 1, 0, 2, 0, 0, 2]), floats([0, -1, 0, 0, -1, 0, 0, -1, 0, 0, -1, 0]), floats(new Array(16).fill(0)), floats([]),
    floats(uv ? [0, 1, 1, 1, 1, 0, 0, 0] : []), ...Array.from({ length: 7 }, () => floats([])), u32(index.length), Buffer.from(new Uint32Array(index).buffer), Buffer.alloc(30, 7),
  ]);
}
const INI = `[Mod]
format=3
id=x
[Constants]
persist $coat=1
[TextureBody_D]
dds=textures/body.dds
[MaterialBody]
texture._BaseMap=TextureBody_D
[Mesh_A]
path=meshes/a.effres
[PartA]
mesh=Mesh_A
visible=1
material=MaterialBody
[PartCoat]
mesh=Mesh_A
visible=$coat
[PartUp]
mesh=Mesh_Up
[Mesh_Up]
path=../up.effres
[Control1]
variable=$coat
label=外套
min=0
max=1
[Control2]
variable=$shape
min=0
max=1
`;
function mod(t, ini = INI, m = mesh()) {
  const root = tmp(t);
  const d = path.join(root, 'mod');
  for (const k of ['meshes', 'textures']) fs.mkdirSync(path.join(d, k), { recursive: true });
  fs.writeFileSync(path.join(d, 'mod.ini'), ini);
  fs.writeFileSync(path.join(d, 'meshes', 'a.effres'), m);
  fs.writeFileSync(path.join(root, 'up.effres'), mesh());
  const h = Buffer.alloc(148 + 16);
  h.write('DDS ', 0, 'latin1'); h.writeUInt32LE(4, 12); h.writeUInt32LE(4, 16); h.write('DX10', 84, 'latin1'); h.writeUInt32LE(99, 128);
  fs.writeFileSync(path.join(d, 'textures', 'body.dds'), h);
  return d;
}

test('EFF：部位、貼圖關係、顯示開關；指到 MOD 外面的不讀', (t) => {
  const d = mod(t);
  assert.equal(E.hasModel(d), true);
  const m = E.readModel(d, { lazy: true });
  assert.deepEqual([m.parts.length, m.parts[0].index.length, m.parts[0].position[5 + 3]], [2, 6, 2]);
  assert.equal(m.images.length, 0, '全黑的不當顏色圖');
  assert.deepEqual(m.switches.map((s) => [s.name, s.label, s.values, s.current, s.files]), [['$coat', '外套', ['0', '1'], '1', []]]);
  assert.equal(E.readModel(d, { picked: { $coat: '0' } }).parts.length, 1);
});

test('EFF：貼圖檔名有引號也讀得到', (t) => {
  const d = mod(t, INI.replace('dds=textures/body.dds', 'dds="textures/body.dds"'));
  const f = path.join(d, 'textures', 'body.dds');
  const b = fs.readFileSync(f);
  Buffer.from([0x20, 0x90, 0x21, 0x43, 0x87, 0x0e, 0x1d, 0x3a, 0x55, 0xaa, 0x12, 0x34, 0x56, 0x78, 0x9a, 0xbc]).copy(b, 148);
  fs.writeFileSync(f, b);
  assert.equal(E.readModel(d, { lazy: true }).parts.length, 2);
});

test('EFF：太新的版本、壞掉的檔案只略過那個部位；不是格式 3 的不認', (t) => {
  for (const m of [mesh({ version: 7 }), mesh({ index: [0, 1, 9] }), mesh().subarray(0, 300), Buffer.from('EFFMESH\0')]) assert.equal(E.readModel(mod(t, INI, m)).parts.length, 0);
  assert.throws(() => E.readMesh(mesh({ version: 7 })), /還讀不懂/);
  assert.equal(E.hasModel(mod(t, INI.replace('format=3', 'format=2'))), false);
});

test('補臉：臉朝前、每個點都正常；貼圖座標的眼睛在指定的位置', () => {
  const eye = { x: 0.16, y: 0.6, w: 0.06, h: 0.04 };
  const f = F.buildFace(1.4, eye);
  assert.ok(f.position.every(Number.isFinite) && f.normal.every(Number.isFinite) && f.uv.every(Number.isFinite));
  assert.ok(Math.max(...f.index) < f.position.length / 3);
  let best = [9, 0];
  for (let i = 0; i < f.uv.length / 2; i++) { const d = Math.hypot(f.uv[i * 2] - 0.66, f.uv[i * 2 + 1] - 0.6); if (d < best[0]) best = [d, i]; }
  const [x, y, z] = f.position.slice(best[1] * 3, best[1] * 3 + 3);
  assert.ok(x > 0.02 && x < 0.05 && y < -0.05 && z > 1.38 && z < 1.43, [x, y, z].join());
  assert.ok(f.normal[best[1] * 3 + 1] < -0.5);
});

test('臉部貼圖：找得到左右對稱的眼白；沒有就回 null', () => {
  const skin = [235, 200, 185, 255];
  const white = (u, v) => (Math.hypot((Math.abs(u - 0.5) - 0.17) / 0.06, (v - 0.6) / 0.04) < 1 ? [228, 228, 230, 255] : skin);
  const e = F.findEyes(white);
  assert.ok(Math.abs(e.x - 0.17) < 0.01 && Math.abs(e.y - 0.6) < 0.01 && Math.abs(e.w - 0.06) < 0.01);
  assert.equal(F.findEyes(() => skin), null);
  assert.equal(F.findEyes(() => null), null);
});

/** 一個空心的人：身體、兩手、脖子；頭是空的（可以加臉、加頭髮） */
function person({ face = false, height = 0 } = {}) {
  const p = [];
  const ring = (r, z0, z1, ox = 0, n = 40, flat = 1) => { for (let z = z0; z < z1; z += 0.006) for (let i = 0; i < n; i++) { const a = (i / n) * Math.PI * 2; p.push(ox + Math.cos(a) * r, Math.sin(a) * r * flat, z + height); } };
  ring(0.12, 0.9, 1.33); ring(0.045, 1.3, 1.37);
  for (let i = 0; i < 400; i++) p.push(Math.sin(i) * 0.02, Math.cos(i) * 0.02, 1.3 + (i % 20) * 0.0035 + height);
  for (const s of [-1, 1]) ring(0.03, 0.95, 1.15, s * 0.26);
  for (let i = 0; i < 600; i++) p.push(Math.sin(i * 7) * 0.03, Math.cos(i * 3) * 0.04, 1.52 + (i % 30) * 0.002 + height);
  if (face) for (let i = 0; i < 900; i++) p.push(((i % 30) - 15) * 0.0019, -0.09, 1.3 + Math.floor(i / 30) * 0.0025 + height);
  const n = p.length / 3;
  return { position: new Float32Array(p), index: Uint32Array.from({ length: Math.floor(n / 3) * 3 }, (_, i) => i), image: -1 };
}
const opts = { texture: null, grid: () => null, put: () => -1 };

test('補臉：缺臉才補，已經有臉、機甲、武器都不補；沒有頭髮一起補', () => {
  const made = F.makeFace([person()], opts);
  assert.deepEqual([made.length, made[0].face, made[1].hair], [2, true, true]);
  assert.ok(made.every((q) => q.position.every(Number.isFinite)));
  assert.equal(F.makeFace([person({ face: true })], opts), null);
  assert.equal(F.makeFace([person({ height: 0.7 })], opts), null);
  const sword = { position: new Float32Array(300).map((_, i) => (i % 3 === 2 ? i / 200 : 0.01)), index: new Uint32Array(99).map((_, i) => i), image: -1 };
  assert.equal(F.makeFace([sword], opts), null);
});

test('補臉：有下載來的遊戲臉就用它，瞳孔換成角色自己貼圖裡的那顆；正反面與高度都對', () => {
  // 一張方臉＋兩個瞳孔小片（座標照星鐵：y 朝上、臉朝 +z）
  const donor = { position: new Float32Array([-0.07, 1.376, 0.06, 0.07, 1.376, 0.06, 0, 1.54, 0.06, 0.03, 1.44, 0.07, 0.05, 1.44, 0.07, 0.04, 1.46, 0.07]), normal: new Float32Array(18).map((_, i) => (i % 3 === 2 ? 1 : 0)), uv: new Float32Array([0.4, 0.5, 0.9, 0.5, 0.6, 0.9, 0.04, 0.04, 0.2, 0.04, 0.12, 0.25]), index: new Uint32Array([0, 1, 2, 3, 4, 5]), image: 'donor.dds' };
  const iris = (u, v) => (Math.hypot((u - 0.92) / 0.06, (v - 0.1) / 0.08) < 1 ? [200, 40, 60, 255] : [235, 215, 205, 255]);
  const put = (f) => ({ 'donor.dds': 5, 'mine.dds': 6, 'spare.dds': 7 }[f] ?? -1);
  const run = (texture, spare, grids) => F.makeFace([person()], { texture, spare, grid: (f) => grids[f], put, donor });
  const plain = () => [235, 215, 205, 255];
  const a = run('mine.dds', null, { 'mine.dds': iris });
  assert.deepEqual(a.map((p) => [p.image, p.index.length]).slice(0, 2), [[5, 3], [6, 3]]);
  assert.ok(Math.abs(a[0].position[2] - (1.37 - 0.078 * 0.93)) < 0.03 && a[0].position[1] < 0 && a[0].normal[1] < -0.9, [...a[0].position.slice(0, 3)].join());
  const us = [3, 4].map((i) => a[1].uv[i * 2]);
  assert.ok(us[0] > 0.84 && us[1] < 1 && us[1] > us[0]);
  assert.equal(run('mine2.dds', 'spare.dds', { 'mine2.dds': plain, 'spare.dds': iris })[1].image, 7);
  assert.deepEqual(run(null, null, {}).slice(0, 1).map((p) => [p.image, p.index.length]), [[5, 6]]);
});

test('補臉：拿著很長的武器也知道哪邊是上面；頭頂中央沒頭髮也找得到，臉不會疊到頭上', () => {
  const body = person();
  const rod = new Float32Array(900).map((_, i) => (i % 3 === 1 ? (i / 900) * 6 - 3 : i % 3 === 2 ? 1 : 0.3));
  const tall = (parts) => Math.max(...F.makeFace(parts, opts)[0].position.filter((_, i) => i % 3 === 2));
  const normal = tall([body]);
  assert.ok(Math.abs(tall([body, { position: rod, index: new Uint32Array(300).map((_, i) => i), image: -1 }]) - normal) < 0.001);
  // 頭頂那一團往旁邊移開，中央是空的
  const open = { ...body, position: body.position.slice() };
  for (let i = 0; i < open.position.length; i += 3) if (open.position[i + 2] > 1.5) open.position[i + 1] = 0.09;
  assert.ok(Math.abs(tall([open]) - normal) < 0.001);
  // 光環、天線在頭上很高的地方：臉還是在脖子上
  const halo = { position: new Float32Array(600).map((_, i) => (i % 3 === 2 ? 1.72 : Math.sin(i * (i % 3 ? 1.3 : 2.1)) * 0.03)), index: new Uint32Array(198).map((_, i) => i), image: -1 };
  assert.ok(Math.abs(tall([body, halo]) - normal) < 0.001);
});

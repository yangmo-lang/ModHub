const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const M = require('../electron/model3d.cjs');
const L = require('../electron/texture-look.cjs');

const tmp = (t) => { const d = fs.mkdtempSync(path.join(os.tmpdir(), 'mh-3d-')); t.after(() => fs.rmSync(d, { recursive: true, force: true })); return d; };
const QUAD = [[0, 0, 0], [1, 0, 0], [1, 2, 0], [0, 2, 0]];
function write(dir, ini, { ib = [0, 1, 2, 0, 2, 3], verts = QUAD } = {}) {
  const pos = Buffer.alloc(verts.length * 40);
  const tex = Buffer.alloc(verts.length * 12);
  verts.forEach((v, i) => { v.forEach((x, k) => pos.writeFloatLE(x, i * 40 + k * 4)); pos.writeFloatLE(1, i * 40 + 20); tex.writeUInt32LE(0xff00ff80, i * 12); tex.writeFloatLE(v[0] * 0.9, i * 12 + 4); tex.writeFloatLE(v[1] * 0.45, i * 12 + 8); });
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'XPosition.buf'), pos);
  fs.writeFileSync(path.join(dir, 'XTexcoord.buf'), tex);
  fs.writeFileSync(path.join(dir, 'XBodyA.ib'), Buffer.from(new Uint32Array(ib).buffer));
  fs.writeFileSync(path.join(dir, 'XBodyADiffuse.png'), 'png');
  fs.writeFileSync(path.join(dir, 'mod.ini'), ini);
}
const RES = `
[ResourceXPosition]
type = Buffer
stride = 40
filename = XPosition.buf
[ResourceXTexcoord]
type = Buffer
stride = 12
filename = .\\XTexcoord.buf
[ResourceXBodyAIB]
type = Buffer
format = DXGI_FORMAT_R32_UINT
filename = XBodyA.ib
[ResourceXBodyADiffuse]
filename = XBodyADiffuse.png
`;

test('讀出模型：位置、貼圖座標、索引，用名稱配到顏色貼圖', (t) => {
  const d = tmp(t);
  write(d, `[TextureOverrideXBodyA]\nib = ResourceXBodyAIB\ndrawindexed = auto\n[TextureOverrideXBodyADiffuse]\nthis = ResourceXBodyADiffuse\n${RES}`);
  assert.equal(M.hasModel(d), true);
  const m = M.readModel(d);
  assert.equal(m.parts.length, 1);
  const [p] = m.parts;
  assert.deepEqual([...p.index], [0, 1, 2, 0, 2, 3]);
  assert.deepEqual([...p.position.slice(3, 9)], [1, 0, 0, 1, 2, 0]);
  assert.ok(Math.abs(p.uv[2] - 0.9) < 1e-5 && Math.abs(p.uv[5] - 0.9) < 1e-5);
  assert.deepEqual([p.image, m.images[0].name], [0, 'XBodyADiffuse.png']);
});

test('開關照預設值走：沒開的不畫；遊戲記住的值優先', (t) => {
  const d = tmp(t);
  write(d, `[Constants]\nglobal persist $top = 0\n[TextureOverrideXBodyA]\nib = ResourceXBodyAIB\nif $top == 1\ndrawindexed = 3, 0, 0\nelse if $top == 2\ndrawindexed = 3, 3, 0\nelse\n  run = CommandListAll\nendif\n[CommandListAll]\ndrawindexed = 6, 0, 0\n${RES}`);
  const size = (saved) => M.readModel(d, { saved }).parts.map((p) => p.index.length);
  assert.deepEqual(size(null), [6]);
  assert.deepEqual(size([['$top', 1]]), [3]);
  assert.deepEqual(size([['$top', 2]]), [3]);
});

test('3D 預覽能切換的選項：只列會改變樣子的，合併同名，連動的要先開才出現', (t) => {
  const d = tmp(t);
  write(d, `[Constants]\nglobal persist $hat = 1\nglobal $sub = 0\nglobal $sound = 0\n[TextureOverrideXBodyA]\nib = ResourceXBodyAIB\nif $hat == 1\ndrawindexed = 3, 0, 0\nelse\nif $sub == 1\ndrawindexed = 3, 3, 0\nendif\nendif\n${RES}`);
  const opt = (name, current, file = 'mod.ini') => ({ file, name, label: name.slice(1), keys: [], values: ['0', '1'], current });
  const all = [opt('$Hat', '1'), opt('$sub', '0'), opt('$sound', '0'), opt('$hat', '1', 'b.ini')];
  assert.deepEqual(M.modelSwitches(d, all), [{ name: '$Hat', label: 'Hat', keys: [], values: ['0', '1'], current: '1', files: [{ file: 'mod.ini', values: ['0', '1'] }, { file: 'b.ini', values: ['0', '1'] }] }]);
  assert.deepEqual(M.modelSwitches(d, all, [['$hat', 0]]).map((x) => [x.name, x.current]), [['$Hat', '0'], ['$sub', '0']]);
  assert.deepEqual(M.modelSwitches(d, []), []);
});

test('其他遊戲的條件裡剛好有 200：不會因此漏畫沒寫數量的部位', (t) => {
  const d = tmp(t);
  write(d, `[CommandListMenu]\nif $x > 200\nendif\n[TextureOverrideXBodyA]\nib = ResourceXBodyAIB\n${RES}`);
  assert.deepEqual(M.readModel(d).parts.map((p) => p.index.length), [6]);
});

test('條件式', () => {
  const v = new Map([['$a', 1], ['$b', 0]]);
  for (const [e, want] of [['$a == 1', true], ['$a == 1 && $b == 1', false], ['$a == 0 || !$b', true], ['($a + 1) * 2 == 4', true], ['$a != 1', false], ['$active', true], ['$a ==', false], ['time > 3', false]]) assert.equal(M.evaluate(e, v), want, e);
});

test('壞檔、缺檔、指到 MOD 外面的檔案：略過，不出錯', (t) => {
  const d = path.join(tmp(t), 'mod');
  const draw = '[TextureOverrideXBodyA]\nib = ResourceXBodyAIB\ndrawindexed = auto\n';
  write(d, draw + RES, { ib: [0, 1, 99] }); // 索引超過頂點數
  assert.equal(M.readModel(d).parts.length, 0);
  write(d, draw + RES.replace('filename = XPosition.buf', 'filename = ..\\out.buf'));
  fs.copyFileSync(path.join(d, 'XPosition.buf'), path.join(d, '..', 'out.buf'));
  assert.equal(M.readModel(d).parts.length, 0);
  write(d, draw + RES);
  fs.rmSync(path.join(d, 'XBodyA.ib'));
  assert.equal(M.readModel(d).parts.length, 0);
  write(d, draw + RES, { verts: [[NaN, 0, 0], ...QUAD.slice(1)] });
  assert.equal(M.readModel(d).parts.length, 0);
});

test('DDS 拿掉太大的幾層，剩下的內容不變', () => {
  const sizes = [4096, 2048, 1024].map((s) => (s / 4) ** 2 * 16);
  const head = Buffer.alloc(148);
  head.write('DDS ', 0, 'latin1'); head.writeUInt32LE(4096, 12); head.writeUInt32LE(4096, 16); head.writeUInt32LE(3, 28); head.write('DX10', 84, 'latin1'); head.writeUInt32LE(99, 128);
  const out = M.shrinkDds(Buffer.concat([head, ...sizes.map((n, i) => Buffer.alloc(n, i + 1))]), 2048);
  assert.deepEqual([out.readUInt32LE(12), out.readUInt32LE(16), out.readUInt32LE(28), out[148], out.length], [2048, 2048, 2, 2, 148 + sizes[1] + sizes[2]]);
  const plain = Buffer.from('not a dds');
  assert.equal(M.shrinkDds(plain), plain);
});

test('指令清單互相呼叫很多次：很快就停，不會卡住', (t) => {
  const d = tmp(t);
  write(d, `[TextureOverrideXBodyA]\nib = ResourceXBodyAIB\nrun = CommandListA\n[CommandListA]\n${'run = CommandListA\n'.repeat(200)}${RES}`);
  const t0 = process.cpuUsage();
  M.readModel(d);
  assert.ok(process.cpuUsage(t0).user / 1000 < 1000);
});

/** 終末地（EFMI）：每個部位自己的 vb0 / vb1 / 索引，貼圖靠 sRGB 認 */
function writeEf(dir, ini) {
  fs.mkdirSync(path.join(dir, 'Meshes'), { recursive: true });
  const pos = Buffer.alloc(8 * 16);
  const uv = Buffer.alloc(8 * 8);
  [...QUAD, ...QUAD.map(([x, y]) => [x, y, 1])].forEach((v, i) => { v.forEach((x, k) => pos.writeFloatLE(x, i * 16 + k * 4)); uv.writeFloatLE(v[0] * 0.9, i * 8); uv.writeFloatLE(v[1] * 0.45, i * 8 + 4); });
  fs.writeFileSync(path.join(dir, 'Meshes', 'Component3_VB0.buf'), pos);
  fs.writeFileSync(path.join(dir, 'Meshes', 'Component3_VB1.buf'), uv);
  fs.writeFileSync(path.join(dir, 'Meshes', 'Component3_IB.buf'), Buffer.from(new Uint16Array([0, 1, 2, 0, 2, 3]).buffer));
  for (const [n, code] of [['a', 98], ['b', 99], ['Components-1-3 t=00000000', 99], ['Components-13 t=00000000', 99]]) { const h = Buffer.alloc(200); h.write('DDS ', 0, 'latin1'); h.writeUInt32LE(512, 12); h.writeUInt32LE(512, 16); h.write('DX10', 84, 'latin1'); h.writeUInt32LE(code, 128); fs.writeFileSync(path.join(dir, `${n}.dds`), h); }
  fs.writeFileSync(path.join(dir, 'mod.ini'), `[Constants]
global $mod_enabled = 0
global $lod_level = 0
${ini}
[Resource_A]
filename = a.dds
[Resource_B]
filename = b.dds
[Resource_C13]
filename = Components-13 t=00000000.dds
[Resource_C3]
filename = Components-1-3 t=00000000.dds
[Resource_Component3_IB]
type = Buffer
format = DXGI_FORMAT_R16_UINT
stride = 6
filename = Meshes/Component3_IB.buf
[Resource_Component3_VB0]
type = Buffer
stride = 16
filename = Meshes/Component3_VB0.buf
[Resource_Component3_VB1]
type = Buffer
stride = 8
filename = Meshes/Component3_VB1.buf
`);
}
const EF_DRAW = (tex) => `[CommandList_Draw_Component3]
ib = ref Resource_Component3_IB
if $lod_level == 0
  vb0 = ref Resource_Component3_VB0
  vb1 = ref Resource_Component3_VB1
endif
${tex}drawindexedinstanced = 6, INSTANCE_COUNT, 0, 4, FIRST_INSTANCE
`;

test('終末地：部位自己的座標、起始頂點、認出遊戲後才畫的條件，LOD 不重複畫', (t) => {
  const d = tmp(t);
  const entry = (n) => `[TextureOverride_Component3${n}]\nif $mod_enabled && DRAW_TYPE == 4\nrun = CommandList_Draw_Component3\nendif\n`;
  writeEf(d, EF_DRAW('ps-t16 = Resource_A\nps-t17 = Resource_B\n') + entry('') + entry('_LOD1'));
  assert.equal(M.hasModel(d), true);
  const m = M.readModel(d);
  assert.equal(m.parts.length, 1);
  const [p] = m.parts;
  assert.deepEqual([[...p.normal.slice(0, 3)], p.index.length, p.position[2], Math.round(p.uv[2] * 10)], [[0, 0, 1], 6, 1, 9]); // 起始頂點 4：第二組，z = 1
  assert.equal(m.images[p.image].name, 'b.dds'); // sRGB 的那一張
});

test('終末地：交給框架呼叫的繪製清單；沒指定貼圖時看檔名的部位編號', (t) => {
  const d = tmp(t);
  writeEf(d, EF_DRAW('') + '[TextureOverride_Entry]\nif $mod_enabled\nCommandList\\EFMIv1\\Callback_Component_DrawCustom = ref CommandList_Draw_Component3\nendif\n');
  const m = M.readModel(d);
  assert.deepEqual([m.parts.length, m.images[0].name], [1, 'Components-1-3 t=00000000.dds']);
});

/** 每個區塊都是同一個顏色的 BC7（模式 6）/ BC3 */
function dds(file, [r, g, b], { code = 99, noisy = false, side = 64 } = {}) {
  const h = Buffer.alloc(148);
  h.write('DDS ', 0, 'latin1'); h.writeUInt32LE(side, 12); h.writeUInt32LE(side, 16); h.writeUInt32LE(1, 28); h.writeUInt32LE(4, 80); h.write('DX10', 84, 'latin1'); h.writeUInt32LE(code, 128);
  const n = (side / 4) ** 2;
  const out = [h];
  for (let i = 0; i < n; i++) {
    const k = Buffer.alloc(16);
    if (code === 78) { k[0] = 127; k[1] = 127; const c = noisy ? (i % 2 ? 0xffff : 0) : 0; k.writeUInt16LE(c, 8); k.writeUInt16LE(c, 10); } else {
      let bits = 1n << 6n;
      let p = 7n;
      for (const v of [r, r, g, g, b, b, 255, 255]) { bits |= BigInt(v >> 1) << p; p += 7n; }
      k.writeBigUInt64LE(bits & 0xffffffffffffffffn, 0); k.writeBigUInt64LE(bits >> 64n, 8);
    }
    out.push(k);
  }
  fs.writeFileSync(file, Buffer.concat(out));
}

test('貼圖內容：顏色圖、發光圖、雜訊圖、遮罩分得開', (t) => {
  const d = tmp(t);
  const f = path.join(d, 'x.dds');
  const is = (...a) => { dds(f, ...a); return L.notColor(L.look(f)); };
  assert.equal(is([180, 90, 40]), false);
  assert.deepEqual(L.look(f).mean.map((v) => Math.round(v / 10)), [18, 9, 4, 26]);
  assert.equal(is([2, 0, 0]), true);
  assert.equal(is([255, 255, 255]), true);
  assert.equal(is([0, 0, 0], { code: 78, noisy: true }), true);
  fs.writeFileSync(f, 'nope');
  assert.equal(L.look(f), null);
});

test('終末地：不拿發光圖、共用的雜訊圖當顏色', (t) => {
  const d = tmp(t);
  writeEf(d, EF_DRAW('') + '[TextureOverride_E]\nif $mod_enabled\nrun = CommandList_Draw_Component3\nendif\n[Resource_Glow]\nfilename = Components-3 t=1.dds\n[Resource_Noise]\nfilename = Components-3-4-5 t=2.dds\n');
  dds(path.join(d, 'Components-3 t=1.dds'), [1, 1, 1], { side: 1024 });
  dds(path.join(d, 'Components-3-4-5 t=2.dds'), [0, 0, 0], { code: 78, noisy: true, side: 1024 });
  const name = () => { const m = M.readModel(d); return m.parts[0].image < 0 ? '' : m.images[m.parts[0].image].name; };
  assert.equal(name(), 'Components-1-3 t=00000000.dds');
  fs.rmSync(path.join(d, 'Components-1-3 t=00000000.dds'));
  assert.equal(name(), '');
});

test('終末地：依繪製階段決定的部位與貼圖、用運算式決定要不要畫', (t) => {
  const d = tmp(t);
  const ini = (swap) => `[Present]\nif $swap == 1\n$show = 1\nendif\n$also = ($swap == 2)\n[CommandList_Tex]\nif vs == 201\nps-t0 = Resource_B\nelif vs == 202\nps-t17 = Resource_B\nendif\n[CommandList_Draw_Component3]\nlocal $pass = vs\nif $\\C79\\v >= 200\n$pass = $\\C79\\v\nendif\nrun = CommandList_Tex\nib = ref Resource_Component3_IB\nvb0 = ref Resource_Component3_VB0\nvb1 = ref Resource_Component3_VB1\nif $pass == 200 || $pass == 201\nif $show\ndrawindexedinstanced = 6, INSTANCE_COUNT, 0, 0, FIRST_INSTANCE\nendif\nif $also\ndrawindexedinstanced = 6, INSTANCE_COUNT, 0, 4, FIRST_INSTANCE\nendif\nendif\n[TextureOverride_E]\nif $mod_enabled\nrun = CommandList_Draw_Component3\nendif\n[Constants]\nglobal $mod_enabled = 0\nglobal $lod_level = 0\nglobal $pass = 0\nglobal $show = 0\nglobal $also = 0\nglobal $swap = ${swap}\n`;
  const see = (swap) => { writeEf(d, ini(swap)); const m = M.readModel(d); return m.parts.map((p) => [p.position[2], m.images[p.image]?.name]); };
  assert.deepEqual(see(0), []);
  assert.deepEqual(see(1), [[0, 'b.dds']]);
  assert.deepEqual(see(2), [[1, 'b.dds']]);
});

test('終末地：八面體編碼的法線；和三角形方向不合的不用', (t) => {
  const d = tmp(t);
  const entry = '[TextureOverride_E]\nif $mod_enabled\nrun = CommandList_Draw_Component3\nendif\n';
  writeEf(d, EF_DRAW('') + entry);
  const f = path.join(d, 'Meshes', 'Component3_VB0.buf');
  const b = fs.readFileSync(f);
  const put = (x, y) => { for (let i = 0; i < 8; i++) b.writeUInt32LE((((Math.round(x * 511) & 1023) | ((Math.round(y * 511) & 1023) << 10)) >>> 0), i * 16 + 12); fs.writeFileSync(f, b); };
  put(0.2, -0.1); // 大致朝 z
  const n = [...M.readModel(d).parts[0].normal.slice(0, 3)].map((v) => Math.round(v * 100) / 100);
  assert.ok(n[2] > 0.9 && n[0] > 0.2 && n[1] < -0.1 && Math.abs(Math.hypot(...n) - 1) < 0.02, n.join());
  put(1, 0); // 平躺在面上：不可能是法線
  assert.equal(M.readModel(d).parts[0].normal, null);
});

test('終末地：看綁了哪種格式的貼圖決定換哪一格；變數名是亂碼、[Constants] 拆成兩段也認得', (t) => {
  const d = tmp(t);
  const ini = '[CommandList9]\n$v5 = 0\nif ps->cb_size(6) == 14 && ps-t14->Format == 99 && ps-t15->Format == 83\n$v5 = 1\nelif ps-t0->Format == DXGI_FORMAT_BC7_UNORM_SRGB\n$v5 = 2\nendif\nif $v5 == 2\nps-t0 = ref Resource_B\nendif\n[CommandList_Draw_Component3]\nib = ref Resource_Component3_IB\nvb0 = ref Resource_Component3_VB0\nvb1 = ref Resource_Component3_VB1\nrun = CommandList9\ndrawindexed = 6, 0, 0\n[TextureOverride1]\nif $v1 && DRAW_TYPE == 4\ncommandlist\\EFMIv1\\callback_component_drawcustom = ref CommandList_Draw_Component3\nendif\n[Constants]\nglobal $v1 = 0\nglobal $v5 = 0\n';
  writeEf(d, ini);
  assert.equal(M.hasModel(d), true);
  const m = M.readModel(d);
  assert.deepEqual(m.parts.map((p) => m.images[p.image]?.name), ['b.dds']);
});

test('交給框架的貼圖不管取什麼名字；法線圖看內容，不是法線的不用', (t) => {
  const d = tmp(t);
  const ini = '[TextureOverrideXBodyA]\nib = ResourceXBodyAIB\nResource\\ZZMI\\Diffuse = ref ResourceCoat\nResource\\ZZMI\\NormalMap = ref ResourceCoatN\ndrawindexed = auto\n[ResourceCoat]\nfilename = coat.dds\n[ResourceCoatN]\nfilename = coatn.dds\n' + RES.replace(/\[ResourceXBodyADiffuse\][^[]*/, '');
  write(d, ini);
  dds(path.join(d, 'coat.dds'), [120, 60, 30]);
  dds(path.join(d, 'coatn.dds'), [128, 126, 254], { code: 98 });
  let m = M.readModel(d);
  assert.deepEqual([m.images[m.parts[0].image].name, m.images[m.parts[0].bump].name], ['coat.dds', 'coatn.dds']);
  dds(path.join(d, 'coatn.dds'), [230, 200, 200], { code: 98 });
  m = M.readModel(d);
  assert.equal(m.parts[0].bump, undefined);
});

test('光照圖：三款遊戲各自標明、別的遊戲不拿；圖集有大片底色時看用到的地方判斷法線圖', (t) => {
  const d = tmp(t);
  write(d, '[TextureOverrideXBodyA]\nib = ResourceXBodyAIB\nps-t3 = ResourceXBodyADiffuse\nps-t4 = ResourceXBodyANormalMap\nps-t5 = ResourceXBodyALightMap\ndrawindexed = auto\n[ResourceXBodyANormalMap]\nfilename = n.dds\n[ResourceXBodyALightMap]\nfilename = l.dds\n' + RES);
  dds(path.join(d, 'n.dds'), [130, 124, 250], { code: 98 });
  dds(path.join(d, 'l.dds'), [255, 0, 90], { code: 98 });
  const name = (m, k) => m.images[m.parts[0][k]]?.name;
  const zz = M.readModel(d, { game: 'ZZMI' });
  assert.deepEqual([name(zz, 'bump'), name(zz, 'mat'), zz.parts[0].maps], ['n.dds', 'l.dds', 'ZZ']);
  assert.equal(M.readModel(d, { game: 'SRMI' }).parts[0].maps, 'SR');
  assert.deepEqual([M.readModel(d).parts[0].mat, M.readModel(d).parts[0].maps], [undefined, undefined]);
});

test('貼圖另外拿：只給得到 MOD 裡的圖', (t) => {
  const d = tmp(t);
  write(d, `[TextureOverrideXBodyA]\nib = ResourceXBodyAIB\ndrawindexed = auto\n${RES}`);
  const m = M.readModel(d, { lazy: true });
  assert.equal(m.images[0].data, undefined);
  assert.equal(String(M.readImage(d, m.images[0].id)), 'png');
  for (const bad of ['../up.png|1', 'mod.ini|1', '\\\\127.0.0.1\\x\\a.dds|1', 'C:/Windows/win.ini|1']) assert.throws(() => M.readImage(d, bad), /讀不到/);
});

/** 鳴潮：所有部位共用一組檔，單位公分，腳尖朝 +y；法線在 VectorBuffer 的後 4 個位元組 */
function writeWw(d) {
  const box = (x, y, z, sx, sy, sz) => [[-1, -1, -1], [1, -1, -1], [1, 1, -1], [-1, 1, -1], [-1, -1, 1], [1, -1, 1], [1, 1, 1], [-1, 1, 1]].map(([a, b, c]) => [x + a * sx, y + b * sy, z + c * sz]);
  const tri = [0, 2, 1, 0, 3, 2, 4, 5, 6, 4, 6, 7, 0, 1, 5, 0, 5, 4, 2, 3, 7, 2, 7, 6, 1, 2, 6, 1, 6, 5, 3, 0, 4, 3, 4, 7];
  const all = [box(0, 0, 90, 20, 10, 80), box(0, 12, 2, 8, 14, 2)];
  const mids = [[0, 0, 90], [0, 12, 2]];
  const v = all.flat();
  const pos = Buffer.alloc(v.length * 12);
  const vec = Buffer.alloc(v.length * 8);
  const tex = Buffer.alloc(v.length * 16);
  v.forEach((p, i) => {
    p.forEach((c, k) => pos.writeFloatLE(c, i * 12 + k * 4));
    const m = mids[Math.floor(i / 8)];
    const half = p.map((c, k) => c - m[k]);
    const n = half.map((c, k) => Math.sign(c) * Math.abs(half[(k + 1) % 3] * half[(k + 2) % 3])); // 面越大影響越多
    n.forEach((c, k) => vec.writeInt8(Math.round((c / Math.hypot(...n)) * 127), i * 8 + 4 + k));
    tex.writeFloatLE((i % 8) / 8, i * 16); tex.writeFloatLE(((i * 3) % 8) / 8, i * 16 + 4);
  });
  fs.mkdirSync(path.join(d, 'Meshes'), { recursive: true });
  const ix = [...tri, ...tri.map((k) => k + 8)];
  for (let i = 0; i < ix.length; i += 3) { // 每一面都朝外
    const [a, b, c] = [v[ix[i]], v[ix[i + 1]], v[ix[i + 2]]];
    const m = mids[i < 36 ? 0 : 1];
    const [p, q] = [b.map((x, k) => x - a[k]), c.map((x, k) => x - a[k])];
    const n = [p[1] * q[2] - p[2] * q[1], p[2] * q[0] - p[0] * q[2], p[0] * q[1] - p[1] * q[0]];
    if (n.reduce((s, x, k) => s + x * (a[k] + b[k] + c[k] - 3 * m[k]), 0) < 0) [ix[i + 1], ix[i + 2]] = [ix[i + 2], ix[i + 1]];
  }
  for (const [n, b] of [['Index', Buffer.from(new Uint32Array(ix).buffer)], ['Position', pos], ['Vector', vec], ['Texcoord', tex]]) fs.writeFileSync(path.join(d, 'Meshes', `${n}.buf`), b);
  const r = (n, fmt, stride) => `[Resource${n}Buffer]\ntype = Buffer\nformat = ${fmt}\nstride = ${stride}\nfilename = Meshes/${n}.buf\n`;
  const c = (n, start) => `[TextureOverrideComponent${n}]\nhash = d53c2cc7\nif $mod_enabled\nif ResourceMergedSkeleton !== null\nhandling = skip\nrun = CommandListOverrideSharedResources\ndrawindexed = 36, ${start}, 0\nendif\nendif\n`;
  fs.writeFileSync(path.join(d, 'mod.ini'), `[Constants]\nglobal $mod_enabled = 0\n[CommandListOverrideSharedResources]\nib = ResourceIndexBuffer\nvb0 = ResourcePositionBuffer\nvb1 = ResourceVectorBuffer\nvb2 = ResourceTexcoordBuffer\n${c(0, 0)}${c(1, 36)}${r('Index', 'DXGI_FORMAT_R32_UINT', 12)}${r('Position', 'DXGI_FORMAT_R32G32B32_FLOAT', 12)}${r('Vector', 'DXGI_FORMAT_R8G8B8A8_SNORM', 8)}${r('Texcoord', 'DXGI_FORMAT_R16G16_FLOAT', 16)}[ResourceTexture0]\nfilename = Components-0 t=1.dds\n[ResourceTexture1]\nfilename = Components-1 t=2.dds\n`);
  dds(path.join(d, 'Components-0 t=1.dds'), [200, 100, 50]);
  dds(path.join(d, 'Components-1 t=2.dds'), [50, 100, 200]);
}

test('鳴潮：部位編號在段落名稱上、公分換成公尺、腳尖轉到正面、法線另外一個檔', (t) => {
  const d = tmp(t);
  writeWw(d);
  assert.equal(M.hasModel(d), true);
  const m = M.readModel(d);
  assert.deepEqual(m.parts.map((p) => m.images[p.image]?.name), ['Components-0 t=1.dds', 'Components-1 t=2.dds']);
  const foot = m.parts[1].position;
  const ys = [...foot].filter((_, i) => i % 3 === 1);
  assert.ok(Math.abs(Math.min(...ys) + 0.26) < 1e-4 && Math.max(...ys) < 0.03, ys.join());
  assert.ok(m.parts.every((p) => p.normal && p.normal.every(Number.isFinite)));
});

test('名稱對不上部位的貼圖：座標不碰底色的那張才是', (t) => {
  const d = tmp(t);
  const verts = [];
  for (let i = 0; i < 400; i++) verts.push([(i % 20) / 20 * 0.5, Math.floor(i / 20) / 20, 0]); // 座標落在左半邊（u 最多 0.45）
  const ib = Array.from({ length: 1197 }, (_, i) => i % 400);
  write(d, `[TextureOverrideXBodyA]\nib = ResourceXBodyAIB\ndrawindexed = auto\n[TextureOverride1]\nthis = ResourceT1\n[TextureOverride2]\nthis = ResourceT2\n[ResourceT1]\nfilename = left.dds\n[ResourceT2]\nfilename = right.dds\n${RES.replace(/\[ResourceXBodyADiffuse\][^[]*/, '')}`, { ib, verts });
  const paint = (name, used) => {
    dds(path.join(d, name), [255, 255, 255], { side: 1024 });
    const b = fs.readFileSync(path.join(d, name));
    dds(path.join(d, 'tmp.dds'), [90, 60, 30]);
    dds(path.join(d, 'tmp2.dds'), [60, 90, 30]);
    const ink = ['tmp.dds', 'tmp2.dds'].map((n) => fs.readFileSync(path.join(d, n)).subarray(148, 164));
    for (let y = 0; y < 256; y++) for (let x = 0; x < 256; x++) if (used(x)) ink[(x + y) % 2].copy(b, 148 + (y * 256 + x) * 16);
    fs.writeFileSync(path.join(d, name), b);
  };
  paint('left.dds', (x) => x < 128);
  paint('right.dds', (x) => x >= 128);
  const m = M.readModel(d);
  assert.equal(m.images[m.parts[0].image]?.name, 'left.dds');
  fs.rmSync(path.join(d, 'left.dds'));
  assert.equal(M.readModel(d).parts[0].image, -1, '不像的寧可不配');
});

test('只換圖片的 MOD：列出可以看的圖，太多就挑一些', (t) => {
  const d = tmp(t);
  fs.writeFileSync(path.join(d, 'mod.ini'), Array.from({ length: 60 }, (_, i) => `[ResourceF${i}]\nfilename = ${i}.jpg`).join('\n') + '\n[ResourceUp]\nfilename = ..\\up.jpg\n');
  for (let i = 0; i < 60; i++) fs.writeFileSync(path.join(d, `${i}.jpg`), Buffer.alloc(30000));
  assert.deepEqual([M.hasModel(d), M.hasPictures(d)], [false, true]);
  const { parts, pictures } = M.readModel(d);
  assert.deepEqual([parts.length, pictures.length, new Set(pictures.map((p) => p.id)).size], [0, 24, 24]);
});

test('壞掉的座標、高度 0 的貼圖、奇怪的 stride：只略過那一部分，不會整個看不到', (t) => {
  const d = tmp(t);
  const f = path.join(d, 'z.dds');
  dds(f, [0, 0, 0], { code: 78 });
  const b = fs.readFileSync(f);
  assert.equal(L.clearPart(b, new Float32Array([NaN, 0.5, Infinity, 0.1])), 0);
  b.writeUInt32LE(0, 12);
  assert.equal(L.clearPart(b, new Float32Array([0.5, 0.5])), 0);
  fs.writeFileSync(f, b);
  assert.equal(L.look(f), null);
  const t0 = process.cpuUsage();
  M.parseIni(`[A]\n${' '.repeat(200000)}x\na${' '.repeat(200000)}b\nk = v ;note`);
  assert.ok(process.cpuUsage(t0).user / 1000 < 1000);
  assert.deepEqual(M.parseIni('[A]\nK = v=1 ; note').get('a').lines, [{ k: 'k', v: 'v=1' }]);
});

test('透明的地方夠分明才鏤空', () => {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'mh-cut-'));
  const f = path.join(d, 'a.dds');
  dds(f, [200, 200, 200]);
  const b = fs.readFileSync(f);
  const uv = new Float32Array(200).map((_, i) => (i % 2 ? 0.5 : i / 200));
  assert.equal(L.clearPart(b, uv), 0);
  for (let i = 0; i < 64; i++) b.fill(0, 148 + (128 + i % 16) * 16 + 1, 148 + (128 + i % 16) * 16 + 16); // 中間那一列全透明
  for (let x = 8; x < 16; x++) { const k = Buffer.alloc(16); let bits = 1n << 6n; for (let j = 0; j < 8; j++) bits |= 127n << BigInt(7 + j * 7); k.writeBigUInt64LE(bits & 0xffffffffffffffffn, 0); k.writeBigUInt64LE(bits >> 64n, 8); k.copy(b, 148 + (128 + x) * 16); }
  assert.ok(Math.abs(L.clearPart(b, uv) - 0.5) < 0.05);
  fs.rmSync(d, { recursive: true, force: true });
});

test('網路路徑、MOD 外面的檔案：連打開都不打開', (t) => {
  const d = tmp(t);
  writeEf(d, EF_DRAW('ps-t16 = Resource_Net\nps-t17 = Resource_Up\n') + '[TextureOverride_X]\nif $mod_enabled\nrun = CommandList_Draw_Component3\nendif\n[Resource_Net]\nfilename = \\\\127.0.0.1\\x\\a.dds\n[Resource_Up]\nfilename = ..\\up.dds\n');
  const opened = [];
  const [open, stat] = [fs.openSync, fs.statSync];
  t.after(() => { fs.openSync = open; fs.statSync = stat; });
  fs.openSync = (f, ...a) => { opened.push(String(f)); return open(f, ...a); };
  fs.statSync = (f, ...a) => { opened.push(String(f)); return stat(f, ...a); };
  assert.equal(M.readModel(d).parts.length, 1);
  assert.deepEqual(opened.filter((f) => !f.startsWith(d)), []);
});

test('原版部位：沒改的拼上去，貼圖可以在 MOD 外面；MOD 已經有自己的頭髮就不疊', (t) => {
  const d = tmp(t);
  write(d, `${RES}
[TextureOverrideMiyabiHairIB]
hash = 4FAABAAC
run = CommandListHair
[CommandListHair]
handling = skip
[TextureOverrideTagOnly]
hash = 00000002
$seen = 1
[TextureOverrideXBodyA]
hash = 00000001
ib = ResourceXBodyAIB
ps-t0 = ResourceXBodyADiffuse
drawindexed = 6, 0, 0
`);
  const seen = M.traits(d);
  assert.deepEqual([[...seen.hashes], [...seen.gone], seen.names], [['4faabaac', '00000002', '00000001'], ['4faabaac', '00000001'], ['textureoverridemiyabihairib', 'textureoverridexbodya']]);
  const out = path.join(tmp(t), 'aaaaaaaa-A.dds');
  fs.writeFileSync(out, 'DDS ');
  const piece = (name, dz) => ({ name, image: out, face: true, position: new Float32Array([0, 0, dz, 1, 0, dz, 1, 1, dz]), normal: null, uv: new Float32Array(6), index: new Uint32Array([0, 1, 2]) });
  const m = M.readModel(d, { lazy: true, original: { face: null, parts: [piece('Hair', 0), piece('Hair', 5), piece('HeadA', 9)] } });
  const added = m.parts.filter((p) => p.game);
  assert.deepEqual(added.map((p) => [p.position[2], Boolean(p.hair), Boolean(p.face)]), [[5, true, false], [9, false, true]]);
  assert.match(m.images[added[0].image].id, /^\*[^/]+\/aaaaaaaa-A\.dds\|\d+$/);
  assert.equal(M.readModel(d, { lazy: true }).parts.some((p) => p.game), false);
});

test('換了模型、沒換貼圖：用原版的貼圖；檔名是亂碼時照 ini 的名稱配對', (t) => {
  const d = tmp(t);
  write(d, '');
  const far = Buffer.alloc(4 * 40);
  for (let i = 0; i < 4; i++) far.writeFloatLE(50 + i, i * 40);
  fs.writeFileSync(path.join(d, 'x1.buf'), far);
  fs.renameSync(path.join(d, 'XPosition.buf'), path.join(d, 'q2.buf'));
  fs.renameSync(path.join(d, 'XBodyA.ib'), path.join(d, 'z3.ib'));
  fs.writeFileSync(path.join(d, 'z3.ib'), Buffer.from(new Uint32Array(Array.from({ length: 1200 }, (_, i) => [0, 1, 2, 0, 2, 3][i % 6])).buffer));
  const buf = (name, file, stride) => `[${name}]\ntype = Buffer\nstride = ${stride}\nfilename = ${file}\n`;
  fs.writeFileSync(path.join(d, 'mod.ini'), `[TextureOverrideFace]\nhash = 83162307\nmatch_first_index = 138\nhandling = skip\nib = ResourceFace_IB\ndrawindexed = auto\n[ResourceFace_IB]\ntype = Buffer\nformat = DXGI_FORMAT_R32_UINT\nfilename = z3.ib\n${buf('ResourceHairPosition', 'x1.buf', 40)}${buf('ResourceFacePosition', 'q2.buf', 40)}${buf('ResourceFaceTexcoord', 'XTexcoord.buf', 12)}`);
  const plain = M.readModel(d, { lazy: true });
  assert.deepEqual([plain.parts.length, plain.parts[0].position[3], plain.parts[0].image, plain.bare], [1, 1, -1, ['83162307']]);
  const face = path.join(tmp(t), 'bbbbbbbb-A.dds');
  fs.writeFileSync(face, 'DDS ');
  const m = M.readModel(d, { lazy: true, original: { parts: [], textures: new Map([['83162307', [face, null]]]) } });
  assert.match(m.images[m.parts[0].image].id, /^\*[^/]+\/bbbbbbbb-A/);
});

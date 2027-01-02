const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const M = require('../electron/model3d.cjs');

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
  const sizes = [2048, 1024, 512].map((s) => (s / 4) ** 2 * 16);
  const head = Buffer.alloc(148);
  head.write('DDS ', 0, 'latin1'); head.writeUInt32LE(2048, 12); head.writeUInt32LE(2048, 16); head.writeUInt32LE(3, 28); head.write('DX10', 84, 'latin1'); head.writeUInt32LE(99, 128);
  const out = M.shrinkDds(Buffer.concat([head, ...sizes.map((n, i) => Buffer.alloc(n, i + 1))]));
  assert.deepEqual([out.readUInt32LE(12), out.readUInt32LE(16), out.readUInt32LE(28), out[148], out.length], [1024, 1024, 2, 2, 148 + sizes[1] + sizes[2]]);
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

const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const gp = require('../electron/game-parts.cjs');

const tmp = (t) => {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'mh-parts-'));
  t.after(() => fs.rmSync(d, { recursive: true, force: true }));
  return d;
};

const blob = (p, size = 100) => ({ path: `PlayerCharacterData/${p}`, type: 'blob', size });
const mesh = (dir, base, ib, vb, dds = true) => [
  blob(`${dir}/${base}-ib=${ib}.txt`), blob(`${dir}/${base}-vb0=${vb}.txt`, 400), ...(dds ? [blob(`${dir}/${base}Diffuse.dds`)] : []),
];
const TREE = {
  tree: [
    ...mesh('Mia', 'MiaHairA', 'aaaaaaaa', 'bbbbbbbb'),
    ...mesh('Mia', 'MiaHairB', 'aaaaaaaa', 'bbbbbbbb'),
    ...mesh('Mia', 'MiaHairpinA', '11111111', '22222222'),
    ...mesh('Mia', 'MiaBodyA', 'cccccccc', 'dddddddd'),
    ...mesh('Mia', 'MiaKamaA', '33333333', '44444444'),
    blob('Mia/MiaTailA-ib=abababab.txt'), blob('Mia/MIATailA-vb0=cdcdcdcd.txt'), // 大小寫不同
    blob('Mia/MiaFaceADiffuse.dds'), blob('Mia/MiaHairALightMap.dds'), blob('Mia/hash.json'),
    blob('Mia/MiaLegsA-ib=55555555.txt'), // 沒有 vb0
    // GI：沒有分段編號、共用 vb，還有子資料夾
    ...mesh('Tao', 'TaoBody', '66666666', '77777777'),
    ...mesh('Tao', 'TaoHead', '66666666', '77777777'),
    ...mesh('Tao/TaoCoat', 'TaoCoatBody', '88888888', '99999999'),
    blob('Tao/TaoFaceHeadDiffuse.dds'),
  ],
};
const chars = gp.buildIndex(TREE);

test('索引：分段、共用 vb、臉、缺檔的略過', () => {
  assert.deepEqual(Object.keys(chars), ['Mia', 'Tao']);
  const hair = chars.Mia.parts.find((p) => p.name === 'Hair');
  assert.deepEqual([hair.ib, hair.vb, hair.items.map((i) => i.letter)], ['aaaaaaaa', 'bbbbbbbb', ['A', 'B']]);
  assert.equal(hair.items[0].diffuse.path, 'PlayerCharacterData/Mia/MiaHairADiffuse.dds');
  assert.equal(chars.Mia.face.path, 'PlayerCharacterData/Mia/MiaFaceADiffuse.dds');
  assert.ok(!chars.Mia.parts.some((p) => p.name === 'Legs'));
  assert.ok(chars.Mia.parts.some((p) => p.name === 'Tail'));
  assert.deepEqual(chars.Tao.parts.map((p) => p.name).sort(), ['Body', 'CoatBody', 'Head']);
  assert.equal(chars.Tao.face.path, 'PlayerCharacterData/Tao/TaoFaceHeadDiffuse.dds');
  assert.ok(gp.supported('GIMI') && !gp.supported('EFMI'));
});

test('認角色：相符最多的；沒有就空字串', () => {
  assert.equal(gp.whoIs(chars, new Set(['AAAAAAAA', 'dddddddd', '66666666'])), 'Mia');
  assert.equal(gp.whoIs(chars, new Set(['00000000'])), '');
  assert.equal(gp.whoIs({ Longer: chars.Mia, Mi: chars.Mia }, new Set(['aaaaaaaa'])), 'Mi');
});

const lacking = (names = [], hashes = []) => gp.missing(chars, 'Mia', { names, hashes: new Set(hashes) }).parts.map((p) => p.name).sort();

test('缺的零件：道具不算；只寫 ib hash（藏起來）也算有', () => {
  assert.deepEqual(lacking(), ['Body', 'Hair', 'Hairpin', 'Tail']);
  assert.deepEqual(lacking([], ['aaaaaaaa']), ['Body', 'Hairpin', 'Tail']);
  assert.deepEqual(gp.missing(chars, '', {}), { face: null, parts: [] });
});

test('缺的零件：舊版 hash 用區段名稱比對，hair 不會算到 hairpin', () => {
  assert.deepEqual(lacking(['TextureOverrideMiaHairpinPosition', 'TextureOverrideMiaHairpinA']), ['Body', 'Hair', 'Tail']);
  assert.deepEqual(lacking(['TextureOverrideMiaHairIB', 'TextureOverride_Mia_Body_A']), ['Hairpin', 'Tail']);
  assert.deepEqual(lacking(['ResourceMiaHairADiffuse', 'TextureOverrideMiaBodyPart']), ['Body', 'Hairpin', 'Tail']);
  assert.deepEqual(gp.missing(chars, 'Tao', { names: ['TextureOverrideTaoCoatBodyIB'] }).parts.map((p) => p.name).sort(), ['Body', 'Head']);
});

test('下載大小：共用的 vb 只算一次、文字算四分之一', () => {
  assert.equal(gp.sizeOf({ face: null, parts: chars.Tao.parts.filter((p) => p.name !== 'CoatBody') }), 100 + 2 * (25 + 100));
});

const IB = (list) => `byte offset: 0\nfirst index: 0\nindex count: ${list.length}\ntopology: trianglelist\nformat: DXGI_FORMAT_R16_UINT\n\n${list.join(' ')}\n`.replace(/\n/g, '\r\n');
function VB(n) {
  let s = `stride: 92\nvertex count: ${n}\nelement[0]:\n  SemanticName: POSITION\n\nvertex-data:\n\n`;
  for (let i = 0; i < n; i++) {
    s += `vb0[${i}]+000 POSITION: ${i}, -0.5, 1.5\nvb0[${i}]+012 NORMAL: 0, 1, 0\nvb0[${i}]+076 TEXCOORD: 0.25, ${i}\nvb0[${i}]+080 TEXCOORD1: 9, 9\n\n`;
  }
  return s;
}

test('解析 ib / vb，壞資料丟錯', () => {
  assert.deepEqual([...gp.parseIb(IB([4, 2, 0]))], [4, 2, 0]);
  const vb = gp.parseVb(VB(3));
  assert.deepEqual([...vb.position.slice(3, 6)], [1, -0.5, 1.5]);
  assert.deepEqual([...vb.uv], [0.25, 0, 0.25, 1, 0.25, 2]);
  for (const t of ['', '<html>404</html>', IB([1, 2]), IB([1, 2, 'x']), IB([1, 2, 3]).replace('count: 3', 'count: 6')]) assert.throws(() => gp.parseIb(t), /格式不對/);
  for (const t of ['', VB(3).replace('count: 3', 'count: 4'), VB(3).replace('-0.5', 'nan'), VB(3).replace('count: 3', 'count: 500000')]) assert.throws(() => gp.parseVb(t), /格式不對/);
});

const DDS = Buffer.from('DDS 1234');
function fake(over = () => undefined) {
  const calls = [];
  const fetchBuffer = async (url) => {
    calls.push(url);
    const own = over(url);
    if (own !== undefined) return own;
    if (url.endsWith('.dds')) return DDS;
    return Buffer.from(url.includes('-vb0=') ? VB(6) : IB([5, 3, 1]));
  };
  return { calls, fetchBuffer };
}
const want = { face: chars.Mia.face, parts: chars.Mia.parts.filter((p) => !['Kama', 'Tail'].includes(p.name)) };

test('下載：共用 vb 抓一次、壞一個不影響其他、第二次不再下載', async (t) => {
  const dir = tmp(t);
  const f = fake((url) => { if (url.includes('MiaHairpinA-ib')) throw new Error('斷線'); });
  const progress = [];
  const got = await gp.ensure({ gameId: 'ZZMI', want, dir, fetchBuffer: f.fetchBuffer, onProgress: (p) => progress.push(p) });
  assert.equal(f.calls.filter((u) => u.includes('MiaHair') && u.includes('-vb0=')).length, 2); // Hair、Hairpin 各一次
  assert.deepEqual(got.parts.map((p) => p.name + p.letter).sort(), ['BodyA', 'HairA', 'HairB']);
  assert.equal(got.complete, false);
  assert.ok(got.face.endsWith('face-Mia.dds'));
  assert.ok(progress.length && progress.every((p) => p.done <= p.total));

  const part = await gp.readPart(got.parts.find((p) => p.name === 'Body').file);
  assert.deepEqual([...part.index], [0, 1, 2]);
  assert.deepEqual([part.position[0], part.position[3], part.position[6], part.position.length], [5, 3, 1, 9]);

  const again = fake();
  assert.equal((await gp.ensure({ gameId: 'ZZMI', want, dir, fetchBuffer: again.fetchBuffer })).complete, true);
  assert.equal(again.calls.length, 2); // 只補 Hairpin 的 vb、ib（貼圖上次已抓到）
});

test('貼圖不是 DDS：零件沒貼圖但算完整；全部失敗才丟錯', async (t) => {
  const dir = tmp(t);
  const f = fake((url) => (url.endsWith('.dds') ? Buffer.from('<html>') : undefined));
  const got = await gp.ensure({ gameId: 'GIMI', want: { face: null, parts: chars.Tao.parts }, dir, fetchBuffer: f.fetchBuffer });
  assert.equal(got.complete, true);
  assert.equal(got.parts.length, 3);
  assert.ok(got.parts.every((p) => p.image === null));
  assert.equal(new Set(got.parts.map((p) => p.file)).size, 3);
  assert.equal(f.calls.filter((u) => u.includes('-vb0=')).length, 2);
  await assert.rejects(gp.ensure({ gameId: 'GIMI', want, dir: tmp(t), fetchBuffer: async () => { throw new Error('斷線'); } }), /下載原版零件失敗/);
});

test('精簡檔壞掉就刪掉回 null', async (t) => {
  const file = path.join(tmp(t), 'x.part');
  fs.writeFileSync(file, Buffer.from('MHPT1\0\0\0garbage!'));
  assert.equal(await gp.readPart(file), null);
  assert.equal(fs.existsSync(file), false);
  assert.equal(await gp.readPart(file), null);
});

test('索引快取：共用一次請求、過期更新失敗用舊的', async (t) => {
  const dir = tmp(t);
  let n = 0;
  const fetchJson = async () => { n++; return TREE; };
  await assert.rejects(gp.loadIndex({ gameId: 'SRMI', dir, now: () => Date.now() - 120000, fetchJson: async () => { throw new Error('斷線'); } }), /清單失敗/);
  await Promise.all([gp.loadIndex({ gameId: 'SRMI', dir, fetchJson }), gp.loadIndex({ gameId: 'SRMI', dir, fetchJson })]);
  assert.equal(n, 1);
  const later = Date.now() + 8 * 24 * 3600 * 1000;
  const old = await gp.loadIndex({ gameId: 'SRMI', dir, now: () => later, fetchJson: async () => { n++; throw new Error('斷線'); } });
  assert.deepEqual(old, chars);
  assert.equal(n, 2);
});

test('超過上限從最久沒用的刪，json 不刪', async (t) => {
  const dir = tmp(t);
  const put = (rel, age) => {
    const f = path.join(dir, rel);
    fs.mkdirSync(path.dirname(f), { recursive: true });
    fs.writeFileSync(f, Buffer.alloc(100));
    const at = new Date(Date.now() - age * 1000);
    fs.utimesSync(f, at, at);
    return f;
  };
  const oldest = put('ZZMI/a.part', 300);
  const newest = put('ZZMI/b.dds', 10);
  const json = put('ZZMI.json', 900);
  await gp.trim(dir, 150);
  assert.deepEqual([oldest, newest, json].map((f) => fs.existsSync(f)), [false, true, true]);
  await gp.trim(path.join(dir, 'nope'));
});

test('原版部位的法線、光照圖：身體才帶，頭髮和臉不用；只要貼圖的不重複下載', async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mh-gp-maps-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const file = (n, size = 100) => ({ type: 'blob', path: `PlayerCharacterData/Ann/${n}`, size });
  const chars = gp.buildIndex({ tree: ['Body', 'Hair'].flatMap((c, i) => [file(`Ann${c}A-ib=0000000${i}.txt`), file(`Ann${c}A-vb0=1000000${i}.txt`), file(`Ann${c}ADiffuse.dds`), file(`Ann${c}ANormalMap.dds`), file(`Ann${c}ALightMap.dds`)]) });
  const [body, hair] = ['Body', 'Hair'].map((n) => chars.Ann.parts.find((p) => p.name === n));
  assert.deepEqual([Boolean(body.items[0].normal), Boolean(body.items[0].light), hair.items[0].normal, hair.items[0].light], [true, true, undefined, undefined]);
  const asked = [];
  const ib = 'index count: 3\ntopology: trianglelist\nformat: DXGI_FORMAT_R16_UINT\n\n0 1 2\n';
  const vb = `vertex count: 3\nvertex-data:\n\n${[0, 1, 2].map((i) => `vb0[${i}]+000 POSITION: ${i}, 0, 1\nvb0[${i}]+012 NORMAL: 0, 0, 1\nvb0[${i}]+076 TEXCOORD: 0, 0\n`).join('\n')}`;
  const fetchBuffer = async (u) => { asked.push(decodeURIComponent(u).split('/').pop()); return Buffer.from(/-ib=/.test(u) ? ib : /-vb0=/.test(u) ? vb : 'DDS 1234'); };
  const r = await gp.ensure({ gameId: 'ZZMI', want: { face: null, parts: [body] }, dir, fetchBuffer });
  assert.ok(r.complete && r.parts[0].normal.endsWith('-normal.dds') && r.parts[0].light.endsWith('-light.dds'));
  assert.equal(asked.length, 5);
  asked.length = 0;
  const only = { face: null, parts: [{ ...hair, textureOnly: true }] };
  const h = await gp.ensure({ gameId: 'ZZMI', want: only, dir, fetchBuffer });
  assert.deepEqual([asked, h.parts.length, h.textures.get(hair.ib).length], [['AnnHairADiffuse.dds'], 0, 1]);
  assert.equal(gp.sizeOf(only), 100);
});

test('清單第一次就抓不到：一分鐘內不重試；讀不懂的零件記下來，不會每次重新下載', async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mh-gp-bad-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  let [calls, at] = [0, 1e9];
  const ask = () => gp.loadIndex({ gameId: 'GIMI', dir, now: () => at, fetchJson: async () => { calls++; throw new Error('offline'); } });
  for (let i = 0; i < 4; i++) await assert.rejects(ask());
  assert.equal(calls, 1);
  at += 4 * 60 * 1000;
  await assert.rejects(ask());
  assert.equal(calls, 2);
  const part = { name: 'Body', ib: '00000001', vb: '00000002', vbPath: 'v.txt', vbSize: 9, items: [{ letter: 'A', ibPath: 'i.txt', ibSize: 9, diffuse: null }] };
  let got = 0;
  const run = () => gp.ensure({ gameId: 'ZZMI', want: { face: null, parts: [part] }, dir, fetchBuffer: async () => { got++; return Buffer.from('看不懂'); } });
  assert.equal((await run()).complete, true);
  await run();
  assert.equal(got, 1);
});

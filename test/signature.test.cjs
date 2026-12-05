const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const sig = require('../electron/signature.cjs');

test('絕區零：專屬音擎 id = 14 + 代理人 id 去掉最後一位', () => {
  assert.strictEqual(sig.zzzSignatureId(1191), '14119');
  assert.strictEqual(sig.zzzSignatureId('1021'), '14102'); // 常駐代理人貓又 → 鋼鐵肉墊
  assert.strictEqual(sig.isSignature('ZZMI', { id: 1191, rarity: 'S' }, { id: 14119, rarity: 'S' }), true);
  assert.strictEqual(sig.isSignature('ZZMI', { id: 1191, rarity: 'S' }, { id: 14104, rarity: 'S' }), false);
  assert.strictEqual(sig.isSignature('ZZMI', { id: 1011, rarity: 'A' }, { id: 14101, rarity: 'S' }), false); // A 級沒有專武
});

test('星鐵：有對照看對照，沒有時排除別人的常駐光錐；開拓者沒有專武', () => {
  const S = (id, wid) => sig.isSignature('SRMI', { id, rarity: 5 }, { id: wid, rarity: 5 }, { 1212: '23014' });
  assert.strictEqual(S(1212, 23014), true);
  assert.strictEqual(S(1212, 23009), false);
  assert.strictEqual(S(1107, 23002), true); // 克拉拉 + 無可取代的東西（內建常駐對照）
  assert.strictEqual(S(1102, 23002), false); // 別人穿克拉拉的常駐光錐
  assert.strictEqual(S(1102, 23001), true); // 沒有對照：限定光錐照舊算
  assert.strictEqual(S(8008, 23001), false);
  assert.strictEqual(sig.isSignature('SRMI', { id: 1001, rarity: 4 }, { id: 23001, rarity: 5 }), false);
});

test('原神：排除常駐 5★ 武器與旅行者；終末地看稀有度', () => {
  const G = (cid, wid, rarity = 5) => sig.isSignature('GIMI', { id: cid, rarity }, { id: wid, rarity: 5 });
  assert.strictEqual(G('10000052', '13509'), true);
  assert.strictEqual(G('10000052', '13505'), false); // 和璞鳶
  assert.strictEqual(G('10000007', '11509'), false); // 旅行者
  assert.strictEqual(G('10000031', '11509', 4), false);
  assert.strictEqual(sig.isSignature('EFMI', { rarity: 6 }, { rarity: 6 }), true);
  assert.strictEqual(sig.isSignature('EFMI', { rarity: 5 }, { rarity: 6 }), false);
  assert.strictEqual(sig.isSignature('EFMI', { rarity: 6 }, { rarity: 5 }), false);
});

test('星鐵專武對照：只查沒查過的，存回快取；連不上時回傳已知的', async () => {
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'sig-')), 'record-signatures.json');
  fs.writeFileSync(file, JSON.stringify({ SRMI: { 1205: '23009' } }));
  const urls = [];
  const fetchJson = async (url) => {
    urls.push(url);
    if (url.endsWith('manifest.json')) return { hsr: { latest: '4.7.55' } };
    if (url.includes('/1212.json')) return { lightcones: [23014, 23039] };
    throw new Error('404');
  };
  const map = await sig.hsrSignatures([1205, 1212, 1999, 1107, 8001], { file, fetchJson });
  assert.deepStrictEqual(map, { 1205: '23009', 1212: '23014' });
  assert.ok(urls.some((u) => u.includes('/hsr/4.7.55/zh/character/1212.json')));
  assert.ok(!urls.some((u) => /\/(1205|1107|8001)\.json/.test(u))); // 已知、內建常駐、開拓者都不查
  assert.deepStrictEqual(JSON.parse(fs.readFileSync(file, 'utf8')).SRMI, { 1205: '23009', 1212: '23014' });
  const offline = await sig.hsrSignatures([1212, 1999], { file, fetchJson: async () => { throw new Error('offline'); } });
  assert.deepStrictEqual(offline, { 1205: '23009', 1212: '23014' });
});

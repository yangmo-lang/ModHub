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

test('原神：只有對照表確定的才算專武', () => {
  const G = (cid, wid, rarity = 5) => sig.isSignature('GIMI', { id: cid, rarity }, { id: wid, rarity: 5 });
  assert.strictEqual(G('10000052', '13509'), true);
  assert.strictEqual(G('10000052', '13505'), false); // 和璞鳶
  assert.strictEqual(G('10000007', '11509'), false); // 旅行者
  assert.strictEqual(G('10000031', '11509', 4), false);
  assert.strictEqual(G('10000096', '13509'), false); // 阿蕾奇諾拿雷電將軍的薙草之稻光
  assert.strictEqual(G('10000096', '13512'), true); // 赤月之形
  assert.strictEqual(G('10000022', '15515'), true); // 溫迪有兩把
  assert.strictEqual(G('10009999', '13509'), false); // 還沒收錄的角色不標
  assert.strictEqual(sig.isSignature('GIMI', { id: '10000052', rarity: 5 }, { rarity: 5 }), false); // 沒有武器 id
});

test('終末地：依名稱對照，簡繁都通；常駐武器、別人的專武、未收錄的都不標', () => {
  const E = (name, weapon, cr = 6, wr = 6) => sig.isSignature('EFMI', { name, rarity: cr }, { name: weapon, rarity: wr });
  assert.strictEqual(E('小刻', '甜美交易'), true);
  assert.strictEqual(E('洛西', '狼之緋'), true);
  assert.strictEqual(E('洛茜', '狼之绯'), true); // 國服
  assert.strictEqual(E('訣', '四二式·肅陣'), true);
  assert.strictEqual(E('別禮', '昔日精品'), false); // 常駐武器
  assert.strictEqual(E('別禮', '赫拉芬格'), true);
  assert.strictEqual(E('小刻', '曜夜的首演'), false);
  assert.strictEqual(E('新幹員', '新武器'), false);
  assert.strictEqual(E('', ''), false);
  assert.strictEqual(E('小刻', '甜美交易', 5), false);
  assert.strictEqual(E('小刻', '甜美交易', 6, 5), false);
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

// 展示櫃連到戰績（套裝、hasRelics）和配裝圖；資料全是編的
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const saved = [];
const electronPath = require.resolve('electron');
require.cache[electronPath] = {
  id: electronPath, filename: electronPath, loaded: true,
  exports: { BrowserWindow: { fromWebContents: () => null }, nativeImage: {}, dialog: { showSaveDialog: async (_w, o) => { saved.push(o); return { canceled: true }; } } },
};

const banner = require('../electron/records-banner.cjs');
const recordsMain = require('../electron/records-main.cjs');
const { createPng } = require('../electron/png-stream.cjs');

const piece = (i, extra = {}) => ({ slot: `位${i}`, icon: 'https://x/r.png', level: 15, setName: '套<甲>', main: { label: '生命值', value: '705' }, subs: [{ label: '暴擊<率>', value: '7.0%', rolls: 3 }, { label: '速度', value: '2', rolls: 1 }], ...extra });
const chr = (id, extra = {}) => ({ id, name: `角${id}`, level: 80, rarity: 5, badge: '6+5', icon: 'https://x/i.png', image: 'https://x/a.png', weapon: { name: '武', level: 80, rarity: 5 }, sets: [{ name: '套', icon: '', n: 4 }], relics: [1, 2, 3, 4, 5].map((i) => piece(i)), ...extra });

test('配裝圖：詞條次數、等級、名字與 UID 開關、跳脫、幾件幾格', () => {
  const html = banner.buildHtml('SRMI', chr('1'), { name: '<玩家>', uid: '100000001' });
  assert.match(html, /<p>&lt;玩家&gt; · UID 100000001<\/p>/);
  assert.ok(html.includes('<b class="hn">角1</b>') && !html.includes('<h1>'), '沒有自訂標題就不重複寫名字');
  assert.ok(html.includes('<span>暴擊&lt;率&gt;</span><small><u></u><u></u></small><b>7.0%</b>'), '強化幾次就幾個點');
  assert.ok(html.includes('<span>速度</span><small></small><b>2</b>'), '沒強化過的沒有點');
  assert.ok(html.includes('<em>+15</em>') && html.includes('class="rl five"') && html.includes('class="ht sig max ultra"'));
  assert.strictEqual(html.match(/<div class="r">/g).length, 5);
  const off = banner.buildHtml('EFMI', chr('1', { relics: [1, 2, 3, 4].map((i) => piece(i, { level: null })) }), { name: '玩家', uid: '100000001', showName: false, showUid: false });
  assert.ok(!off.includes('100000001') && !off.includes('<p>') && !off.includes('<em>+'));
  assert.ok(off.includes('class="rl four"'));
  assert.ok(banner.buildHtml('GIMI', chr('1', { relics: [], sets: [], weapon: null })).includes('沒有裝備資料'));
});

test('戰績補上自己展示櫃的套裝和 hasRelics；終末地比名字', () => {
  const data = { characters: [{ id: '1', name: 'a' }, { id: '2', name: 'b', sets: [] }, { id: '3', name: 'c' }] };
  const stored = { characters: [chr('1'), chr('2'), { ...chr('3'), relics: [], sets: [] }] };
  const [a, b, c] = recordsMain.linkShowcase('SRMI', data, stored).characters;
  assert.deepStrictEqual([a.sets[0].n, a.hasRelics, b.sets, b.hasRelics, c.hasRelics], [4, true, [], true, undefined]);
  assert.ok(!('sets' in data.characters[0]), '原本的資料不改');
  const ef = recordsMain.linkShowcase('EFMI', { characters: [{ id: 'sk', name: '莊方宜' }] }, { characters: [chr('1', { name: 'Zhuang', names: ['庄方宜', 'Zhuang'] })] });
  assert.strictEqual(ef.characters[0].hasRelics, true);
  assert.strictEqual(recordsMain.linkShowcase('SRMI', data, null), data);
});

test('ownUid 讀戰績裡的 UID', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'own-'));
  assert.strictEqual(recordsMain.ownUid(dir, 'SRMI'), '');
  fs.writeFileSync(path.join(dir, 'records.json'), JSON.stringify({ SRMI: { role: { uid: 100000001 } } }));
  assert.strictEqual(recordsMain.ownUid(dir, 'SRMI'), '100000001');
});

test('IPC：records:get 不寫回檔案；配裝圖用展示櫃資料、檔名與標題', async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'build-'));
  const file = path.join(dir, 'records.json');
  const records = JSON.stringify({ EFMI: { gameId: 'EFMI', role: { uid: '100000001' }, characters: [{ id: 'sk1', name: '甲', image: 'https://x/own.png' }] } });
  fs.writeFileSync(file, records);
  const shown = chr('9', { name: '甲', names: ['甲'], image: '' });
  const asked = [];
  const handlers = {};
  recordsMain.register({ handle: (ch, fn) => { handlers[ch] = fn; } }, { userData: () => dir, emit: () => {}, getShowcase: (g, uid) => { asked.push(uid); return uid === '999999999' ? null : { uid, name: '別人', characters: [shown] }; } });
  assert.strictEqual(handlers['records:get']({}, 'EFMI').characters[0].hasRelics, true);
  assert.strictEqual(fs.readFileSync(file, 'utf8'), records);
  const png = createPng(2);
  await png.add(Buffer.alloc(16), 2);
  const out = await png.end();
  let html = '';
  t.mock.method(banner, 'renderBanner', async (h) => { html = h; return { png: out, missing: 0 }; });
  const render = (uid, id, opts) => handlers['records:renderBanner']({}, 'EFMI', null, { build: { uid, id }, ...opts });
  const r = await render('200000002', '9', { showUid: false });
  assert.deepStrictEqual([r.count, r.teams], [1, undefined]);
  assert.ok(html.includes('https://x/own.png') && html.includes('<p>別人</p>'));
  assert.strictEqual(asked.at(-1), '200000002');
  await handlers['records:saveBanner']({});
  assert.strictEqual(saved.at(-1).title, '儲存配裝圖');
  assert.match(saved.at(-1).defaultPath, /^甲-配裝-\d{8}\.png$/);
  await render('100000001', 'sk1'); // 戰績的 id 也認得
  await assert.rejects(render('100000001', 'x'), /找不到這位角色的資料/);
  await assert.rejects(render('999999999', '9'), /找不到這位角色的資料/);
});

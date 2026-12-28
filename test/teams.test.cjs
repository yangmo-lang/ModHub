// 配隊展示：各遊戲的生效套裝、星鐵套裝名稱快取、配隊圖 HTML 與 IPC
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

// records-main 在處理器裡才 require('electron')：先放假的進快取
const saved = [];
const electronPath = require.resolve('electron');
require.cache[electronPath] = {
  id: electronPath, filename: electronPath, loaded: true,
  exports: { BrowserWindow: { fromWebContents: () => null }, nativeImage: {}, dialog: { showSaveDialog: async (_w, o) => { saved.push(o); return { canceled: true }; } } },
};

const rec = require('../electron/records.cjs');
const banner = require('../electron/records-banner.cjs');
const recordsMain = require('../electron/records-main.cjs');
const { relicSets, relicSetId } = require('../electron/relic-sets.cjs');
const { activeSets } = require('../electron/records/shared.cjs');
const { createPng } = require('../electron/png-stream.cjs');

const pieces = (key, n) => Array.from({ length: n }, (_, i) => ({ key, name: `套${key}`, icon: `https://x/${key}-${i}.png` }));
const tempFile = () => path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'relic-')), 'relic-sets.json');

test('生效套裝：件數門檻、多的在前；讀不到裝備和沒有生效套裝分開', () => {
  assert.strictEqual(activeSets(undefined, [4, 2]), undefined);
  assert.deepStrictEqual(activeSets([], [4, 2]), []);
  const got = activeSets([...pieces(1, 2), ...pieces(2, 4), ...pieces(3, 1), { name: '沒有套裝' }], [4, 2]);
  assert.deepStrictEqual(got.map((s) => [s.name, s.n]), [['套2', 4], ['套1', 2]]);
  assert.strictEqual(got[0].icon, 'https://x/2-0.png');
  assert.deepStrictEqual(activeSets(pieces(1, 3), [4, 2]).map((s) => s.n), [2]);
  assert.deepStrictEqual(activeSets(pieces(1, 6), [4, 2]).map((s) => s.n), [4]);
  assert.deepStrictEqual(activeSets(pieces(1, 2), [3]), []);
  assert.deepStrictEqual(activeSets(pieces(1, 4), [3]).map((s) => s.n), [3]);
});

test('絕區零：驅動盤套裝', () => {
  const disc = (id, name) => ({ icon: `https://x/${id}.png`, equip_suit: { suit_id: id, name } });
  const basic = { avatar_list: [{ id: 1 }, { id: 2 }, { id: 3 }] };
  const infos = new Map([['1', { equip: [...Array(4).fill(disc(31000, '啄木鳥電音')), ...Array(2).fill(disc(31200, '河豚電音'))] }], ['2', { equip: [] }]]);
  const by = new Map(rec.normalizeZzz({ role: {}, basic, infos }).characters.map((c) => [c.id, c]));
  assert.deepStrictEqual(by.get('1').sets, [{ name: '啄木鳥電音', icon: 'https://x/31000.png', n: 4 }, { name: '河豚電音', icon: 'https://x/31200.png', n: 2 }]);
  assert.deepStrictEqual(by.get('2').sets, []);
  assert.ok(!('sets' in by.get('3')));
});

test('終末地：裝備套裝三件才算；四個欄位都沒有 = 讀不到', () => {
  const eq = (id) => ({ equipData: { iconUrl: `https://x/${id}.png`, suit: { id, name: `套${id}` } } });
  const chars = [
    { charData: { id: 'a' }, bodyEquip: eq('s1'), armEquip: eq('s1'), firstAccessory: eq('s1'), secondAccessory: null },
    { charData: { id: 'b' }, bodyEquip: eq('s1'), armEquip: eq('s1'), firstAccessory: null, secondAccessory: null },
    { charData: { id: 'c' }, bodyEquip: null, armEquip: null, firstAccessory: null, secondAccessory: null },
    { charData: { id: 'd' } },
  ];
  const by = new Map(rec.normalizeEndfield({ role: {}, detail: { chars } }).characters.map((c) => [c.id, c]));
  assert.deepStrictEqual(by.get('a').sets, [{ name: '套s1', icon: 'https://x/s1.png', n: 3 }]);
  assert.deepStrictEqual(by.get('b').sets, []);
  assert.deepStrictEqual(by.get('c').sets, []);
  assert.ok(!('sets' in by.get('d')));
});

test('星鐵：單件 id 推套裝編號', () => {
  assert.deepStrictEqual([61011, 63015, 55001, 55002, 55003, 55004, 55005, 55006].map(relicSetId), ['101', '301', '101', '101', '102', '103', '103', '105']);
  assert.strictEqual(relicSetId(123), '');
  assert.strictEqual(relicSetId(undefined), '');
});

test('星鐵：查詢時換上套裝名稱（繁體），查不到的那套不列；名稱整個拿不到就不給 sets', async () => {
  const piece = (id) => ({ id });
  const avatars = { avatar_list: [
    { id: 1, relics: [61011, 61012, 61013, 61014].map(piece), ornaments: [63015, 63016].map(piece) },
    { id: 2, relics: [69991, 69992].map(piece), ornaments: [] },
    { id: 3 },
  ] };
  const fetchJson = async (url) => ({ retcode: 0, data: url.includes('avatar/info') ? avatars : {} });
  const table = { 101: { zh: '云无留迹的过客', en: 'Passerby', icon: 'https://x/101.webp' }, 301: { zh: '太空封印站', en: 'Space Sealing Station', icon: '' } };
  const run = async (relicSets) => new Map((await rec.fetchHsr({ role: { uid: '8', region: 'r' }, fetchJson, relicSets })).characters.map((c) => [c.id, c]));
  let asked;
  const by = await run(async (ids) => { asked = ids; return table; });
  assert.deepStrictEqual(asked, ['101', '301', '999']);
  assert.deepStrictEqual(by.get('1').sets, [{ name: '雲無留跡的過客', icon: 'https://x/101.webp', n: 4 }, { name: '太空封印站', icon: '', n: 2 }]);
  assert.deepStrictEqual(by.get('2').sets, []);
  assert.ok(!('sets' in by.get('3')));
  for (const broken of [async () => null, async () => { throw new Error('x'); }, undefined]) assert.ok(!('sets' in (await run(broken)).get('1')));
});

test('星鐵套裝快取：缺編號才重抓一次，連不上用舊的，什麼都沒有回 null', async () => {
  const file = tempFile();
  const urls = [];
  const online = async (url) => {
    urls.push(url);
    return url.endsWith('manifest.json') ? { hsr: { latest: '4.0' } } : { 101: { zh: '过客', en: 'Passerby', icon: 'SpriteOutput/ItemIcon/71000.png' } };
  };
  const got = await relicSets(['101', '999'], { file, fetchJson: online });
  assert.deepStrictEqual(got['101'], { zh: '过客', en: 'Passerby', icon: 'https://static.nanoka.cc/assets/hsr/itemfigures/71000.webp' });
  assert.deepStrictEqual(urls, ['https://static.nanoka.cc/manifest.json', 'https://static.nanoka.cc/hsr/4.0/relicset.json']);
  await relicSets(['101'], { file, fetchJson: online });
  assert.strictEqual(urls.length, 2, '快取裡有就不連線');
  const offline = async () => { throw new Error('offline'); };
  assert.ok((await relicSets(['101', '999'], { file, fetchJson: offline }))['101']);
  assert.strictEqual(await relicSets(['101'], { file: tempFile(), fetchJson: offline }), null);
  assert.deepStrictEqual(await relicSets([], { file: tempFile(), fetchJson: offline }), {});
});

test('套裝這次沒讀到：同一個帳號沿用上次的，換帳號不行，讀到空的不蓋', () => {
  const { keepSets } = require('../electron/records-main.cjs');
  const old = { role: { uid: '1' }, characters: [{ id: 'a', sets: [{ name: '甲', n: 4 }] }, { id: 'b', sets: [{ name: '乙', n: 2 }] }] };
  const next = { role: { uid: '1' }, characters: [{ id: 'a' }, { id: 'b', sets: [] }, { id: 'c' }] };
  keepSets(old, next);
  assert.deepStrictEqual(next.characters.map((c) => c.sets), [[{ name: '甲', n: 4 }], [], undefined]);
  const other = { role: { uid: '2' }, characters: [{ id: 'a' }] };
  keepSets(old, other);
  assert.ok(!other.characters[0].sets);
  keepSets(null, other);
});

test('原神：聖遺物另外查一次全部角色；失敗時照樣有角色、只是沒有 sets', async () => {
  const relic = (id) => ({ icon: `https://x/r${id}.png`, set: { id, name: `套${id}` } });
  const run = async (detail) => {
    let body;
    const fetchJson = async (url, init) => {
      const p = new URL(url).pathname.split('/genshin/api/')[1];
      if (p === 'character/list') return { retcode: 0, data: { list: [{ id: 10, name: 'a' }, { id: 11, name: 'b' }, { id: 12, name: 'c' }] } };
      if (p === 'character/detail') { body = JSON.parse(init.body); return detail; }
      return { retcode: 0, data: {} };
    };
    const r = await rec.fetchGi({ role: { uid: '8', region: 'os_asia' }, fetchJson });
    return { r, body, by: new Map(r.characters.map((c) => [c.id, c])) };
  };
  const ok = await run({ retcode: 0, data: { list: [{ base: { id: 10 }, relics: [relic(1), relic(1), relic(1), relic(1), relic(2)] }, { id: 11, relics: [] }] } });
  assert.deepStrictEqual(ok.body, { role_id: '8', server: 'os_asia', character_ids: [10, 11, 12] });
  assert.deepStrictEqual(ok.by.get('10').sets, [{ name: '套1', icon: 'https://x/r1.png', n: 4 }]);
  assert.deepStrictEqual(ok.by.get('11').sets, []);
  assert.ok(!('sets' in ok.by.get('12')));
  const bad = await run({ retcode: 7, message: 'x' });
  assert.strictEqual(bad.r.characters.length, 3);
  assert.ok(bad.r.characters.every((c) => !('sets' in c)));
  assert.deepStrictEqual(bad.r.warnings, [], '不能讓沒在用配隊的人每次查詢都看到錯誤');
  assert.match(bad.r.setsError, /聖遺物/);
  const odd = await run({ retcode: 0, data: { list: [null, { base: { id: 10 }, relics: [null, relic(1), relic(1)] }] } });
  assert.strictEqual(odd.by.get('10').sets[0].n, 2);
});

const chr = (id, extra = {}) => ({ id: String(id), name: `角${id}`, level: 80, rarity: 5, badge: '0', icon: `https://x/${id}.png`, weapon: { name: `武${id}`, level: 80, rarity: 5 }, sets: [{ name: '套<甲>', icon: 'https://x/s.png', n: 4 }], ...extra });
const names = (html) => [...html.matchAll(/<b class="n">(.*?)<\/b>/g)].map((m) => m[1]);

test('配隊圖：隊名跳脫、照給的順序、沒有封面和抽卡資源、邦布只在絕區零', () => {
  const teams = [{ name: '<隊 & 一>', members: [chr(2), chr(1, { weapon: null, sets: [] })], buddy: { name: '招財布', icon: 'https://x/b.png' } }, { name: '二', members: [chr(3)], buddy: null }];
  const data = { gameId: 'ZZMI', role: { uid: '8', name: '名' }, characters: [] };
  const html = banner.bannerHtml(data, [], { teams, showName: false, res: [{ label: '票', value: 3 }], hero: { ZZMI: '1' } });
  assert.match(html, /<h1>配隊<\/h1>/);
  assert.match(html, /<h2>&lt;隊 &amp; 一&gt;<\/h2>/);
  assert.deepStrictEqual(names(html), ['角2', '角1', '角3']);
  assert.ok(!html.includes('class="cover"') && !html.includes('class="rs"'));
  assert.match(html, /<div class="c bd"[\s\S]*?https:\/\/x\/b\.png[\s\S]*?招財布/);
  assert.ok(html.includes('套&lt;甲&gt;') && html.includes('<span>×4</span>'));
  assert.ok(html.includes('<div class="w"></div>'), '沒裝武器的也佔住那一格');
  const heights = new Set([...html.matchAll(/class="c[^"]*" style="width:[\d.]+px;height:(\d+)px/g)].map((m) => m[1]));
  assert.strictEqual(heights.size, 1, '全部卡片同高');
  assert.ok(!banner.bannerHtml({ ...data, gameId: 'SRMI' }, [], { teams }).includes('class="c bd"'));
  assert.match(banner.bannerHtml(data, [], { teams }), /<h1>名<\/h1>/);
});

test('配隊圖：一隊用隊名當大標題，多隊用自訂標題，玩家名字移到下面一行', () => {
  const t = (name) => ({ name, members: [chr(1)], buddy: null });
  const data = { gameId: 'SRMI', role: { uid: '8', name: '玩家' } };
  const solo = banner.bannerHtml(data, [], { teams: [t('我的<隊>')] });
  assert.match(solo, /<h1>我的&lt;隊&gt;<\/h1>\s*<p>玩家 · UID 8<\/p>/);
  assert.ok(!solo.includes('<h2>'), '隊名不重複寫');
  const left = banner.bannerHtml(data, [], { teams: [t('剩一隊')], title: '自訂' });
  assert.ok(left.includes('<h1>自訂</h1>') && left.includes('<h2>剩一隊</h2>'), '其他隊沒有這個帳號的角色時，自訂標題還是要在');
  const many = banner.bannerHtml(data, [], { teams: [t('一'), t('二')], title: '深淵 & 我' });
  assert.match(many, /<h1>深淵 &amp; 我<\/h1>\s*<p>玩家 · UID 8<\/p>/);
  assert.ok(many.includes('<h2>一</h2>') && many.includes('<h2>二</h2>'));
  assert.match(banner.bannerHtml(data, [], { teams: [t('一'), t('二')] }), /<h1>玩家<\/h1>\s*<p>UID 8<\/p>/);
  assert.match(banner.bannerHtml(data, [], { teams: [t('一')], showName: false, showUid: false }), /<h1>一<\/h1>\s*\n/);
});

test('配隊圖：人少時只有絕區零的卡片變寬（最多 1.35 倍）；五隊起一排兩隊', () => {
  const widths = (html) => [...html.matchAll(/class="c[^"]*" style="width:([\d.]+)px/g)].map((m) => Number(m[1]));
  const team = (n) => ({ name: 't', members: Array.from({ length: n }, (_, i) => chr(i)), buddy: null });
  const data = { gameId: 'SRMI', role: {} };
  const one = widths(banner.bannerHtml(data, [], { teams: [team(4), team(1)] }));
  assert.strictEqual(one[0], 367.5);
  assert.strictEqual(one[4], 367.5, '全身立繪變寬會切到臉');
  assert.ok(Math.abs(widths(banner.bannerHtml({ ...data, gameId: 'ZZMI' }, [], { teams: [team(1)] }))[0] - 367.5 * 1.35) < 0.01);
  assert.ok(!banner.bannerHtml(data, [], { teams: Array(4).fill(team(4)) }).includes('class="tm duo"'));
  const duo = banner.bannerHtml(data, [], { teams: Array(5).fill(team(4)) });
  assert.ok(duo.includes('class="tm duo"'));
  assert.ok(widths(duo)[0] < 200);
});

test('配隊整理：略過不認得的 id、丟掉空隊、隊數與人數上限、名稱裁 20 字、邦布圖只收 https', () => {
  const list = [chr(1), chr(2), chr(3), chr(4), chr(5)];
  const got = recordsMain.resolveTeams(list, [
    { name: '🎮'.repeat(30), members: [5, 'x', '1', 2, 3, 4], buddy: { name: '布', icon: 'file:///c' } },
    { name: '空', members: ['x'] },
    null,
    ...Array(25).fill({ name: 'n', members: ['1'], buddy: { icon: 'https://x/b.png' } }),
  ]);
  assert.strictEqual(got.length, 20);
  assert.strictEqual(got[0].name, '🎮'.repeat(20));
  assert.deepStrictEqual(got[0].members.map((c) => c.id), ['5', '1', '2', '3']);
  assert.deepStrictEqual(got[0].buddy, { name: '布', icon: '' });
  assert.deepStrictEqual(got[1].buddy, { name: '', icon: 'https://x/b.png' });
});

test('配隊圖 IPC：算角色數、檔名與儲存標題；沒有任何角色就丟錯', async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'teams-'));
  fs.writeFileSync(path.join(dir, 'records.json'), JSON.stringify({ EFMI: { gameId: 'EFMI', role: { name: 'A/B' }, characters: [chr(1), chr(2)] } }));
  const handlers = {};
  recordsMain.register({ handle: (ch, fn) => { handlers[ch] = fn; } }, { userData: () => dir, emit: () => {} });
  const png = createPng(2);
  await png.add(Buffer.alloc(16), 2);
  const out = await png.end();
  let html = '';
  t.mock.method(banner, 'renderBanner', async (h) => { html = h; return { png: out, missing: 0 }; });
  const render = (opts) => handlers['records:renderBanner']({}, 'EFMI', null, opts);
  const r = await render({ showName: true, teams: [{ name: 'x', members: ['2', '1'] }, { name: 'y', members: ['1', '9'] }] });
  assert.strictEqual(r.count, 2);
  assert.deepStrictEqual(names(html), ['角2', '角1', '角1']);
  await handlers['records:saveBanner']({});
  assert.strictEqual(saved.at(-1).title, '儲存配隊圖');
  assert.match(saved.at(-1).defaultPath, /^A_B-配隊-\d{8}\.png$/);
  await assert.rejects(render({ teams: [{ name: 'x', members: ['9'] }] }), /這些配隊裡沒有這個帳號的角色/);
  await render({ showName: false, teams: [] });
  await handlers['records:saveBanner']({});
  assert.strictEqual(saved.at(-1).title, '儲存角色圖');
  assert.match(saved.at(-1).defaultPath, /^EFMI-\d{8}\.png$/);
});

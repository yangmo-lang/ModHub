const test = require('node:test');
const assert = require('node:assert');
const { cleanText, versionNewer, sklandCodex } = require('../electron/codex.cjs');

test('文字清理', () => {
  assert.equal(cleanText('{RUBY_B#みつき}三月{RUBY_E#}なのか'), '三月なのか');
  assert.equal(cleanText('a\\nb <color=#fff>c</color>'), 'a\nb c');
  assert.equal(cleanText('<te href=850124>bodyguard</te> of'), 'bodyguard of');
});

test('版本比較', () => {
  assert.ok(versionNewer('4.7.53', '4.7'));
  assert.ok(versionNewer('3.4.12+20855865', '3.3'));
  assert.ok(!versionNewer('3.8', '3.8'));
  assert.ok(!versionNewer('3.3', '3.4.1+1'));
});

test('森空島資料整理：前瞻、卡池、活動、情報', () => {
  const DETAIL = (m, s, id) => `https://wiki.skland.com/endfield/detail?mainTypeId=${m}&subTypeId=${s}&gameEntryId=${id}`;
  const w = {
    catalogs: [
      { mainId: '1', main: '终末地百科', subId: '1', sub: '干员', items: [
        { id: '2923', name: '米米诺', tagIds: ['10005'], cover: 'a.png', dotType: 'label_type_preview', caption: '火力支援' },
        { id: '2922', name: '小刻', tagIds: ['10006', '10104'], cover: 'b.png', dotType: 'label_type_up', caption: '' },
      ] },
      { mainId: '1', main: '终末地百科', subId: '2', sub: '武器', items: [{ id: '2924', name: '恣游', tagIds: [], cover: 'w.png', dotType: 'label_type_up' }] },
      { mainId: '9', main: '情报档案库', subId: '30', sub: '情报资讯', items: [{ id: '5', name: '版本前瞻', cover: 'n.png', publishedAt: 1795000000000 }] },
    ],
    tagTrees: { '1:1': [
      { name: '星级', children: [{ id: '10005', name: '5星' }, { id: '10006', name: '6星' }] },
      { name: '属性', children: [{ id: '10104', name: '自然' }] },
    ] },
    charPools: [{ name: '锻砧、行囊与蜜糖', poolStartAtTs: '1795536000', poolEndAtTs: '1797998399', chars: [{ pcLink: DETAIL(1, 1, 2922), pic: 'p.png', rarity: 'rarity_6', dotType: 'label_type_up' }] }],
    weaponPools: [],
    activities: [{ name: '蜜饼是我的祈愿', description: '叙事活动', activityStartAtTs: '1795579200', activityEndAtTs: '1799272800', pcLink: 'https://www.skland.com/article?id=1' }],
  };
  const c = sklandCodex(w, DETAIL);
  assert.deepEqual(c.sections.map((s) => s.label), ['幹員', '武器']);
  const mi = c.sections[0].items.find((i) => i.id === '2923');
  assert.equal(mi.name, '米米諾');
  assert.equal(mi.preview, true);
  assert.equal(mi.rarity, 5);
  assert.equal(c.sections[0].items.find((i) => i.id === '2922').element, '自然');
  assert.deepEqual(c.preview.groups.map((g) => g.label), ['前瞻幹員']);
  assert.equal(c.preview.pools[0].items[0].name, '小刻');
  assert.equal(c.preview.pools[0].name, '鍛砧、行囊與蜜糖');
  assert.equal(c.preview.activities[0].type, '敘事活動');
  assert.equal(c.preview.news[0].name, '版本前瞻');
});

test('有 SKPORT wiki：內容用它的，編號沿用森空島的；森空島讀不到就從上次的圖鑑找編號', () => {
  const DETAIL = (m, s, id, sp) => `https://wiki.${sp ? 'skport' : 'skland'}.com/endfield/detail?mainTypeId=${m}&subTypeId=${s}&gameEntryId=${id}`;
  const cn = {
    catalogs: [
      { mainId: '1', subId: '1', sub: '干员', items: [{ id: '615', name: '洛茜', tagIds: ['1', '7'], cover: 'cn.png' }, { id: '2922', name: '小刻', tagIds: [], cover: 'b.png' }, { id: '3100', name: '国服先有', tagIds: [], cover: 'q.png' }] },
      { mainId: '1', subId: '9', sub: '装扮', items: [{ id: '70', name: '头像', tagIds: [], cover: 'o.png' }] },
    ],
    tagTrees: { '1:1': [{ name: '主能力', children: [{ id: '7', name: '敏捷' }] }] },
    charPools: [{ name: '国服卡池', chars: [{ pcLink: DETAIL(1, 1, 615), pic: 'x' }] }], weaponPools: [], activities: [{ name: '国服活动' }],
  };
  const skport = {
    catalogs: [{ mainId: '1', subId: '1', sub: '幹員', items: [{ id: '2081', name: '南契', tagIds: ['1', '2', '3', '4'], cover: 'n.png', dotType: 'label_type_preview', caption: '「別跟丟囉！」' }, { id: '615', name: '小刻', tagIds: ['4', '3'], cover: 's.png' }, { id: '20', name: '洛西', tagIds: ['1'], cover: 'r.png' }] }],
    tagTrees: { '1:1': [{ name: '星級', children: [{ id: '1', name: '6星' }] }, { name: '屬性', children: [{ id: '2', name: '電磁' }] }, { name: '武器類型', children: [{ id: '4', name: '手銃' }] }, { name: '幹員職業', children: [{ id: '3', name: '先鋒' }] }] },
    charPools: [{ name: '緋紅瑰寶', chars: [{ pcLink: DETAIL(1, 1, 615, true), pic: 'p.png', dotType: 'label_type_up' }] }], weaponPools: [], activities: [],
  };
  const c = sklandCodex({ ...cn, skport }, DETAIL);
  const ops = [...c.sections[0].items];
  assert.deepEqual(ops.map((i) => [i.id, i.name, i.zh]), [['3100', '國服先有', '国服先有'], ['sp-2081', '南契', '南契'], ['2922', '小刻', '小刻'], ['615', '洛西', '洛茜']]);
  assert.match(ops.shift().url, /wiki\.skland\.com/);
  assert.deepEqual([ops[0].rarity, ops[0].element, ops[0].role, ops[0].extraTags, ops[0].preview, ops[0].desc], [6, '電磁', '先鋒', ['手銃'], true, '「別跟丟囉！」']);
  assert.match(ops[0].url, /wiki\.skport\.com.*gameEntryId=2081/);
  assert.deepEqual(ops[1].extraTags, ['手銃']); // 標籤順序不同也分得出職業和武器類型
  assert.deepEqual(ops[2].extraTags, ['敏捷']); // 主能力從森空島補
  assert.equal(c.sections[1].kind, 'outfit');
  // 兩站都有 615 但不是同一個人：卡池用自己那一站的編號
  assert.deepEqual([c.preview.pools.length, c.preview.pools[0].items[0].id, c.preview.pools[0].items[0].name], [1, '2922', '小刻']);
  assert.equal(c.preview.pools[0].items[0].up, true);
  assert.deepEqual(c.preview.activities.map((a) => a.name), ['國服活動']); // SKPORT 的活動清單是空的
  assert.equal(c.source, 'wiki.skport.com');

  const again = sklandCodex({ catalogs: [], tagTrees: {}, charPools: null, weaponPools: null, activities: null, missing: 'x', skport }, DETAIL, c);
  assert.deepEqual(again.sections[0].items.map((i) => i.id), ['3100', 'sp-2081', '2922', '615']);
  assert.deepEqual(again.sections[0].items.at(-1).extraTags, ['敏捷']);
  assert.deepEqual(again.sections[1], c.sections[1]);
});

test('少讀到一站：早一點再試；SKPORT 沒讀到時沿用上次的名稱、英文名與卡池', async () => {
  const { getCodex } = require('../electron/codex.cjs');
  const dir = require('node:fs').mkdtempSync(require('node:path').join(require('node:os').tmpdir(), 'modhub-codex-'));
  const DETAIL = (m, s, id) => `https://x/?gameEntryId=${id}`;
  const now = Math.floor(Date.now() / 1000);
  const time = { poolStartAtTs: String(now - 86400), poolEndAtTs: String(now + 86400) };
  const site = (sub, name, pool) => ({ catalogs: [{ mainId: '1', subId: '1', sub, items: [{ id: '615', name, tagIds: [], cover: '' }] }], tagTrees: {}, charPools: [{ name: pool, ...time, chars: [{ pcLink: DETAIL(1, 1, 615), pic: 'x' }] }], weaponPools: [], activities: [] });
  const cn = site('干员', '洛茜', '国服');
  let wiki = { ...cn, skport: { ...site('幹員', '洛西', '國際服'), names: { 'en-US': { '1:615': 'Rossi' } } } };
  const get = () => getCodex(dir, 'EFMI', { loadWiki: async () => wiki, DETAIL, force: true });
  const full = await get();
  assert.equal(full.retryAt, undefined);
  wiki = { ...cn, skport: null };
  for (let i = 0; i < 2; i++) { // 連續兩次沒讀到也一樣
    const part = await get();
    assert.ok(part.retryAt > Date.now());
    assert.deepEqual([part.sections[0].items[0].name, part.sections[0].items[0].en, part.preview.pools.map((p) => p.name)], ['洛西', 'Rossi', ['國際服']]);
  }
});

test('舊版存的終末地圖鑑（沒有 SKPORT 內容）：還沒過期也先給舊的、背景重抓', async () => {
  const fs = require('node:fs');
  const path = require('node:path');
  const { getCodex } = require('../electron/codex.cjs');
  const dir = fs.mkdtempSync(path.join(require('node:os').tmpdir(), 'modhub-codex-'));
  fs.mkdirSync(path.join(dir, 'codex'));
  const save = (o) => fs.writeFileSync(path.join(dir, 'codex', 'EFMI.json'), JSON.stringify({ fetchedAt: Date.now() - 1000, sections: [], preview: {}, ...o }));
  const never = async () => { throw new Error('不該抓'); };
  save({ intl: false });
  assert.equal((await getCodex(dir, 'EFMI', { loadWiki: never })).revalidating, undefined);
  save({});
  assert.equal((await getCodex(dir, 'EFMI', { loadWiki: never })).revalidating, true);
});

test('武器類型：兩站的分組名稱不同，都要能篩選', () => {
  const w = (group) => ({ catalogs: [{ mainId: '1', subId: '2', sub: '武器', items: [{ id: '1', name: '劍', tagIds: ['9'], cover: '' }] }], tagTrees: { '1:2': [{ name: group, children: [{ id: '9', name: '單手劍' }] }] } });
  for (const g of ['武器', '类型', '類型']) assert.equal(sklandCodex(w(g), () => '').sections[0].items[0].role, '單手劍', g);
});

test('抓不到最新資料時先給上次的圖鑑，沒有快取才丟錯', async () => {
  const fs = require('node:fs');
  const os = require('node:os');
  const path = require('node:path');
  const { getCodex } = require('../electron/codex.cjs');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'modhub-codex-'));
  const loadWiki = async () => { throw new Error('fetch failed'); };
  try {
    await assert.rejects(getCodex(dir, 'EFMI', { loadWiki }), /fetch failed/);
    fs.mkdirSync(path.join(dir, 'codex'));
    fs.writeFileSync(path.join(dir, 'codex', 'EFMI.json'), JSON.stringify({ fetchedAt: 1, sections: [] }));
    for (const force of [false, true]) {
      const d = await getCodex(dir, 'EFMI', { loadWiki, force });
      assert.equal(d.stale, true);
      assert.equal(d.error, 'fetch failed');
    }
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('快取剛過期時先給舊的並在背景更新，force 接上同一次更新', async () => {
  const fs = require('node:fs');
  const os = require('node:os');
  const path = require('node:path');
  const { getCodex } = require('../electron/codex.cjs');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'modhub-codex-'));
  let calls = 0;
  let release;
  const loadWiki = () => { calls++; return new Promise((r) => { release = () => r({ catalogs: [{ mainId: 1, subId: 1, sub: '干员', items: [{ id: 1, name: '甲' }] }], tagTrees: {}, charPools: [], activities: [] }); }); };
  try {
    fs.mkdirSync(path.join(dir, 'codex'));
    fs.writeFileSync(path.join(dir, 'codex', 'EFMI.json'), JSON.stringify({ fetchedAt: Date.now() - 7 * 3600 * 1000, sections: [] }));
    const DETAIL = () => '';
    const first = await getCodex(dir, 'EFMI', { loadWiki, DETAIL });
    assert.equal(first.revalidating, true);
    const second = getCodex(dir, 'EFMI', { loadWiki, force: true });
    release();
    const fresh = await second;
    assert.equal(calls, 1);
    assert.ok(!fresh.revalidating && !fresh.stale);
    assert.equal((await getCodex(dir, 'EFMI', { loadWiki })).fetchedAt, fresh.fetchedAt);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('圖鑑：斷線時的錯誤用中文說明', async (t) => {
  const { nanokaDetail } = require('../electron/codex.cjs');
  const realFetch = global.fetch;
  t.after(() => { global.fetch = realFetch; });
  global.fetch = async () => { throw new TypeError('fetch failed'); };
  await assert.rejects(nanokaDetail('SRMI', 'character', '1310', '9.9'), /連不上伺服器/);
});

/** 假的 nanoka：chars 是角色清單（{ id: 資料 }） */
function codexDir(t, chars) {
  const fs = require('node:fs');
  const os = require('node:os');
  const path = require('node:path');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'modhub-codex-'));
  const realFetch = global.fetch;
  t.after(() => { global.fetch = realFetch; fs.rmSync(dir, { recursive: true, force: true }); });
  const src = { chars };
  global.fetch = async (u) => new Response(JSON.stringify(/manifest/.test(u) ? { hsr: { live: '4.0', latest: '4.0' } } : src.chars));
  fs.mkdirSync(path.join(dir, 'codex'));
  const file = path.join(dir, 'codex', 'SRMI.json');
  // Windows 的修改時間很粗，連寫兩次常常一樣；大小又相同時 getCodex 會用記憶體裡的舊內容。每次寫都往後撥一秒
  let bump = 0;
  const write = (d) => { fs.writeFileSync(file, JSON.stringify(d)); const at = new Date(Date.now() + ++bump * 1000); fs.utimesSync(file, at, at); };
  return { dir, src, write, read: () => JSON.parse(fs.readFileSync(file, 'utf8')) };
}
const people = (n) => Object.fromEntries(Array.from({ length: n }, (_, i) => [1001 + i, { zh: `角色${i}`, en: `C${i}`, rank: 'x5', release: 1 }]));
const HOUR = 3600 * 1000;

test('來源改了格式、讀不出角色：留著原本的圖鑑，半小時後再試', async (t) => {
  const { getCodex } = require('../electron/codex.cjs');
  const c = codexDir(t, people(10));
  const fetchSchedule = async () => ({ pools: [], activities: [], sources: [], errors: [], failed: [] });
  await getCodex(c.dir, 'SRMI', { fetchSchedule });
  assert.equal(c.read().sections[0].items.length, 10);
  for (const bad of [{ 1001: { name: { zh: '甲' } } }, people(4)]) {
    c.src.chars = bad;
    const d = await getCodex(c.dir, 'SRMI', { fetchSchedule, force: true });
    assert.equal(d.sections[0].items.length, 10);
    assert.ok(d.stale && /不完整/.test(d.error));
    assert.equal(c.read().sections[0].items.length, 10);
  }
  c.src.chars = people(11);
  assert.equal((await getCodex(c.dir, 'SRMI', { fetchSchedule })).stale, true, '半小時內不重抓，但要說是舊的');
  c.write({ ...c.read(), retryAt: Date.now() - 1 });
  assert.equal((await getCodex(c.dir, 'SRMI', { fetchSchedule })).revalidating, true);
  const d = await getCodex(c.dir, 'SRMI', { fetchSchedule, force: true });
  assert.equal(d.sections[0].items.length, 11);
  assert.ok(!d.stale && !c.read().retryAt);
});

test('第一次就讀不出角色：丟錯，不存空的；下一次照樣會再試', async (t) => {
  const { getCodex } = require('../electron/codex.cjs');
  const c = codexDir(t, {});
  const fetchSchedule = async () => ({ pools: [], activities: [], sources: [], errors: [], failed: [] });
  await assert.rejects(getCodex(c.dir, 'SRMI', { fetchSchedule }), /不完整/);
  assert.throws(() => c.read(), /ENOENT/);
  c.src.chars = people(2);
  assert.equal((await getCodex(c.dir, 'SRMI', { fetchSchedule })).sections[0].items.length, 2);
});

test('卡池來源讀不到：只沿用那個來源上次的，不當成剛更新過', async (t) => {
  const { getCodex } = require('../electron/codex.cjs');
  const { readCodexCache } = require('../electron/overview.cjs');
  const c = codexDir(t, people(3));
  const now = Date.now();
  const pool = (name, source, end = now + HOUR) => ({ name, source, start: now - HOUR, end, items: [] });
  const at = now - 7 * HOUR;
  c.write({
    fetchedAt: at, sections: [{ kind: 'character', items: [{ id: '1' }] }],
    preview: { pools: [pool('角色', 'bannerhistory'), pool('很久以前', 'bannerhistory', now - 999 * HOUR), pool('舊光錐', 'bwiki')], activities: [{ name: '舊活動', end: now + HOUR }] },
  });
  const half = async () => ({ pools: [pool('新光錐', 'bwiki')], activities: [{ name: '新活動' }], sources: [], errors: ['卡池時間表：HTTP 500'], failed: ['bannerhistory'] });
  let d = await getCodex(c.dir, 'SRMI', { fetchSchedule: half, force: true });
  assert.deepEqual(d.preview.pools.map((p) => p.name), ['角色', '新光錐']);
  assert.deepEqual(d.preview.activities.map((a) => a.name), ['新活動']);
  assert.equal(readCodexCache(c.dir, 'SRMI').fetchedAt, at, '總覽看到的是卡池真正讀到的時間');
  assert.ok(d.retryAt - Date.now() <= HOUR / 2);

  d = await getCodex(c.dir, 'SRMI', { fetchSchedule: async () => { throw new Error('壞了'); }, force: true });
  assert.deepEqual(d.preview.pools.map((p) => p.name), ['角色', '新光錐']);
  assert.equal(d.preview.poolsAt, at);

  d = await getCodex(c.dir, 'SRMI', { fetchSchedule: async () => ({ pools: [], activities: [], sources: [], errors: [], failed: [] }), force: true });
  assert.ok(!d.retryAt && d.preview.poolsAt === undefined && d.preview.pools.length === 0);
  assert.equal(readCodexCache(c.dir, 'SRMI').fetchedAt, d.fetchedAt);
});

test('森空島的卡池沒等到：沿用上次的，早一點再試', async (t) => {
  const { getCodex } = require('../electron/codex.cjs');
  const c = codexDir(t, {});
  const loadWiki = (more) => async () => ({ catalogs: [{ mainId: 1, subId: 1, sub: '干员', items: [{ id: 1, name: '甲' }] }], tagTrees: {}, ...more });
  const DETAIL = () => '';
  const end = Math.floor(Date.now() / 1000) + 9999;
  await getCodex(c.dir, 'EFMI', { DETAIL, loadWiki: loadWiki({ charPools: [{ name: '池', poolEndAtTs: end }], activities: [] }) });
  const d = await getCodex(c.dir, 'EFMI', { DETAIL, force: true, loadWiki: loadWiki({ charPools: null, activities: [] }) });
  assert.deepEqual(d.preview.pools.map((p) => p.name), ['池']);
  assert.ok(d.retryAt);
});

test('詳細資料：同一版只抓一次，資料版本換了重抓；失敗不記', async () => {
  const { createDetails } = require('../electron/codex.cjs');
  let version = '1.0';
  const got = [];
  const detail = createDetails(async (g) => ({ versions: g === 'EFMI' ? null : { latest: version } }), async (...a) => { got.push(a.join()); if (got.length === 1) throw new Error('x'); return { v: a[3] }; });
  await assert.rejects(detail('SRMI', 'character', '1'));
  for (let i = 0; i < 2; i++) assert.equal((await detail('SRMI', 'character', '1')).v, '1.0');
  version = '1.1';
  assert.equal((await detail('SRMI', 'character', '1')).v, '1.1');
  assert.equal(got.length, 3);
  assert.equal(await detail('EFMI', 'character', '1'), null);
});

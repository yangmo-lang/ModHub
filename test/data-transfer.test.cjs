const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const dt = require('../electron/data-transfer.cjs');

const KEYS = ['xxmiRoot', 'backupKeep', 'm7aRoot'];
const write = (f, d) => { fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, JSON.stringify(d)); };
const read = (f) => JSON.parse(fs.readFileSync(f, 'utf8'));
const rec = (id, time) => ({ id, time, pool: 'p', name: 'x', tier: 'low' });

function source() {
  const ud = fs.mkdtempSync(path.join(os.tmpdir(), 'dt-src-'));
  write(path.join(ud, 'presets.json'), { SRMI: [{ id: 'a', name: 'A', enabled: ['x/y'] }] });
  write(path.join(ud, 'gacha', 'SRMI', '100.json'), { account: { id: '100' }, updatedAt: 5, records: [rec('1', 1), rec('2', 2)] });
  write(path.join(ud, 'gacha', 'EFMI', '_meta', 'pools.json'), { cache: true });
  write(path.join(ud, 'mod-tags.json'), { SRMI: { 'x/y': { tags: ['泳裝'], note: '' } } });
  write(path.join(ud, 'planner', 'plans.json'), { GIMI: { entries: [{ id: 'e1' }], inventory: {} } });
  const settings = { xxmiRoot: 'D:\\XXMI', backupKeep: 3, nexusKeyEnc: 'secret', bgImage: 'C:\\bg.png', m7aLastRunDate: '2026-01-01', manualMap: { SRMI: { foo: 'Bar' } } };
  return { ud, settings };
}

test('匯出：只帶走允許的設定，不帶金鑰與快取', () => {
  const { ud, settings } = source();
  const data = dt.buildExport(ud, settings, { settingKeys: KEYS, version: '1.0.0', now: 0 });
  assert.deepStrictEqual(data.settings, { xxmiRoot: 'D:\\XXMI', backupKeep: 3 });
  assert.ok(!JSON.stringify(data).includes('secret'));
  assert.deepStrictEqual(Object.keys(data.gacha), ['SRMI']);
  assert.strictEqual(data.manualMap.SRMI.foo, 'Bar');
  const sum = dt.summarize(data);
  assert.strictEqual(sum.gacha.count, 1);
  assert.strictEqual(sum.presets.count, 1);
  assert.strictEqual(sum.planner.count, 1);
  assert.strictEqual(sum.tags.count, 1);
});

test('validate 擋掉不是 ModHub 的檔案', () => {
  assert.throws(() => dt.validate({ foo: 1 }), /不是 ModHub/);
  assert.throws(() => dt.validate({ app: 'ModHub', format: 99 }), /版本/);
});

test('匯入：合併並先備份', () => {
  const { ud, settings } = source();
  const data = dt.buildExport(ud, settings, { settingKeys: KEYS, now: 0 });
  data.settings.nexusKeyEnc = 'evil';
  const dst = fs.mkdtempSync(path.join(os.tmpdir(), 'dt-dst-'));
  write(path.join(dst, 'presets.json'), { SRMI: [{ id: 'b', name: 'B', enabled: [] }, { id: 'a', name: 'old', enabled: [] }] });
  write(path.join(dst, 'gacha', 'SRMI', '100.json'), { account: { id: '100', name: 'me' }, updatedAt: 9, records: [rec('2', 2), rec('3', 3)] });
  write(path.join(dst, 'planner', 'plans.json'), { SRMI: { entries: [] } });
  const cur = { xxmiRoot: 'C:\\X', manualMap: { SRMI: { keep: 'K' } }, nexusKeyEnc: 'mine' };

  write(path.join(dst, 'mod-tags.json'), { SRMI: { 'a/b': { tags: ['常駐'], note: 'n' } } });
  const r = dt.applyImport(dst, cur, data, ['settings', 'presets', 'manualMap', 'tags', 'gacha', 'planner'], { settingKeys: KEYS, now: 1000, pathExists: () => true });
  assert.strictEqual(r.settings.xxmiRoot, 'D:\\XXMI');
  assert.strictEqual(r.settings.nexusKeyEnc, 'mine');
  assert.deepStrictEqual(r.settings.manualMap.SRMI, { keep: 'K', foo: 'Bar' });
  const presets = read(path.join(dst, 'presets.json')).SRMI;
  assert.deepStrictEqual(presets.map((p) => [p.id, p.name]), [['b', 'B'], ['a', 'A']]);
  const g = read(path.join(dst, 'gacha', 'SRMI', '100.json'));
  assert.deepStrictEqual(g.records.map((x) => x.id), ['1', '2', '3']);
  assert.strictEqual(g.account.name, 'me');
  assert.strictEqual(g.updatedAt, 9);
  assert.deepStrictEqual(Object.keys(read(path.join(dst, 'mod-tags.json')).SRMI).sort(), ['a/b', 'x/y']);
  const plans = read(path.join(dst, 'planner', 'plans.json'));
  assert.ok(plans.SRMI && plans.GIMI.entries.length === 1);
  assert.ok(fs.existsSync(path.join(r.backupDir, 'presets.json')));
  assert.strictEqual(read(path.join(r.backupDir, 'gacha', 'SRMI', '100.json')).records.length, 2);
});

test('匯入：舊電腦的資料夾路徑在這台電腦上不存在時不覆蓋目前設定', () => {
  const { ud, settings } = source();
  settings.m7aRoot = 'E:\\Old\\March7th';
  const data = dt.buildExport(ud, settings, { settingKeys: KEYS, now: 0 });
  const dst = fs.mkdtempSync(path.join(os.tmpdir(), 'dt-dst-'));
  const r = dt.applyImport(dst, { xxmiRoot: 'C:\\X', backupKeep: 0 }, data, ['settings'], { settingKeys: KEYS, now: 1, pathExists: (p) => p === 'E:\\Old\\March7th' });
  assert.strictEqual(r.settings.xxmiRoot, 'C:\\X');
  assert.strictEqual(r.settings.m7aRoot, 'E:\\Old\\March7th');
  assert.strictEqual(r.settings.backupKeep, 3);
  assert.deepStrictEqual(r.skipped, ['xxmiRoot']);
});

test('匯入：匯入檔裡空的養成計畫不會清掉這台電腦的計畫', () => {
  const { ud, settings } = source();
  write(path.join(ud, 'planner', 'plans.json'), { SRMI: { entries: [], inventory: {} }, GIMI: { entries: [{ id: 'e1' }], inventory: {} } });
  const data = dt.buildExport(ud, settings, { settingKeys: KEYS, now: 0 });
  const dst = fs.mkdtempSync(path.join(os.tmpdir(), 'dt-dst-'));
  write(path.join(dst, 'planner', 'plans.json'), { SRMI: { entries: [{ id: 'mine' }], inventory: {} } });
  dt.applyImport(dst, {}, data, ['planner'], { settingKeys: KEYS, now: 1 });
  const plans = read(path.join(dst, 'planner', 'plans.json'));
  assert.deepStrictEqual(plans.SRMI.entries.map((e) => e.id), ['mine']);
  assert.deepStrictEqual(plans.GIMI.entries.map((e) => e.id), ['e1']);
});

test('匯入：只匯入選取的區塊', () => {
  const { ud, settings } = source();
  const data = dt.buildExport(ud, settings, { settingKeys: KEYS, now: 0 });
  const dst = fs.mkdtempSync(path.join(os.tmpdir(), 'dt-dst-'));
  const r = dt.applyImport(dst, { xxmiRoot: 'C:\\X' }, data, ['gacha'], { settingKeys: KEYS, now: 1 });
  assert.deepStrictEqual(r.done, ['gacha']);
  assert.strictEqual(r.settings.xxmiRoot, 'C:\\X');
  assert.ok(!fs.existsSync(path.join(dst, 'presets.json')));
  assert.ok(fs.existsSync(path.join(dst, 'gacha', 'SRMI', '100.json')));
});

test('匯出入：戰績歷史、線上收藏、兌換碼、停用時間、藍圖轉換紀錄', () => {
  const { ud, settings } = source();
  write(path.join(ud, 'records-history.json'), { SRMI: { 1: { 'moc|1': { id: 'moc|1', key: 'moc' } } } });
  write(path.join(ud, 'online-favs.json'), { mods: [{ gameId: 'SRMI', source: 'gb', id: '9' }], authors: [{ id: 7, name: 'A' }] });
  write(path.join(ud, 'hoyo-daily.json'), { lastSign: { at: 1 }, codes: { 'SRMI|1': { ABC: { at: 1 } } } });
  write(path.join(ud, 'mod-usage.json'), { SRMI: { 'x/y': 500 } });
  write(path.join(ud, 'blueprints', 'conversions.json'), [{ id: 'j1', createdAt: 1 }]);
  const data = dt.buildExport(ud, settings, { settingKeys: KEYS, now: 0 });
  const sum = dt.summarize(data);
  assert.strictEqual(sum.recordsHistory.count, 1);
  assert.strictEqual(sum.onlineFavs.count, 2);
  assert.strictEqual(sum.hoyoCodes.count, 1);
  assert.strictEqual(sum.modUsage.count, 1);
  assert.strictEqual(sum.bpHistory.count, 1);
  assert.ok(!('lastSign' in data.hoyoCodes));

  const dst = fs.mkdtempSync(path.join(os.tmpdir(), 'dt-dst-'));
  write(path.join(dst, 'records-history.json'), { SRMI: { 1: { 'moc|0': { id: 'moc|0', key: 'moc' } } } });
  write(path.join(dst, 'online-favs.json'), { mods: [{ gameId: 'SRMI', source: 'gb', id: '9', mine: true }], authors: [] });
  write(path.join(dst, 'hoyo-daily.json'), { lastSign: { at: 2 } });
  write(path.join(dst, 'mod-usage.json'), { SRMI: { 'x/y': 900, 'z/w': 1 } });
  write(path.join(dst, 'blueprints', 'conversions.json'), [{ id: 'j2', createdAt: 2 }]);
  const r = dt.applyImport(dst, {}, data, ['recordsHistory', 'onlineFavs', 'hoyoCodes', 'modUsage', 'bpHistory'], { settingKeys: KEYS, now: 1 });
  assert.deepStrictEqual(r.done, ['recordsHistory', 'onlineFavs', 'hoyoCodes', 'modUsage', 'bpHistory']);
  assert.deepStrictEqual(Object.keys(read(path.join(dst, 'records-history.json')).SRMI['1']).sort(), ['moc|0', 'moc|1']);
  const favs = read(path.join(dst, 'online-favs.json'));
  assert.strictEqual(favs.mods.length, 1);
  assert.ok(favs.mods[0].mine, '這台電腦已有的收藏保留');
  assert.deepStrictEqual(favs.authors.map((a) => a.id), [7]);
  const hoyo = read(path.join(dst, 'hoyo-daily.json'));
  assert.strictEqual(hoyo.lastSign.at, 2);
  assert.ok(hoyo.codes['SRMI|1'].ABC);
  assert.deepStrictEqual(read(path.join(dst, 'mod-usage.json')).SRMI, { 'x/y': 500, 'z/w': 1 });
  assert.deepStrictEqual(read(path.join(dst, 'blueprints', 'conversions.json')).map((x) => x.id), ['j2', 'j1']);
  assert.ok(fs.existsSync(path.join(r.backupDir, 'online-favs.json')));
});

test('舊版匯出檔（沒有新區段）也能匯入與顯示摘要', () => {
  const { ud, settings } = source();
  const data = dt.buildExport(ud, settings, { settingKeys: KEYS, now: 0 });
  for (const k of ['recordsHistory', 'onlineFavs', 'hoyoCodes', 'modUsage', 'bpHistory']) delete data[k];
  const sum = dt.summarize(data);
  assert.strictEqual(sum.onlineFavs.count, 0);
  const dst = fs.mkdtempSync(path.join(os.tmpdir(), 'dt-dst-'));
  const r = dt.applyImport(dst, {}, data, null, { settingKeys: KEYS, now: 1, pathExists: () => true });
  assert.ok(!r.done.includes('onlineFavs'));
});

test('electron/ 裡存在 userData 的每個 JSON 檔都有歸類（匯出或刻意不帶走）', () => {
  const root = path.join(__dirname, '..', 'electron');
  const names = new Set();
  const walk = (d) => {
    for (const e of fs.readdirSync(d, { withFileTypes: true })) {
      const p = path.join(d, e.name);
      if (e.isDirectory()) { if (e.name !== 'onedragon-plugin' && e.name !== 'assets') walk(p); continue; }
      if (!e.name.endsWith('.cjs')) continue;
      const src = fs.readFileSync(p, 'utf8');
      // 只看和 userData 有關的檔案
      if (!/userData|userDataDir|ctx\.userData|\bud\b/.test(src)) continue;
      for (const m of src.matchAll(/['"`]([a-z0-9][a-z0-9_-]*\.json)['"`]/g)) names.add(m[1]);
    }
  };
  walk(root);
  const known = new Set([...dt.TRANSFERRED, ...Object.keys(dt.NOT_TRANSFERRED), ...dt.IGNORED_NAMES]);
  const missing = [...names].filter((n) => !known.has(n));
  assert.deepStrictEqual(missing, [], `新的存檔要加到 data-transfer.cjs 的 TRANSFERRED 或 NOT_TRANSFERRED：${missing.join(', ')}`);
});

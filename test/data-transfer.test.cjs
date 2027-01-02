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
  const r = dt.applyImport(dst, cur, data, ['settings', 'automation', 'presets', 'manualMap', 'tags', 'gacha', 'planner'], { settingKeys: KEYS, now: 1000, pathExists: () => true });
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
  const r = dt.applyImport(dst, { xxmiRoot: 'C:\\X', backupKeep: 0 }, data, ['settings', 'automation'], { settingKeys: KEYS, now: 1, pathExists: (p) => p === 'E:\\Old\\March7th' });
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

test('localStorage：自己組的配隊會帶走，格式不對的隊伍略過', () => {
  const { ud, settings } = source();
  const team = { id: 'a', name: '主力', members: ['1', '2'], buddy: { id: 'b', name: '邦', icon: 'https://x/b.png' } };
  const localData = { 'modhub.teams.ZZMI': JSON.stringify([{ ...team, extra: 1 }, null, { id: 'x' }, { ...team, id: 'c', members: ['3', 4], buddy: 5 }]), 'modhub.teams.SRMI': '{"a":1}' };
  const data = dt.buildExport(ud, settings, { settingKeys: KEYS, now: 0, localData });
  assert.deepStrictEqual(JSON.parse(data.localData['modhub.teams.ZZMI']), [team, { id: 'c', name: '主力', members: ['3'], buddy: null }]);
  assert.ok(!data.localData['modhub.teams.SRMI']);
  const sum = dt.summarize(data);
  assert.strictEqual(sum.localData.count, 2);
  assert.match(sum.localData.text, /2 個配隊/);
});

test('localStorage：匯出只帶白名單，匯入檔動過手腳的內容略過', () => {
  const { ud, settings } = source();
  const localData = {
    'modhub.blueprint.favs': '["EF01a","EF01a",5]',
    'modhub.gachaPlan.SRMI': '{"pulls":10,"open":true,"currency":"9","x":{}}',
    'modhub.gachaTwd.SRMI': '42',
    'modhub.gachaTwd.GIMI': '"<b>"',
    'modhub.gachaPlan.ZZMI': '{壞掉',
    'modhub.gachaPlan.EFMI': 'x'.repeat(300 * 1024),
    'modhub.view': '{"gameId":"SRMI"}',
    'modhub.cookie': '"secret"',
  };
  const data = dt.buildExport(ud, settings, { settingKeys: KEYS, now: 0, localData });
  const expected = { 'modhub.blueprint.favs': '["EF01a"]', 'modhub.gachaPlan.SRMI': '{"pulls":10,"open":true}', 'modhub.gachaTwd.SRMI': '42' };
  assert.deepStrictEqual(data.localData, expected);
  const sum = dt.summarize({ ...data, localData: { ...localData, 'modhub.gachaTwd.WWMI': 7 } });
  assert.deepStrictEqual(sum.localData.values, expected);
  assert.strictEqual(sum.localData.count, 3);
  for (const bad of [undefined, null, 'x', [1]]) assert.strictEqual(dt.summarize({ ...data, localData: bad }).localData.count, 0);

  const dst = fs.mkdtempSync(path.join(os.tmpdir(), 'dt-dst-'));
  assert.deepStrictEqual(dt.applyImport(dst, {}, data, ['localData'], { settingKeys: KEYS, now: 1 }).done, ['localData']);
  delete data.localData; // 舊版匯出檔沒有這一段
  assert.deepStrictEqual(dt.applyImport(dst, {}, data, null, { settingKeys: KEYS, now: 2, pathExists: () => true }).done.includes('localData'), false);
});

test('src/ 裡的每個 localStorage 鍵都有歸類（帶走或刻意不帶走）', () => {
  const files = [];
  const walk = (d) => {
    for (const e of fs.readdirSync(d, { withFileTypes: true })) {
      const p = path.join(d, e.name);
      if (e.isDirectory()) { if (e.name !== '__tests__') walk(p); } else if (/\.jsx?$/.test(e.name) && e.name !== 'test-setup.js') files.push(fs.readFileSync(p, 'utf8'));
    }
  };
  walk(path.join(__dirname, '..', 'src'));
  const src = files.join('\n');
  // 鍵名一律 modhub. 開頭：帶遊戲代號的樣板用 SRMI 代入
  const keys = [...new Set([...src.matchAll(/['"`](modhub\.[\w.]+(?:\$\{\w+\})?)['"`]/g)].map((m) => m[1].replace(/\$\{\w+\}/, 'SRMI')))];
  assert.ok(keys.length > 10, `抓到 ${keys.length} 個`);
  const isCarried = (k) => dt.LOCAL_CARRIED.some((p) => (typeof p === 'string' ? p === k : p.test(k)));
  const missing = keys.filter((k) => !isCarried(k) && !(k in dt.LOCAL_NOT_CARRIED));
  assert.deepStrictEqual(missing, [], `新的 localStorage 鍵要加到 data-transfer.cjs 的 LOCAL_CARRIED 或 LOCAL_NOT_CARRIED：${missing.join(', ')}`);
  // 不用 modhub. 開頭的鍵上面掃不到，所以每個呼叫的鍵都要能追到這種寫法
  for (const [, arg] of src.matchAll(/localStorage\.(?:get|set|remove)Item\(\s*([^,)]+)/g)) {
    const name = /^[A-Za-z_]\w*/.exec(arg)?.[0];
    const ok = /^['"`]modhub\./.test(arg) || arg === 'k' || (name && new RegExp(`\\b${name}\\s*=[^;\\n]*['"\`]modhub\\.`).test(src));
    assert.ok(ok, `localStorage 的鍵要用 modhub. 開頭：${arg}`);
  }
});

test('匯入別人的檔案：工具位置與定時要另外勾，畫面列得出內容；網路位置連碰都不碰', () => {
  const dst = fs.mkdtempSync(path.join(os.tmpdir(), 'mh-dt-auto-'));
  const keys = ['theme', 'm7aRoot', 'odRoot', 'm7aScheduleEnabled', 'm7aScheduleTime', 'openAtLogin'];
  const data = { app: 'ModHub', format: 1, settings: { theme: 'light', m7aRoot: 'E:\\other', odRoot: '\\\\evil\\share', m7aScheduleEnabled: true, m7aScheduleTime: '05:00', openAtLogin: true } };
  const touched = [];
  const opt = { settingKeys: keys, now: 1, pathExists: (p) => { touched.push(p); return true; } };
  const s = dt.summarize(data, { settingKeys: keys });
  assert.equal(s.settings.count, 2);
  assert.deepStrictEqual(s.automation.items, ['三月七小助手資料夾：E:\\other', '絕區零一條龍資料夾：\\\\evil\\share', '三月七小助手定時：開', '開機自動啟動 ModHub：開']);
  const cur = { m7aRoot: 'C:\\mine', odRoot: 'C:\\od' };
  const r = dt.applyImport(dst, cur, data, ['settings'], opt);
  assert.deepStrictEqual(r.settings, { ...cur, theme: 'light', m7aScheduleTime: '05:00' });
  assert.deepStrictEqual(touched, []);
  const r2 = dt.applyImport(dst, cur, data, ['settings', 'automation'], opt);
  assert.equal(r2.settings.m7aRoot, 'E:\\other');
  assert.equal(r2.settings.odRoot, 'C:\\od');
  assert.deepStrictEqual([touched, r2.skipped], [['E:\\other'], ['odRoot']]);
  fs.rmSync(dst, { recursive: true, force: true });
});

test('匯入：型別不對的設定、標籤、手動對應跳過，不會弄到 ModHub 打不開', () => {
  const dst = fs.mkdtempSync(path.join(os.tmpdir(), 'mh-dt-type-'));
  const data = { app: 'ModHub', format: 1,
    settings: { xxmiRoot: ['C:\\'], backupKeep: null, odScheduleTime: 5, theme: { a: 1 } },
    tags: { SRMI: { bad: { tags: 5 }, bad2: 'x', ok: { tags: ['a'], note: 'n' } } }, manualMap: { SRMI: { a: 1, b: 'B' } } };
  const r = dt.applyImport(dst, { xxmiRoot: 'C:\\X', backupKeep: 3 }, data, undefined, { settingKeys: ['xxmiRoot', 'backupKeep', 'odScheduleTime', 'theme'], defaults: { odScheduleTime: '04:30' }, now: 1, pathExists: () => true });
  assert.deepStrictEqual(r.settings, { xxmiRoot: 'C:\\X', backupKeep: 3, manualMap: { SRMI: { b: 'B' } } });
  assert.deepStrictEqual(JSON.parse(fs.readFileSync(path.join(dst, 'mod-tags.json'), 'utf8')), { SRMI: { ok: { tags: ['a'], note: 'n' } } });
  // 設定檔裡已經是壞的：改回預設值，才進得了設定
  fs.writeFileSync(path.join(dst, 'settings.json'), JSON.stringify({ xxmiRoot: null, m7aRoot: ['x'], theme: 'dark' }));
  const st = require('../electron/config.cjs').loadSettings(dst);
  assert.equal(typeof st.xxmiRoot, 'string');
  assert.ok(!('m7aRoot' in st));
  assert.equal(st.theme, 'dark');
  fs.rmSync(dst, { recursive: true, force: true });
});

test('匯出再匯入：介面能改的每個設定都帶得過去（含自動隨機換裝），亂改的內容會清掉', () => {
  // 鍵的清單直接從 main.cjs 讀：以後新增物件型設定而匯入會漏掉時，這裡就會失敗
  const src = fs.readFileSync(path.join(__dirname, '..', 'electron', 'main.cjs'), 'utf8');
  const keys = [.../RENDERER_KEYS = new Set\(\[([\s\S]*?)\]\)/.exec(src)[1].matchAll(/'(\w+)'/g)].map((m) => m[1]);
  assert.ok(keys.includes('randomOnLaunch') && keys.length > 25);
  const objects = [...src.matchAll(/settings\.(\w+)\?\.\[/g)].map((m) => m[1]).filter((k) => keys.includes(k));
  const dst = fs.mkdtempSync(path.join(os.tmpdir(), 'mh-dt-rt-'));
  const random = { SRMI: { on: true, tag: '日常' }, ZZMI: { on: false, tag: '' } };
  const settings = { ...Object.fromEntries(keys.map((k) => [k, /(Root|Dir)$/.test(k) ? `C:\\${k}` : 'x'])), randomOnLaunch: random };
  const data = dt.buildExport(dst, settings, { settingKeys: keys, now: 0 });
  const opt = { settingKeys: keys, now: 1, pathExists: () => true };
  assert.deepStrictEqual(dt.applyImport(dst, {}, JSON.parse(JSON.stringify(data)), ['settings', 'automation'], opt).settings, settings);
  for (const k of objects) assert.equal(k, 'randomOnLaunch', `${k} 是物件型設定，data-transfer.cjs 的 usableSettings 要處理`);
  data.settings.randomOnLaunch = { SRMI: { on: 'yes', tag: { a: 1 }, x: 1 }, bad: { on: true }, ZZMI: 5 };
  assert.deepStrictEqual(dt.applyImport(dst, {}, data, ['settings'], opt).settings.randomOnLaunch, { SRMI: { on: false, tag: '' } });
  fs.rmSync(dst, { recursive: true, force: true });
});

test('依序執行定時歸在「工具位置與定時」，順序與時間算一般設定', () => {
  const keys = ['chainOrder', 'chainScheduleEnabled', 'chainScheduleTime'];
  const s = dt.summarize({ settings: { chainOrder: 'me,od,m7a', chainScheduleEnabled: true, chainScheduleTime: '05:00' } }, { settingKeys: keys });
  assert.deepStrictEqual(s.automation.items, ['依序執行自動每日定時：開']);
  assert.equal(s.settings.count, 2);
});

test('保存的展示櫃：匯入時兩邊存過的角色都留著；物件混進文字欄位不會進來；未來的時間改成現在', () => {
  const now = Date.now();
  const dst = fs.mkdtempSync(path.join(os.tmpdir(), 'dt-dst-'));
  const c = (id, seenAt, x = {}) => ({ id, name: id, seenAt, weapon: null, sets: [], relics: [], ...x });
  write(path.join(dst, 'showcase-saved.json'), { SRMI: [{ uid: '100000001', name: '我', fetchedAt: 100, nextAt: 0, characters: [c('1', 100), c('2', 50), c('3', 40)] }] });
  const data = { showcaseSaved: { SRMI: [{ uid: '100000001', name: '我', fetchedAt: now + 9e9, nextAt: 9e15, region: { a: 1 }, characters: [c('1', now + 9e9, { level: { x: 1 }, weapon: { name: ['a'], level: 80 }, sets: [{ name: {}, n: 4 }], relics: [{ slot: {}, level: 15, main: { label: {}, value: '1' }, subs: [{ label: 'x', value: {} }] }] }), c('4', 80)] }] } };
  dt.applyImport(dst, {}, { ...dt.buildExport(dst, {}, { settingKeys: KEYS, now: 0 }), ...data }, ['showcaseSaved'], { settingKeys: KEYS, now: 1 });
  const [p] = read(path.join(dst, 'showcase-saved.json')).SRMI;
  assert.deepStrictEqual(p.characters.map((x) => x.id), ['1', '4', '2', '3']);
  assert.ok(p.fetchedAt <= Date.now() && p.nextAt <= p.fetchedAt + 86400000 && !('region' in p));
  assert.deepStrictEqual([p.characters[0].level, p.characters[0].weapon, p.characters[0].sets], [undefined, { level: 80 }, [{ n: 4 }]]);
  assert.deepStrictEqual(p.characters[0].relics, [{ level: 15, main: { value: '1' }, subs: [{ label: 'x' }] }]);
  assert.strictEqual(p.characters[2].seenAt, 50);
});

test('保存的展示櫃：匯出、依 UID 留較新的、最多 30 位、格式不對的略過、先備份', () => {
  const { ud, settings } = source();
  const player = (uid, fetchedAt, name = 'p') => ({ uid, name, fetchedAt, nextAt: 0, characters: [{ id: '1', name: 'c', weapon: null, sets: [], relics: [] }] });
  write(path.join(ud, 'showcase-saved.json'), { SRMI: [player('100000001', 50, '新'), player('100000002', 10, '舊'), player('100000003', 7)] });
  const data = dt.buildExport(ud, settings, { settingKeys: KEYS, now: 0 });
  assert.deepStrictEqual(dt.summarize(data).showcaseSaved, { count: 3, text: '3 位玩家' });

  const dst = fs.mkdtempSync(path.join(os.tmpdir(), 'dt-dst-'));
  write(path.join(dst, 'showcase-saved.json'), { SRMI: [player('100000001', 20, '這台舊'), player('100000002', 30, '這台新')] });
  write(path.join(dst, 'showcase.json'), { SRMI: [player('100000003', 90, '剛查的'), player('100000009', 1)] });
  const r = dt.applyImport(dst, {}, data, ['showcaseSaved'], { settingKeys: KEYS, now: 1 });
  assert.deepStrictEqual(r.done, ['showcaseSaved']);
  assert.ok(fs.existsSync(path.join(r.backupDir, 'showcase-saved.json')));
  assert.deepStrictEqual(read(path.join(dst, 'showcase-saved.json')).SRMI.map((p) => p.name), ['新', '這台新', '剛查的']);
  assert.deepStrictEqual(read(path.join(dst, 'showcase.json')).SRMI.map((p) => p.uid), ['100000009']);

  const many = { SRMI: Array.from({ length: 40 }, (_, i) => player(String(200000000 + i), i)), x: [player('100000001', 1)],
    GIMI: [null, { uid: 'abc', fetchedAt: 1, characters: [] }, { uid: '100000001' }, { ...player('100000004', 1), nextAt: 9e15, characters: [null, { id: 3 }, { id: '2', name: 'c', relics: [null, { subs: 'x' }] }] }] };
  dt.applyImport(dst, {}, { ...data, showcaseSaved: many }, ['showcaseSaved'], { settingKeys: KEYS, now: 2 });
  const got = read(path.join(dst, 'showcase-saved.json'));
  assert.deepStrictEqual([got.SRMI.length, got.x, got.GIMI.length], [30, undefined, 1]);
  assert.ok(['100000001', '100000002', '100000003'].every((u) => got.SRMI.some((p) => p.uid === u)), '這台電腦原本的不會被擠掉');
  assert.deepStrictEqual(got.GIMI[0].characters, [{ id: '2', name: 'c', seenAt: 1, relics: [{ subs: [], main: null }], weapon: null, sets: [] }]);
  assert.strictEqual(got.GIMI[0].nextAt, 86400001);
});

test('匯入以前的備份：官方統計、離愁軒摘要、戰績歷史都留比較新的，只補沒有的', () => {
  const pool = (name, total) => ({ name, total, start: 1, end: 2, entries: [] });
  const lcx = (fetchedAt, ...weapon) => ({ source: 'lcx', ...(fetchedAt && { fetchedAt }), groups: { weapon } });
  const star = (value, savedAt) => ({ id: 'abyss|a', key: 'abyss', ...(savedAt && { savedAt }), summary: [{ label: '星數', value }] });
  const run = (mine, theirs) => {
    const dst = fs.mkdtempSync(path.join(os.tmpdir(), 'dt-old-'));
    write(path.join(dst, 'gacha', 'ZZMI', '1.json'), { account: { id: '1', name: mine.name }, updatedAt: mine.at, records: [rec('1', 1), rec('2', 2)], official: { fetchedAt: mine.at, tag: mine.name } });
    write(path.join(dst, 'gacha', 'EFMI', 'e.json'), { account: { id: 'e' }, updatedAt: mine.at, records: [], history: lcx(mine.at, pool('甲', 20), pool('乙', 5)) });
    write(path.join(dst, 'records-history.json'), { GIMI: { 9: { 'abyss|a': star('36', mine.at) } } });
    dt.applyImport(dst, {}, {
      app: 'ModHub', format: 1,
      gacha: {
        ZZMI: [{ account: { id: '1', name: theirs.name }, updatedAt: theirs.at, records: [rec('1', 1), rec('0', 0)], official: { fetchedAt: theirs.at, tag: theirs.name } }],
        EFMI: [{ account: { id: 'e' }, updatedAt: theirs.at, records: [], history: lcx(theirs.at, pool('甲', 10), pool('丙', 7)) }],
      },
      recordsHistory: { GIMI: { 9: { 'abyss|a': star('12', theirs.at), 'abyss|b': star('30', theirs.at) } } },
    }, ['gacha', 'recordsHistory'], { settingKeys: KEYS, now: 1000 });
    const z = read(path.join(dst, 'gacha', 'ZZMI', '1.json'));
    const h = read(path.join(dst, 'records-history.json')).GIMI[9];
    return {
      name: z.account.name, official: z.official.tag, ids: z.records.map((r) => r.id).join(''),
      lcx: Object.fromEntries(read(path.join(dst, 'gacha', 'EFMI', 'e.json')).history.groups.weapon.map((b) => [b.name, b.total])),
      stars: [h['abyss|a'].summary[0].value, h['abyss|b'].summary[0].value],
    };
  };
  const local = { name: '本機', official: '本機', ids: '012', lcx: { 甲: 20, 乙: 5, 丙: 7 }, stars: ['36', '30'] };
  assert.deepStrictEqual(run({ name: '本機', at: 200 }, { name: '備份', at: 100 }), local);
  assert.deepStrictEqual(run({ name: '本機' }, { name: '備份', at: 100 }), local, '沒寫時間就留這台電腦的');
  assert.deepStrictEqual(run({ name: '本機', at: 100 }, { name: '備份', at: 200 }), { name: '備份', official: '備份', ids: '012', lcx: { 甲: 10, 乙: 5, 丙: 7 }, stars: ['12', '30'] });
});

test('匯入：混進壞資料的檔案，壞的略過、好的照樣匯入，摘要也不會出錯', () => {
  const O = { a: 1 };
  const data = {
    app: 'ModHub', format: 1,
    presets: { SRMI: [null, 5, { id: 'x', name: O, enabled: ['a'] }, { id: 'y', name: 'Y', enabled: ['a', O, 1], extra: O }] },
    tags: { SRMI: { 'a/b': { tags: ['t'], note: O }, 'c/d': 3 } },
    gacha: { SRMI: [null, { account: { id: O }, records: [] }, { account: { id: '9', name: O }, updatedAt: O, records: [null, rec('1', 1), { ...rec('2', 2), name: O }, { name: '沒有 id' }], history: O }] },
    planner: { SRMI: { entries: [null, 5, { key: O }, { key: 'k', id: '1', cur: { level: 1 } }], inventory: { 1: 2, 3: O } }, GIMI: 5 },
    recordsHistory: { SRMI: { 1: { 'moc|1': { key: 'moc', title: O, begin: O, summary: 5, floors: [null, { name: O, teams: [{ members: [null, { id: '1', name: '甲' }] }] }] }, bad: 5 } } },
    onlineFavs: { mods: [null, { gameId: 'SRMI', source: 'gb', id: '1', name: O, adult: true }], authors: [{ id: 7, name: O, seenAt: { SRMI: 5 } }] },
    hoyoCodes: { 'SRMI|1': { ABC: null, DEF: { ok: true, at: 1 } }, x: 5 },
    bpHistory: [null, { id: 'j', name: O, createdAt: 1 }],
  };
  const sum = dt.summarize(data);
  assert.deepStrictEqual(['presets', 'gacha', 'planner', 'recordsHistory', 'onlineFavs', 'hoyoCodes', 'bpHistory'].map((k) => sum[k].count), [1, 1, 1, 1, 2, 1, 1]);
  const dst = fs.mkdtempSync(path.join(os.tmpdir(), 'dt-bad-'));
  dt.applyImport(dst, {}, data, null, { settingKeys: KEYS, now: 1 });
  assert.deepStrictEqual(read(path.join(dst, 'presets.json')).SRMI, [{ id: 'y', name: 'Y', enabled: ['a'] }]);
  assert.deepStrictEqual(read(path.join(dst, 'mod-tags.json')).SRMI, { 'a/b': { tags: ['t'], note: '' } });
  const g = read(path.join(dst, 'gacha', 'SRMI', '9.json'));
  assert.deepStrictEqual([g.account, g.records.map((r) => [r.id, r.name])], [{ id: '9' }, [['1', 'x'], ['2', undefined]]]);
  assert.deepStrictEqual(read(path.join(dst, 'planner', 'plans.json')), { SRMI: { entries: [{ key: 'k', id: '1', cur: { level: 1 } }], inventory: { 1: 2 } } });
  const moc = read(path.join(dst, 'records-history.json')).SRMI[1];
  assert.deepStrictEqual(moc, { 'moc|1': { key: 'moc', title: '', name: '', begin: '', end: '', summary: [], floors: [{ time: '', teams: [{ members: [{ id: '1', name: '甲' }] }] }] } });
  const favs = read(path.join(dst, 'online-favs.json'));
  assert.deepStrictEqual(favs, { mods: [{ gameId: 'SRMI', source: 'gb', id: '1', adult: true }], authors: [{ id: 7, seenAt: { SRMI: 5 } }] });
  assert.deepStrictEqual(read(path.join(dst, 'hoyo-daily.json')).codes, { 'SRMI|1': { DEF: { ok: true, at: 1 } } });
  assert.deepStrictEqual(read(path.join(dst, 'blueprints', 'conversions.json')), [{ id: 'j', createdAt: 1 }]);
});

test('匯入：中途有檔案讀不到就整個不寫，不會只匯入一半', (t) => {
  const { ud, settings } = source();
  const data = dt.buildExport(ud, settings, { settingKeys: KEYS, now: 0 });
  const dst = fs.mkdtempSync(path.join(os.tmpdir(), 'dt-half-'));
  write(path.join(dst, 'presets.json'), { SRMI: [] });
  write(path.join(dst, 'planner', 'plans.json'), {});
  const real = fs.readFileSync;
  t.after(() => { fs.readFileSync = real; });
  fs.readFileSync = (f, ...a) => { if (String(f).endsWith('plans.json')) throw Object.assign(new Error('busy'), { code: 'EBUSY' }); return real(f, ...a); };
  assert.throws(() => dt.applyImport(dst, {}, data, null, { settingKeys: KEYS, now: 1 }), /暫時讀不到/);
  fs.readFileSync = real;
  assert.deepStrictEqual(read(path.join(dst, 'presets.json')), { SRMI: [] });
  assert.ok(!fs.existsSync(path.join(dst, 'gacha')));
});

test('stashLocal 可於冷啟動先暫存 localStorage 並在 buildExport 帶出', () => {
  const { ud, settings } = source();
  dt.stashLocal({ 'modhub.teams.SRMI': '[]', 'evil.key': 'x' });
  const data = dt.buildExport(ud, settings, { settingKeys: KEYS, now: 0 });
  assert.deepStrictEqual(data.localData, { 'modhub.teams.SRMI': '[]' });
  dt.stashLocal({});
});

test('收藏的藍圖：匯出匯入保留是亞服還是歐美服，亂寫的不收', () => {
  const key = 'modhub.blueprint.saved';
  const out = JSON.parse(dt.cleanLocal({ [key]: JSON.stringify([{ code: 'EFO01a', region: 'global', server: 'eu', savedAt: 1 }, { code: 'EFO01b', region: 'global', server: 'x', savedAt: 1 }]) })[key]);
  assert.deepEqual(out.map((x) => x.server), ['eu', undefined]);
});

test('終末地舊卡池的 UP 一起帶走：這台電腦查到的優先，查不到的不帶', () => {
  const a = fs.mkdtempSync(path.join(os.tmpdir(), 'dt-pool-')); const b = fs.mkdtempSync(path.join(os.tmpdir(), 'dt-pool-'));
  const at = (ud) => path.join(ud, 'gacha', 'EFMI', '_meta', 'pools.json');
  write(at(a), { p1: { name: '一', up6: '甲', all6: ['甲'] }, p2: { missing: true, fetchedAt: 1 }, p3: { up6: '丙', all6: [] } });
  write(at(b), { p1: { missing: true, fetchedAt: 9 }, p3: { up6: '這台', all6: [] } });
  const data = JSON.parse(JSON.stringify(dt.buildExport(a, {}, { settingKeys: KEYS })));
  assert.deepStrictEqual(Object.keys(data.efPools), ['p1', 'p3']);
  dt.applyImport(b, {}, data, ['gacha'], { settingKeys: KEYS });
  const got = read(at(b));
  assert.deepStrictEqual([got.p1.up6, got.p3.up6], ['甲', '這台']);
});

test('匯入前的備份包含介面那邊的資料，而且可以直接再匯入', () => {
  const ud = fs.mkdtempSync(path.join(os.tmpdir(), 'dt-local-'));
  dt.stashLocal({ 'modhub.gachaTwd.SRMI': '12' });
  const r = dt.applyImport(ud, {}, { app: 'ModHub', format: dt.FORMAT, localData: { 'modhub.gachaTwd.SRMI': '99' } }, ['localData'], { settingKeys: KEYS });
  const saved = dt.validate(read(path.join(r.backupDir, 'local-data.json')));
  assert.strictEqual(saved.localData['modhub.gachaTwd.SRMI'], '12');
  assert.strictEqual(dt.summarize(saved).localData.values['modhub.gachaTwd.SRMI'], '12');
  dt.stashLocal({});
});

test('終末地的繁中補丁開關與自選刷取地點會帶走；地點格式不對就不收', (t) => {
  const keys = ['meZhtw', 'meEssencePlaces'];
  const main = fs.readFileSync(path.join(__dirname, '..', 'electron', 'main.cjs'), 'utf8');
  for (const k of keys) assert.match(/const TRANSFER_KEYS = [^;]+;/.exec(main)[0], new RegExp(`'${k}'`));
  const dir = fs.mkdtempSync(path.join(require('node:os').tmpdir(), 'modhub-dt-me-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const opt = { settingKeys: keys, defaults: { meZhtw: true, meEssencePlaces: [] } };
  const run = (settings) => dt.applyImport(dir, {}, { app: 'ModHub', kind: 'data', format: 1, settings }, ['settings'], opt).settings;
  assert.deepStrictEqual(run({ meZhtw: false, meEssencePlaces: ['a'] }), { meZhtw: false, meEssencePlaces: ['a'] });
  assert.deepStrictEqual(run({ meZhtw: 'x', meEssencePlaces: [1] }), {});
});

test('匯入工具位置與定時：預覽沒列的（關著的定時、空的資料夾）不會蓋掉這台電腦的', () => {
  const dst = fs.mkdtempSync(path.join(os.tmpdir(), 'dt-off-'));
  const data = { app: 'ModHub', format: dt.FORMAT ?? 1, settings: { m7aRoot: 'E:\\M7', effGameDir: '', m7aScheduleEnabled: false, openAtLogin: false } };
  const cur = { m7aRoot: 'D:\\M7', effGameDir: 'E:\\Endfield', m7aScheduleEnabled: true, openAtLogin: true };
  const r = dt.applyImport(dst, cur, data, ['automation'], { settingKeys: new Set(Object.keys(cur)), now: 1, pathExists: () => true });
  assert.deepStrictEqual(r.settings, { ...cur, m7aRoot: 'E:\\M7' });
});

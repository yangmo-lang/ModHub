// 使用者的 MOD 不能被放錯、換錯或弄丟標籤：安裝、移動、換預覽圖、還原備份走真正的 IPC（假的 electron）
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const Module = require('node:module');

const base = fs.mkdtempSync(path.join(os.tmpdir(), 'mh-place-'));
const ud = path.join(base, 'ud');
const bin = path.join(base, 'bin'); // 假的資源回收筒
fs.mkdirSync(bin);
const quit = [];
let noBin = false;
const fake = {
  app: { getPath: () => ud, on: (_e, f) => quit.push(f), isPackaged: true, isDefaultProtocolClient: () => false },
  BrowserWindow: { getAllWindows: () => [], fromWebContents: () => null },
  dialog: {}, safeStorage: {},
  shell: { trashItem: async (p) => { if (noBin) throw new Error('no recycle bin'); fs.renameSync(p, path.join(bin, `${Date.now()}-${path.basename(p)}`)); } },
};
const load = Module._load;
Module._load = function (req, ...rest) { return req === 'electron' ? fake : load.call(this, req, ...rest); };
const modsMain = require('../electron/mods-main.cjs');
const online = require('../electron/online.cjs');
const config = require('../electron/config.cjs');
const chars = require('../electron/characters.cjs');
const { run7z, removeTree } = require('../electron/installer.cjs');
Module._load = load;
test.after(() => { for (const f of quit) f(); removeTree(base); });

const list = [{ id: '1', name: '流萤', nameTw: '流螢', en: 'Firefly' }, { id: '2', name: '卡芙卡', nameTw: '卡芙卡', en: 'Kafka' }]
  .map((c) => ({ ...c, aliases: [c.name, c.nameTw, c.en].map(chars.normalizeName) }));
const index = chars.buildIndex(list);
const matcher = { c: { data: { characters: list } }, byId: new Map(list.map((c) => [c.id, c])), matchCharacter: (n) => chars.matchCharacter(index, n), guessCharacter: (n) => chars.guessCharacter(index, n) };

let seq = 0;
function setup() {
  fs.rmSync(ud, { recursive: true, force: true });
  const xxmi = path.join(base, `x${++seq}`);
  const mods = path.join(xxmi, 'SRMI', 'Mods');
  fs.mkdirSync(mods, { recursive: true });
  const settings = { ...config.DEFAULT_SETTINGS, xxmiRoot: xxmi, qaqRoot: path.join(xxmi, 'no') };
  const hs = new Map();
  const ipc = { handle: (c, f) => hs.set(c, f) };
  const api = modsMain.register(ipc, {
    getSettings: () => settings, setSettings() {}, gameById: (id) => config.GAMES.find((g) => g.id === id), gameLogo: () => null, effGameDir: () => '', effRoots: () => [],
    matcherFor: () => matcher, getChars: () => matcher.c, clearChars() {}, launchXxmi: async () => ({}),
  });
  online.register(ipc, {
    getSettings: () => settings, saveSettings() {}, modsDirFor: () => mods, effGameDir: () => '', matcherFor: () => matcher,
    scanOptions: api.scanOptions, recentScan: api.recentScan, disableMods: api.disableMods,
  });
  const call = async (c, ...a) => hs.get(c)({ sender: { send() {}, isDestroyed: () => false } }, ...a);
  const put = (rel, text = 'x') => { const f = path.join(mods, rel); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, text); return f; };
  const scan = async () => Object.fromEntries((await call('mods:scan', 'SRMI')).mods.map((m) => [`${m.category}/${m.folderName}`, m]));
  /** 解壓好、可以安裝的工作 */
  const job = async (file) => {
    const [j] = await call('local:fromPaths', 'SRMI', [file]);
    for (;;) {
      const x = (await call('jobs:list')).find((y) => y.id === j.id);
      if (x.status === 'ready') return x;
      assert.notEqual(x.status, 'error', x.error);
      await new Promise((r) => setTimeout(r, 20));
    }
  };
  return { mods, call, put, scan, job, at: (...p) => path.join(mods, ...p) };
}
async function pack(name, files) {
  const dir = path.join(base, `src${++seq}`);
  for (const [f, t] of Object.entries(files)) { const p = path.join(dir, name, f); fs.mkdirSync(path.dirname(p), { recursive: true }); fs.writeFileSync(p, t); }
  const zip = path.join(dir, `${name}.zip`);
  await run7z(['a', zip, path.join(dir, name)]);
  return zip;
}
const read = (f) => fs.readFileSync(f, 'utf8');
const png = { dataUrl: 'data:image/png;base64,iVBORw0KGgo=' };
/** 讓某個資料夾改不了名（遊戲開著它裡面的檔案） */
function lock(t, dir) {
  const real = fs.renameSync;
  const m = t.mock.method(fs, 'renameSync', (a, b) => { if (String(a) === dir) throw Object.assign(new Error('EPERM'), { code: 'EPERM' }); return real(a, b); });
  return () => m.mock.restore();
}

test('取代失敗後再按一次：換的還是選的那一個；沒有來源紀錄的也能重試', async (t) => {
  const { call, put, job, at } = setup();
  put('Kafka/Red/mod.ini', 'red'); put('Kafka/Blue/mod.ini', 'blue');
  const j = await job(await pack('New', { 'mod.ini': 'new' }));
  const unlock = lock(t, at('Kafka', 'Blue'));
  const opts = { folderName: 'New', replace: true, replacePath: at('Kafka', 'Blue') };
  await assert.rejects(call('jobs:install', j.id, opts), /正被其他程式使用/);
  const after = (await call('jobs:list')).find((x) => x.id === j.id);
  assert.ok(!after.replacePath, '沒裝成就不能記成要取代它');
  unlock();
  assert.equal(await call('jobs:install', j.id, opts), at('Kafka', 'Blue'));
  assert.deepEqual([read(at('Kafka', 'Red', 'mod.ini')), read(at('Kafka', 'Blue', 'mod.ini'))], ['red', 'new']);
  assert.equal((await call('jobs:list')).find((x) => x.id === j.id).replacePath, at('Kafka', 'Blue'));
});

test('散裝 MOD 剛好叫角色名：安裝、移動、建立分類都不放進它裡面，另外的分類仍認得是同一個角色', async () => {
  const { call, put, scan, job, at } = setup();
  put('流萤/mod.ini', 'loose'); put('流萤/Textures/a.dds');
  put('Other/mod.ini');
  const j = await job(await pack('New', { 'mod.ini': 'new' }));
  const target = await call('jobs:install', j.id, { folderName: 'New', charId: '1', disableOthers: true });
  assert.equal(target, at('流螢', 'New'));
  assert.deepEqual(fs.readdirSync(at('流萤')).sort(), ['Textures', 'mod.ini'], '使用者的 MOD 完全沒動');
  assert.equal(await call('mods:moveToCategory', 'SRMI', at('Other'), { charId: '1' }), at('流螢', 'Other'));
  assert.equal(await call('chars:createCategory', 'SRMI', '1'), at('流螢'));
  const r = await call('mods:scan', 'SRMI');
  assert.equal(r.categories.find((c) => c.name === '流螢').character.id, '1');
  assert.ok((await scan())['未分類/流萤']);
  // 那個散裝 MOD 自己要歸類：移得進去
  assert.equal(await call('mods:moveToCategory', 'SRMI', at('流萤'), { charId: '1' }), at('流螢', '流萤'));
});

test('角色名稱全被散裝 MOD 占走：停下來說明，不硬放', async () => {
  const { call, put, at } = setup();
  for (const n of ['卡芙卡', 'DISABLED_Kafka', '「卡芙卡」']) put(`${n}/mod.ini`);
  put('Other/mod.ini'); put('Cat/mod.ini');
  await assert.rejects(call('mods:moveToCategory', 'SRMI', at('Other'), { charId: '2' }), /先把那個 MOD 改名/);
  await assert.rejects(call('mods:moveToCategory', 'SRMI', at('Other'), { categoryName: 'Cat' }), /是一個 MOD 的資料夾/);
  assert.ok(fs.existsSync(at('Other', 'mod.ini')));
});

test('未分類的 MOD 換預覽圖不會變成分類；舊圖留在回收筒；更新時帶到新版', async () => {
  const { call, put, scan, job, at } = setup();
  put('Cool/Body/mod.ini', 'old'); put('Cool/Hair/mod.ini'); put('Cool/preview.jpg', 'author');
  await call('tags:update', 'SRMI', [at('Cool')], { tags: ['愛用'] });
  const before = fs.readdirSync(bin).length;
  assert.equal(await call('mods:setPreview', 'SRMI', at('Cool'), png), at('Cool', 'preview.png'));
  assert.equal(fs.readdirSync(bin).length, before + 1);
  let m = (await scan())['未分類/Cool'];
  assert.deepEqual([m.tags, m.preview], [['愛用'], at('Cool', 'preview.png')]);
  // 沒有資源回收筒的磁碟：改名留著，不永久刪除
  noBin = true;
  try { await call('mods:setPreview', 'SRMI', at('Cool'), png); } finally { noBin = false; }
  assert.equal(fs.readdirSync(at('Cool')).filter((n) => n.startsWith('preview.png.modhub-old-')).length, 1);

  const j = await job(await pack('Cool', { 'Body/mod.ini': 'new', 'Hair/mod.ini': '', '_cover.png': 'new', 'preview.jpg': 'new' }));
  await call('jobs:install', j.id, { replace: true, replacePath: at('Cool') });
  m = (await scan())['未分類/Cool'];
  assert.equal(read(at('Cool', 'Body', 'mod.ini')), 'new');
  assert.equal(m.preview, at('Cool', 'preview.png'));
  assert.notEqual(read(m.preview), 'new', '是使用者換的那張');
  assert.deepEqual(m.tags, ['愛用']);
  assert.equal(require('../electron/scanner.cjs').customCover(at('Cool')), 'preview.png', '新版仍認得是使用者換的：不會再用網站縮圖蓋掉');
});

test('分類裡的 MOD 換預覽圖照舊是 _cover；移動復原回最外層也不會變成分類', async () => {
  const { call, put, scan, at } = setup();
  put('Cool/Body/mod.ini'); put('Kafka/_cover.png');
  await call('mods:moveToCategory', 'SRMI', at('Cool'), { charId: '2' });
  assert.equal(await call('mods:setPreview', 'SRMI', at('Kafka', 'Cool'), png), at('Kafka', 'Cool', '_cover.png'));
  await call('mods:undo', 'SRMI');
  assert.equal((await scan())['未分類/Cool'].preview, at('Cool', 'preview.png'));
});

test('不分類安裝：壓縮檔附的 _cover、資料夾剛好叫角色名，都還是一個 MOD；改名成角色名會被擋下', async () => {
  const { call, scan, job, at } = setup();
  const files = { 'Body/mod.ini': '', 'Hair/mod.ini': '', '_cover.png': 'cover', 'preview.png': 'pv' };
  assert.equal(await call('jobs:install', (await job(await pack('Pretty', files))).id, { folderName: 'Pretty' }), at('Pretty'));
  assert.deepEqual(['preview.png', 'cover.png'].map((n) => read(at('Pretty', n))), ['pv', 'cover'], '只改名，原本的圖都還在');
  assert.equal(await call('jobs:install', (await job(await pack('Firefly', files))).id, { folderName: 'Firefly' }), at('Firefly MOD'));
  assert.deepEqual(Object.keys(await scan()).sort(), ['未分類/Firefly MOD', '未分類/Pretty']);
  await assert.rejects(call('mods:rename', 'SRMI', at('Pretty'), 'Firefly'), /會被當成分類資料夾/);
  assert.equal((await call('mods:rename', 'SRMI', at('Pretty'), 'Pretty2')).path, at('Pretty2'));
});

test('以前換預覽圖而變成分類的：不自動改', async () => {
  const { put, scan, at } = setup();
  put('Old/_cover.png'); put('Old/Body/mod.ini');
  assert.deepEqual(Object.keys(await scan()), ['Old/Body']);
  assert.ok(fs.existsSync(at('Old', '_cover.png')));
});

test('移到已有停用版的分類：擋下來，原本的標籤與備註還在', async () => {
  const { call, put, scan, at } = setup();
  put('Kafka/DISABLED_Skin/mod.ini'); put('Skin/mod.ini');
  await call('tags:update', 'SRMI', [at('Kafka', 'DISABLED_Skin')], { tags: ['舊'], note: '舊備註' });
  await call('tags:update', 'SRMI', [at('Skin')], { tags: ['新'] });
  await assert.rejects(call('mods:moveToCategory', 'SRMI', at('Skin'), { charId: '2' }), /已有同名資料夾/);
  const m = await scan();
  assert.deepEqual([m['Kafka/DISABLED_Skin'].note, m['未分類/Skin'].tags], ['舊備註', ['新']]);
});

test('資料夾名稱結尾的句點：安裝後是 Windows 打得開的名稱', async () => {
  const { call, job, at } = setup();
  const j = await job(await pack('Skin', { 'mod.ini': '' }));
  assert.equal(await call('jobs:install', j.id, { folderName: 'Kafka Ver.2. ..' }), at('Kafka Ver.2'));
});

test('改名、搬移過的 MOD 還原舊版：沿用現在的名稱，標籤與預設組合都對得上', async () => {
  const { call, put, scan, job, at } = setup();
  put('Kafka/SkinA/mod.ini', 'v1');
  await call('jobs:install', (await job(await pack('SkinA', { 'mod.ini': 'v2' }))).id, { replace: true, replacePath: at('Kafka', 'SkinA') });
  const { path: renamed } = await call('mods:rename', 'SRMI', at('Kafka', 'SkinA'), '紅色禮服');
  const now = await call('mods:moveToCategory', 'SRMI', renamed, { charId: '1' });
  await call('tags:update', 'SRMI', [now], { tags: ['愛用'], note: '備註' });
  const p = await call('presets:create', 'SRMI', '日常');
  const [b] = await call('backups:list');
  assert.equal(b.originalRel, path.join('流萤', '紅色禮服'), '備份記的位置跟著搬');
  const r = await call('backups:restore', b.id);
  assert.deepEqual([r.swapped, r.path], [true, now]);
  assert.equal(read(path.join(now, 'mod.ini')), 'v1');
  assert.deepEqual((await scan())['流萤/紅色禮服'].tags, ['愛用']);
  const plan = await call('presets:preview', 'SRMI', p.id);
  assert.deepEqual([plan.missing, plan.toDisable], [[], []]);
});

test('同一頁的兩個造型：清理備份各留各的；還原已刪掉的造型是另外放，不把裝著的換走', async () => {
  const { call, put, at } = setup();
  const origin = (fileId) => JSON.stringify({ source: 'gamebanana', modId: '5', fileId });
  for (const [n, ts, f] of [['Red', 1, '1'], ['Red', 2, '1'], ['Blue', 3, '2']]) {
    const dir = path.join(ud, 'backups', 'SRMI', `${n}-170000000000${ts}`);
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, 'mod.ini'), `${n}${ts}`);
    fs.writeFileSync(path.join(dir, '.modhub.json'), origin(f));
    fs.writeFileSync(`${dir}.json`, JSON.stringify({ originalRel: path.join('Kafka', n) }));
  }
  put('Kafka/Blue/mod.ini', 'now'); put('Kafka/Blue/.modhub.json', origin('2'));
  assert.equal(await call('backups:prune', 1), 1);
  assert.deepEqual((await call('backups:list')).map((b) => b.id).sort(), ['SRMI/Blue-1700000000003', 'SRMI/Red-1700000000002']);
  const r = await call('backups:restore', 'SRMI/Red-1700000000002');
  assert.deepEqual([r.swapped, r.asDisabled, r.path], [false, true, at('Kafka', 'DISABLED_Red')], '同一頁的還開著：先停用');
  assert.equal(read(at('Kafka', 'Blue', 'mod.ini')), 'now');
});

test('安裝時停用其他：裝失敗就都不動，裝好才停用而且可以復原', async (t) => {
  const { call, put, job, at } = setup();
  put('Kafka/A/mod.ini'); put('Kafka/B/mod.ini');
  const exe = await job(await pack('Tool', { 'run.exe': 'x' }));
  await assert.rejects(call('jobs:install', exe.id, { folderName: 'Tool', charId: '2', disableOthers: true }), /可執行檔/);
  assert.deepEqual(fs.readdirSync(at('Kafka')).sort(), ['A', 'B']);
  const j = await job(await pack('New', { 'mod.ini': '' }));
  const unlock = lock(t, at('Kafka', 'B'));
  await call('jobs:install', j.id, { folderName: 'New', charId: '2', disableOthers: true });
  unlock();
  const done = (await call('jobs:list')).find((x) => x.id === j.id);
  assert.equal(done.status, 'done');
  assert.match(done.note, /MOD 裝好了，但有 1 個其他的 MOD 沒有停用：B/);
  assert.deepEqual(fs.readdirSync(at('Kafka')).sort(), ['B', 'DISABLED_A', 'New']);
  assert.match((await call('mods:undoPeek', 'SRMI')).label, /安裝「New」時停用/);
  await call('mods:undo', 'SRMI');
  assert.deepEqual(fs.readdirSync(at('Kafka')).sort(), ['A', 'B', 'New']);
});

test('連結資料夾：只列出名稱，不當成 MOD；裡面的東西不動', async () => {
  const { call, put, at } = setup();
  put('Kafka/A/mod.ini');
  assert.equal((await call('mods:scan', 'SRMI')).links, undefined);
  const out = path.join(base, 'outside');
  fs.mkdirSync(path.join(out, 'Real'), { recursive: true });
  fs.symlinkSync(path.join(out, 'Real'), at('Kafka', 'Linked'), 'junction');
  fs.symlinkSync(out, at('Top'), 'junction');
  const r = await call('mods:scan', 'SRMI');
  assert.deepEqual([r.links.sort(), r.mods.length], [[path.join('Kafka', 'Linked'), 'Top'], 1]);
});

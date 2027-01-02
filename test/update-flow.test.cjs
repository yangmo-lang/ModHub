// 更新流程：真的走一遍 online.cjs 的下載與安裝（假的 Electron 與 GameBanana）
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const Module = require('node:module');
const { run7z } = require('../electron/installer.cjs');

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'mh-upd-'));
const load = Module._load;
Module._load = function fake(req, ...rest) {
  if (req !== 'electron') return load.call(this, req, ...rest);
  return {
    app: { getPath: () => path.join(root, 'ud'), isPackaged: true, isDefaultProtocolClient: () => false },
    BrowserWindow: { getAllWindows: () => [] }, shell: { trashItem: async () => {} }, dialog: {}, safeStorage: { decryptString: (b) => b.toString() },
  };
};
const online = require('../electron/online.cjs');
const modOptions = require('../electron/mod-options.cjs');
const { applyGlossary } = require('../electron/translate.cjs');

const mods = path.join(root, 'Importer', 'Mods');
fs.mkdirSync(mods, { recursive: true });
fs.mkdirSync(path.join(root, 'ud'));
const handlers = new Map();
online.register({ handle: (c, fn) => handlers.set(c, fn) }, {
  getSettings: () => ({}), saveSettings: () => {}, modsDirFor: () => mods, effGameDir: () => '', scanOptions: () => ({}), matcherFor: () => ({ c: null, matchCharacter: () => null }), focusMain: () => {},
  disableMods: async (_g, list) => { for (const p of list) fs.renameSync(p, path.join(path.dirname(p), `DISABLED_${path.basename(p)}`)); return { errors: [] }; },
});
const call = (c, ...a) => handlers.get(c)({ sender: { isDestroyed: () => true } }, ...a);
const write = (f, text) => { fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, text); };
const body = (d, f = 'mod.ini') => fs.readFileSync(path.join(d, f), 'utf8');
const meta = (d) => JSON.parse(body(d, '.modhub.json'));
/** 裝好的 MOD */
function put(rel, origin, ini = rel) {
  const d = path.join(mods, rel);
  write(path.join(d, 'mod.ini'), ini);
  if (origin) write(path.join(d, '.modhub.json'), JSON.stringify({ source: 'gamebanana', updatedAt: 1000, ...origin }));
  write(path.join(mods, rel.split('/')[0], '_cover.png'), 'x');
  return d;
}
let n = 0;
async function zip(name, files) {
  const src = path.join(root, `src${++n}`);
  for (const [k, v] of Object.entries(files)) write(path.join(src, k), v);
  const out = path.join(root, `zip${n}`, name);
  fs.mkdirSync(path.dirname(out));
  await run7z(['a', out, path.join(src, '*'), '-bd', '-bso0', '-bsp0']);
  return out;
}
const pages = {};
const packs = {};
const T = 1780000000;
const file = (id, name, at = T) => ({ _idRow: id, _sFile: name, _nFilesize: 100, _tsDateAdded: at, _sDownloadUrl: `https://files.invalid/${id}.zip` });
const realFetch = global.fetch;
global.fetch = async (url) => {
  const u = new URL(String(url));
  const json = (o, status = 200) => new Response(JSON.stringify(o), { status, headers: { 'content-type': 'application/json' } });
  const m = /\/Mod\/(\d+)(\/ProfilePage)?$/.exec(u.pathname);
  if (m) {
    const p = pages[m[1]];
    if (!p) return json({}, 404);
    const base = { _idRow: Number(m[1]), _sName: p.name, _tsDateModified: p.at, _sProfileUrl: `https://gamebanana.com/mods/${m[1]}`, _aGame: { _idRow: 21842 } };
    return json(m[2] ? { ...base, _aFiles: p.files } : base);
  }
  if (u.hostname === 'files.invalid') return new Response(fs.readFileSync(packs[/(\d+)/.exec(u.pathname)[1]]));
  throw new TypeError('fetch failed');
};
test.after(() => { global.fetch = realFetch; Module._load = load; fs.rmSync(root, { recursive: true, force: true }); });
async function ready(id) {
  for (let i = 0; i < 400; i++) {
    const j = (await call('jobs:list')).find((x) => x.id === id);
    if (j?.status === 'ready') return j;
    if (j?.status === 'error') throw new Error(j.error);
    await new Promise((r) => { setTimeout(r, 25); });
  }
  throw new Error('等不到下載完成');
}
/** 頁面上出了新版：原檔編號 1，新檔 id */
async function release(modId, name, id, files) {
  packs[id] = await zip(`${id}.zip`, files);
  pages[modId] = { name, at: T + 100, files: [file(id, `${name}_v2.zip`, T + 90)] };
}
const local = async (name, files) => { const [j] = await call('local:fromPaths', 'EFMI', [await zip(name, files)]); return ready(j.id); };

test('同一包裝了兩種配色：各更新各的，第二個不會搶走第一個；版本資料夾改了版本號也認得', async () => {
  const red = put('C3/Red', { modId: '30', fileId: '1', fileName: 's_v1.zip', variant: 'Red v1.0' });
  const blue = put('C3/Blue', { modId: '30', fileId: '1', fileName: 's_v1.zip', variant: 'Blue v1.0' });
  await release('30', 's', 3000, { 'Red v1.1/mod.ini': 'red2', 'Blue v1.1/mod.ini': 'blue2' });
  const ids = [(await call('updates:start', 'EFMI', red)).id, (await call('updates:start', 'EFMI', blue)).id];
  assert.notEqual(ids[0], ids[1]);
  assert.equal((await call('updates:start', 'EFMI', red)).id, ids[0], '同一個再按一次還是同一份');
  for (const id of ids) { const j = await ready(id); await call('jobs:install', id, { replace: true, replacePath: j.replacePath, variant: j.replaceVariant }); }
  assert.deepEqual([body(red), body(blue)], ['red2', 'blue2']);
});

test('按更新後又停用、改名那個 MOD，再按一次還是同一份下載', async () => {
  const d = put('C8/Sw', { modId: '80', fileId: '1', fileName: 'w_v1.zip' });
  await release('80', 'w', 8000, { 'W/mod.ini': 'w2' });
  const first = await call('updates:start', 'EFMI', d);
  await ready(first.id);
  const off = path.join(path.dirname(d), 'DISABLED_Sw');
  fs.renameSync(d, off);
  const again = await call('updates:start', 'EFMI', off);
  assert.deepEqual([again.id, again.existing], [first.id, true]);
  await call('jobs:install', first.id, { replace: true, updateOnly: true });
  assert.equal(body(off), 'w2');
});

test('只裝了其中一個版本的：下載後停用再開安裝視窗，還是知道上次裝哪一個', async () => {
  const d = put('C9/Red', { modId: '90', fileId: '1', fileName: 'v_v1.zip', variant: 'Red' });
  await release('90', 'v', 9000, { 'Red/mod.ini': 'r2', 'Blue/mod.ini': 'b2' });
  const { id } = await call('updates:start', 'EFMI', d);
  await ready(id);
  fs.renameSync(d, path.join(path.dirname(d), 'DISABLED_Red'));
  const j = await ready(id);
  assert.deepEqual([j.replaceVariant, j.replaceFile.fileName], ['Red', 'v_v1.zip']);
});

test('更新後沿用選過的 MOD 選項；新版沒有那個選擇就用新版的預設', async () => {
  const ini = (v) => `[Constants]\nglobal $outfit = 0\nglobal $hat = 0\n[KeySwap]\nkey = 1\ntype = cycle\n$outfit = ${v}\n$hat = 0,1\n`;
  for (const [rel, modId, next, want] of [['C7/O', '70', '0,1,2', '2'], ['C7/P', '71', '0,1', '0']]) {
    const d = put(rel, { modId, fileId: '1', fileName: 'o_v1.zip' }, ini('0,1,2'));
    modOptions.setOption(d, path.dirname(mods), 'mod.ini', '$outfit', '2');
    await release(modId, 'o', Number(modId) * 100, { 'O/mod.ini': `${ini(next)}; v2\n` });
    const j = await ready((await call('updates:start', 'EFMI', d)).id);
    await call('jobs:install', j.id, { replace: true, updateOnly: true });
    assert.match(body(d), /; v2/);
    assert.deepEqual(modOptions.modOptions(d, path.dirname(mods)).map((o) => o.current), [want, '0']);
  }
});

test('自己下載的新版可以取代有線上來源的舊版：來源留著，標成不確定版本', async () => {
  const d = put('C2/Firefly Bikini', { source: 'nexus', modId: '77', fileId: '5', fileName: 'Firefly Bikini', name: 'FB', url: 'https://x' });
  put('C2/Other', { source: 'nexus', modId: '78', fileId: '6' });
  const j = await local('Firefly Bikini.zip', { 'Firefly Bikini/mod.ini': 'v2' });
  const c = await call('jobs:replaceChoices', j.id);
  assert.deepEqual([c.list.map((x) => x.name), c.current], [['Firefly Bikini'], null], '只是可以選，不預設取代');
  await call('jobs:install', j.id, { replace: true, replacePath: d });
  assert.equal(body(d), 'v2');
  const m = meta(d);
  assert.deepEqual([m.source, m.modId, m.unsure, m.linked, m.fileId], ['nexus', '77', true, true, null]);

  // 第一次寫來源時檔案剛好被占用：收尾再寫一次，來源不能變成空的
  const again = await local('Firefly Bikini.zip', { 'Firefly Bikini/mod.ini': 'v3' });
  const real = fs.writeFileSync;
  let busy = true;
  fs.writeFileSync = (f, ...a) => { if (busy && String(f).endsWith('.modhub.json')) { busy = false; throw Object.assign(new Error('EBUSY'), { code: 'EBUSY' }); } return real(f, ...a); };
  try { await call('jobs:install', again.id, { replace: true, replacePath: d }); } finally { fs.writeFileSync = real; }
  assert.deepEqual([body(d), meta(d).modId], ['v3', '77']);
});

test('壓縮檔裡的資料夾叫 DISABLED_…：裝好是啟用的', async () => {
  const j = await local('Cool.zip', { 'DISABLED_Cool/mod.ini': 'c' });
  assert.equal(path.basename(await call('jobs:install', j.id, { folderName: j.analysis.rootName, replace: false, categoryName: 'C5' })), 'Cool');
});

test('略過這一版：作者之後只改網頁說明不再提醒，真的出了新檔才提醒', async () => {
  const d = put('C4/K', { modId: '40', fileId: '1', fileName: 'k_v1.zip' });
  pages[40] = { name: 'K', at: T + 100, files: [file(1, 'k_v1.zip'), file(2, 'k_v2.zip', T + 90)] };
  const has = async () => (await call('updates:check', 'EFMI')).results[d].hasUpdate;
  assert.equal(await has(), true);
  await call('updates:skip', 'EFMI', d, true);
  pages[40].at = T + 90000;
  assert.equal(await has(), false);
  pages[40].files.push(file(3, 'k_v3.zip', T + 95000));
  pages[40].files.splice(1, 1);
  pages[40].at = T + 99000;
  assert.equal(await has(), true);
  await call('updates:skip', 'EFMI', d, true);
  assert.equal(await has(), false);
  await call('updates:skip', 'EFMI', d, false);
  assert.equal(await has(), true);
});

test('翻譯：gaming、amber、seed 多半是一般單字，不換成角色名', () => {
  const names = [{ en: 'Gaming', zh: '嘉明' }, { en: 'Amber', zh: '安柏' }, { en: 'Seed', zh: '席德' }];
  assert.equal(applyGlossary('gaming laptop, amber eyes, seed', names), 'gaming laptop, amber eyes, seed');
  assert.equal(applyGlossary('Amber outfit', [{ ...names[1], primary: true }]), '安柏 outfit');
});

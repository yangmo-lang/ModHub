// 同一個網頁放好幾個檔案（不同造型、前置 MOD）：更新與下載不能換成別的檔案，也不能少掉使用者原本的 MOD
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const Module = require('node:module');
const { run7z } = require('../electron/installer.cjs');

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'mh-var-'));
let userData = path.join(root, 'ud');
const load = Module._load;
Module._load = function fake(req, ...rest) {
  if (req === 'electron') {
    return {
      app: { getPath: () => userData, isPackaged: true, isDefaultProtocolClient: () => false },
      BrowserWindow: { getAllWindows: () => [] }, shell: { trashItem: async () => {} }, dialog: {}, safeStorage: { decryptString: (b) => b.toString() },
    };
  }
  return load.call(this, req, ...rest);
};
const online = require('../electron/online.cjs');

const mods = path.join(root, 'Mods');
const effDir = path.join(root, 'EndField');
const settings = {};
const start = () => {
  const handlers = new Map();
  const api = online.register({ handle: (c, fn) => handlers.set(c, fn) }, {
    getSettings: () => settings, saveSettings: () => {}, modsDirFor: () => mods, effGameDir: () => effDir, focusMain: () => {},
    // 有 _cover 的資料夾才算分類（和沒有圖鑑時一樣）
    scanOptions: () => ({}), matcherFor: () => ({ c: null, matchCharacter: (n) => (n === '挽昼' ? { id: '1', nameTw: '挽晝' } : null) }),
  });
  return { api, call: (c, ...a) => handlers.get(c)({ sender: { isDestroyed: () => true } }, ...a) };
};
let app = start();
const call = (...a) => app.call(...a);
const write = (f, t) => { fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, t); };
const metaOf = (dir) => JSON.parse(fs.readFileSync(path.join(dir, '.modhub.json'), 'utf8'));
/** 放一個已安裝的 MOD；body 用來確認檔案有沒有被動到 */
function put(rel, origin, body = rel, base = mods) {
  const dir = path.join(base, rel);
  write(path.join(dir, 'mod.ini'), body);
  if (origin) write(path.join(dir, '.modhub.json'), JSON.stringify({ source: 'gamebanana', updatedAt: 1000, ...origin }));
  if (base === mods) write(path.join(mods, rel.split(/[\\/]/)[0], '_cover.png'), 'x');
  return dir;
}
const bodyOf = (dir) => fs.readFileSync(path.join(dir, 'mod.ini'), 'utf8');

// 假的 GameBanana：頁面與檔案；asked 記下問了哪些網址
let pages = {};
let asked = [];
let packed;
const T = 1_780_000_000; // 秒
const file = (id, name, at = T, x = {}) => ({ _idRow: id, _sFile: name, _nFilesize: 100, _tsDateAdded: at, _sDownloadUrl: `https://files.invalid/${id}.zip`, ...x });
const realFetch = global.fetch;
global.fetch = async (url) => {
  const u = new URL(String(url));
  asked.push(u.pathname);
  const json = (o, status = 200) => new Response(JSON.stringify(o), { status, headers: { 'content-type': 'application/json' } });
  const m = /\/Mod\/(\d+)(\/ProfilePage)?$/.exec(u.pathname);
  if (m) {
    const p = pages[m[1]];
    if (!p) return json({}, 404);
    const base = { _idRow: Number(m[1]), _sName: p.name, _tsDateModified: p.at, _sVersion: p.version || '', _sProfileUrl: `https://gamebanana.com/mods/${m[1]}`, _aGame: { _idRow: p.game || 21842, _sName: '遊戲' } };
    return json(m[2] ? { ...base, _aFiles: p.files, _aArchivedFiles: p.archived } : base);
  }
  if (u.pathname === '/v2/graphql') return json({ data: { game: { id: 1 }, mods: { nodes: [{ modId: 5, name: '服裝', updatedAt: new Date((T + 100) * 1000).toISOString() }] }, modFiles: pages.nexus } });
  if (u.pathname.endsWith('download_link.json')) return json([{ URI: 'https://files.invalid/n.zip' }]);
  if (u.hostname === 'files.invalid') { const buf = fs.readFileSync(packed); return new Response(buf, { headers: { 'content-length': String(buf.length) } }); }
  throw new TypeError('fetch failed');
};
test.before(async () => {
  write(path.join(root, 'src', 'New', 'mod.ini'), '新檔案');
  packed = path.join(root, 'new.zip');
  await run7z(['a', packed, path.join(root, 'src', '*'), '-bd', '-bso0', '-bsp0']);
});
test.beforeEach(() => {
  fs.rmSync(mods, { recursive: true, force: true });
  fs.rmSync(effDir, { recursive: true, force: true });
  fs.mkdirSync(mods, { recursive: true });
  userData = fs.mkdtempSync(path.join(root, 'ud-'));
  pages = {}; asked = [];
  app = start();
});
test.after(() => { global.fetch = realFetch; Module._load = load; fs.rmSync(root, { recursive: true, force: true }); });

async function ready(id) {
  for (let i = 0; i < 400; i++) {
    const j = (await call('jobs:list')).find((x) => x.id === id);
    if (j?.status === 'ready') return j;
    if (j?.status === 'error') throw new Error(j.error);
    await new Promise((r) => setTimeout(r, 25));
  }
  throw new Error('等不到解壓完成');
}
const only = (results, dir) => results[dir];

test('更新：同時上傳、檔名只差一個數字的是另一個造型，不能換過去也不算有更新（12/13 真的發生過）', async () => {
  const dir = put('女主/Modular Endmin (F) 2.0', { modId: '674949', fileId: '1694101', fileName: 'modular_endmin_f_20.zip', version: '2.0' });
  pages[674949] = { name: 'Modular Endmin (F)', at: T + 9e6, version: '2.0', files: [file(1694100, 'modular_endmin_f_10.zip', T, { _sVersion: '1.0' }), file(1694101, 'modular_endmin_f_20.zip', T, { _sVersion: '2.0' })] };
  const r = only((await call('updates:check', 'EFMI')).results, dir);
  assert.equal(r.hasUpdate, false);
  assert.equal(r.state, 'same');
  assert.equal(r.pageUpdated, true);
  assert.deepEqual(await call('updates:start', 'EFMI', dir), { same: true });
  assert.equal((await call('jobs:list')).length, 0, '沒有開始下載');
  // 線上頁也不能再說有更新
  const d = await call('online:details', 'EFMI', 'gamebanana', '674949');
  assert.equal(d.hasUpdate, false);
});

test('檢查更新：頁面沒再變過就不重問檔案清單；同一頁兩個檔案只問一次', async () => {
  const a = put('挽昼/Sunbringer_Wedding', { modId: '749610', fileId: '1915160', fileName: 'lindverne.zip' });
  const b = put('挽昼/Sunbringer_Wedding (2)', { modId: '749610', fileId: '1915163', fileName: 'dracaene.zip' });
  pages[749610] = { name: 'Sunbringer_Wedding', at: T + 100, files: [file(1915160, 'lindverne.zip'), file(1915163, 'dracaene.zip'), file(1926523, 'eldreda_52243.zip', T + 90)] };
  const r = (await call('updates:check', 'EFMI')).results;
  assert.deepEqual([r[a].state, r[b].state], ['same', 'same'], '兩個都有檢查到');
  assert.deepEqual(asked, ['/apiv11/Mod/749610', '/apiv11/Mod/749610/ProfilePage']);
  asked = [];
  assert.equal((await call('updates:check', 'EFMI')).results[a].state, 'same');
  assert.deepEqual(asked, ['/apiv11/Mod/749610']);
});

test('更新：同一頁裝了兩個檔案，各自更新各自的，另一個不動', async () => {
  const a = put('挽昼/Sunbringer_Wedding', { modId: '749610', fileId: '1', fileName: 'lindverne_v1.zip' });
  const b = put('挽昼/Sunbringer_Wedding (2)', { modId: '749610', fileId: '2', fileName: 'dracaene_v1.zip' });
  pages[749610] = { name: 'Sunbringer_Wedding', at: T + 100, files: [file(1, 'lindverne_v1.zip'), file(2, 'dracaene_v1.zip'), file(3, 'lindverne_v2.zip', T + 90, { _sMd5Checksum: '' })] };
  const r = (await call('updates:check', 'EFMI')).results;
  assert.deepEqual([r[a].hasUpdate, r[b].hasUpdate], [true, false]);
  assert.equal(r[a].newFile.name, 'lindverne_v2.zip');
  const j = await ready((await call('updates:start', 'EFMI', a)).id);
  assert.equal(j.replacePath, a);
  assert.deepEqual(j.replaceFile, { fileName: 'lindverne_v1.zip', version: '' });
  await call('jobs:install', j.id, { replace: true, updateOnly: true });
  assert.equal(bodyOf(a), '新檔案');
  assert.equal(metaOf(a).fileId, '3');
  assert.equal(bodyOf(b), '挽昼/Sunbringer_Wedding (2)');
  assert.equal((await call('updates:get', 'EFMI')).results[a]?.hasUpdate || false, false, '裝完就不再標有更新');
});

test('更新：原本的檔案不在、候選不只一個就請使用者選；選了才下載，取代的是指定的那個', async () => {
  const dir = put('橘福福/JuFufu', { modId: '753519', fileId: '1926545', fileName: 'jufufu_nopanties_v10_zzmi.zip' });
  pages[753519] = { name: 'Ju Fufu', at: T + 100, files: [file(1933955, 'jufufu_withpanties_sfw_v11_zzmi.zip', T + 80), file(1933960, 'jufufu_nopanties_nsfw_v11_zzmi.zip', T + 90)] };
  assert.equal((await call('updates:check', 'EFMI')).results[dir].hasUpdate, true);
  const r = await call('updates:start', 'EFMI', dir);
  assert.equal(r.choose, true);
  assert.equal(r.gone, true);
  assert.deepEqual(r.files.map((f) => f.id), ['1933960', '1933955']);
  assert.equal((await call('jobs:list')).length, 0);
  const j = await ready((await call('updates:start', 'EFMI', dir, '1933955')).id);
  assert.equal(j.replacePath, dir);
  assert.equal(j.fileName, 'jufufu_withpanties_sfw_v11_zzmi.zip');
});

test('更新：舊紀錄沒有記檔案編號時請使用者選，不猜', async () => {
  const dir = put('角色/舊的', { modId: '9', fileName: 'old.zip' });
  pages[9] = { name: '舊的', at: T + 100, files: [file(1, 'old.zip'), file(2, 'other.zip')] };
  const r = await call('updates:start', 'EFMI', dir);
  assert.equal(r.choose, true);
  assert.equal(r.known, false);
});

test('從頁面下載同一頁的別的檔案（另一個造型、前置 MOD）：預設另外裝一份，原本的不動', async () => {
  const x = put('赛希/Xaihi Snowflower Bikini EFMITTL', { modId: '719692', fileId: '1884330', fileName: 'xaihi.zip' });
  pages[719692] = { name: 'Xaihi', at: T + 100, files: [file(1884330, 'xaihi.zip'), file(1886673, 'efmittl_056_70f88.zip', T + 50)] };
  const j = await ready((await call('online:download', 'EFMI', 'gamebanana', '719692', '1886673')).id);
  assert.equal(j.replacePath, null);
  const { list, current } = await call('jobs:replaceChoices', j.id);
  assert.equal(current, null);
  assert.deepEqual(list.map((c) => [c.path, c.why, c.fileName]), [[x, 'page', 'xaihi.zip']]);
  await call('jobs:install', j.id, { replace: false, folderName: 'EFMITTL' });
  assert.equal(bodyOf(x), '赛希/Xaihi Snowflower Bikini EFMITTL');
  assert.equal(bodyOf(path.join(mods, 'EFMITTL')), '新檔案');
  // 同一個檔案再下載一次＝重新安裝，才預設取代
  const again = await ready((await call('online:download', 'EFMI', 'gamebanana', '719692', '1884330')).id);
  assert.equal(again.replacePath, x);
  // 使用者自己選要取代哪一個也可以
  await call('jobs:cancel', again.id);
  const k = await ready((await call('online:download', 'EFMI', 'gamebanana', '719692', '1886673')).id);
  assert.equal(k.replacePath, path.join(mods, 'EFMITTL'));
  await call('jobs:install', k.id, { replace: true, replacePath: x });
  assert.equal(bodyOf(x), '新檔案');
  const saved = fs.readdirSync(path.join(userData, 'backups', 'EFMI')).find((n) => !n.endsWith('.json'));
  assert.equal(bodyOf(path.join(userData, 'backups', 'EFMI', saved)), '赛希/Xaihi Snowflower Bikini EFMITTL', '被取代的在備份裡');
});

test('選了別的造型來取代，第一次因為遊戲開著而失敗：再按一次換的還是選的那個，不是工作預設的', async (t) => {
  const a = put('挽昼/紅', { modId: '5', fileId: '1', fileName: 'red.zip' });
  const b = put('挽昼/藍', { modId: '5', fileId: '2', fileName: 'blue.zip' });
  pages[5] = { name: '婚紗', at: T, files: [file(1, 'red.zip'), file(2, 'blue.zip')] };
  const j = await ready((await call('online:download', 'EFMI', 'gamebanana', '5', '1')).id);
  assert.equal(j.replacePath, a);
  const real = fs.renameSync;
  const m = t.mock.method(fs, 'renameSync', (x, y) => { if (x === b) throw Object.assign(new Error('EPERM'), { code: 'EPERM' }); return real(x, y); });
  await assert.rejects(async () => call('jobs:install', j.id, { replace: true, replacePath: b }), /正被其他程式使用/);
  m.mock.restore();
  assert.equal(await call('jobs:install', j.id, { replace: true, replacePath: b }), b);
  assert.deepEqual([bodyOf(a), bodyOf(b)], ['挽昼/紅', '新檔案']);
});

test('下載後把舊的停用、改名或搬走：仍找得回同一個，不會換掉同一頁的另一個', async () => {
  const a = put('挽昼/婚紗', { modId: '5', fileId: '1', fileName: 'lind_v1.zip' });
  const b = put('挽昼/婚紗 (2)', { modId: '5', fileId: '2', fileName: 'drac_v1.zip' });
  pages[5] = { name: '婚紗', at: T + 100, files: [file(1, 'lind_v1.zip'), file(2, 'drac_v1.zip'), file(3, 'lind_v2.zip', T + 90)] };
  const j = await ready((await call('updates:start', 'EFMI', a)).id);
  write(path.join(mods, '其他', '_cover.png'), 'x');
  const moved = path.join(mods, '其他', 'DISABLED_改名了');
  fs.renameSync(a, moved);
  assert.equal((await call('jobs:replaceChoices', j.id)).current, moved);
  await call('jobs:install', j.id, { replace: true, updateOnly: true });
  assert.equal(bodyOf(moved), '新檔案', '停用狀態與位置照舊');
  assert.equal(bodyOf(b), '挽昼/婚紗 (2)');
});

test('要取代的已經不見：停下來講清楚，不換掉別的，也不默默多裝一份', async () => {
  const a = put('挽昼/婚紗', { modId: '5', fileId: '1', fileName: 'lind_v1.zip' });
  const b = put('挽昼/婚紗 (2)', { modId: '5', fileId: '2', fileName: 'drac_v1.zip' });
  pages[5] = { name: '婚紗', at: T + 100, files: [file(1, 'lind_v1.zip'), file(2, 'drac_v1.zip'), file(3, 'lind_v2.zip', T + 90)] };
  const j = await ready((await call('updates:start', 'EFMI', a)).id);
  fs.rmSync(a, { recursive: true });
  await assert.rejects(call('jobs:install', j.id, { replace: true }), /找不到要取代的 MOD/);
  await assert.rejects(call('jobs:install', j.id, { replace: true, updateOnly: true }), /找不到原本安裝的版本/);
  assert.equal(bodyOf(b), '挽昼/婚紗 (2)');
  assert.deepEqual(fs.readdirSync(path.join(mods, '挽昼')).sort(), ['_cover.png', '婚紗 (2)']);
  // 取消「取代」就能另外裝
  await call('jobs:install', j.id, { replace: false, folderName: '新的' });
  assert.equal(bodyOf(path.join(mods, '新的')), '新檔案');
});

test('重開 ModHub：記得要取代哪一個；1.0.12 留下的清單只憑網頁決定，改成不預設取代', async () => {
  const a = put('挽昼/婚紗', { modId: '5', fileId: '1', fileName: 'lind_v1.zip' });
  pages[5] = { name: '婚紗', at: T + 100, files: [file(1, 'lind_v1.zip'), file(3, 'lind_v2.zip', T + 90)] };
  const j = await ready((await call('updates:start', 'EFMI', a)).id);
  app = start();
  assert.equal((await ready(j.id)).replacePath, a);
  const f = path.join(userData, 'download-jobs.json');
  const old = JSON.parse(fs.readFileSync(f, 'utf8'));
  for (const r of old.jobs) delete r.replaceOf;
  fs.writeFileSync(f, JSON.stringify(old));
  app = start();
  assert.equal((await ready(j.id)).replacePath, null);
  assert.equal(bodyOf(a), '挽昼/婚紗');
});

test('Nexus 免費會員：從網頁下載回來仍取代當初按「更新」的那個；檔案沒變的不用開網頁', async () => {
  settings.nexusKeyEnc = Buffer.from('k').toString('base64');
  try {
    const nx = { source: 'nexus', modId: '5' };
    const a = put('流萤/甲', { ...nx, fileId: '1', fileName: 'Outfit' });
    const b = put('流萤/乙', { ...nx, fileId: '2', fileName: 'Outfit Nude' });
    pages.nexus = [
      { fileId: 1, name: 'Outfit', version: '1.0', date: T, category: 'OLD_VERSION' }, { fileId: 2, name: 'Outfit Nude', version: '1.0', date: T, category: 'OPTIONAL' },
      { fileId: 3, name: 'Outfit A', version: '1.1', date: T + 90, category: 'MAIN' }, { fileId: 4, name: 'Outfit B', version: '1.1', date: T + 90, category: 'MAIN' },
    ];
    const r = (await call('updates:check', 'SRMI')).results;
    assert.deepEqual([r[a].state, r[b].state], ['choose', 'same']);
    assert.deepEqual(await call('updates:start', 'SRMI', b), { same: true });
    assert.equal((await call('updates:start', 'SRMI', a)).choose, true);
    assert.equal((await call('updates:start', 'SRMI', a, '4')).needsBrowser, true);
    await app.api.handleNxm('nxm://honkaistarrail/mods/5/files/4?key=x&expires=1');
    const j = await ready((await call('jobs:list'))[0].id);
    assert.equal(j.replacePath, a);
    await call('jobs:cancel', j.id);
    // 沒按過更新、直接從網頁下載別的檔案：另外裝
    await app.api.handleNxm('nxm://honkaistarrail/mods/5/files/4?key=x&expires=1');
    assert.equal((await ready((await call('jobs:list'))[0].id)).replacePath, null);
  } finally { delete settings.nexusKeyEnc; }
});

test('EFF：同一頁一個裝在 EFF、一個裝在 XXMI，更新時各換各的', async () => {
  write(path.join(effDir, 'Endfield.exe'), 'x');
  write(path.join(effDir, 'plugin', 'eff.dll'), 'x');
  const e = put('mods/lvt', { modId: '7', fileId: '1', fileName: 'eff_v1.zip' }, '[Mod]\nformat = 1\n', path.join(effDir, 'plugin'));
  const x = put('挽昼/lvt', { modId: '7', fileId: '2', fileName: 'xxmi_v1.zip' });
  pages[7] = { name: 'lvt', at: T + 100, files: [file(1, 'eff_v1.zip'), file(2, 'xxmi_v1.zip'), file(3, 'eff_v2.zip', T + 90), file(4, 'xxmi_v2.zip', T + 90)] };
  const r = (await call('updates:check', 'EFMI')).results;
  assert.deepEqual([r[e].newFile.id, r[x].newFile.id], ['3', '4']);
  const j = await ready((await call('updates:start', 'EFMI', e)).id);
  assert.equal(j.replaceLoader, 'eff');
  await assert.rejects(call('jobs:install', j.id, { replace: true }), /找不到要取代的 MOD/, '裝到 XXMI 卻要取代 EFF 的：不行');
  await call('jobs:install', j.id, { replace: true, loader: 'eff' });
  assert.equal(bodyOf(e), '新檔案');
  assert.equal(bodyOf(x), '挽昼/lvt');
});

test('分享的組合：原本的檔案不在、又有好幾個時不猜', async () => {
  pages[5] = { name: '婚紗', at: T, files: [file(2, 'a.zip'), file(3, 'b.zip')] };
  await assert.rejects(call('online:downloadOrigin', 'EFMI', { source: 'gamebanana', modId: '5', fileId: '1' }), /自己選一個/);
});

test('沒有來源、名稱去掉符號與尾碼後相同的 MOD：列出來給使用者選，不預設取代', async () => {
  const old = put('大世界/packages_-_poploong_599fd', null);
  put('大世界/別的東西', null);
  pages[761764] = { name: 'Poploong delivery', at: T, files: [file(1949415, 'packages - poploong.zip')] };
  const j = await ready((await call('online:download', 'EFMI', 'gamebanana', '761764', '1949415')).id);
  assert.equal(j.replacePath, null);
  const { list } = await call('jobs:replaceChoices', j.id);
  assert.deepEqual(list.map((c) => [c.path, c.why, c.category]), [[old, 'name', '大世界']]);
  await call('jobs:install', j.id, { replace: true, replacePath: old });
  assert.equal(bodyOf(old), '新檔案');
  assert.equal(metaOf(old).fileId, '1949415');
  await assert.rejects(async () => call('jobs:install', (await ready((await call('online:download', 'EFMI', 'gamebanana', '761764', '1949415')).id)).id, { replace: true, replacePath: path.join(root, 'src') }), /找不到要取代/, '清單以外的路徑不收');
});

test('連結線上來源：確定才寫入；選舊檔案查得到更新；可以解除；下載安裝的不能改', async () => {
  const dir = put('武器/泡泡', null);
  pages[20] = { name: '泡泡', at: T + 100, files: [file(3, 'bubble_v3.zip', T + 90)], archived: [file(1, 'bubble_v1.zip', T)] };
  await assert.rejects(call('link:lookup', 'EFMI', 'https://example.com/mods/20'), /看不懂/);
  pages[21] = { ...pages[20], game: 8552 };
  await assert.rejects(call('link:lookup', 'EFMI', 'https://gamebanana.com/mods/21'), /不是目前這款/);
  const p = await call('link:lookup', 'EFMI', 'https://gamebanana.com/mods/20');
  assert.deepEqual([p.files[0].id, p.archived[0].id], ['3', '1']);
  assert.equal(fs.existsSync(path.join(dir, '.modhub.json')), false, '讀網址不會寫入');
  await assert.rejects(call('link:set', 'EFMI', path.join(root, 'src'), { source: 'gamebanana', modId: '20' }), /找不到這個 MOD/);
  await call('link:set', 'EFMI', dir, { source: 'gamebanana', modId: '20', fileId: '1' });
  assert.equal(bodyOf(dir), '武器/泡泡');
  const r = (await call('updates:check', 'EFMI')).results[dir];
  assert.deepEqual([r.hasUpdate, r.newFile.id], [true, '3']);
  await call('link:remove', 'EFMI', dir);
  assert.equal(fs.existsSync(path.join(dir, '.modhub.json')), false);

  const own = put('武器/下載的', { modId: '20', fileId: '3', fileName: 'bubble_v3.zip' });
  await assert.rejects(call('link:set', 'EFMI', own, { source: 'gamebanana', modId: '20', fileId: '1' }), /已經有來源/);
  await assert.rejects(async () => call('link:remove', 'EFMI', own), /自己連結的/);
});

test('連結時不確定是哪個檔案：頁面後來有更新只提示，不算可更新，按更新要自己選', async () => {
  const dir = put('武器/泡泡', null);
  pages[20] = { name: '泡泡', at: T, files: [file(1, 'bubble.zip')] };
  await call('link:lookup', 'EFMI', 'gamebanana.com/mods/20');
  await call('link:set', 'EFMI', dir, { source: 'gamebanana', modId: '20', fileId: null });
  assert.equal((await call('updates:check', 'EFMI')).results[dir].pageUpdated || false, false);
  pages[20].at = T + 9000;
  const r = (await call('updates:check', 'EFMI')).results[dir];
  assert.deepEqual([r.hasUpdate, r.pageUpdated, r.state], [false, true, 'unsure']);
  assert.equal((await call('updates:start', 'EFMI', dir)).choose, true);
  assert.equal((await call('jobs:list')).length, 0);
});

test('補預覽圖：勾選了、而且原本沒有圖才補，不蓋掉既有的圖', async () => {
  const dir = put('武器/有圖', null);
  write(path.join(dir, 'preview.jpg'), '我的圖');
  pages[20] = { name: '泡泡', at: T, files: [file(1, 'a.zip')] };
  await call('link:lookup', 'EFMI', 'gamebanana.com/mods/20');
  await call('link:set', 'EFMI', dir, { source: 'gamebanana', modId: '20', fileId: '1', preview: true });
  assert.equal(fs.readFileSync(path.join(dir, 'preview.jpg'), 'utf8'), '我的圖');
});

test('同一個檔案裝了兩份，要取代的那份不見了：不能拿另一份頂替；改名的仍找得回來', () => {
  const inst = require('../electron/installed-mods.cjs');
  const m = (p) => ({ path: p, origin: { source: 'gamebanana', modId: '1', fileId: '9' } });
  const [a, b] = [m('D:/Mods/A'), m('D:/Mods/B')];
  const job = { source: 'gamebanana', modId: '1', ...inst.replaceFields(a, [a, b]) };
  assert.equal(inst.findReplaced([b], job), null);
  const alone = { source: 'gamebanana', modId: '1', ...inst.replaceFields(a, [a]) };
  assert.equal(inst.findReplaced([m('D:/Mods/改過名')], alone).path, 'D:/Mods/改過名');
});

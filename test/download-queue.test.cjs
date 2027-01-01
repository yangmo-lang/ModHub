// 下載排隊、暫停與移除、Premium 續傳、看不懂的 nxm 連結、裝好之後的收尾（假的 Electron 與 Nexus）
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const Module = require('node:module');
const { run7z } = require('../electron/installer.cjs');

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'mh-queue-'));
const boxes = [];
const load = Module._load;
Module._load = function fake(req, ...rest) {
  if (req === 'electron') {
    return {
      app: { getPath: () => root, isPackaged: true, isDefaultProtocolClient: () => false },
      BrowserWindow: { getAllWindows: () => [] }, shell: { trashItem: async () => {} }, dialog: { showErrorBox: (_t, m) => boxes.push(m) },
      safeStorage: { decryptString: (b) => b.toString() },
    };
  }
  return load.call(this, req, ...rest);
};
const online = require('../electron/online.cjs');
const nexus = require('../electron/sources/nexus.cjs');

const mods = path.join(root, 'Mods');
fs.mkdirSync(mods);
const handlers = new Map();
const api = online.register({ handle: (c, fn) => handlers.set(c, fn) }, {
  getSettings: () => ({ nexusKeyEnc: Buffer.from('k').toString('base64'), nexusPremium: true }), saveSettings: () => {},
  modsDirFor: () => mods, scanOptions: () => ({}), matcherFor: () => ({ c: null }), focusMain: () => {},
});
const call = async (c, ...a) => handlers.get(c)(null, ...a);
const jobOf = async (id) => (await call('jobs:list')).find((j) => j.id === id);
async function until(id, status) {
  for (let i = 0; i < 400; i++) {
    if ((await jobOf(id))?.status === status) return jobOf(id);
    await new Promise((r) => setTimeout(r, 10));
  }
  throw new Error(`等不到 ${status}：${JSON.stringify(await jobOf(id))}`);
}
const start = (fileId) => call('online:download', 'SRMI', 'nexus', '5', String(fileId));

const net = { hold: false, linkWait: null, expired: false, links: [], open: [] };
let archive;
const realFetch = global.fetch;
global.fetch = async (url, init) => {
  const u = new URL(String(url));
  const json = (o, status = 200) => new Response(JSON.stringify(o), { status, headers: { 'content-type': 'application/json' } });
  if (u.pathname === '/v2/graphql') {
    return json({ data: { game: { id: 1 }, mods: { nodes: [{ modId: 5, name: 'M' }] }, modFiles: Array.from({ length: 9 }, (_, i) => ({ fileId: i + 1, name: `f${i + 1}`, sizeInBytes: 10, date: 1 })) } });
  }
  if (u.pathname.endsWith('download_link.json')) {
    net.links.push(u.search);
    await net.linkWait;
    if (net.expired && u.search) return json({ message: 'expired' }, 410);
    return json([{ URI: `https://files.invalid/${/files\/(\d+)\//.exec(u.pathname)[1]}.zip` }]);
  }
  net.open.push(u.pathname.slice(1, -4));
  const buf = fs.readFileSync(archive);
  if (!net.hold) return new Response(buf, { headers: { 'content-length': String(buf.length) } });
  return new Response(new ReadableStream({ start(c) { init.signal.addEventListener('abort', () => c.error(init.signal.reason)); } }), { headers: { 'content-length': String(buf.length) } });
};
test.before(async () => {
  const src = path.join(root, 'src', 'Skin');
  fs.mkdirSync(src, { recursive: true });
  fs.writeFileSync(path.join(src, 'mod.ini'), '[TextureOverrideA]\nhash = 12345678\n');
  archive = path.join(root, 'pack.zip');
  await run7z(['a', archive, src, '-bd', '-bso0', '-bsp0']);
});
test.beforeEach(() => Object.assign(net, { hold: false, linkWait: null, expired: false, links: [], open: [] }));
test.afterEach(async () => { // 每個測試收乾淨，名額才不會被占著
  for (const j of await call('jobs:list')) await call('jobs:cancel', j.id);
  await new Promise((r) => setTimeout(r, 50));
  for (const j of await call('jobs:list')) await call('jobs:cancel', j.id);
});
test.after(() => { global.fetch = realFetch; Module._load = load; fs.rmSync(root, { recursive: true, force: true }); });

test('同時最多下載 3 個：其他的等待中、照順序輪到；等的時候可以暫停、取消、再繼續', async () => {
  net.hold = true;
  const ids = [];
  for (let i = 1; i <= 7; i++) ids.push((await start(i)).id);
  await until(ids[2], 'downloading');
  const status = async () => Promise.all(ids.map(async (id) => (await jobOf(id))?.status));
  assert.deepEqual(await status(), [...Array(3).fill('downloading'), ...Array(4).fill('queued')]);
  while (net.open.length < 3) await new Promise((r) => setTimeout(r, 5));
  assert.deepEqual(net.open, ['1', '2', '3']);

  assert.equal(await call('jobs:pause', ids[3]), true);
  await until(ids[3], 'paused');
  await call('jobs:cancel', ids[4]);
  await until(ids[4], 'cancelled');
  await call('jobs:cancel', ids[0]);
  await until(ids[5], 'downloading'); // 4 暫停、5 取消了，輪到 6
  assert.equal((await jobOf(ids[6])).status, 'queued');
  await call('jobs:resume', ids[3]);
  assert.equal((await jobOf(ids[3])).status, 'queued', '繼續的排到最後面');
  net.hold = false;
  await call('jobs:cancel', ids[1]);
  await until(ids[6], 'ready');
  await until(ids[3], 'ready');
  assert.deepEqual(net.open, ['1', '2', '3', '6', '7', '4']);
});

test('等待中的時候又從網頁按一次：輪到時用新的連結', async () => {
  net.hold = true;
  const first = [];
  for (let i = 1; i <= 3; i++) first.push((await start(i)).id);
  const q = await start(4);
  await api.handleNxm('nxm://honkaistarrail/mods/5/files/4?key=new&expires=9');
  assert.equal((await call('jobs:list')).length, 4);
  net.hold = false;
  await call('jobs:cancel', first[0]);
  await until(q.id, 'ready');
  assert.equal(net.links.at(-1), '?key=new&expires=9');
});

test('按了暫停又馬上按移除：以移除為準', async () => {
  let go;
  net.linkWait = new Promise((r) => { go = r; });
  const { id } = await start(1);
  const paused = call('jobs:pause', id); // 不等它停好就按移除（停下來很快，等了就變成移除「已暫停」的）
  await call('jobs:cancel', id);
  assert.equal(await paused, true);
  assert.equal(await call('jobs:pause', id), false, '已經要移除的不能再變成暫停');
  go();
  await until(id, 'cancelled');
});

test('Premium 從網頁開始的下載，連結過期後按「繼續」重新要一個連結', async () => {
  net.hold = true;
  await api.handleNxm('nxm://honkaistarrail/mods/5/files/1?key=old&expires=1');
  const { id } = (await call('jobs:list'))[0];
  while (!net.open.length) await new Promise((r) => setTimeout(r, 5));
  await call('jobs:pause', id);
  await until(id, 'paused');
  Object.assign(net, { hold: false, expired: true });
  await call('jobs:resume', id);
  await until(id, 'ready');
  assert.deepEqual(net.links, ['?key=old&expires=1', '']);
});

test('nxm 連結：沒有 key 的照常下載、不送出 null；合集和看不懂的要說明', async () => {
  assert.deepEqual(nexus.parseNxm('nxm://honkaistarrail/mods/5/files/9'), { domain: 'honkaistarrail', modId: '5', fileId: '9', key: null, expires: null });
  await api.handleNxm('nxm://honkaistarrail/mods/5/files/1?user_id=3');
  await until((await call('jobs:list'))[0].id, 'ready');
  assert.deepEqual(net.links, ['']);
  await api.handleNxm('nxm://honkaistarrail/collections/abc/revisions/3');
  assert.match(boxes.at(-1), /合集/);
  await api.handleNxm('nxm://怪東西');
  assert.match(boxes.at(-1), /看不懂/);
});

test('MOD 搬進去之後才磁碟滿：算裝好了，來源補記得上就補，補不上寫在項目上', async (t) => {
  const write = fs.writeFileSync;
  let fails = 1;
  t.mock.method(fs, 'writeFileSync', (f, ...a) => {
    if (String(f).endsWith('.modhub.json') && fails-- > 0) throw Object.assign(new Error('ENOSPC: no space left on device, write'), { code: 'ENOSPC' });
    return write(f, ...a);
  });
  t.mock.method(console, 'warn', () => {});
  let { id } = await start(1);
  await until(id, 'ready');
  let target = await call('jobs:install', id, { folderName: 'Skin' });
  assert.deepEqual([(await jobOf(id)).status, (await jobOf(id)).note], ['done', undefined]);
  assert.equal(JSON.parse(fs.readFileSync(path.join(target, '.modhub.json'), 'utf8')).fileId, '1');

  fails = 9;
  ({ id } = await start(2));
  await until(id, 'ready');
  target = await call('jobs:install', id, { folderName: 'Other' });
  const j = await jobOf(id);
  assert.deepEqual([j.status, j.error, j.installedPath], ['done', undefined, target]);
  assert.match(j.note, /沒有記到線上來源/);
  assert.equal(fs.existsSync(path.join(target, '.modhub.json')), false);
  assert.deepEqual(fs.readdirSync(mods).sort(), ['Other', 'Skin']);
});

// 下載 → 安裝整條路實測時找到的問題（假的 Electron 與 Nexus / 檔案伺服器）
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const Module = require('node:module');
const { run7z } = require('../electron/installer.cjs');

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'mh-dl-'));
const boxes = []; // 跳出來的錯誤視窗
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

const mods = path.join(root, 'Mods');
fs.mkdirSync(mods, { recursive: true });
const handlers = new Map();
const api = online.register({ handle: (c, fn) => handlers.set(c, fn) }, {
  getSettings: () => ({ nexusKeyEnc: Buffer.from('k').toString('base64') }), saveSettings: () => {},
  modsDirFor: () => mods, scanOptions: () => ({}), matcherFor: () => ({ c: null }), focusMain: () => {},
});
const call = (c, ...a) => handlers.get(c)(null, ...a);
const jobs = () => call('jobs:list');
async function until(pred) {
  for (let i = 0; i < 400; i++) {
    const j = (await jobs()).find(pred);
    if (j) return j;
    await new Promise((r) => setTimeout(r, 25));
  }
  throw new Error(`等不到：${JSON.stringify(await jobs())}`);
}

async function zip(name, files) {
  const src = fs.mkdtempSync(path.join(root, 'src-'));
  for (const [rel, text] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(src, rel)), { recursive: true });
    fs.writeFileSync(path.join(src, rel), text);
  }
  const out = path.join(root, name);
  await run7z(['a', out, path.join(src, '*'), '-bd', '-bso0', '-bsp0']);
  return out;
}

let archive;
let scan = {}; // Nexus 回報的掃毒狀態
const realFetch = global.fetch;
global.fetch = async (url) => {
  const u = new URL(String(url));
  const json = (o, status = 200) => new Response(JSON.stringify(o), { status, headers: { 'content-type': 'application/json' } });
  if (u.pathname === '/v2/graphql') {
    return json({ data: { game: { id: 1 }, mods: { nodes: [{ modId: 5, name: '多版本', updatedAt: '2026-01-01T00:00:00Z' }] }, modFiles: [{ fileId: 9, name: '紅色版 v1', sizeInBytes: 10, date: 1, ...scan }] } });
  }
  if (u.pathname.endsWith('download_link.json')) {
    if (u.searchParams.get('key') !== 'good') return json({ message: 'This link has expired' }, 410);
    return json([{ URI: 'https://files.invalid/pack.zip' }]);
  }
  if (u.hostname === 'files.invalid') {
    const buf = fs.readFileSync(archive);
    return new Response(buf, { headers: { 'content-length': String(buf.length) } });
  }
  throw new TypeError('fetch failed');
};
test.after(() => { global.fetch = realFetch; Module._load = load; fs.rmSync(root, { recursive: true, force: true }); });

test('免費會員的 nxm 連結過期：暫停並請他回網頁再按一次，新連結接著下載；安裝記下檔名與選的版本', async () => {
  archive = await zip('pack.zip', { 'Pack/紅/mod.ini': '1', 'Pack/藍/mod.ini': '2' });
  const link = (key) => `nxm://honkaistarrail/mods/5/files/9?key=${key}&expires=1`;
  await api.handleNxm(link('old'));
  let j = await until((x) => x.needsLink);
  assert.equal(j.status, 'paused');
  assert.match(j.note, /Mod Manager Download/);
  assert.match(j.pageUrl, /mods\/5\?tab=files&file_id=9/);
  assert.equal(j.error, undefined);

  await api.handleNxm(link('good'));
  j = await until((x) => x.status === 'ready');
  const target = await call('jobs:install', j.id, { variant: '紅', folderName: '紅色版' });
  const meta = JSON.parse(fs.readFileSync(path.join(target, '.modhub.json'), 'utf8'));
  assert.equal(meta.fileName, '紅色版 v1');
  assert.equal(meta.variant, '紅');

  // 更新時：安裝視窗拿得到上次選的版本
  await api.handleNxm(link('good'));
  j = await until((x) => x.status === 'ready' && x.replacePath);
  assert.equal(j.replaceVariant, '紅');
  await call('jobs:cancel', j.id);
});

test('空的壓縮檔：直接說沒有檔案，不要裝出一個空資料夾', async () => {
  const empty = path.join(root, '空的.zip');
  fs.writeFileSync(empty, Buffer.from(`504b0506${'00'.repeat(18)}`, 'hex'));
  call('local:fromPaths', 'SRMI', [empty]);
  const j = await until((x) => x.title === '空的' && x.status === 'error');
  assert.equal(j.error, '壓縮檔裡沒有任何檔案');
});

test('Nexus 的掃毒結果：帶出狀態與報告；被隔離、還在掃的不下載', async () => {
  const vt = 'https://www.virustotal.com/gui/file/abc';
  const file = async (s) => { scan = s; return (await call('online:details', 'SRMI', 'nexus', '5')).files[0]; };
  let f = await file({ scannedV2: 'VERIFIED', reportLink: vt });
  assert.deepEqual([f.scan, f.scanUrl], ['clean', vt]);
  assert.match(f.scanUrl, online.ALLOWED_EXTERNAL); // 按「看報告」打得開
  f = await file({ scannedV2: 'NOT_SCANNED', reportLink: 'https://example.com/x' }); // 只認 VirusTotal 的網址
  assert.deepEqual([f.scan, f.scanUrl], ['unscanned', '']);
  assert.equal((await file({ scannedV2: '以後新增的' })).scan, '');

  const before = (await jobs()).length;
  scan = { scannedV2: 'QUARANTINED', reportLink: vt };
  await assert.rejects(call('online:download', 'SRMI', 'nexus', '5', '9'), /已被隔離/);
  await api.handleNxm('nxm://honkaistarrail/mods/5/files/9?key=good&expires=1');
  assert.match(boxes.at(-1), /已被隔離/);
  scan = { scannedV2: 'QUEUED' };
  await assert.rejects(call('online:download', 'SRMI', 'nexus', '5', '9'), /還在 Nexus 掃毒/);
  assert.equal((await jobs()).length, before);
  scan = {};
});

test('問下載連結時伺服器不回應：按暫停、取消馬上停；晚回來的舊結果不會蓋掉後來的', async () => {
  const before = global.fetch;
  const links = []; // 每次問連結的回應，由測試決定何時回
  global.fetch = async (url, init) => (String(url).includes('download_link.json') ? new Promise((ok) => { links.push((name) => ok(new Response(JSON.stringify([{ URI: `https://files.invalid/${name}` }])))); }) : before(url, init));
  const asked = async (n) => { for (let i = 0; links.length < n && i < 200; i++) await new Promise((r) => setTimeout(r, 10)); assert.equal(links.length, n); };
  const tick = () => new Promise((r) => setTimeout(r, 50));
  try {
    await api.handleNxm('nxm://honkaistarrail/mods/5/files/9?key=good&expires=1');
    await asked(1);
    const { id } = await until((x) => x.status === 'downloading');
    const now = async () => (await jobs()).find((x) => x.id === id);
    await call('jobs:pause', id);
    await tick();
    assert.equal((await now()).status, 'paused');

    await call('jobs:resume', id);
    await asked(2);
    const { fileName } = await now();
    links[0]('old.zip');
    await tick();
    assert.deepEqual([(await now()).status, (await now()).fileName], ['downloading', fileName]);
    links[1]('new.zip');
    assert.equal((await until((x) => x.id === id && x.status === 'ready')).fileName, 'new.zip');
    await call('jobs:cancel', id);

    await api.handleNxm('nxm://honkaistarrail/mods/5/files/9?key=good&expires=1');
    await asked(3);
    const j = await until((x) => x.status === 'downloading');
    await call('jobs:cancel', j.id);
    await tick();
    links[2]('late.zip');
    await tick();
    const end = (await jobs()).find((x) => x.id === j.id);
    assert.deepEqual([end.status, end.fileName], ['cancelled', j.fileName]);
  } finally { global.fetch = before; }
});

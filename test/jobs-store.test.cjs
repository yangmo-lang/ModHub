// 下載清單跨重啟保留：存什麼、讀回來怎麼接、暫存清理、安裝到一半的判斷
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');
const Module = require('node:module');
const { execFileSync } = require('node:child_process');
const store = require('../electron/jobs-store.cjs');

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'mh-store-'));
const write = (file, text = 'x') => { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, text); };
const rec = (over) => ({ id: crypto.randomUUID(), gameId: 'SRMI', source: 'gamebanana', modId: '1', fileId: '2', title: 't', fileName: 'a.zip', status: 'downloading', updatedAt: Date.now(), ...over });

test('不寫入連結、密碼、金鑰；裝完和清掉暫存的失敗不留', () => {
  const r = store.toRecord({ ...rec(), _getUrl: () => 'https://x/?key=SECRET', _opts: { password: 'SECRET', headers: { apikey: 'SECRET' }, md5: 'abc' } });
  assert.ok(!JSON.stringify(r).includes('SECRET'));
  assert.equal(r.md5, 'abc');
  assert.equal(store.keepable({ status: 'done' }), false);
  assert.equal(store.keepable({ status: 'error' }), false);
  assert.equal(store.keepable({ status: 'error', resumable: true }), true);
});

test('被改過的存檔：不合理的欄位丟掉，超過 14 天的清掉', () => {
  const file = path.join(tmp(), 'download-jobs.json');
  write(file, JSON.stringify({ jobs: [
    rec({ id: '../../x' }),
    rec({ source: 'local', localPath: 'relative.zip' }),
    rec({ source: 'local', localPath: path.resolve('secret.txt') }),
    rec({ updatedAt: Date.now() - store.MAX_AGE_MS - 1 }),
    rec({ archiveName: '..\\..\\evil.zip', stagingName: '..\\..', localPath: 'C:\\x.zip' }),
  ] }));
  const { records, readable } = store.load(file);
  assert.equal(readable, true);
  assert.equal(records.length, 1);
  assert.equal(records[0].archiveName, undefined);
  assert.equal(records[0].stagingName, undefined);
  assert.equal(records[0].localPath, undefined);
});

test('清單壞掉時回報讀不出來（暫存先不刪）', () => {
  const file = path.join(tmp(), 'download-jobs.json');
  write(file, '{壞掉');
  assert.equal(store.load(file).readable, false);
});

test('安裝到一半：依磁碟狀況判斷，不刪可能裝好的東西', () => {
  const d = tmp();
  const modsRoot = path.join(d, 'Mods');
  const stagingDir = path.join(d, 'staging', 's');
  const backupsRoot = path.join(d, 'backups');
  const o = { modsRoot, stagingDir, backupsRoot };
  const target = path.join(modsRoot, 'A');
  const backupPath = path.join(backupsRoot, 'SRMI', 'A-1');
  const plan = { target, sourceRel: 'A' };
  fs.mkdirSync(modsRoot, { recursive: true });
  write(path.join(stagingDir, 'A', 'mod.ini'));
  assert.equal(store.recoverInstall(plan, o), 'ready');
  // 舊版移走了、新版還沒搬：放回原位
  write(path.join(backupPath, 'old.ini'));
  assert.equal(store.recoverInstall({ ...plan, backupPath }, o), 'ready');
  assert.ok(fs.existsSync(path.join(target, 'old.ini')));
  // 兩邊都有（跨磁碟複製到一半）：都留著
  assert.equal(store.recoverInstall(plan, o), 'broken');
  assert.ok(fs.existsSync(target) && fs.existsSync(path.join(stagingDir, 'A')));
  // 暫存搬走了、目標在：已經裝好
  fs.rmSync(path.join(stagingDir, 'A'), { recursive: true });
  assert.equal(store.recoverInstall(plan, o), 'done');
  // 被改過的路徑不動
  assert.equal(store.recoverInstall({ ...plan, target: path.join(d, 'outside') }, o), 'broken');
});

// ---- 整個流程：用假的 electron 啟動兩次 online.cjs ----
function boot(userData, mods, settled = [], api = {}) {
  const load = Module._load;
  Module._load = function fake(req, ...rest) {
    if (req === 'electron') return { app: { getPath: () => userData, isPackaged: true, isDefaultProtocolClient: () => false }, BrowserWindow: { getAllWindows: () => [] }, shell: {}, dialog: {}, safeStorage: {} };
    return load.call(this, req, ...rest);
  };
  try {
    delete require.cache[require.resolve('../electron/online.cjs')];
    const handlers = new Map();
    Object.assign(api, require('../electron/online.cjs').register({ handle: (c, fn) => handlers.set(c, fn) }, {
      getSettings: () => ({}), saveSettings: () => {}, modsDirFor: () => mods, scanOptions: () => ({}), matcherFor: () => ({ c: null }),
      onJobSettled: (j) => settled.push(j),
    }));
    return (channel, ...args) => handlers.get(channel)(null, ...args);
  } finally {
    Module._load = load;
  }
}
const until = async (fn) => { for (let i = 0; i < 200; i++) { if (await fn()) return; await new Promise((r) => setTimeout(r, 25)); } throw new Error('等不到'); };
const makeZip = (file) => execFileSync('python', ['-I', '-c', "import sys,zipfile\nz=zipfile.ZipFile(sys.argv[1],'w')\nz.writestr('Skin/mod.ini','[x]')\nz.close()", file]);

test('重開後：解壓好的回到可安裝；暫存不完整重新解壓；沒人要的暫存才刪', async () => {
  const d = tmp();
  const ud = path.join(d, 'ud');
  const zip = path.join(d, 'm.zip');
  makeZip(zip);
  const first = boot(ud, path.join(d, 'Mods'));
  first('local:fromPaths', 'SRMI', [zip]);
  await until(async () => (await first('jobs:list'))[0].status === 'ready');
  write(path.join(ud, 'staging', 'orphan', 'x'));

  const settled = [];
  const second = boot(ud, path.join(d, 'Mods'), settled);
  let [j] = await second('jobs:list');
  assert.equal(j.status, 'ready');
  assert.equal(j.analysis.iniCount, 1);
  assert.ok(!fs.existsSync(path.join(ud, 'staging', 'orphan')));

  // 暫存被清掉一部分 → 重新解壓
  const staging = path.join(ud, 'staging');
  fs.rmSync(path.join(staging, fs.readdirSync(staging)[0]), { recursive: true });
  const third = boot(ud, path.join(d, 'Mods'), settled);
  await until(async () => (await third('jobs:list'))[0].status === 'ready');
  assert.equal(settled.length, 0, '重開不重複通知');

  // 壓縮檔也不見了 → 講清楚
  fs.rmSync(staging, { recursive: true });
  fs.rmSync(zip);
  [j] = await boot(ud, path.join(d, 'Mods'))('jobs:list');
  assert.equal(j.status, 'error');
  assert.match(j.error, /找不到原本的壓縮檔/);
});

test('重開後：沒下載完的顯示已暫停、保留 .part；Nexus 免費會員要回網頁', async () => {
  const d = tmp();
  const ud = path.join(d, 'ud');
  const gb = rec();
  const nx = rec({ source: 'nexus' });
  for (const r of [gb, nx]) write(path.join(ud, 'downloads', r.id, 'a.zip.part'), '12345');
  write(path.join(ud, 'downloads', 'orphan', 'b.part'));
  write(path.join(ud, 'download-jobs.json'), JSON.stringify({ jobs: [gb, nx] }));
  const call = boot(ud, path.join(d, 'Mods'));
  const list = await call('jobs:list');
  const a = list.find((x) => x.id === gb.id);
  const b = list.find((x) => x.id === nx.id);
  assert.equal(a.status, 'paused');
  assert.equal(a.received, 5);
  assert.equal(b.needsLink, true);
  assert.match(b.pageUrl, /^https:\/\/www\.nexusmods\.com\/honkaistarrail\/mods\/1\?/);
  assert.equal(await call('jobs:resume', nx.id), false);
  assert.ok(fs.existsSync(path.join(ud, 'downloads', gb.id, 'a.zip.part')));
  assert.ok(!fs.existsSync(path.join(ud, 'downloads', 'orphan')));
  await call('jobs:cancel', gb.id);
  assert.ok(!fs.existsSync(path.join(ud, 'downloads', gb.id)));
  assert.equal((await boot(ud, path.join(d, 'Mods'))('jobs:list')).length, 1);
});

test('啟動時清單被占用：讀到之前不能清暫存；放開後自己重讀，上次的工作要留著', async (t) => {
  const d = tmp();
  const ud = path.join(d, 'ud');
  const old = rec({ status: 'paused' });
  const file = path.join(ud, 'download-jobs.json');
  write(file, JSON.stringify({ jobs: [old] }));
  const real = fs.readFileSync;
  let locked = true;
  t.mock.method(fs, 'readFileSync', (p, ...r) => { if (locked && p === file) throw Object.assign(new Error('EBUSY'), { code: 'EBUSY' }); return real(p, ...r); });
  const api = {};
  boot(ud, path.join(d, 'Mods'), [], api);
  assert.equal(api.tempInUse(), null);
  locked = false;
  await until(() => api.tempInUse()); // 沒有新的工作也會自己重讀
  assert.deepEqual([...api.tempInUse().downloads], [old.id]);
});

test('啟動時清單被占用：暫存不刪；之後新增的工作和上次的合在一起存', async (t) => {
  const d = tmp();
  const ud = path.join(d, 'ud');
  const old = rec({ status: 'paused' });
  const file = path.join(ud, 'download-jobs.json');
  const part = path.join(ud, 'downloads', old.id, 'a.zip.part');
  write(part, '12345');
  write(file, JSON.stringify({ jobs: [old] }));
  const zip = path.join(d, 'm.zip');
  makeZip(zip);
  const real = fs.readFileSync;
  let locked = true;
  t.mock.method(fs, 'readFileSync', (p, ...r) => { if (locked && p === file) throw Object.assign(new Error('EBUSY'), { code: 'EBUSY' }); return real(p, ...r); });
  const ids = () => JSON.parse(real(file, 'utf8')).jobs.map((j) => j.id);
  const call = boot(ud, path.join(d, 'Mods'));
  assert.ok(fs.existsSync(part));
  call('local:fromPaths', 'SRMI', [zip]);
  await until(async () => (await call('jobs:list'))[0].status === 'ready');
  assert.deepEqual(ids(), [old.id], '還讀不到就不寫');
  locked = false;
  await until(() => ids().length === 2); // 沒有新的進度也會自己補存
  assert.equal(ids()[0], old.id);
  const list = await boot(ud, path.join(d, 'Mods'))('jobs:list');
  assert.deepEqual(list.map((j) => j.status).sort(), ['paused', 'ready']);
  assert.ok(fs.existsSync(part));
});

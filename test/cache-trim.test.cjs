const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { trimCaches, folderSize, MAIN_LIMIT, LOGIN_LIMIT, PARTITION_LIMIT } = require('../electron/cache-trim.cjs');

const MB = 1024 * 1024;

function setup(t, sizes, code = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mh-cache-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  for (const n of Object.keys(sizes)) if (n !== 'default') fs.mkdirSync(path.join(dir, 'Partitions', n), { recursive: true });
  const codeDir = (n) => path.join(dir, 'Partitions', n, 'Code Cache');
  for (const [n, size] of Object.entries(code)) {
    fs.mkdirSync(path.join(codeDir(n), 'js'), { recursive: true });
    fs.writeFileSync(path.join(codeDir(n), 'js', 'a'), Buffer.alloc(size));
  }
  const cleared = [];
  const codeCleared = [];
  const opened = [];
  const ses = (n) => ({
    name: n,
    getCacheSize: async () => { if (sizes[n] === 'bad') throw new Error('壞了'); return sizes[n]; },
    clearCache: async () => { cleared.push(n); },
    clearCodeCaches: async (o) => { assert.deepEqual(o, { urls: [] }); codeCleared.push(n); fs.rmSync(path.join(codeDir(n), 'js'), { recursive: true, force: true }); },
  });
  const session = { defaultSession: ses('default'), fromPartition: (p) => { const n = p.replace('persist:', ''); opened.push(n); return ses(n); } };
  return { session, userDataDir: dir, cleared, codeCleared, opened };
}

test('超過上限才清，各分區分開算', async (t) => {
  const s = setup(t, { default: MAIN_LIMIT + 1, 'modhub-hoyolab': LOGIN_LIMIT, zmdmap: PARTITION_LIMIT + 5 });
  assert.equal(await trimCaches(s), MAIN_LIMIT + 1 + PARTITION_LIMIT + 5);
  assert.deepEqual(s.cleared, ['default', 'zmdmap']);
  assert.deepEqual(s.codeCleared, ['zmdmap']); // 主畫面的程式碼快取不動
});

test('登入分區上限較低，HTTP 快取加程式碼快取一起算；地圖、藍圖維持 50 MB', async (t) => {
  const s = setup(t, { default: 0, 'modhub-hoyolab': 10 * MB, 'modhub-blueprints': 30 * MB, zmdmap: 30 * MB },
    { 'modhub-hoyolab': 16 * MB, zmdmap: 1 * MB });
  assert.equal(await trimCaches(s), 26 * MB);
  assert.deepEqual(s.cleared, ['modhub-hoyolab']);
  assert.deepEqual(s.codeCleared, ['modhub-hoyolab']);
});

test('分區有視窗開著時不清', async (t) => {
  const s = setup(t, { default: 0, 'modhub-a': PARTITION_LIMIT, 'modhub-b': PARTITION_LIMIT });
  await trimCaches({ ...s, isBusy: (ses) => ses.name === 'modhub-a' });
  assert.deepEqual(s.cleared, ['modhub-b']);
});

test('不是 ModHub 的分區不碰；沒有 Partitions 資料夾也可以', async (t) => {
  const s = setup(t, { default: 0, other: PARTITION_LIMIT * 9 });
  assert.equal(await trimCaches(s), 0);
  assert.deepEqual(s.opened, []);
  assert.equal(await trimCaches({ ...s, userDataDir: path.join(s.userDataDir, 'nope') }), 0);
  assert.equal(await folderSize(path.join(s.userDataDir, 'nope')), 0);
});

test('離線時不清；一個分區失敗不影響其他', async (t) => {
  const s = setup(t, { default: MAIN_LIMIT * 2, 'modhub-a': 'bad', 'modhub-b': PARTITION_LIMIT * 2 });
  assert.equal(await trimCaches({ ...s, isOnline: () => false }), 0);
  assert.deepEqual(s.cleared, []);
  const warn = console.warn;
  console.warn = () => {};
  try { await trimCaches(s); } finally { console.warn = warn; }
  assert.deepEqual(s.cleared, ['default', 'modhub-b']);
});

test('影片分區和地圖一樣 50 MB，影片視窗開著時不清', async (t) => {
  const s = setup(t, { default: 0, 'modhub-video': PARTITION_LIMIT + 1 });
  assert.equal(await trimCaches({ ...s, isBusy: () => true }), 0);
  assert.equal(await trimCaches(s), PARTITION_LIMIT + 1);
});

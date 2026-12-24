const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { trimCaches, MAIN_LIMIT, PARTITION_LIMIT } = require('../electron/cache-trim.cjs');

function setup(t, sizes) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mh-cache-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  for (const n of Object.keys(sizes)) if (n !== 'default') fs.mkdirSync(path.join(dir, 'Partitions', n), { recursive: true });
  const cleared = [];
  const opened = [];
  const ses = (n) => ({
    getCacheSize: async () => { if (sizes[n] === 'bad') throw new Error('壞了'); return sizes[n]; },
    clearCache: async () => { cleared.push(n); },
  });
  const session = { defaultSession: ses('default'), fromPartition: (p) => { const n = p.replace('persist:', ''); opened.push(n); return ses(n); } };
  return { session, userDataDir: dir, cleared, opened };
}

test('超過上限才清，各分區分開算', async (t) => {
  const s = setup(t, { default: MAIN_LIMIT + 1, 'modhub-hoyolab': PARTITION_LIMIT, zmdmap: PARTITION_LIMIT + 5 });
  assert.equal(await trimCaches(s), MAIN_LIMIT + 1 + PARTITION_LIMIT + 5);
  assert.deepEqual(s.cleared, ['default', 'zmdmap']);
});

test('不是 ModHub 的分區不碰；沒有 Partitions 資料夾也可以', async (t) => {
  const s = setup(t, { default: 0, other: PARTITION_LIMIT * 9 });
  assert.equal(await trimCaches(s), 0);
  assert.deepEqual(s.opened, []);
  assert.equal(await trimCaches({ ...s, userDataDir: path.join(s.userDataDir, 'nope') }), 0);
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

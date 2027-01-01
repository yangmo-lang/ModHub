const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const u = require('../electron/mod-updates.cjs');

test('isNewer：遠端晚 1 分鐘以上才算有更新', () => {
  assert.equal(u.isNewer(1000 + 60001, 1000), true);
  assert.equal(u.isNewer(1000 + 60000, 1000), false);
  assert.equal(u.isNewer(0, 1000), false);
  assert.equal(u.isNewer(5000, 0), false); // 沒記錄安裝時的版本時間，不亂報
});

test('checkAll：只查有線上來源的 MOD，個別失敗不影響其他', async () => {
  const installed = [
    { path: 'A', name: 'A', origin: { source: 'gamebanana', modId: '1', updatedAt: 1000, version: '1.0' } },
    { path: 'B', name: 'B', origin: { source: 'nexus', modId: '2', updatedAt: 5_000_000 } },
    { path: 'C', name: 'C', origin: { source: 'gamebanana', modId: '3', updatedAt: 1000 } },
    { path: 'D', name: 'D', origin: { source: 'local' } },
    { path: 'E', name: 'E', origin: null },
  ];
  const calls = [];
  const r = await u.checkAll(installed, async ({ source, modId }) => {
    calls.push(`${source}:${modId}`);
    if (modId === '3') throw new Error('404');
    return modId === '1' ? { updatedAt: 999_999, version: '1.1' } : { updatedAt: 5_000_000 };
  }, { concurrency: 2 });
  assert.deepEqual(calls.sort(), ['gamebanana:1', 'gamebanana:3', 'nexus:2']);
  assert.equal(r.A.hasUpdate, true);
  assert.equal(r.A.remoteVersion, '1.1');
  assert.equal(r.A.localVersion, '1.0');
  assert.equal(r.B.hasUpdate, false);
  assert.equal(r.C.hasUpdate, false);
  assert.match(r.C.error, /404/);
  assert.equal(r.D, undefined);
});

test('compareFiles：同名（去掉版本號）而且較晚上傳的才是新版', () => {
  const files = [
    { id: '10', name: 'Firefly_v1.0.zip', date: 100 },
    { id: '11', name: 'Firefly_Alt_v1.0.zip', date: 300 },
    { id: '12', name: 'Firefly_v1.2.zip', date: 200 },
  ];
  const cmp = (list, origin) => { const r = u.compareFiles(list, origin); return [r.state, r.file?.id]; };
  const at = (n) => n * 1e9;
  for (const f of files) f.date = at(f.date);
  assert.deepEqual(cmp(files, { fileName: 'Firefly_v1.0.zip', fileId: '10' }), ['new', '12']);
  assert.deepEqual(cmp(files, { fileName: 'Firefly_Alt_v1.0.zip', fileId: '11' }), ['same', undefined]);
  assert.deepEqual(cmp(files, {}), ['choose', undefined], '沒有記錄是哪個檔案');
  assert.deepEqual(cmp(files, { fileId: '9', fileName: 'Firefly_v0.9.zip' }), ['choose', undefined], '原檔不在、不只一個：不猜');
  assert.deepEqual(cmp([files[2]], { fileId: '9', fileName: 'Firefly_v0.9.zip' }), ['new', '12'], '原檔不在、只剩一個');
  assert.deepEqual(cmp(files, { unsure: true }), ['unsure', undefined]);
  assert.deepEqual(cmp([], { fileId: '9' }), ['same', undefined]);
  // 版本號比較小的不是新版，即使晚一點才上傳
  const pair = [{ id: '1', name: 'end_20.zip', version: '2.0', date: at(1) }, { id: '2', name: 'end_10.zip', version: '1.0', date: at(2) }];
  assert.deepEqual(cmp(pair, { fileId: '1' }), ['same', undefined]);
  // 晚上傳的同名檔案不只一個：分不出是哪一個造型的新版
  assert.deepEqual(cmp([...pair, { id: '3', name: 'end_21.zip', version: '2.1', date: at(3) }, { id: '4', name: 'end_30.zip', version: '3.0', date: at(3) }], { fileId: '1' }), ['choose', undefined]);
  // 同一個檔案編號換了內容
  assert.deepEqual(cmp([{ id: '1', name: 'a.zip', md5: 'BB', date: 1 }], { fileId: '1', md5: 'aa' }), ['new', '1']);
  assert.deepEqual(cmp([{ id: '1', name: 'a.zip', md5: 'AA', date: 1 }], { fileId: '1', md5: 'aa' }), ['same', undefined]);
  // Nexus：舊版留在「Old files」
  const nx = [{ id: '1', name: 'Outfit', version: '1.0', date: at(1), category: 'OLD_VERSION' }, { id: '2', name: 'Outfit', version: '1.1', date: at(2), category: 'MAIN' }, { id: '3', name: 'Outfit Nude', version: '1.0', date: at(1), category: 'OPTIONAL' }];
  assert.deepEqual(cmp(nx, { fileId: '1' }), ['new', '2']);
  assert.deepEqual(cmp(nx, { fileId: '3' }), ['same', undefined]);
  // GameBanana 替重複檔名補的尾碼不算名稱的一部分；一般單字要留著
  assert.equal(u.fileStem('packages_-_poploong_599fd.zip'), 'packagespoploong');
  assert.equal(u.fileStem('skin_faded.zip'), 'skinfaded');
  assert.equal(u.fileStem('Acheron-Swimsuit 2.3.1.7z'), 'acheronswimsuit');
});

test('saveResult / currentResult：改名後用來源找回，已更新的不再標示', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'modhub-upd-'));
  u.saveResult(dir, 'SRMI', {
    'old/A': { source: 'gamebanana', modId: '1', hasUpdate: true, remoteUpdatedAt: 500_000 },
    'old/B': { source: 'gamebanana', modId: '2', hasUpdate: true, remoteUpdatedAt: 500_000 },
    'gone': { source: 'gamebanana', modId: '9', hasUpdate: true, remoteUpdatedAt: 500_000 },
  });
  const r = u.currentResult(dir, 'SRMI', [
    { path: 'new/A', origin: { source: 'gamebanana', modId: '1', updatedAt: 1000 } },
    { path: 'B', origin: { source: 'gamebanana', modId: '2', updatedAt: 500_000 } }, // 已經裝了新版
  ]);
  assert.ok(r.checkedAt > 0);
  assert.equal(r.results['new/A'].hasUpdate, true);
  assert.equal(r.results.B.hasUpdate, false);
  assert.equal(Object.keys(r.results).length, 2);
  assert.deepEqual(u.currentResult(dir, 'ZZMI', []), { checkedAt: 0, results: {} });
  fs.rmSync(dir, { recursive: true, force: true });
});

test('略過這一版：重新檢查仍不提醒，作者再更新才提醒；可以取消', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mh-skip-'));
  const mods = [{ path: 'P', origin: { source: 'gamebanana', modId: '1', updatedAt: 1000 } }];
  const found = (at) => u.saveResult(dir, 'SRMI', { P: { source: 'gamebanana', modId: '1', hasUpdate: true, remoteUpdatedAt: at } });
  const has = () => u.currentResult(dir, 'SRMI', mods).results.P.hasUpdate;
  found(500000);
  assert.equal(has(), true);
  u.skipUpdate(dir, 'SRMI', { source: 'gamebanana', modId: '1' });
  assert.equal(has(), false);
  found(500000);
  assert.equal(has(), false);
  found(900000);
  assert.equal(has(), true);
  u.skipUpdate(dir, 'SRMI', { source: 'gamebanana', modId: '1' });
  u.skipUpdate(dir, 'SRMI', { source: 'gamebanana', modId: '1' }, false);
  assert.equal(has(), true);
});

test('檢查更新：整批連不上就報網路問題，不說成查不到', async () => {
  const { checkAll } = require('../electron/mod-updates.cjs');
  const mods = [1, 2].map((i) => ({ path: `p${i}`, name: `m${i}`, origin: { source: 'gamebanana', modId: i, updatedAt: 1 } }));
  await assert.rejects(checkAll(mods, async () => { throw new TypeError('fetch failed'); }), /連不上伺服器/);
});

test('檢查更新：只有一部分連不上時，沿用上次的「有更新」', async () => {
  const fs = require('node:fs'), os = require('node:os'), path = require('node:path');
  const u = require('../electron/mod-updates.cjs');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mu-'));
  const mods = [{ path: 'a', name: 'a', origin: { source: 'nexus', modId: '1', updatedAt: 1000 } }, { path: 'b', name: 'b', origin: { source: 'gamebanana', modId: '2', updatedAt: 1000 } }];
  u.saveResult(dir, 'SRMI', await u.checkAll(mods, async () => ({ updatedAt: 999999 })));
  u.saveResult(dir, 'SRMI', await u.checkAll(mods, async ({ source }) => { if (source === 'nexus') throw new TypeError('fetch failed'); return { updatedAt: 1000 }; }));
  const r = u.currentResult(dir, 'SRMI', mods).results;
  assert.strictEqual(r.a.hasUpdate, true);
  assert.strictEqual(r.b.hasUpdate, false);
});

test('結果檔被占用：不存、不洗掉其他遊戲的結果，這次查到的照樣回傳；略過會說沒存到', (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mu-busy-'));
  const file = path.join(dir, 'mod-updates.json');
  u.saveResult(dir, 'ZZMI', { z: { source: 'nexus', modId: '9', hasUpdate: true, remoteUpdatedAt: 500_000 } });
  u.skipUpdate(dir, 'ZZMI', { source: 'nexus', modId: '9' });
  const before = fs.readFileSync(file, 'utf8');
  const real = fs.readFileSync;
  t.mock.method(fs, 'readFileSync', (p, ...r) => { if (p === file) throw Object.assign(new Error('EBUSY'), { code: 'EBUSY' }); return real(p, ...r); });
  t.mock.method(console, 'warn', () => {});
  const mods = [{ path: 'P', origin: { source: 'gamebanana', modId: '1', updatedAt: 1000 } }];
  const saved = u.saveResult(dir, 'SRMI', { P: { source: 'gamebanana', modId: '1', hasUpdate: true, remoteUpdatedAt: 500_000 } });
  assert.equal(u.currentResult(dir, 'SRMI', mods, saved).results.P.hasUpdate, true);
  assert.throws(() => u.skipUpdate(dir, 'ZZMI', { source: 'nexus', modId: '9' }, false), /暫時讀不到/);
  assert.equal(real(file, 'utf8'), before);
});

test('檢查更新：全部回 429 / 503 是對方限流或忙線，不叫使用者檢查網路', async () => {
  const mods = [1, 2].map((i) => ({ path: `p${i}`, name: `m${i}`, origin: { source: 'nexus', modId: i, updatedAt: 1 } }));
  const run = (status, message = `HTTP ${status}`) => u.checkAll(mods, async () => { throw Object.assign(new Error(message), { status }); }).then(() => '', (e) => e.message);
  assert.match(await run(429), /^查詢太頻繁.*HTTP 429/);
  assert.match(await run(503), /^網站忙線中.*HTTP 503/);
  assert.equal(await run(429, 'GameBanana 暫時限制請求次數'), 'GameBanana 暫時限制請求次數');
});

test('compareFiles：原檔還在、檔名只差尾巴一個單純的數字時請使用者選；寫成版本的照常算新版', () => {
  const DAY = 86400000;
  const f = (id, name, day, x = {}) => ({ id, name, date: day * DAY, ...x });
  const state = (a, b) => u.compareFiles([a, b], { fileId: a.id, fileName: a.name }).state;
  assert.equal(state(f('1', 'skin_10.zip', 1), f('2', 'skin_20.zip', 9)), 'choose');
  assert.equal(state(f('1', 'skin_v1.zip', 1), f('2', 'skin_v2.zip', 9)), 'new');
  assert.equal(state(f('1', 'skin_1.0.zip', 1), f('2', 'skin_1.1.zip', 9)), 'new');
  assert.equal(state(f('1', 'skin_10.zip', 1, { version: '1.0' }), f('2', 'skin_20.zip', 9, { version: '2.0' })), 'new');
});

test('compareFiles：原檔還在、只是編號不同（1a / 1b、2k / 4k、後來加的 _18）請使用者選', () => {
  const state = (a, b) => u.compareFiles([{ id: '1', name: a, date: 1e12 }, { id: '2', name: b, date: 1.1e12 }], { fileId: '1', fileName: a }).state;
  for (const [a, b] of [['acheron_1a.zip', 'acheron_1b.zip'], ['Firefly 2B.zip', 'Firefly 9S.zip'], ['dress_2k.zip', 'dress_4k.zip'], ['robin.zip', 'robin_18.zip']]) assert.equal(state(a, b), 'choose', `${a} ${b}`);
  for (const [a, b] of [['robin.zip', 'robin_v2.zip'], ['robin_v1.zip', 'robin_v1b.zip'], ['robin_1.zip', 'robin_1.1.zip'], ['robin.zip', 'Robin.zip']]) assert.equal(state(a, b), 'new', `${a} ${b}`);
});

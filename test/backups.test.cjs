const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const backups = require('../electron/backups.cjs');
const installer = require('../electron/installer.cjs');

function tmp() { return fs.mkdtempSync(path.join(os.tmpdir(), 'modhub-bak-')); }
function mkMod(dir, origin) {
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'mod.ini'), '[TextureOverrideA]\nhash = 12345678\n');
  if (origin) fs.writeFileSync(path.join(dir, '.modhub.json'), JSON.stringify(origin));
}
const trash = async (p) => fs.rmSync(p, { recursive: true, force: true });

test('install 取代舊版時寫下備份說明檔，list 讀得到原本位置', () => {
  const root = tmp();
  const mods = path.join(root, 'Mods');
  const old = path.join(mods, '流萤', 'DISABLED_SkinA');
  mkMod(old, { source: 'gamebanana', modId: '7', name: 'Skin A', version: '1.0' });
  const staging = path.join(root, 'staging', 'SkinA');
  mkMod(staging);
  const bakDir = path.join(root, 'backups', 'SRMI');
  const target = installer.install({
    modsRoot: mods, categoryDir: path.join(mods, '流萤'), analysis: { root: staging, rootName: 'SkinA', executables: [] },
    replacePath: old, backupDir: bakDir, backupNote: { gameId: 'SRMI' }, meta: { source: 'gamebanana', modId: '7', name: 'Skin A', version: '1.1' },
  });
  assert.equal(path.basename(target), 'DISABLED_SkinA'); // 保留停用狀態
  const list = backups.list(path.join(root, 'backups'));
  assert.equal(list.length, 1);
  assert.equal(list[0].gameId, 'SRMI');
  assert.equal(list[0].name, 'Skin A');
  assert.equal(list[0].version, '1.0');
  assert.equal(list[0].originalRel, path.join('流萤', 'DISABLED_SkinA'));
  assert.equal(list[0].restorable, true);
  assert.ok(list[0].size > 0);
  assert.equal(backups.list(path.join(root, 'backups'), { withSize: false })[0].size, 0);
  fs.rmSync(root, { recursive: true, force: true });
});

test('listAsync 非同步算大小，結果跟 list 一樣', async () => {
  const root = tmp();
  const g = path.join(root, 'SRMI');
  for (const n of ['A-1700000000001', 'B-1700000000002']) {
    fs.mkdirSync(path.join(g, n, 'sub'), { recursive: true });
    fs.writeFileSync(path.join(g, n, 'a.ini'), 'x'.repeat(100));
    fs.writeFileSync(path.join(g, n, 'sub', 'b.dds'), 'y'.repeat(50));
  }
  const sync = backups.list(root);
  const async = await backups.listAsync(root);
  assert.deepEqual(async.map((e) => [e.id, e.size]), sync.map((e) => [e.id, e.size]));
  assert.equal(async[0].size, 150);
  assert.equal(await backups.dirSizeAsync(path.join(root, 'nope')), 0);
  fs.rmSync(root, { recursive: true, force: true });
});

test('restore：目前裝著同一個 MOD 時互換，等於退回上一版', () => {
  const root = tmp();
  const mods = path.join(root, 'Mods');
  const cur = path.join(mods, '流萤', 'SkinA');
  mkMod(cur, { source: 'gamebanana', modId: '7', version: '1.1' });
  const bakRoot = path.join(root, 'backups');
  const bak = path.join(bakRoot, 'SRMI', 'SkinA-1700000000000');
  mkMod(bak, { source: 'gamebanana', modId: '7', version: '1.0' });
  fs.writeFileSync(`${bak}.json`, JSON.stringify({ originalRel: path.join('流萤', 'SkinA') }));
  const dest = backups.restore(bakRoot, 'SRMI/SkinA-1700000000000', { modsRoot: mods, current: { path: cur } });
  assert.equal(dest, cur);
  assert.equal(JSON.parse(fs.readFileSync(path.join(dest, '.modhub.json'))).version, '1.0');
  const left = backups.list(bakRoot);
  assert.equal(left.length, 1);
  assert.equal(left[0].version, '1.1'); // 目前那份換進備份
  assert.equal(fs.existsSync(`${bak}.json`), false);
  fs.rmSync(root, { recursive: true, force: true });
});

test('restore：分類不在了就放 Mods 根目錄，撞名時改名', () => {
  const root = tmp();
  const mods = path.join(root, 'Mods');
  mkMod(path.join(mods, 'SkinB'));
  const bakRoot = path.join(root, 'backups');
  const bak = path.join(bakRoot, 'ZZMI', 'SkinB-1700000000001');
  mkMod(bak);
  fs.writeFileSync(`${bak}.json`, JSON.stringify({ originalRel: path.join('已刪除的分類', 'SkinB') }));
  const dest = backups.restore(bakRoot, 'ZZMI/SkinB-1700000000001', { modsRoot: mods, current: null });
  assert.equal(dest, path.join(mods, 'SkinB (2)'));
  assert.throws(() => backups.restore(bakRoot, '../x', { modsRoot: mods }), /不正確|找不到/);
  fs.rmSync(root, { recursive: true, force: true });
});

test('restore：分類裡已有停用版 DISABLED_<名稱> 時也改名，不會讓啟用版與停用版並存', () => {
  const root = tmp();
  const mods = path.join(root, 'Mods');
  mkMod(path.join(mods, '流萤', 'DISABLED_SkinC'));
  const bakRoot = path.join(root, 'backups');
  const bak = path.join(bakRoot, 'SRMI', 'SkinC-1700000000002');
  mkMod(bak);
  fs.writeFileSync(`${bak}.json`, JSON.stringify({ originalRel: path.join('流萤', 'SkinC') }));
  const dest = backups.restore(bakRoot, 'SRMI/SkinC-1700000000002', { modsRoot: mods, current: null });
  assert.equal(dest, path.join(mods, '流萤', 'SkinC (2)'));
  assert.ok(fs.existsSync(path.join(mods, '流萤', 'DISABLED_SkinC')));
  fs.rmSync(root, { recursive: true, force: true });
});

test('planPrune / prune：每個 MOD 只留最近 N 份，EFF 框架備份不動', async () => {
  const root = tmp();
  for (const ts of [1700000000001, 1700000000002, 1700000000003]) mkMod(path.join(root, 'SRMI', `SkinA-${ts}`), { source: 'gamebanana', modId: '7' });
  mkMod(path.join(root, 'SRMI', 'Other-1700000000004'));
  fs.mkdirSync(path.join(root, 'eff', '2026-01-01T00-00-00-000Z-v1.2'), { recursive: true });
  const entries = backups.list(root);
  assert.equal(entries.find((e) => e.kind === 'eff-framework').name, 'EFF 框架 v1.2');
  assert.deepEqual(backups.planPrune(entries, 0), []);
  assert.deepEqual(backups.planPrune(entries, 2), ['SRMI/SkinA-1700000000001']);
  assert.equal(await backups.prune(root, 1, trash), 2);
  assert.deepEqual(backups.list(root).map((e) => e.id).sort(), ['SRMI/Other-1700000000004', 'SRMI/SkinA-1700000000003', 'eff/2026-01-01T00-00-00-000Z-v1.2']);
  assert.equal(await backups.autoPrune(root, 0, trash), 0);
  fs.rmSync(root, { recursive: true, force: true });
});

test('currentOf：同一個網頁裝了好幾個造型，只認原本位置的那個；認不出來就不換', () => {
  const root = path.join('M');
  const m = (rel) => ({ path: path.join(root, rel), origin: { source: 'gamebanana', modId: '7' } });
  const a = m('流萤/甲'); const b = m('流萤/DISABLED_乙');
  const entry = (originalRel) => ({ source: 'gamebanana', modId: '7', originalRel });
  assert.equal(backups.currentOf(entry(path.join('流萤', '乙')), [a, b], root), b);
  assert.equal(backups.currentOf(entry(path.join('流萤', '丙')), [a, b], root), null);
  assert.equal(backups.currentOf({ ...entry(''), folder: 'DISABLED_甲' }, [a], root), a);
  assert.equal(backups.currentOf({ ...entry(''), folder: '甲', modId: '8' }, [a], root), null);
  assert.equal(backups.currentOf(entry(path.join('別的分類', '甲')), [a], root), a, '只是換了分類');
  assert.equal(backups.currentOf(entry(path.join('流萤', '丙')), [a], root), null, '丙刪掉了，只剩另一個造型：不能把它換走');
});

test('restore：備份搬不出來時，目前的 MOD 放回原位', (t) => {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'mh-bak-'));
  const mods = path.join(base, 'Mods'); const bakRoot = path.join(base, 'backups');
  const cur = path.join(mods, 'K', 'SkinA'); const bak = path.join(bakRoot, 'SRMI', 'SkinA-1700000000000');
  for (const [d, v] of [[cur, 'new'], [bak, 'old']]) { fs.mkdirSync(d, { recursive: true }); fs.writeFileSync(path.join(d, 'mod.ini'), v); }
  fs.writeFileSync(`${bak}.json`, JSON.stringify({ gameId: 'SRMI', originalRel: path.join('K', 'SkinA') }));
  const real = fs.renameSync;
  t.mock.method(fs, 'renameSync', (a, b) => { if (a === bak) throw Object.assign(new Error('EPERM'), { code: 'EPERM' }); return real(a, b); });
  assert.throws(() => backups.restore(bakRoot, 'SRMI/SkinA-1700000000000', { modsRoot: mods, current: { path: cur } }), /正被其他程式使用/);
  assert.equal(fs.readFileSync(path.join(cur, 'mod.ini'), 'utf8'), 'new');
  assert.deepEqual(fs.readdirSync(path.join(bakRoot, 'SRMI')).sort(), ['SkinA-1700000000000', 'SkinA-1700000000000.json']);
});

test('currentOf：沒有來源紀錄的舊版看原本位置，還原時才會互換而不是變成兩份', () => {
  const root = path.join('D:', 'Mods');
  const now = { path: path.join(root, '流萤', 'DISABLED_packages'), origin: { source: 'gamebanana', modId: '5' } };
  const other = { path: path.join(root, '流萤', '別的') };
  const entry = { source: '', modId: '', originalRel: path.join('流萤', 'packages') };
  assert.equal(backups.currentOf(entry, [other, now], root), now);
  assert.equal(backups.currentOf({ ...entry, originalRel: path.join('流萤', '不在了') }, [other, now], root), null);
  assert.equal(backups.currentOf({ ...entry, originalRel: '' }, [other], root), null);
});

test('一次搬很多個：備份說明只讀一遍，位置照順序跟著改', (t) => {
  const root = tmp(); const mods = tmp();
  fs.mkdirSync(path.join(root, 'SRMI'), { recursive: true });
  const note = (n) => path.join(root, 'SRMI', `${n}-170000000000${n.slice(1)}.json`);
  for (let i = 0; i < 9; i++) fs.writeFileSync(note(`M${i}`), JSON.stringify({ originalRel: `a\\M${i}` }));
  let reads = 0;
  const real = fs.readFileSync;
  t.mock.method(fs, 'readFileSync', (f, ...x) => { if (/-\d{13}\.json$/.test(String(f))) reads++; return real(f, ...x); });
  const mv = (n, x, y) => ({ from: path.join(mods, x, n), to: path.join(mods, y, n) });
  backups.followMoves(root, 'SRMI', mods, [...Array.from({ length: 8 }, (_, i) => mv(`M${i}`, 'a', 'b')), mv('M0', 'b', 'c')]);
  assert.equal(reads, 9);
  const rel = (n) => JSON.parse(real(note(n), 'utf8')).originalRel;
  assert.deepEqual([rel('M0'), rel('M7'), rel('M8')], ['c\\M0', 'b\\M7', 'a\\M8']);
});

test('restoreAsync：原本的分類不在了，名稱剛好是角色名時補上 MOD，並告知從哪裡換過來', async () => {
  const root = tmp();
  const mods = path.join(root, 'Mods');
  fs.mkdirSync(mods);
  const bak = path.join(root, 'backups', 'SRMI', 'Firefly-1700000000001');
  mkMod(path.join(bak, 'Body'));
  fs.writeFileSync(`${bak}.json`, JSON.stringify({ originalRel: path.join('流萤', 'Firefly') }));
  const moved = [];
  const scanOpts = { knownCategories: new Set(['firefly']), matchCharacter: (n) => (/^firefly$/i.test(n) ? { id: '1', name: '流萤' } : null), guessCharacter: () => null, characters: [], light: true };
  const dest = await backups.restoreAsync(path.join(root, 'backups'), 'SRMI/Firefly-1700000000001', { modsRoot: mods, current: null, scanOpts, onMoved: (a, b) => moved.push([a, b]) });
  assert.equal(dest, path.join(mods, 'Firefly MOD'));
  assert.deepEqual(moved, [[path.join(mods, '流萤', 'Firefly'), dest]]);
  fs.rmSync(root, { recursive: true, force: true });
});

test('複製到一半留下的半成品：超過一天的清掉，剛開始的和正式的備份不動', async () => {
  const root = tmp();
  const at = (n) => path.join(root, 'SRMI', n);
  for (const n of ['DISABLED_.modhub-partial-old', 'DISABLED_.modhub-partial-now', 'Skin-1700000000001']) mkMod(at(n));
  const old = new Date(Date.now() - 2 * 86400000);
  for (const n of ['DISABLED_.modhub-partial-old', 'Skin-1700000000001']) fs.utimesSync(at(n), old, old);
  await backups.autoPrune(root, 0, () => assert.fail('保留份數沒設，不能清備份'));
  assert.deepEqual(fs.readdirSync(path.join(root, 'SRMI')).sort(), ['DISABLED_.modhub-partial-now', 'Skin-1700000000001']);
  fs.rmSync(root, { recursive: true, force: true });
});

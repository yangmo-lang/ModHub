const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const archive = require('../electron/archive.cjs');
const { run7z, moveDir, uniqueTarget } = require('../electron/installer.cjs');

function mk(root, rel, content = 'x') {
  const p = path.join(root, rel);
  fs.mkdirSync(path.dirname(p), { recursive: true });
  fs.writeFileSync(p, content);
  return p;
}

test('停用時間紀錄：停用記時間、啟用清掉、改名跟著走', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'modhub-usage-'));
  const u = archive.createUsage(path.join(dir, 'u.json'));
  u.mark('SRMI', 'a/B', false, 100);
  u.mark('SRMI', 'a/B', false, 200); // 已經記過不覆蓋
  assert.deepEqual(u.get('SRMI'), { 'a/B': 100 });
  u.renameKey('SRMI', 'a/B', 'c/B');
  assert.deepEqual(u.get('SRMI'), { 'c/B': 100 });
  u.mark('SRMI', 'c/B', true);
  assert.deepEqual(u.get('SRMI'), {});
});

test('候選：停用超過天數的，大的排前面；沒紀錄時看修改時間', () => {
  const now = 100 * archive.DAY;
  const mods = [
    { key: 'a', enabled: false, size: 10, mtime: now },
    { key: 'b', enabled: false, size: 50, mtime: now },
    { key: 'c', enabled: true, size: 99, mtime: 0 },
    { key: 'd', enabled: false, size: 5, mtime: now - 40 * archive.DAY },
  ];
  const r = archive.candidates(mods, { a: now - 31 * archive.DAY, b: now - 60 * archive.DAY }, { days: 30, now });
  assert.deepEqual(r.map((m) => m.key), ['b', 'a', 'd']);
  assert.equal(r[2].sinceKnown, false);
  assert.equal(archive.candidates(mods, {}, { days: 30, now }).length, 1);
});

test('封存 → 列出 → 還原（7z 實際壓縮與解壓）', async (t) => {
  const bin = require('../electron/installer.cjs').sevenZipPath();
  try { fs.accessSync(bin, fs.constants.X_OK); } catch { t.skip('7za 不能執行'); return; }
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'modhub-arch-'));
  const mods = path.join(root, 'Mods');
  const store = path.join(root, 'archive');
  mk(mods, '流萤/DISABLED_Swim/mod.ini', '[TextureOverride]');
  mk(mods, '流萤/DISABLED_Swim/tex/a.dds', 'y'.repeat(1000));
  const modPath = path.join(mods, '流萤', 'DISABLED_Swim');
  const r = await archive.archiveMod({ gameId: 'SRMI', modsRoot: mods, modPath, archiveRoot: store, run7z, size: 1234, now: 1700000000000 });
  assert.ok(!fs.existsSync(modPath), '原資料夾刪掉了');
  assert.equal(r.name, 'Swim');
  const all = archive.list(store, 'SRMI');
  assert.equal(all.length, 1);
  assert.equal(all[0].category, '流萤');
  assert.equal(all[0].size, 1234);
  // 原位置有同名的啟用版：還原成 (2)
  mk(mods, '流萤/Swim/mod.ini');
  const back = await archive.restore({ archiveRoot: store, id: all[0].id, modsRoot: mods, run7z, moveDir, uniqueTarget });
  assert.equal(back.path, path.join(mods, '流萤', 'DISABLED_Swim (2)'));
  assert.equal(fs.readFileSync(path.join(back.path, 'tex', 'a.dds'), 'utf8'), 'y'.repeat(1000));
  assert.equal(archive.list(store).length, 0, '封存檔還原後刪掉');
  assert.deepEqual(fs.readdirSync(store).filter((n) => n.startsWith('_')), [], '暫存資料夾清掉');
});

test('封存失敗不刪原資料夾；id 不能跑出封存資料夾', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'modhub-arch2-'));
  const mods = path.join(root, 'Mods');
  const modPath = path.dirname(mk(mods, 'X/A/mod.ini'));
  await assert.rejects(archive.archiveMod({ gameId: 'G', modsRoot: mods, modPath, archiveRoot: path.join(root, 'ar'), run7z: async () => { throw new Error('壞了'); } }), /壞了/);
  assert.ok(fs.existsSync(modPath));
  await assert.rejects(archive.restore({ archiveRoot: path.join(root, 'ar'), id: '../../x.7z', modsRoot: mods, run7z }), /找不到/);
});

test('停用紀錄：一批只讀寫一次；被占用時只試一次就放棄，不洗掉別的紀錄', (t) => {
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'mh-usage-')), 'mod-usage.json');
  fs.writeFileSync(file, JSON.stringify({ SRMI: { old: 5 }, ZZMI: { z: 1 } }));
  const u = archive.createUsage(file);
  const real = fs.readFileSync;
  let reads = 0;
  let locked = false;
  t.mock.method(fs, 'readFileSync', (p, ...r) => { if (p === file) { reads++; if (locked) throw Object.assign(new Error('EBUSY'), { code: 'EBUSY' }); } return real(p, ...r); });
  u.markMany('SRMI', [...Array.from({ length: 39 }, (_, i) => ({ key: `k${i}`, enabled: false, at: 9 })), { key: 'old', enabled: false, at: 9 }, { key: 'k0', enabled: true }]);
  assert.equal(reads, 1);
  const saved = JSON.parse(real(file, 'utf8'));
  assert.equal(Object.keys(saved.SRMI).length, 39);
  assert.equal(saved.SRMI.old, 5, '已經記過的不覆蓋');
  locked = true;
  reads = 0;
  assert.throws(() => u.mark('SRMI', 'x', false), /暫時讀不到/);
  u.renameKey('SRMI', 'old', 'old');
  assert.equal(reads, 1);
  assert.deepEqual(JSON.parse(real(file, 'utf8')), saved);
});

test('封存途中 MOD 被啟用或換成新版：不刪、不留封存；壓到一半的檔案不列出', async () => {
  for (const change of ['toggle', 'replace']) {
    const base = fs.mkdtempSync(path.join(os.tmpdir(), 'modhub-arc-'));
    const mods = path.join(base, 'Mods'); const root = path.join(base, 'archive');
    mk(mods, 'DISABLED_A/a.ini', 'old');
    const dir = path.join(mods, 'DISABLED_A');
    const fake = async (args) => {
      if (args[0] === 'a') { fs.writeFileSync(args.find((x) => /\.7z/.test(x)), 'zip'); assert.deepEqual(archive.list(root), []); return; }
      fs.renameSync(dir, path.join(mods, change === 'toggle' ? 'A' : '../old'));
      if (change === 'replace') mk(mods, 'DISABLED_A/a.ini', 'new');
    };
    await assert.rejects(archive.archiveMod({ gameId: 'SRMI', modsRoot: mods, modPath: dir, archiveRoot: root, run7z: fake }), /改動過/);
    assert.equal(fs.readFileSync(path.join(mods, change === 'toggle' ? 'A' : 'DISABLED_A', 'a.ini'), 'utf8'), change === 'toggle' ? 'old' : 'new');
    assert.deepEqual(fs.readdirSync(path.join(root, 'SRMI')), []);
  }
});

test('封存途中改了裡面的檔案：不刪、不留封存', async () => {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'modhub-arc-'));
  const mods = path.join(base, 'Mods'); const root = path.join(base, 'archive');
  mk(mods, 'DISABLED_A/sub/a.ini', 'old');
  const dir = path.join(mods, 'DISABLED_A');
  const fake = async (args) => {
    if (args[0] === 'a') fs.writeFileSync(args.find((x) => /\.7z/.test(x)), 'zip');
    else fs.writeFileSync(path.join(dir, 'sub/a.ini'), 'edited');
  };
  await assert.rejects(archive.archiveMod({ gameId: 'SRMI', modsRoot: mods, modPath: dir, archiveRoot: root, run7z: fake }), /改動過/);
  assert.equal(fs.readFileSync(path.join(dir, 'sub/a.ini'), 'utf8'), 'edited');
  assert.deepEqual(fs.readdirSync(path.join(root, 'SRMI')), []);
});

test('剛從啟用變成停用：舊的停用時間（別處啟用過、匯入的）要換成現在；本來就停用的不動', () => {
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'modhub-arc-')), 'u.json');
  const u = archive.createUsage(file);
  u.markMany('SRMI', [{ key: 'a', enabled: false, at: 1 }, { key: 'b', enabled: false, at: 1 }]);
  u.markMany('SRMI', [{ key: 'a', enabled: false, at: 9, fresh: true }, { key: 'b', enabled: false, at: 9 }]);
  assert.deepEqual(u.get('SRMI'), { a: 9, b: 1 });
});

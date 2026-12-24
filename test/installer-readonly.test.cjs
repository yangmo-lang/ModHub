// Electron 內建的 Node 刪唯讀檔會丟 EPERM（系統的 Node 不會，所以這裡模擬），以及跨磁碟搬到一半被關掉
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const installer = require('../electron/installer.cjs');
const store = require('../electron/jobs-store.cjs');

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'mh-ro-'));
const readonly = (f) => !(fs.statSync(f).mode & 0o200);
function put(file, text = 'x') { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, text); return file; }

function hasReadonly(p) {
  let st;
  try { st = fs.lstatSync(p); } catch { return false; }
  return st.isDirectory() ? fs.readdirSync(p).some((n) => hasReadonly(path.join(p, n))) : !(st.mode & 0o200);
}
/** 像 Electron 一樣：有唯讀檔就刪不掉；跨「磁碟」（D 開頭的資料夾）不能改名 */
function likeElectron(fn) {
  const { rmSync, renameSync } = fs;
  fs.rmSync = (p, o) => {
    if (hasReadonly(p)) throw Object.assign(new Error('EPERM'), { code: 'EPERM' });
    return rmSync(p, o);
  };
  fs.renameSync = (a, b) => {
    if (a.includes('D槽') !== b.includes('D槽')) throw Object.assign(new Error('EXDEV'), { code: 'EXDEV' });
    return renameSync(a, b);
  };
  try { return fn(); } finally { fs.rmSync = rmSync; fs.renameSync = renameSync; }
}

test('跨磁碟安裝與更新：MOD 裡有唯讀檔也搬得過去，不留殘骸', () => {
  const dir = tmp();
  const mods = path.join(dir, 'D槽', 'Mods');
  const old = path.join(mods, 'Skin');
  fs.chmodSync(put(path.join(old, 'old.dds')), 0o444);
  const staging = path.join(dir, 'staging');
  fs.chmodSync(put(path.join(staging, 'Skin', 'mod.ini')), 0o444);
  likeElectron(() => installer.install({ modsRoot: mods, categoryDir: mods, analysis: installer.analyze(staging), replacePath: old, backupDir: path.join(dir, 'bk') }));
  assert.deepEqual(fs.readdirSync(mods), ['Skin']);
  assert.deepEqual(fs.readdirSync(old), ['mod.ini']);
  assert.ok(!fs.existsSync(path.join(staging, 'Skin')));
  likeElectron(() => installer.removeTree(dir));
  assert.ok(!fs.existsSync(dir));
});

test('解壓出來的檔案清掉唯讀', async () => {
  const dir = tmp();
  fs.chmodSync(put(path.join(dir, 'src', 'M', 'a.dds')), 0o444);
  await installer.run7z(['a', path.join(dir, 'm.zip'), path.join(dir, 'src', 'M'), '-bd', '-bso0', '-bsp0']);
  await installer.extractArchive(path.join(dir, 'm.zip'), path.join(dir, 'out'));
  assert.equal(readonly(path.join(dir, 'out', 'M', 'a.dds')), false);
  installer.removeTree(dir);
});

test('安裝途中關掉：暫存不見而舊版還沒動不算已安裝；備份只複製到一半不當成備份', () => {
  const dir = tmp();
  const modsRoot = path.join(dir, 'Mods'), backupsRoot = path.join(dir, 'backups'), stagingDir = path.join(dir, 'staging');
  const target = path.join(modsRoot, 'Skin'), backupPath = path.join(backupsRoot, 'SRMI', 'Skin-1');
  put(path.join(target, 'mod.ini'));
  fs.mkdirSync(backupsRoot);
  const plan = { target, backupPath, sourceRel: 'Skin' };
  const o = { modsRoot, stagingDir, backupsRoot };
  assert.equal(store.recoverInstall(plan, o), 'extract');

  put(path.join(stagingDir, 'Skin', 'mod.ini'));
  put(path.join(installer.partialPath(backupPath), 'mod.ini'));
  assert.equal(store.recoverInstall(plan, o), 'ready');
  assert.ok(!fs.existsSync(installer.partialPath(backupPath)));
  assert.ok(fs.existsSync(path.join(target, 'mod.ini')));
  installer.removeTree(dir);
});

test('copyTree：中文與特殊字元檔名、空資料夾都複製；補檔時不蓋掉已經有的', () => {
  const dir = tmp();
  const src = path.join(dir, '來源♡');
  const dest = path.join(dir, '目的');
  put(path.join(src, '子', '檔.ini'), '新');
  put(path.join(src, 'a.ini'), '新');
  fs.mkdirSync(path.join(src, '空'));
  put(path.join(dest, 'a.ini'), '舊');
  installer.copyTree(src, dest, { overwrite: false });
  assert.deepEqual(fs.readdirSync(dest).sort(), ['a.ini', '子', '空'].sort());
  assert.equal(fs.readFileSync(path.join(dest, 'a.ini'), 'utf8'), '舊');
  assert.equal(fs.readFileSync(path.join(dest, '子', '檔.ini'), 'utf8'), '新');
  installer.copyTree(src, dest);
  assert.equal(fs.readFileSync(path.join(dest, 'a.ini'), 'utf8'), '新');
  installer.removeTree(dir);
});

test('刪除、整理解壓、跨磁碟搬移都不會動到資料夾連結指向的外部檔案', () => {
  const dir = tmp();
  const outside = path.join(dir, '共用貼圖');
  put(path.join(outside, 'a.dds'));
  fs.chmodSync(put(path.join(outside, '子', 'b.dds')), 0o444);
  const intact = () => assert.deepEqual([fs.readdirSync(outside).sort(), fs.readdirSync(path.join(outside, '子'))], [['a.dds', '子'].sort(), ['b.dds']]);
  const mod = (name) => { const m = path.join(dir, name); fs.chmodSync(put(path.join(m, 'mod.ini')), 0o444); fs.symlinkSync(outside, path.join(m, '連結'), 'junction'); return m; };

  installer.removeTree(mod('A'));
  assert.ok(!fs.existsSync(path.join(dir, 'A')));
  intact();
  const b = mod('B');
  installer.hardenTree(b);
  assert.deepEqual(fs.readdirSync(b), ['mod.ini']);
  intact();
  const c = mod('C');
  fs.mkdirSync(path.join(dir, 'D槽'));
  likeElectron(() => installer.moveDir(c, path.join(dir, 'D槽', 'C')));
  assert.ok(!fs.existsSync(c) && fs.existsSync(path.join(dir, 'D槽', 'C', '連結', 'a.dds')));
  intact();
  installer.removeTree(path.join(dir, '不存在')); // 沒有就算了，不丟錯
  installer.removeTree(dir);
});

test('跨磁碟複製完剛好被掃毒鎖住：等一下再改名，不會整個失敗', () => {
  const dir = tmp();
  put(path.join(dir, 'M', 'mod.ini'));
  fs.mkdirSync(path.join(dir, 'D槽'));
  const { renameSync } = fs;
  let locked = 3;
  likeElectron(() => {
    const cross = fs.renameSync;
    fs.renameSync = (a, b) => { if (a.includes('partial') && locked-- > 0) throw Object.assign(new Error('EPERM'), { code: 'EPERM' }); return cross(a, b); };
    installer.moveDir(path.join(dir, 'M'), path.join(dir, 'D槽', 'M'));
  });
  assert.equal(fs.renameSync, renameSync);
  assert.deepEqual(fs.readdirSync(path.join(dir, 'D槽')), ['M']);
  installer.removeTree(dir);
});

const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const inst = require('../electron/installer.cjs');
const { parseNxm } = require('../electron/sources/nexus.cjs');

const tmp = (p) => fs.mkdtempSync(path.join(os.tmpdir(), `modhub-${p}-`));

// 用 Python 做測試用 zip（可以塞進 ../ 這種惡意路徑）
function makeZip(file, entries) {
  const py = `import sys,zipfile,json\nz=zipfile.ZipFile(sys.argv[1],'w')\nfor n,c in json.loads(sys.argv[2]).items(): z.writestr(n,c)\nz.close()`;
  execFileSync('python', ['-I', '-c', py, file, JSON.stringify(entries)]);
}

test('路徑清理', () => {
  assert.equal(inst.sanitizeEntryPath('../../evil.txt'), 'evil.txt');
  assert.equal(inst.sanitizeEntryPath('C:\\Windows\\x.dll'), path.join('Windows', 'x.dll'));
  assert.equal(inst.sanitizeEntryPath('/abs/a:b.ini'), path.join('abs', 'a_b.ini'));
  assert.equal(inst.sanitizeEntryPath('Mod/./sub/../a.ini'), path.join('Mod', 'sub', 'a.ini'));
  assert.equal(inst.sanitizeEntryPath('Skin v2./Body... /tex.v1..dds'), path.join('Skin v2', 'Body', 'tex.v1..dds'), '每一層結尾的句點與空白');
  assert.equal(inst.sanitizeEntryPath('.../. ./.modhub.json'), path.join('_', '_', '.modhub.json'));
});

test('解壓：惡意路徑不會跑出暫存區、找到 MOD 根目錄、標出可執行檔', async () => {
  const dir = tmp('zip');
  const zip = path.join(dir, 'm.zip');
  makeZip(zip, {
    'Wrapper/FireflyMod/mod.ini': '[x]',
    'Wrapper/FireflyMod/tex/a.dds': 'dds',
    'Wrapper/FireflyMod/preview.png': 'png',
    'Wrapper/FireflyMod/tool.exe': 'MZ',
    '../../escape.txt': 'bad',
  });
  const staging = path.join(dir, 'staging');
  await inst.extractArchive(zip, staging).catch(() => {});
  assert.ok(!fs.existsSync(path.join(dir, 'escape.txt')), '不可寫到暫存區外');
  assert.ok(!fs.existsSync(path.join(os.tmpdir(), 'escape.txt')));
  // 只看正常的部分
  fs.rmSync(path.join(staging, 'escape.txt'), { force: true });
  const a = inst.analyze(staging);
  assert.equal(a.rootName, 'FireflyMod');
  assert.equal(a.iniCount, 1);
  assert.deepEqual(a.executables, ['tool.exe']);
  assert.equal(a.hasImage, true);
});

test('安裝：排除可執行檔、寫入來源資訊、同名自動加編號', async () => {
  const dir = tmp('inst');
  const mods = path.join(dir, 'Mods');
  const cat = path.join(mods, '流萤');
  fs.mkdirSync(path.join(cat, 'FireflyMod'), { recursive: true });
  const zip = path.join(dir, 'm.zip');
  makeZip(zip, { 'FireflyMod/mod.ini': '[x]', 'FireflyMod/run.bat': 'echo' });
  const staging = path.join(dir, 'st');
  await inst.extractArchive(zip, staging);
  const a = inst.analyze(staging);
  const target = inst.install({ modsRoot: mods, categoryDir: cat, analysis: a, excludeExecutables: true, meta: { source: 'gamebanana', modId: '1' } });
  assert.equal(target, path.join(cat, 'FireflyMod (2)'));
  assert.ok(fs.existsSync(path.join(target, 'mod.ini')));
  assert.ok(!fs.existsSync(path.join(target, 'run.bat')));
  assert.equal(JSON.parse(fs.readFileSync(path.join(target, '.modhub.json'), 'utf8')).modId, '1');
});

test('更新：舊版備份、保留停用狀態', async () => {
  const dir = tmp('upd');
  const mods = path.join(dir, 'Mods');
  const old = path.join(mods, '流萤', 'DISABLED_Old');
  fs.mkdirSync(old, { recursive: true });
  fs.writeFileSync(path.join(old, 'old.ini'), '');
  const zip = path.join(dir, 'm.zip');
  makeZip(zip, { 'NewVer/mod.ini': '[x]' });
  const staging = path.join(dir, 'st');
  await inst.extractArchive(zip, staging);
  const backups = path.join(dir, 'backups');
  const target = inst.install({ modsRoot: mods, categoryDir: path.join(mods, '流萤'), analysis: inst.analyze(staging), replacePath: old, backupDir: backups });
  assert.equal(target, old); // 沿用舊名稱與停用狀態
  assert.ok(fs.existsSync(path.join(target, 'mod.ini')));
  assert.ok(!fs.existsSync(path.join(target, 'old.ini')));
  // 一份舊版資料夾 + 一個說明檔（記錄原本的位置，給「設定 → 備份」還原用）
  const bak = fs.readdirSync(backups, { withFileTypes: true });
  assert.equal(bak.filter((d) => d.isDirectory()).length, 1);
  const note = JSON.parse(fs.readFileSync(path.join(backups, bak.find((d) => d.name.endsWith('.json')).name), 'utf8'));
  assert.equal(note.originalRel, path.relative(mods, old));
  assert.throws(() => inst.install({ modsRoot: mods, categoryDir: path.join(dir, 'elsewhere'), analysis: { root: staging, executables: [] } }), /Mods/);
});

test('nxm 連結解析', () => {
  assert.deepEqual(parseNxm('nxm://honkaistarrail/mods/12/files/34?key=k&expires=99&user_id=1'), { domain: 'honkaistarrail', modId: '12', fileId: '34', key: 'k', expires: '99' });
  assert.equal(parseNxm('https://evil/mods/1/files/2'), null);
});

test('uniqueTarget：已有停用版 DISABLED_<名稱> 時換下一個名稱，不會卡住', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'uniq-'));
  fs.mkdirSync(path.join(dir, 'DISABLED_SkinA'));
  fs.mkdirSync(path.join(dir, 'SkinA (2)'));
  fs.mkdirSync(path.join(dir, 'DISABLED_SkinA (3)'));
  assert.strictEqual(inst.uniqueTarget(dir, 'SkinA'), path.join(dir, 'SkinA (4)'));
  assert.strictEqual(inst.uniqueTarget(dir, 'SkinB'), path.join(dir, 'SkinB'));
});

test('有密碼的壓縮檔：不會卡住，回報要密碼；密碼對了就解得開', { timeout: 20000 }, async () => {
  const dir = tmp('pw');
  fs.writeFileSync(path.join(dir, 'mod.ini'), '[x]');
  const sevenZip = require('../electron/installer.cjs').sevenZipPath();
  for (const [name, extra] of [['a.zip', []], ['b.7z', ['-mhe=on']]]) {
    const file = path.join(dir, name);
    execFileSync(sevenZip, ['a', file, path.join(dir, 'mod.ini'), '-psecret', '-bso0', ...extra]);
    await assert.rejects(inst.extractArchive(file, path.join(dir, `no-${name}`)), { code: 'ARCHIVE_PASSWORD', message: /有密碼/ });
    await assert.rejects(inst.extractArchive(file, path.join(dir, `bad-${name}`), 'wrong'), { code: 'ARCHIVE_PASSWORD', message: /密碼不對/ });
    await inst.extractArchive(file, path.join(dir, `ok-${name}`), 'secret');
    assert.ok(fs.existsSync(path.join(dir, `ok-${name}`, 'mod.ini')));
  }
});

test('更新：沿用舊資料夾名稱與停用狀態，自訂預覽圖帶到新版', () => {
  const dir = tmp('upd');
  const mods = path.join(dir, 'Mods');
  const old = path.join(mods, '流萤', 'DISABLED_我的泳裝');
  fs.mkdirSync(old, { recursive: true });
  fs.writeFileSync(path.join(old, '_cover.png'), 'mine');
  fs.writeFileSync(path.join(old, 'mod.ini'), 'v1');
  const fresh = path.join(dir, 'st', 'FireflySwim_v2');
  fs.mkdirSync(fresh, { recursive: true });
  fs.writeFileSync(path.join(fresh, 'mod.ini'), 'v2');
  fs.writeFileSync(path.join(fresh, '_cover.jpg'), 'theirs');
  const target = inst.install({
    modsRoot: mods, categoryDir: path.join(mods, '流萤'), analysis: { root: fresh, rootName: 'FireflySwim_v2', executables: [] },
    folderName: 'FireflySwim_v2', replacePath: old, backupDir: path.join(dir, 'bak'),
  });
  assert.equal(target, old);
  assert.equal(fs.readFileSync(path.join(target, 'mod.ini'), 'utf8'), 'v2');
  assert.equal(fs.readFileSync(path.join(target, '_cover.png'), 'utf8'), 'mine');
  assert.ok(!fs.existsSync(path.join(target, '_cover.jpg')));
});

test('更新：新版搬不進去時舊版放回原位', () => {
  const dir = tmp('rollback');
  const mods = path.join(dir, 'Mods');
  const old = path.join(mods, 'SkinA');
  fs.mkdirSync(old, { recursive: true });
  fs.writeFileSync(path.join(old, 'mod.ini'), 'v1');
  assert.throws(() => inst.install({
    modsRoot: mods, categoryDir: mods, analysis: { root: path.join(dir, 'missing'), rootName: 'x', executables: [] },
    replacePath: old, backupDir: path.join(dir, 'bak'),
  }));
  assert.equal(fs.readFileSync(path.join(old, 'mod.ini'), 'utf8'), 'v1');
  assert.deepEqual(fs.readdirSync(path.join(dir, 'bak')), []);
});

/** 讓跨資料夾的改名像跨磁碟一樣丟 EXDEV（同一層的改名照常） */
function crossDrive(t) {
  const real = fs.renameSync;
  t.mock.method(fs, 'renameSync', (a, b) => {
    if (path.dirname(a) !== path.dirname(b)) throw Object.assign(new Error('EXDEV'), { code: 'EXDEV' });
    return real(a, b);
  });
}

test('跨磁碟搬移：刪到一半失敗時補回原本的檔案，不留下殘缺的 MOD', (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'modhub-move-'));
  const src = path.join(dir, 'a', 'mod');
  const dest = path.join(dir, 'b', 'mod');
  fs.mkdirSync(path.join(src, 'sub'), { recursive: true });
  fs.mkdirSync(path.dirname(dest));
  for (const f of ['a.ini', 'm.dds', 'sub/z.buf']) fs.writeFileSync(path.join(src, f), f);
  crossDrive(t);
  const realUnlink = fs.unlinkSync;
  t.mock.method(fs, 'unlinkSync', (p) => {
    if (p === path.join(src, 'm.dds')) throw Object.assign(new Error('EPERM'), { code: 'EPERM' }); // a.ini 已經刪了才失敗
    return realUnlink(p);
  });
  assert.throws(() => inst.moveDir(src, dest), /EPERM/);
  assert.deepEqual(fs.readdirSync(src).sort(), ['a.ini', 'm.dds', 'sub']);
  assert.equal(fs.readFileSync(path.join(src, 'a.ini'), 'utf8'), 'a.ini');
  assert.equal(fs.existsSync(dest), false);
});

test('跨磁碟搬移：檔案被別的程式開著時一開始就失敗，什麼都不動', { skip: process.platform !== 'win32' }, async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'modhub-lock-'));
  const src = path.join(dir, 'a', 'mod');
  fs.mkdirSync(src, { recursive: true });
  fs.mkdirSync(path.join(dir, 'b'));
  for (const f of ['a.ini', 'm.dds', 'z.buf']) fs.writeFileSync(path.join(src, f), f);
  // 用不允許刪除共享的方式開檔，和遊戲讀取 MOD 時一樣
  const { spawn } = require('node:child_process');
  const ps = spawn('powershell', ['-NoProfile', '-Command', `$f=[IO.File]::Open('${path.join(src, 'm.dds')}','Open','Read','Read'); [Console]::Out.WriteLine('ok'); Start-Sleep 30`]);
  t.after(() => ps.kill());
  await new Promise((r) => ps.stdout.once('data', r));
  crossDrive(t);
  assert.throws(() => inst.moveDir(src, path.join(dir, 'b', 'mod')));
  assert.deepEqual(fs.readdirSync(src).sort(), ['a.ini', 'm.dds', 'z.buf']);
  assert.equal(fs.existsSync(path.join(dir, 'b', 'mod')), false);
});

test('7z 的繁中系統錯誤（Big5）讀得懂，也認得出磁碟滿', () => {
  const big5 = Buffer.from([0xba, 0xcf, 0xba, 0xd0, 0xaa, 0xba, 0xaa, 0xc5, 0xb6, 0xa1, 0xa4, 0xa3, 0xa8, 0xac, 0xa1, 0x43]);
  assert.equal(inst.decodeOutput(big5), '磁碟的空間不足。');
  assert.equal(inst.decodeOutput(Buffer.from('空間不足')), '空間不足');
  assert.equal(inst.isDiskFull({ output: '磁碟的空間不足。' }, os.tmpdir()), true);
  assert.equal(inst.isDiskFull({ message: 'Data Error' }, os.tmpdir()), false);
});

test('install：裡面只有可執行檔時不裝出空資料夾，檔案也不先刪掉', () => {
  const fs = require('node:fs'), os = require('node:os'), path = require('node:path');
  const { install, analyze } = require('../electron/installer.cjs');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mh-exe-'));
  try {
    const staging = path.join(dir, 's'), mods = path.join(dir, 'Mods');
    fs.mkdirSync(path.join(staging, 'Tool'), { recursive: true });
    fs.mkdirSync(mods);
    fs.writeFileSync(path.join(staging, 'Tool', 'setup.exe'), 'MZ');
    assert.throws(() => install({ modsRoot: mods, categoryDir: mods, analysis: analyze(staging), excludeExecutables: true }), /只有可執行檔/);
    assert.deepEqual(fs.readdirSync(mods), []);
    assert.ok(fs.existsSync(path.join(staging, 'Tool', 'setup.exe')));
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('跨磁碟搬移：刪除失敗時其他檔案還在刪，也要等它們停下來再補回，一個都不能少', async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'modhub-move-'));
  const src = path.join(dir, 'a', 'mod');
  const dest = path.join(dir, 'b', 'mod');
  fs.mkdirSync(path.join(src, 'sub'), { recursive: true });
  fs.mkdirSync(path.dirname(dest));
  fs.writeFileSync(path.join(src, 'a.png'), 'a');
  for (let i = 0; i < 40; i++) fs.writeFileSync(path.join(src, 'sub', `${i}.dds`), 'x');
  crossDrive(t);
  const unlink = fs.promises.unlink;
  t.mock.method(fs.promises, 'unlink', async (p) => {
    if (p === path.join(src, 'a.png')) throw Object.assign(new Error('EBUSY'), { code: 'EBUSY' });
    await new Promise((r) => setTimeout(r, 10));
    return unlink(p);
  });
  await assert.rejects(inst.moveDirAsync(src, dest), /EBUSY/);
  await new Promise((r) => setTimeout(r, 100));
  assert.equal(fs.readdirSync(path.join(src, 'sub')).length, 40);
  assert.equal(fs.readFileSync(path.join(src, 'a.png'), 'utf8'), 'a');
  assert.equal(fs.existsSync(dest), false);
});

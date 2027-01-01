const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const ops = require('../electron/file-ops.cjs');
const installer = require('../electron/installer.cjs');
const { scanMods } = require('../electron/scanner.cjs');

test('跨磁碟安裝途中：掃描看不到複製到一半的資料夾，同一個 Mods 不能套用組合；做完就恢復', async (t) => {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'modhub-ops-'));
  const mods = path.join(base, 'Mods');
  const src = path.join(base, 'staging', 'New');
  fs.mkdirSync(path.join(mods, 'Old'), { recursive: true });
  fs.writeFileSync(path.join(mods, 'Old', 'a.ini'), 'x');
  fs.mkdirSync(src, { recursive: true });
  fs.writeFileSync(path.join(src, 'a.ini'), 'x');
  const real = fs.renameSync;
  t.mock.method(fs, 'renameSync', (a, b) => { if (path.dirname(a) !== path.dirname(b)) throw Object.assign(new Error('x'), { code: 'EXDEV' }); return real(a, b); });
  let seen = null;
  const copy = fs.promises.copyFile;
  t.mock.method(fs.promises, 'copyFile', async (...a) => {
    await copy(...a);
    seen = { dirs: fs.readdirSync(mods), mods: scanMods(mods).mods.map((m) => m.folderName || m.name), labels: ops.labels() };
    assert.throws(() => ops.assertIdle(mods.toUpperCase()), /正在安裝 MOD/);
    assert.doesNotThrow(() => ops.assertIdle(path.join(base, 'Other')));
  });
  await installer.installAsync({ analysis: installer.analyze(path.join(base, 'staging')), categoryDir: mods, modsRoot: mods, folderName: 'New' });
  assert.ok(seen.dirs.some((d) => d.includes('modhub-partial')));
  assert.deepEqual(seen.mods, ['Old']);
  assert.deepEqual(seen.labels, ['正在安裝 MOD']);
  assert.deepEqual(ops.labels(), []);
  assert.doesNotThrow(() => ops.assertIdle(mods));
  assert.deepEqual(scanMods(mods).mods.map((m) => m.folderName || m.name).sort(), ['New', 'Old']);
});

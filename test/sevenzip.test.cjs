// 內附的 7-Zip：版本太舊有已公開的漏洞，檔案也不能在不知情下被換掉
const test = require('node:test');
const assert = require('node:assert');
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const { sevenZipPath } = require('../electron/installer.cjs');

const SHA256 = 'dd3757f31c97e33776f2590317d4fb12f2da075db3dbb1e3f94d0f2a01d84ffa';

test('內附 7za.exe 的雜湊與說明一致，授權檔也在', () => {
  const file = sevenZipPath();
  assert.equal(crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex'), SHA256);
  const dir = path.dirname(file);
  assert.ok(fs.readFileSync(path.join(dir, 'README.md'), 'utf8').includes(SHA256));
  assert.match(fs.readFileSync(path.join(dir, 'License.txt'), 'utf8'), /GNU LGPL/);
});

test('版本至少 25.01（之前的符號連結處理有漏洞）', { skip: process.platform !== 'win32' }, () => {
  const m = /7-Zip \(a\) (\d+)\.(\d+)/.exec(execFileSync(sevenZipPath(), ['i'], { encoding: 'utf8', windowsHide: true }));
  assert.ok(m && Number(m[1]) * 100 + Number(m[2]) >= 2501, m?.[0]);
});

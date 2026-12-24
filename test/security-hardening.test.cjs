// 第九輪安全複查的回歸測試：外面來的名稱、網址、檔案不能變成路徑、指令或可執行檔
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { avatarName } = require('../electron/characters.cjs');
const { psq } = require('../electron/elevated.cjs');
const { scrubSecrets, diagnostics } = require('../electron/logger.cjs');
const installer = require('../electron/installer.cjs');
const permissions = require('../electron/permissions.cjs');

const tmp = (t) => { const d = fs.mkdtempSync(path.join(os.tmpdir(), 'mh-sec-')); t.after(() => fs.rmSync(d, { recursive: true, force: true })); return d; };

test('頭像檔名：不能跑出資料夾，也不能變成可執行檔；一般的維持原名', () => {
  assert.equal(avatarName('1001', 'https://x.test/a/1001.webp'), '1001_1001.webp');
  for (const [id, url] of [['../../Startup/m', 'https://x.test/run.cmd?.webp'], ['..\\..\\m', 'https://x.test/a.exe'], ['a:b', 'https://x.test/%2e%2e%2fx.cmd']]) {
    const n = avatarName(id, url);
    assert.equal(path.win32.basename(n), n);
    assert.match(n, /^[\w.%-]+\.png$/);
  }
});

test('PowerShell 字串：彎引號也要跳脫', () => {
  assert.equal(psq("a'b"), "'a''b'");
  for (const q of ['\u2018', '\u2019', '\u201a', '\u201b']) assert.equal(psq(`Tom${q}s`), `'Tom${q}${q}s'`);
});

test('安裝：腳本類列為可執行檔；desktop.ini、.url 這類一律不裝', (t) => {
  const dir = tmp(t);
  const src = path.join(dir, 'staged', 'mod');
  const mods = path.join(dir, 'Mods');
  fs.mkdirSync(path.join(src, 'sub'), { recursive: true });
  fs.mkdirSync(mods);
  for (const f of ['mod.ini', 'a.buf', 'fix.py', 'x.PIF', 'Desktop.ini', 'site.url', 'sub/desktop.ini', 'sub/b.library-ms']) fs.writeFileSync(path.join(src, f), 'x');
  const analysis = installer.analyze(path.join(dir, 'staged'));
  assert.deepEqual(analysis.executables.sort(), ['fix.py', 'x.PIF']);
  installer.install({ analysis, categoryDir: mods, modsRoot: mods, folderName: 'mod', excludeExecutables: false });
  assert.deepEqual(fs.readdirSync(path.join(mods, 'mod'), { recursive: true }).filter((n) => /\./.test(n) && !n.startsWith('.modhub')).sort(), ['a.buf', 'fix.py', 'mod.ini', 'x.PIF']);
});

test('紀錄：各家自己取名的 token 也要遮蔽；診斷不帶 Nexus 帳號名稱', () => {
  const s = scrubSecrets('GET https://x.test/?u8_token=AAA&stoken_v2=BBB&lang=zh {"e_hkrpg_token":"CCC","n":1}');
  assert.ok(!/AAA|BBB|CCC/.test(s), s);
  assert.match(s, /lang=zh/);
  assert.ok(!diagnostics({ settings: { nexusUser: 'someone', theme: 'dark' } }).includes('someone'));
});

test('網頁權限：相機、讀剪貼簿、叫起其他程式都不給；複製文字可以', () => {
  const h = {};
  const app = { on: (n, f) => { h[n] = f; } };
  permissions.restrictAllSessions(app);
  let req;
  let check;
  h['session-created']({ setPermissionRequestHandler: (f) => { req = f; }, setPermissionCheckHandler: (f) => { check = f; } });
  for (const p of ['media', 'geolocation', 'clipboard-read', 'openExternal', 'display-capture']) { req(null, p, (ok) => assert.equal(ok, false, p)); assert.equal(check(null, p), false); }
  for (const p of ['clipboard-sanitized-write', 'storage-access']) { req(null, p, (ok) => assert.equal(ok, true, p)); assert.equal(check(null, p), true); }
});

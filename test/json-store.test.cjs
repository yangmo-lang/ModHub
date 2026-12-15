const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const store = require('../electron/json-store.cjs');
const config = require('../electron/config.cjs');

const warnings = [];
store.setWarn((...a) => warnings.push(a.join(' ')));
const tmpDir = () => fs.mkdtempSync(path.join(os.tmpdir(), 'modhub-json-'));

test('寫入是原子的：不留 .tmp，讀回一樣', () => {
  const dir = tmpDir();
  const f = path.join(dir, 'sub', 'a.json');
  store.writeJson(f, { a: 1 }, { space: 1 });
  assert.deepEqual(store.readJson(f, {}), { a: 1 });
  assert.equal(fs.existsSync(`${f}.tmp`), false);
});

test('不存在 → fallback（函式每次給新物件）', () => {
  const dir = tmpDir();
  const f = path.join(dir, 'none.json');
  const a = store.readJson(f, () => ({}));
  a.x = 1;
  assert.deepEqual(store.readJson(f, () => ({})), {});
});

test('壞檔會另存 .corrupt-* 並回 fallback，不會被刪掉', () => {
  const dir = tmpDir();
  const f = path.join(dir, 'bad.json');
  fs.writeFileSync(f, '{"a":1,');
  warnings.length = 0;
  assert.deepEqual(store.readJson(f, { def: true }), { def: true });
  const kept = fs.readdirSync(dir).filter((n) => n.startsWith('bad.json.corrupt-'));
  assert.equal(kept.length, 1);
  assert.equal(fs.readFileSync(path.join(dir, kept[0]), 'utf8'), '{"a":1,');
  assert.equal(warnings.length, 1);
});

test('壞檔有 .bak 時改用備份並寫回', () => {
  const dir = tmpDir();
  const f = path.join(dir, 's.json');
  store.writeJson(f, { v: 1 }, { backup: true });
  store.writeJson(f, { v: 2 }, { backup: true });
  assert.deepEqual(JSON.parse(fs.readFileSync(`${f}.bak`, 'utf8')), { v: 1 });
  fs.writeFileSync(f, '');
  assert.deepEqual(store.readJson(f, {}), { v: 1 });
  assert.deepEqual(JSON.parse(fs.readFileSync(f, 'utf8')), { v: 1 });
});

test('validate 不通過也當壞檔；BOM 可以讀', () => {
  const dir = tmpDir();
  const f = path.join(dir, 'arr.json');
  fs.writeFileSync(f, '{"not":"array"}');
  assert.deepEqual(store.readJson(f, () => [], { validate: Array.isArray }), []);
  const g = path.join(dir, 'bom.json');
  fs.writeFileSync(g, '\uFEFF{"ok":true}');
  assert.deepEqual(store.readJson(g, null), { ok: true });
});

test('settings.json 壞掉不會把原本內容悄悄蓋掉', () => {
  const dir = tmpDir();
  config.saveSettings(dir, { xxmiRoot: 'D:\\XXMI', lastGame: 'ZZMI' });
  config.saveSettings(dir, { xxmiRoot: 'D:\\XXMI', lastGame: 'EFMI' });
  fs.writeFileSync(path.join(dir, 'settings.json'), '{"xxmiRoot": "D:\\\\XX'); // 寫到一半
  const s = config.loadSettings(dir);
  assert.equal(s.xxmiRoot, 'D:\\XXMI');
  assert.equal(s.lastGame, 'ZZMI');
  assert.ok(fs.readdirSync(dir).some((n) => n.startsWith('settings.json.corrupt-')));
});

test('writeJsonQuiet 失敗不丟錯', () => {
  const dir = tmpDir();
  const blocker = path.join(dir, 'file');
  fs.writeFileSync(blocker, 'x');
  assert.equal(store.writeJsonQuiet(path.join(blocker, 'a.json'), {}), false);
});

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

test('暫時讀不到（被占用）：重試後仍不行就丟錯，不當成沒有資料；soft 才回預設值', (t) => {
  const f = path.join(tmpDir(), 'presets.json');
  store.writeJson(f, { a: 1 });
  const real = fs.readFileSync;
  let left = 3;
  t.mock.method(fs, 'readFileSync', (p, ...r) => { if (p === f && left-- > 0) throw Object.assign(new Error('EBUSY'), { code: 'EBUSY' }); return real(p, ...r); });
  assert.deepEqual(store.readJson(f, {}), { a: 1 }, '短暫占用等一下就好');
  left = Infinity;
  assert.throws(() => store.readJson(f, {}), (e) => e.code === 'EBUSY' && /presets\.json.*暫時讀不到.*沒有動到/.test(e.message));
  assert.deepEqual(store.readJson(f, { d: 1 }, { soft: true }), { d: 1 });
});

test('磁碟滿、唯讀：訊息看得懂，原檔與 .tmp 都不受影響', (t) => {
  const f = path.join(tmpDir(), 's.json');
  store.writeJson(f, { a: 1 });
  const real = fs.writeFileSync;
  t.mock.method(fs, 'writeFileSync', (p, ...r) => { if (String(p).endsWith('.tmp')) throw Object.assign(new Error('ENOSPC: no space'), { code: 'ENOSPC' }); return real(p, ...r); });
  assert.throws(() => store.writeJson(f, { a: 2 }), (e) => e.code === 'ENOSPC' && /磁碟空間不足/.test(e.message));
  assert.deepEqual(JSON.parse(fs.readFileSync(f, 'utf8')), { a: 1 });
  assert.equal(fs.existsSync(`${f}.tmp`), false);
});

test('損毀時通知；紀錄檔裡不寫出 UID', () => {
  const f = path.join(tmpDir(), '1234567890.json');
  fs.writeFileSync(f, '{');
  const seen = [];
  store.setOnCorrupt((x) => seen.push(x));
  warnings.length = 0;
  store.readJson(f, null);
  store.setOnCorrupt(null);
  assert.equal(seen[0].file, f);
  assert.equal(seen[0].restored, false);
  assert.ok(fs.existsSync(seen[0].kept));
  assert.ok(warnings.length && !/1234567890/.test(warnings.join()));
});

test('主檔壞掉而 .bak 同時被占用：短暫的等一下，等不到就丟錯，不改名壞檔', (t) => {
  const f = path.join(tmpDir(), 'plans.json');
  store.writeJson(f, { v: 1 });
  store.writeJson(f, { v: 2 }, { backup: true });
  fs.writeFileSync(f, '{壞');
  const real = fs.readFileSync;
  let left = Infinity;
  t.mock.method(fs, 'readFileSync', (p, ...r) => { if (p === `${f}.bak` && left-- > 0) throw Object.assign(new Error('EBUSY'), { code: 'EBUSY' }); return real(p, ...r); });
  assert.throws(() => store.readJson(f, {}), (e) => e.code === 'EBUSY' && /暫時讀不到/.test(e.message));
  assert.deepEqual(store.readJson(f, { d: 1 }, { soft: true }), { d: 1 });
  assert.deepEqual(fs.readdirSync(path.dirname(f)).sort(), ['plans.json', 'plans.json.bak'], '壞檔沒有被改名');
  left = 3;
  assert.deepEqual(store.readJson(f, {}), { v: 1 }, '備份放開後照樣還原');
});

const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createUndo } = require('../electron/undo.cjs');

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'undo-'));
const mk = (p) => fs.mkdirSync(p, { recursive: true });

test('復原改名與移動，回呼更新預設組合', () => {
  const root = tmp();
  mk(path.join(root, 'A', 'DISABLED_mod'));
  const u = createUndo();
  const from = path.join(root, 'A', 'mod');
  mk(from);
  const to = path.join(root, 'B', 'mod');
  mk(path.dirname(to));
  fs.renameSync(from, to);
  u.record('SRMI', '移動「mod」', [{ from, to }]);
  assert.strictEqual(u.peek('SRMI').label, '移動「mod」');
  assert.strictEqual(u.peek('ZZMI'), null);
  const moved = [];
  const r = u.undo('SRMI', (a, b) => moved.push([a, b]));
  assert.deepStrictEqual(r, { label: '移動「mod」', done: 1, errors: [] });
  assert.ok(fs.existsSync(from) && !fs.existsSync(to));
  assert.deepStrictEqual(moved, [[to, from]]);
  assert.strictEqual(u.undo('SRMI'), null);
});

test('同 group 合併成一筆，反向順序復原；資料夾不見時回報錯誤', () => {
  const root = tmp();
  const u = createUndo();
  const a = path.join(root, 'a'); const a2 = path.join(root, 'DISABLED_a');
  const b = path.join(root, 'DISABLED_b'); const b2 = path.join(root, 'b');
  mk(a2); mk(b2);
  u.record('SRMI', '只啟用「b」', [{ from: a, to: a2 }], 'g1');
  u.record('SRMI', 'x', [{ from: b, to: b2 }], 'g1');
  assert.strictEqual(u._stack.length, 1);
  assert.strictEqual(u.peek('SRMI').count, 2);
  fs.rmSync(b2, { recursive: true });
  const r = u.undo('SRMI');
  assert.strictEqual(r.done, 1);
  assert.match(r.errors[0], /^b：資料夾已經不在了/);
  assert.ok(fs.existsSync(a));
});

test('沒有變動的步驟不記；超過上限丟掉最舊的', () => {
  const u = createUndo({ max: 2 });
  assert.strictEqual(u.record('SRMI', 'n', [{ from: 'x', to: 'x' }]), null);
  u.record('SRMI', '1', [{ from: 'a', to: 'b' }]);
  u.record('SRMI', '2', [{ from: 'a', to: 'b' }]);
  u.record('SRMI', '3', [{ from: 'a', to: 'b' }]);
  assert.deepStrictEqual(u._stack.map((e) => e.label), ['2', '3']);
});

test('復原「移進同名分類」（Mods/X → Mods/X/X）：拿掉新建的分類與封面，MOD 回到原位', () => {
  const scanner = require('../electron/scanner.cjs');
  const root = tmp();
  const mod = path.join(root, 'Firefly');
  mk(mod);
  fs.writeFileSync(path.join(mod, 'mod.ini'), '[Constants]');
  const avatar = path.join(root, 'avatar.png');
  fs.writeFileSync(avatar, 'png');
  const target = scanner.moveModToCategory(root, mod, 'Firefly', avatar);
  assert.strictEqual(target, path.join(root, 'Firefly', 'Firefly'));
  const u = createUndo();
  u.record('SRMI', '移動', [{ from: mod, to: target }]);
  const moved = [];
  const r = u.undo('SRMI', (from, to) => moved.push([from, to]));
  assert.deepStrictEqual(r.errors, []);
  assert.strictEqual(r.done, 1);
  assert.ok(fs.existsSync(path.join(root, 'Firefly', 'mod.ini')));
  assert.ok(!fs.existsSync(path.join(root, 'Firefly', 'Firefly')));
  assert.ok(!fs.existsSync(path.join(root, 'Firefly', '_cover.png')));
  assert.deepStrictEqual(moved, [[target, mod]]);
});

test('復原「移進同名分類」：分類裡之後又放了其他 MOD 就不動，回報錯誤', () => {
  const scanner = require('../electron/scanner.cjs');
  const root = tmp();
  const mod = path.join(root, 'Firefly');
  mk(mod);
  const target = scanner.moveModToCategory(root, mod, 'Firefly');
  mk(path.join(root, 'Firefly', 'Other'));
  const u = createUndo();
  u.record('SRMI', '移動', [{ from: mod, to: target }]);
  const r = u.undo('SRMI');
  assert.strictEqual(r.done, 0);
  assert.match(r.errors[0], /同名資料夾/);
  assert.ok(fs.existsSync(target));
});

test('各遊戲分開復原：在別款做過操作，回到這款仍能復原', () => {
  const root = tmp();
  const step = (n) => { const from = path.join(root, n); const to = path.join(root, `DISABLED_${n}`); mk(to); return { from, to }; };
  const u = createUndo();
  u.record('SRMI', '停用「A」', [step('A')], 'g');
  u.record('GIMI', '停用「B」', [step('B')]);
  u.record('SRMI', '停用「A」', [step('C')], 'g'); // 同一組，中間隔著別款也要合併
  assert.strictEqual(u.peek('SRMI').count, 2);
  assert.strictEqual(u.undo('SRMI').done, 2);
  assert.strictEqual(u.peek('SRMI'), null);
  assert.strictEqual(u.undo('GIMI').done, 1);
});

test('復原筆數上限各遊戲分開算', () => {
  const u = createUndo({ max: 3 });
  u.record('SRMI', 'A', [{ from: 'a', to: 'b' }]);
  for (let i = 0; i < 10; i++) u.record('GIMI', `G${i}`, [{ from: `${i}`, to: 'x' }]);
  assert.strictEqual(u.peek('SRMI').label, 'A');
  assert.strictEqual(u._stack.filter((x) => x.gameId === 'GIMI').length, 3);
});

test('復原時資料夾被占用：這一筆留著可以再試，不會跳去復原更早的操作', (t) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'modhub-undo-'));
  const p = (n) => path.join(root, n);
  for (const n of ['DISABLED_A', 'DISABLED_B']) fs.mkdirSync(p(n));
  const u = createUndo();
  u.record('SRMI', '停用 A', [{ from: p('A'), to: p('DISABLED_A') }]);
  u.record('SRMI', '停用 B', [{ from: p('B'), to: p('DISABLED_B') }]);
  const real = fs.renameSync;
  t.mock.method(fs, 'renameSync', () => { throw Object.assign(new Error('locked'), { code: 'EBUSY' }); });
  assert.equal(u.undo('SRMI').errors.length, 1);
  fs.renameSync = real;
  assert.equal(u.peek('SRMI').label, '停用 B');
  assert.equal(u.undo('SRMI').done, 1);
  assert.ok(fs.existsSync(p('B')) && fs.existsSync(p('DISABLED_A')));
  fs.rmSync(p('DISABLED_A'), { recursive: true });
  u.undo('SRMI'); // 資料夾不在了：再試也沒用，不留
  assert.equal(u.peek('SRMI'), null);
});

test('封存的都還原後拿掉記號，Ctrl+Z 直接輪到更早的操作', () => {
  const u = createUndo();
  u.record('SRMI', '啟用「a」', [{ from: 'x', to: 'y' }]);
  u.gone('SRMI', '封存 2 個 MOD', 'archive', ['SRMI/a.7z', 'SRMI/b.7z']);
  u.restored('SRMI/a.7z');
  assert.strictEqual(u.peek('SRMI').gone, 'archive', '還有一個沒還原');
  u.restored('SRMI/b.7z');
  assert.strictEqual(u.peek('SRMI').label, '啟用「a」');
  u.restored('SRMI/沒記到.7z');
});

test('刪除、封存留記號：復原時說明在哪裡，不去動更早的操作；再按一次才輪到它', () => {
  const root = tmp();
  const from = path.join(root, 'DISABLED_a');
  const to = path.join(root, 'a');
  mk(to);
  const u = createUndo({ max: 2 });
  u.record('SRMI', '啟用「a」', [{ from, to }]);
  u.gone('SRMI', '刪除「b」', 'trash');
  assert.strictEqual(u.peek('SRMI').gone, 'trash');
  assert.deepStrictEqual(u.undo('SRMI'), { label: '刪除「b」', done: 0, errors: [], gone: 'trash' });
  assert.ok(fs.existsSync(to), '更早啟用的還在');
  assert.strictEqual(u.undo('SRMI').done, 1);
  for (let i = 0; i < 5; i++) u.gone('SRMI', `封存 ${i}`, 'archive');
  assert.strictEqual(u._stack.length, 2, '一樣受筆數上限');
});

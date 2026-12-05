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

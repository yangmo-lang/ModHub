// maaend-keep.cjs：MaaEnd 更新換掉資源後，馬上把繁中寫法補回去
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createKeeper } = require('../electron/maaend-keep.cjs');
const ocrfix = require('../electron/maaend-ocrfix.cjs');

const NODES = '{\n    "InOperationalManual": {\n        "expected": [\n            "行动手册",\n            "行動手冊",\n            "Manual"\n        ]\n    }\n}\n';
const TASK = '{\n    "option": {\n        "expected": [\n            "危境预演",\n            "Crisis Drills"\n        ]\n    }\n}\n';

const patch = (d) => ({ added: ocrfix.apply(d), left: ocrfix.status(d).pending });

function setup(t, { apply = patch } = {}) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'modhub-keep-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const w = (rel, text) => { const f = path.join(root, rel); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, text); };
  const install = (v) => {
    w('MaaEnd.exe', v);
    w('interface.json', JSON.stringify({ version: v }));
    w('tasks/ProtocolSpace.json', TASK);
    w('resource/pipeline/nodes.json', NODES);
  };
  install('v3.6.0');
  let time = 1e12;
  let calls = 0;
  let dir = root;
  const keeper = createKeeper({ root: () => dir, apply: (d) => { calls++; return apply(d); }, now: () => time });
  const tick = (n = 1) => { for (let i = 0; i < n; i++) { time += 1000; keeper.tick(); } };
  return { root, w, install, keeper, tick, calls: () => calls, now: () => time, setDir: (d) => { dir = d; }, pending: () => ocrfix.status(root).pending };
}

test('更新換掉檔案後兩秒內補回；沒變就不再讀檔', (t) => {
  const h = setup(t);
  h.tick(2);
  assert.equal(h.pending(), 0);
  h.tick(50);
  assert.equal(h.calls(), 1);
  h.install('v3.7.0');
  assert.equal(h.pending(), 2);
  h.tick(2);
  assert.equal(h.pending(), 0);
  h.tick(50);
  assert.equal(h.calls(), 2);
});

test('更新到一半（主程式或資源還沒放好、檔案還在變）不動它', (t) => {
  const h = setup(t);
  h.tick(2);
  h.install('v3.7.0');
  fs.rmSync(path.join(h.root, 'MaaEnd.exe'));
  h.setDir(''); // 這時會找不到 MaaEnd
  h.tick(70);
  assert.equal(h.calls(), 1);
  h.w('MaaEnd.exe', 'v3.7.0');
  h.tick();
  h.w('tasks/ProtocolSpace.json', `${TASK}\n`);
  h.tick();
  assert.equal(h.calls(), 1);
  h.tick();
  assert.equal(h.pending(), 0);
});

test('檔案被占用：之後再試，一直不行就停下來等下一次更新', (t) => {
  const warn = t.mock.method(console, 'warn', () => {});
  let fail = 3;
  const h = setup(t, { apply: (d) => { if (fail-- > 0) throw new Error('EPERM'); return patch(d); } });
  h.tick(5);
  assert.equal(h.pending(), 0);
  assert.equal(warn.mock.callCount(), 0);
  fail = Infinity;
  h.install('v3.7.0');
  h.tick(100);
  assert.equal(h.calls(), 4 + 10);
  assert.equal(warn.mock.callCount(), 1);
});

test('只補到一部分：會再試，而且記得是什麼時候補的', (t) => {
  let n = 0;
  const h = setup(t, { apply: () => (++n === 1 ? { added: 1, left: 1 } : { added: 0, left: 0 }) });
  h.tick(10);
  assert.equal(n, 2);
  assert.equal(h.keeper.late({ tasks: [{ from: h.now() }] }), true);
});

test('沒有用 ModHub 跑過 MaaEnd（root 回傳空字串）：完全不碰', (t) => {
  const h = setup(t);
  h.setDir('');
  h.tick(200);
  assert.equal(h.calls(), 0);
});

test('late：補好的時間晚於任務載入才算來不及', (t) => {
  const h = setup(t);
  assert.equal(h.keeper.late({ tasks: [{ from: h.now() }] }), false, '還沒補過');
  h.tick(2);
  assert.equal(h.keeper.late({ tasks: [{ from: h.now() + 12000 }] }), false);
  assert.equal(h.keeper.late({ tasks: [{ from: h.now() + 60000 }, { from: h.now() + 5000 }] }), true);
  assert.equal(h.keeper.late({ tasks: [{ from: 0 }] }), true);
});

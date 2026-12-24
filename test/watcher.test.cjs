const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createModsWatcher } = require('../electron/watcher.cjs');

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'modhub-watch-'));

function waitFor(pred, ms = 3000) {
  return new Promise((resolve, reject) => {
    const t0 = Date.now();
    const tick = () => {
      if (pred()) return resolve();
      if (Date.now() - t0 > ms) return reject(new Error('timeout'));
      setTimeout(tick, 25);
    };
    tick();
  });
}

test('新增與改名資料夾會（合併後）通知一次，並帶上 key', async () => {
  const dir = tmp();
  fs.mkdirSync(path.join(dir, '流萤'));
  const calls = [];
  const w = createModsWatcher({ onChange: (k) => calls.push(k), debounceMs: 150 });
  try {
    assert.equal(w.set('SRMI', dir), true);
    fs.mkdirSync(path.join(dir, '流萤', 'SkinA'));
    fs.renameSync(path.join(dir, '流萤', 'SkinA'), path.join(dir, '流萤', 'DISABLED_SkinA'));
    await waitFor(() => calls.length > 0);
    await new Promise((r) => setTimeout(r, 300));
    assert.deepEqual(calls, ['SRMI']);
  } finally {
    w.stop();
  }
});

test('只修改檔案內容不會通知', async () => {
  const dir = tmp();
  const ini = path.join(dir, 'mod.ini');
  fs.writeFileSync(ini, 'a');
  const calls = [];
  const w = createModsWatcher({ onChange: (k) => calls.push(k), debounceMs: 100 });
  try {
    w.set('SRMI', dir);
    await new Promise((r) => setTimeout(r, 100));
    fs.writeFileSync(ini, 'b');
    await new Promise((r) => setTimeout(r, 400));
    assert.deepEqual(calls, []);
  } finally {
    w.stop();
  }
});

test('同資料夾重複 set 不重建；換資料夾後舊的不再通知；不存在的資料夾回傳 false', () => {
  const a = tmp();
  const b = tmp();
  let created = 0;
  const fake = () => {
    created++;
    const w = new (require('node:events'))();
    w.close = () => {};
    return w;
  };
  const w = createModsWatcher({ onChange: () => {}, watch: fake });
  assert.equal(w.set('SRMI', a), true);
  assert.equal(w.set('SRMI', a), true);
  assert.equal(created, 1);
  w.set('ZZMI', b);
  assert.equal(created, 2);
  assert.deepEqual(w.watching, { key: 'ZZMI', dir: b });
  assert.equal(w.set('ZZMI', path.join(b, 'nope')), false);
  assert.equal(w.watching, null);
});

test('自己改的不用再通知自己；同時有外部變動時照樣通知所有人', () => {
  const dir = tmp();
  let fire;
  const calls = [];
  const w = createModsWatcher({ onChange: (k, skip) => calls.push([k, skip]), debounceMs: 0, watch: (_d, _o, cb) => { fire = cb; const e = new (require('node:events'))(); e.close = () => {}; return e; } });
  w.set('SRMI', dir);
  const done = () => new Promise((r) => setTimeout(r, 20));
  return (async () => {
    w.own([path.join(dir, '流萤', 'A'), path.join(dir, '流萤', 'DISABLED_A')], 7);
    fire('rename', path.join('流萤', 'A'));
    fire('rename', path.join('流萤', 'disabled_a'));
    await done();
    fire('rename', path.join('流萤', 'A'));
    fire('rename', path.join('流萤', '別人加的'));
    await done();
    assert.deepEqual(calls, [['SRMI', 7], ['SRMI', null]]);
    w.stop();
  })();
});

test('監看的資料夾整個不見了會通知', () => {
  const calls = [];
  const em = new (require('node:events'))();
  em.close = () => {};
  const w = createModsWatcher({ onChange: (k) => calls.push(k), watch: () => em });
  w.set('SRMI', tmp());
  em.emit('error', new Error('EPERM'));
  assert.deepEqual(calls, ['SRMI']);
  assert.equal(w.watching, null);
});

test('同一個 MOD 先後被兩個視窗改：算最後動手的，先改的那個視窗要收到通知', async () => {
  const dir = tmp();
  let fire;
  const calls = [];
  const w = createModsWatcher({ onChange: (k, skip) => calls.push(skip), debounceMs: 0, watch: (_d, _o, cb) => { fire = cb; const e = new (require('node:events'))(); e.close = () => {}; return e; } });
  w.set('SRMI', dir);
  for (const who of [2, null]) {
    w.own([path.join(dir, 'A')], 1);
    w.own([path.join(dir, 'A')], who);
    fire('rename', 'A');
    await new Promise((r) => setTimeout(r, 20));
  }
  assert.deepEqual(calls, [2, null]);
  w.stop();
});

test('真的刪掉整個監看的資料夾會通知一次', { skip: process.platform !== 'win32' }, async () => {
  const dir = path.join(tmp(), 'Mods');
  fs.mkdirSync(path.join(dir, 'A'), { recursive: true });
  const calls = [];
  const w = createModsWatcher({ onChange: (k) => calls.push(k), debounceMs: 100 });
  w.set('SRMI', dir);
  try {
    fs.rmSync(dir, { recursive: true, force: true });
    await waitFor(() => calls.length > 0 && !w.watching);
  } finally { w.stop(); }
});

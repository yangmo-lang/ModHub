const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const favs = require('../electron/online-favs.cjs');

const setup = (t) => { const d = fs.mkdtempSync(path.join(os.tmpdir(), 'mh-fav-')); t.after(() => fs.rmSync(d, { recursive: true, force: true })); return favs.createStore(path.join(d, 'f.json')); };

test('取消收藏、取消追蹤後按復原：位置與看過的紀錄照舊', (t) => {
  const s = setup(t);
  for (const id of ['1', '2', '3']) s.toggleMod('GIMI', { source: 'gamebanana', id, name: id, updatedAt: 5 }, Number(id));
  s.toggleAuthor({ id: 'a', name: 'A' }, 10);
  s.markSeen('GIMI', 'authors', 20);
  const before = s.read();
  assert.equal(s.toggleMod('GIMI', { source: 'gamebanana', id: '2' }), false);
  assert.equal(s.toggleAuthor({ id: 'a' }), false);
  assert.equal(s.undoRemove('mods', 'GIMI:gamebanana:2'), true);
  assert.equal(s.undoRemove('authors', 'a'), true);
  assert.deepEqual(s.read(), before);
  assert.equal(s.undoRemove('mods', 'GIMI:gamebanana:2'), false);
});

test('作者新作：同時問、順序與錯誤照舊', async (t) => {
  const s = setup(t);
  for (const id of ['a', 'b', 'c', 'd', 'e', 'f']) s.toggleAuthor({ id, name: id }, 1);
  let now = 0;
  let most = 0;
  const r = await favs.authorFeed(s, 'GIMI', async (id) => {
    now++; most = Math.max(most, now);
    await new Promise((ok) => { setTimeout(ok, 5); });
    now--;
    if (id === 'c') throw new Error('壞了');
    return [{ id, addedAt: 5 }];
  });
  assert.equal(most, 4);
  assert.deepEqual(r.items.map((x) => x.id), ['f', 'e', 'd', 'b', 'a']);
  assert.deepEqual(r.failed, ['c']);
});

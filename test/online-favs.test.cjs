const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const favs = require('../electron/online-favs.cjs');

const store = () => favs.createStore(path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'favs-')), 'online-favs.json'));

test('收藏 MOD：切換、查更新、看過後不再標', async () => {
  const s = store();
  assert.strictEqual(s.toggleMod('SRMI', { source: 'gamebanana', id: 1, name: 'A', updatedAt: 1000 }), true);
  s.toggleMod('ZZMI', { source: 'gamebanana', id: 2, name: 'B', updatedAt: 1000 });
  let list = await favs.refreshMods(s, 'SRMI', async () => ({ updatedAt: 1000 + 3600000, name: 'A2' }));
  assert.deepStrictEqual(list.map((m) => [m.id, m.name, m.hasNew]), [['1', 'A2', true]]);
  s.markSeen('SRMI');
  list = await favs.refreshMods(s, 'SRMI', async () => ({ updatedAt: 1000 + 3600000 }));
  assert.strictEqual(list[0].hasNew, false);
  assert.strictEqual(s.toggleMod('SRMI', { source: 'gamebanana', id: '1' }), false);
  assert.deepStrictEqual(s.read().mods.map((m) => m.gameId), ['ZZMI']);
});

test('追蹤作者：新作依時間排序、看過之後不算新、單一作者失敗不影響其他', async () => {
  const s = store();
  s.toggleAuthor({ id: 10, name: 'X' }, 100);
  s.toggleAuthor({ id: 20, name: 'Y' }, 100);
  s.toggleAuthor({ id: 30, name: 'Z' }, 100);
  const fetch = async (id) => {
    if (id === '30') throw new Error('HTTP 500');
    return id === '10' ? [{ id: 'a', addedAt: 50 }, { id: 'b', addedAt: 300 }] : [{ id: 'c', addedAt: 200 }];
  };
  let r = await favs.authorFeed(s, 'SRMI', fetch);
  assert.deepStrictEqual(r.items.map((i) => [i.id, i.isNew]), [['b', true], ['c', true], ['a', false]]);
  assert.match(r.errors[0], /^Z：HTTP 500/);
  // 看收藏頁不會清掉作者新作的「新」
  s.markSeen('SRMI', 'mods', 1000);
  r = await favs.authorFeed(s, 'SRMI', fetch);
  assert.ok(r.items.some((i) => i.isNew));
  s.markSeen('SRMI', 'authors', 1000);
  r = await favs.authorFeed(s, 'SRMI', fetch);
  assert.ok(r.items.every((i) => !i.isNew));
  assert.strictEqual(s.toggleAuthor({ id: '20' }), false);
  assert.throws(() => s.toggleAuthor({ name: 'no id' }), /沒有 id/);
});

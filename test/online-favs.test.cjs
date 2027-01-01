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
  assert.match(r.errors[0], /^Z：伺服器暫時出錯（HTTP 500/);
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

test('查更新最多同時 3 個；單一失敗略過；期間取消的收藏不會被寫回來', async () => {
  const s = store();
  for (let id = 1; id <= 7; id++) s.toggleMod('SRMI', { source: 'gamebanana', id, name: `M${id}`, updatedAt: 1000 });
  let running = 0;
  let most = 0;
  const list = await favs.refreshMods(s, 'SRMI', async (id) => {
    most = Math.max(most, ++running);
    if (id === '7') s.toggleMod('SRMI', { source: 'gamebanana', id: '1' }); // 查詢途中取消還沒查到的收藏
    await new Promise((r) => setImmediate(r));
    running -= 1;
    if (id === '6') throw new Error('HTTP 429');
    return { updatedAt: 3600000, name: `新${id}` };
  });
  assert.strictEqual(most, 3);
  assert.deepStrictEqual(list.map((m) => m.id), ['7', '6', '5', '4', '3', '2']);
  assert.strictEqual(list[1].name, 'M6');
  assert.ok(!s.read().mods.some((m) => m.id === '1'));
});

test('只讀存檔不查網路；收藏記下成人分級，舊收藏查到後補上', async () => {
  const s = store();
  s.toggleMod('SRMI', { source: 'gamebanana', id: 1, adult: true, updatedAt: 1000 });
  s.toggleMod('SRMI', { source: 'gamebanana', id: 2, updatedAt: 1000 });
  assert.deepStrictEqual(favs.storedMods(s, 'SRMI').map((m) => [m.id, m.adult, m.hasNew]), [['2', undefined, false], ['1', true, false]]);
  const list = await favs.refreshMods(s, 'SRMI', async (id) => (id === '2' ? { adult: true } : {}));
  assert.deepStrictEqual(list.map((m) => m.adult), [true, true]);
});

test('收藏檔被占用：顯示用的馬上回空清單不等待；要改動的丟錯', (t) => {
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'favs-')), 'online-favs.json');
  fs.writeFileSync(file, '{"mods":[],"authors":[]}');
  let reads = 0;
  const real = fs.readFileSync;
  t.mock.method(fs, 'readFileSync', (f, ...rest) => {
    if (f !== file) return real(f, ...rest);
    reads++;
    throw Object.assign(new Error('EBUSY'), { code: 'EBUSY' });
  });
  const s = favs.createStore(file);
  assert.deepEqual(s.read(), { mods: [], authors: [] });
  assert.equal(reads, 1);
  assert.throws(() => s.toggleMod('SRMI', { source: 'gamebanana', id: 1 }), /暫時讀不到/);
});

test('收藏檢查更新：全部都查不到要說失敗；只有幾個查不到照常', async () => {
  const s = favs.createStore(path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'favs-')), 'f.json'));
  for (const id of ['1', '2']) s.toggleMod('SRMI', { source: 'gamebanana', id, name: id, updatedAt: 1 });
  await assert.rejects(favs.refreshMods(s, 'SRMI', async () => { throw new Error('boom'); }), /boom/);
  const list = await favs.refreshMods(s, 'SRMI', async (id) => { if (id === '1') throw new Error('boom'); return { updatedAt: 9 }; });
  assert.equal(list.length, 2);
});

test('追蹤作者：這次沒讀到的作者不算看過，下次讀到新作照樣標「新」', async () => {
  const s = store();
  s.toggleAuthor({ id: 1, name: '甲' }, 100);
  s.toggleAuthor({ id: 2, name: '乙' }, 100);
  const fetch = (down) => async (id) => { if (id === down) throw new Error('HTTP 429'); return [{ id: `m${id}`, addedAt: 300 }]; };
  let r = await favs.authorFeed(s, 'SRMI', fetch('2'));
  assert.deepStrictEqual(r.failed, ['2']);
  s.markSeen('SRMI', 'authors', 1000, r.failed);
  r = await favs.authorFeed(s, 'SRMI', fetch());
  assert.deepStrictEqual(Object.fromEntries(r.items.map((i) => [i.id, i.isNew])), { m1: false, m2: true });
});

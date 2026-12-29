const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createStore, cleanTags } = require('../electron/mod-tags.cjs');

test('cleanTags：去 #、去重（不分大小寫）、限制長度與數量', () => {
  assert.deepStrictEqual(cleanTags(['#泳裝', ' 泳裝 ', 'NSFW', 'nsfw', '', 'a,b']), ['泳裝', 'NSFW', 'a b']);
  assert.strictEqual(cleanTags(Array.from({ length: 30 }, (_, i) => `t${i}`)).length, 12);
});

test('renameKey：新位置真的有另一個 MOD 時標籤合在一起；只是刪掉的 MOD 留下來的就換掉', () => {
  const s = createStore(path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'tags-')), 'mod-tags.json'));
  s.update('SRMI', ['a'], { tags: ['新', '共同'], note: '新備註' });
  s.update('SRMI', ['b'], { tags: ['舊', '共同'], note: '舊備註' });
  s.update('SRMI', ['c'], { tags: ['丙'] });
  s.renameKey('SRMI', 'a', 'b', { merge: true });
  assert.deepStrictEqual(s.get('SRMI').b, { tags: ['舊', '共同', '新'], note: '舊備註\n新備註' });
  s.renameKey('SRMI', 'c', 'b');
  assert.deepStrictEqual(s.get('SRMI'), { b: { tags: ['丙'], note: '' } });
});

test('update / renameKey / allTags；清空後刪掉記錄', () => {
  const s = createStore(path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'tags-')), 'mod-tags.json'));
  s.update('SRMI', ['a/x', 'a/y'], { add: ['泳裝'] });
  s.update('SRMI', ['a/x'], { add: ['常駐'], note: ' 好看 ' });
  assert.deepStrictEqual(s.get('SRMI')['a/x'], { tags: ['泳裝', '常駐'], note: '好看' });
  assert.deepStrictEqual(s.allTags('SRMI'), [{ tag: '泳裝', count: 2 }, { tag: '常駐', count: 1 }]);
  assert.ok(s.renameKey('SRMI', 'a/x', 'b/x'));
  assert.ok(s.get('SRMI')['b/x'] && !s.get('SRMI')['a/x']);
  s.update('SRMI', ['a/y'], { remove: ['泳裝'] });
  assert.strictEqual(s.get('SRMI')['a/y'], undefined);
  s.update('SRMI', ['b/x'], { tags: [], note: '' });
  assert.deepStrictEqual(s.get('SRMI'), {});
});

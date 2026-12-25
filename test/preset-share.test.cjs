const test = require('node:test');
const assert = require('node:assert');
const ps = require('../electron/preset-share.cjs');

const gb = (id) => ({ source: 'gamebanana', modId: id, fileId: 'f1', url: `https://gamebanana.com/mods/${id}`, version: '1.0' });

test('buildShare 帶出名稱與線上來源', () => {
  const s = ps.buildShare('SRMI', { name: '日常', enabled: ['Firefly/Suit', 'Loose'] }, [
    { key: 'Firefly/Suit', name: 'Suit', category: 'Firefly', origin: gb('42') },
  ], 0);
  assert.strictEqual(s.kind, 'preset');
  assert.deepStrictEqual(s.mods[0], { key: 'Firefly/Suit', name: 'Suit', category: 'Firefly', origin: { source: 'gamebanana', modId: '42', fileId: 'f1', url: 'https://gamebanana.com/mods/42', version: '1.0', name: '' } });
  assert.deepStrictEqual(s.mods[1], { key: 'Loose', name: 'Loose', category: '', origin: null });
});

test('matchShare：來源 > 位置 > 名稱；沒有就看能不能下載', () => {
  const share = { mods: [
    { key: 'A/x', name: 'x', origin: gb('1') },
    { key: 'B/y', name: 'y', origin: null },
    { key: 'C/z', name: 'Z', origin: null },
    { key: 'D/w', name: 'w', origin: gb('9') },
    { key: 'E/v', name: 'v', origin: null },
  ] };
  const local = [
    { key: 'Other/renamed', name: 'renamed', origin: { source: 'gamebanana', modId: '1' } },
    { key: 'b/y', name: 'y' },
    { key: 'Q/z', name: 'z' },
  ];
  const r = ps.matchShare(share, local);
  assert.deepStrictEqual(r.map((m) => [m.status, m.localKey]), [['have', 'Other/renamed'], ['have', 'b/y'], ['have', 'Q/z'], ['download', null], ['missing', null]]);
  assert.deepStrictEqual(ps.presetKeys(r), ['D/w', 'E/v', 'Other/renamed', 'Q/z', 'b/y']);
});

test('validateShare 擋掉別的檔案與別的遊戲', () => {
  assert.throws(() => ps.validateShare({ app: 'ModHub', kind: 'data' }, 'SRMI'), /不是 ModHub 匯出的預設組合/);
  assert.throws(() => ps.validateShare({ app: 'ModHub', kind: 'preset', format: 1, gameId: 'ZZMI', mods: [] }, 'SRMI'), /其他遊戲（ZZMI）/);
  assert.strictEqual(ps.safeFileName('a/b:c'), 'a_b_c');
});

test('matchShare：同一個網頁裝了兩個造型時，對到同一個檔案的那個', () => {
  const o = (fileId) => ({ source: 'gamebanana', modId: '5', fileId });
  const mods = [{ key: '挽昼/A', name: 'A', category: '挽昼', origin: o('1') }, { key: '挽昼/B', name: 'B', category: '挽昼', origin: o('2') }];
  const hit = (origin) => { const r = ps.matchShare({ mods: [{ key: 'x/甲', name: '甲', origin }] }, mods)[0]; return [r.status, r.localKey]; };
  assert.deepEqual(hit(o('1')), ['have', '挽昼/A']);
  assert.deepEqual(hit(o('2')), ['have', '挽昼/B']);
  assert.deepEqual(hit(o('3')), ['download', null], '沒裝過的造型不能說成已經有');
});

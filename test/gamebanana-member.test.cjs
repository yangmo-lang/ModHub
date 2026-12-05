const test = require('node:test');
const assert = require('node:assert');
const gb = require('../electron/sources/gamebanana.cjs');

test('作者資料：頭銜、身分去重，缺欄位時有預設值', () => {
  const m = gb.normalizeMember({
    _idRow: 55, _sName: 'Karma', _sAvatarUrl: 'https://images.gamebanana.com/a.png',
    _sUserTitle: 'Modder', _sHonoraryTitle: 'Modder', _aClearanceLevels: ['Super Moderator', 7],
    _bIsOnline: true, _tsJoinDate: 1600000000, _sLocation: 'TW', _sProfileUrl: 'https://gamebanana.com/members/55',
  });
  assert.deepStrictEqual(m, {
    id: '55', name: 'Karma', avatar: 'https://images.gamebanana.com/a.png', title: 'Modder', honorary: 'Modder',
    roles: ['Modder', 'Super Moderator'], online: true, joinedAt: 1600000000000, location: 'TW', url: 'https://gamebanana.com/members/55',
  });
  const empty = gb.normalizeMember(null, 9);
  assert.strictEqual(empty.id, '9');
  assert.deepStrictEqual(empty.roles, []);
  assert.strictEqual(empty.url, 'https://gamebanana.com/members/9');
  assert.strictEqual(gb.normalizeMember({ _sUpicUrl: 'u.png' }, 1).avatar, 'u.png');
});

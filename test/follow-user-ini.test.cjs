const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const o = require('../electron/mod-options.cjs');
const share = require('../electron/preset-share.cjs');
const presets = require('../electron/presets.cjs');

const INI = '[Constants]\nglobal persist $a = 0\nglobal persist $b = 0\n[KeyA]\nkey = H\ntype = cycle\n$a = 0,1,2\n[KeyB]\nkey = J\ntype = cycle\n$b = 0,1\n';
function setup(t) {
  const imp = fs.mkdtempSync(path.join(os.tmpdir(), 'mh-uini-'));
  t.after(() => fs.rmSync(imp, { recursive: true, force: true }));
  const put = (rel) => { const d = path.join(imp, 'Mods', rel); fs.mkdirSync(d, { recursive: true }); fs.writeFileSync(path.join(d, 'mod.ini'), INI); return d; };
  return { imp, put, user: path.join(imp, 'd3dx_user.ini') };
}
const cur = (dir, imp) => o.modOptions(dir, imp).map((x) => x.current);

test('改名、搬移後遊戲記住的造型跟著走；舊位置留下的同名紀錄換掉，別的 MOD 不動', (t) => {
  const { imp, put, user } = setup(t);
  const from = put('角色\\舊名');
  const to = path.join(imp, 'Mods', 'Firefly', 'DISABLED_新名');
  fs.writeFileSync(user, '[Constants]\r\n$\\mods\\角色\\舊名\\mod.ini\\a = 2\r\n$\\mods\\firefly\\新名\\mod.ini\\a = 1\r\n$\\mods\\角色\\舊名2\\mod.ini\\a = 1\r\n');
  assert.deepEqual(cur(from, imp), ['2', '0']);
  fs.mkdirSync(path.dirname(to), { recursive: true });
  fs.renameSync(from, to);
  assert.equal(o.followUserIni(imp, [{ oldPath: from, newPath: to }]), 1);
  assert.deepEqual(cur(to, imp), ['2', '0']);
  assert.equal(fs.readFileSync(user, 'utf8'), '[Constants]\r\n$\\mods\\firefly\\新名\\mod.ini\\a = 2\r\n$\\mods\\角色\\舊名2\\mod.ini\\a = 1\r\n');
  assert.equal(o.followUserIni(imp, [{ oldPath: 'C:\\別處\\x', newPath: to }]), 0);
});

test('還原 ini：只在遊戲裡切換過的選項不動', (t) => {
  const { imp, put, user } = setup(t);
  const dir = put('X\\m');
  fs.writeFileSync(user, '$\\mods\\x\\m\\mod.ini\\a = 1\n$\\mods\\x\\m\\mod.ini\\b = 1\n');
  o.setOption(dir, imp, 'mod.ini', '$a', '2');
  o.resetOptions(dir, imp);
  assert.deepEqual(cur(dir, imp), ['0', '1']);
});

test('匯入的組合記下還沒裝的來源，用目前狀態覆蓋後清掉', (t) => {
  const { imp } = setup(t);
  const origin = { source: 'gamebanana', modId: '1', fileId: '2' };
  const items = share.matchShare({ mods: [{ key: '流萤/MyFav', name: 'MyFav', category: '流萤', origin }] }, [], () => null);
  const store = presets.createStore(path.join(imp, 'p.json'));
  const p = store.create('SRMI', '組合', share.presetKeys(items), share.wantsOf(items));
  assert.deepEqual(store.get('SRMI', p.id).wants[0].origin, origin);
  const later = share.matchShare({ mods: p.wants }, [{ key: 'Firefly/firefly_skin', name: 'firefly_skin', category: 'Firefly', origin }], () => null);
  assert.equal(later[0].localKey, 'Firefly/firefly_skin');
  assert.equal(store.update('SRMI', p.id, { enabled: ['a/b'] }).wants, undefined);
});

test('同名的另一個 MOD、同名的分類不受影響；互換位置照樣跟著', (t) => {
  const { imp, put, user } = setup(t);
  const mods = path.join(imp, 'Mods');
  put('Kafka\\SkinA');
  const loose = put('DISABLED_Kafka');
  const text = '$\\mods\\kafka\\skina\\mod.ini\\a = 1\n';
  fs.writeFileSync(user, text);
  const moved = path.join(mods, 'Kafka', 'DISABLED_Kafka');
  fs.renameSync(loose, moved);
  o.followUserIni(imp, [{ oldPath: loose, newPath: moved }]);
  assert.equal(fs.readFileSync(user, 'utf8'), text);
  const off = put('Kafka\\DISABLED_SkinA');
  const to = path.join(mods, 'Kafka', 'DISABLED_SkinB');
  fs.renameSync(off, to);
  o.followUserIni(imp, [{ oldPath: off, newPath: to }]);
  assert.equal(fs.readFileSync(user, 'utf8'), text);
  const [a, b] = [put('P\\A'), put('P\\B')];
  fs.writeFileSync(user, '$\\mods\\p\\a\\mod.ini\\a = 1\n$\\mods\\p\\b\\mod.ini\\a = 2\n');
  o.followUserIni(imp, [{ oldPath: a, newPath: b }, { oldPath: b, newPath: a }]);
  assert.deepEqual([cur(a, imp)[0], cur(b, imp)[0]], ['2', '1']);
});

test('分享還有沒裝的組合：來源帶得出去', () => {
  const origin = { source: 'gamebanana', modId: '1', fileId: '2' };
  const d = share.buildShare('SRMI', { name: 'x', enabled: ['A/b'], wants: [{ key: 'A/b', name: '名', category: 'A', origin }] }, []);
  assert.equal(d.mods[0].name, '名');
  assert.equal(d.mods[0].origin.fileId, '2');
});

// 1.7.2 修的問題：換帳號、不用體力、官方統計沒讀齊、被取代的 MOD 資料、自動化結果
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createUndo } = require('../electron/undo.cjs');
const o = require('../electron/mod-options.cjs');
const tags = require('../electron/mod-tags.cjs');
const visual = require('../electron/gacha/visual.cjs');
const { keepCurrent } = require('../electron/gacha/index.cjs');
const farm = require('../electron/farm-link.cjs');
const elevated = require('../electron/elevated.cjs');
const installer = require('../electron/installer.cjs');

const tmp = (t) => { const d = fs.mkdtempSync(path.join(os.tmpdir(), 'mh-172-')); t.after(() => fs.rmSync(d, { recursive: true, force: true })); return d; };
const put = (f, s = '') => { fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, s); };

test('復原時原位置有同一個名稱的啟用或停用版：不搬，免得兩個並存', (t) => {
  const d = tmp(t);
  const u = createUndo();
  put(path.join(d, 'DISABLED_B', 'x'));
  put(path.join(d, 'A', 'x'));
  u.record('SRMI', '改名', [{ from: path.join(d, 'DISABLED_A'), to: path.join(d, 'DISABLED_B') }]);
  assert.equal(u.undo('SRMI').done, 0);
  assert.deepEqual(fs.readdirSync(d).sort(), ['A', 'DISABLED_B']);
  // 啟用 / 停用本身的復原不受影響
  u.record('SRMI', '停用', [{ from: path.join(d, 'B'), to: path.join(d, 'DISABLED_B') }]);
  assert.equal(u.undo('SRMI').done, 1);
});

test('遊戲記住的造型：讀得出來、放得回去，已經有的不蓋', (t) => {
  const d = tmp(t);
  const uf = path.join(d, 'd3dx_user.ini');
  fs.writeFileSync(uf, '[Constants]\r\n$\\mods\\角色\\甲\\mod.ini\\a = 2\r\n$\\mods\\角色\\甲\\mod.ini\\b = 1\r\n$\\mods\\角色\\甲2\\mod.ini\\a = 9');
  const dir = path.join(d, 'Mods', '角色', 'DISABLED_甲');
  const kept = o.userValuesReader(d)(dir);
  assert.deepEqual(kept, [{ rest: 'mod.ini\\a', value: '2' }, { rest: 'mod.ini\\b', value: '1' }]);
  assert.equal(o.putUserValues(d, dir, kept), 0);
  assert.equal(o.putUserValues(d, path.join(d, 'Mods', '角色', '乙'), kept), 2);
  assert.match(fs.readFileSync(uf, 'utf8'), /a = 9\r\n\$\\mods\\角色\\乙\\mod\.ini\\a = 2\r\n\$\\mods\\角色\\乙\\mod\.ini\\b = 1\r\n$/);
  assert.equal(o.putUserValues(d, path.join(d, 'Mods', 'x'), [{ rest: 'a\nb', value: '1' }]), 0);
});

test('標籤放回去：已經有的不蓋', (t) => {
  const s = tags.createStore(path.join(tmp(t), 't.json'));
  s.update('SRMI', ['a'], { tags: ['新'] });
  s.putBack('SRMI', 'a', { tags: ['舊'], note: '' });
  s.putBack('SRMI', 'b', { tags: ['舊'], note: '備註' });
  assert.deepEqual(s.get('SRMI'), { a: { tags: ['新'], note: '' }, b: { tags: ['舊'], note: '備註' } });
});

test('更新 EFF MOD：滑桿值帶到新版；新版自己附的只換同名的', async (t) => {
  for (const shipped of [null, '[Values]\n$b = 0\n$c = 0.5\n']) {
    const d = tmp(t);
    const cur = path.join(d, 'plugin', 'mods', 'A');
    put(path.join(cur, 'mod.ini'), '[Mod]\n');
    put(path.join(cur, 'state.ini'), '[Values]\n$b = 0.8\n');
    put(path.join(d, 'new', 'A', 'mod.ini'), '[Mod]\n; 2\n');
    if (shipped) put(path.join(d, 'new', 'A', 'state.ini'), shipped);
    await installer.installAsync({ modsRoot: path.join(d, 'plugin'), categoryDir: path.join(d, 'plugin', 'mods'), analysis: installer.analyze(path.join(d, 'new')), folderName: 'A', replacePath: cur, backupDir: path.join(d, 'bak'), backupNote: { gameId: 'EFF' } });
    assert.equal(fs.readFileSync(path.join(cur, 'state.ini'), 'utf8'), shipped ? '[Values]\n$b = 0.8\n$c = 0.5\n' : '[Values]\n$b = 0.8\n');
  }
});

test('絕區零：目前卡池沒讀到就沿用上次的，已經變成歷史的不重複', () => {
  const old = { types: { A_UP: { cur: [{ version: '2.1', start_ts: 1 }, { version: '2.2', start_ts: 2 }] } } };
  const next = { types: { A_UP: { hist: [{ version: '2.1', start_ts: 1 }], cur: [], curFailed: true }, Y: { hist: [], cur: [] } } };
  assert.match(keepCurrent(next, old), /沒有讀到/);
  assert.deepEqual(next.types.A_UP, { hist: [{ version: '2.1', start_ts: 1 }], cur: [{ version: '2.2', start_ts: 2 }] });
  assert.equal(keepCurrent({ types: { Y: { hist: [], cur: [] } } }, old), '');
});

test('絕區零：官方統計之後才第一次抽的頻段也列得出來', () => {
  const official = { fetchedAt: 1000, index: { total: 10, s: 0 }, types: { GACHA_TYPE_CHARACTER_UP: { stat: { total_count: 10, next_s_cur_times: 10 }, hist: [], cur: [] } } };
  const records = Array.from({ length: 5 }, (_, i) => ({ id: String(i), pool: 'zzz:102', tier: 'low', name: 'x', time: 2000 + i }));
  const v = visual.buildZzz(records, official, {}, { now: 9000 });
  assert.equal(v.totals.pulls, 15);
  assert.deepEqual(v.groups.map((g) => [g.label, g.pulls, g.pityNow]), [['獨家頻段', 10, 10], ['獨家重映', 5, 5]]);
});

test('使用者選「不用體力」的材料不帶去自動每日', () => {
  const m = { id: '110501', name: '餘響', need: 12, short: 12, runs: 0, cost: 0 };
  const r = farm.planSrmi(farm.cleanPayload({ materials: [{ ...m, none: true }] }), { names: {}, pools: {} });
  assert.deepEqual([r.rows, r.echo, r.manual[0].why], [[], null, '你設定不用體力']);
});

test('系統管理員詢問沒有人按：訊息看得懂，不含指令內容', async () => {
  const execFileImpl = (_f, _a, _o, cb) => cb(Object.assign(new Error('Command failed: powershell.exe -EncodedCommand AAAA'), { killed: true, code: null }));
  await assert.rejects(elevated.runAsAdmin('a.exe', [], '', { execFileImpl }), (e) => /沒有人回應/.test(e.message) && !/powershell/i.test(e.message));
});

test('還原封存：那個位置是別的 MOD 留下的標籤與造型，換成封存時的', (t) => {
  const d = tmp(t);
  const s = tags.createStore(path.join(d, 't.json'));
  s.update('SRMI', ['K/a'], { tags: ['別人的'] });
  s.putBack('SRMI', 'K/a', { tags: ['我的'], note: '' }, { replace: true });
  assert.deepEqual(s.get('SRMI')['K/a'].tags, ['我的']);
  s.putBack('SRMI', 'K/a', null, { replace: true });
  assert.equal(s.get('SRMI')['K/a'], undefined);
  const uf = path.join(d, 'd3dx_user.ini');
  fs.writeFileSync(uf, '[Constants]\n$\\mods\\k\\a\\x.ini\\v = 9\n$\\mods\\k\\ab\\x.ini\\v = 1\n');
  o.putUserValues(d, path.join(d, 'Mods', 'K', 'a'), [{ rest: 'x.ini\\v', value: '2' }], { replace: true });
  assert.equal(fs.readFileSync(uf, 'utf8'), '[Constants]\n$\\mods\\k\\ab\\x.ini\\v = 1\n$\\mods\\k\\a\\x.ini\\v = 2\n');
});

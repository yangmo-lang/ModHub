// 星鐵聯動池、原神集錄祈願讀到一半失敗：這一池整個不留，下次才補得齊
const test = require('node:test');
const assert = require('node:assert/strict');

const rows = (type, from, n) => Array.from({ length: n }, (_, i) => ({ id: String(from - i), uid: '800000001', gacha_type: type, name: 'x', rank_type: '3', time: '2026-11-01 10:00:00' }));
const AUTH = { authkey: 'k', authkey_ver: '1', sign_type: '2', game_biz: 'g_global', region: '', host: 'h.example' };

for (const [name, mod, soft, sure] of [['星鐵', require('../electron/gacha/hsr.cjs'), '21', '11'], ['原神', require('../electron/gacha/gi.cjs'), '500', '301']]) {
  const poolKey = mod.POOLS.find((p) => String(p.gacha) === soft).key;
  /** fail(end_id) → 要回的錯誤內容；沒有就照常分頁 */
  const net = (t, fail) => {
    const data = { [soft]: rows(soft, 9000, 60), [sure]: rows(sure, 5000, 3) };
    t.mock.method(globalThis, 'setTimeout', (fn) => { setImmediate(fn); return { unref() {} }; });
    t.mock.method(globalThis, 'fetch', async (u) => {
      const q = new URL(u).searchParams;
      const type = q.get('gacha_type');
      const end = q.get('end_id');
      const bad = type === soft && fail(end);
      if (bad) return typeof bad === 'number' ? new Response('{}', { status: bad }) : new Response(JSON.stringify(bad));
      const all = data[type] || [];
      const at = end === '0' ? 0 : all.findIndex((x) => x.id === end) + 1;
      return new Response(JSON.stringify({ retcode: 0, data: { list: all.slice(at, at + 20) } }));
    });
  };
  const count = (r, key) => r.records.filter((x) => x.pool === key).length;

  test(`${name}：第三頁失敗不留前兩頁、講明，其他池照存；下次整池補齊`, async (t) => {
    let down = true;
    net(t, (end) => down && end === '8961' && 404);
    const a = await mod.fetchRecords(AUTH, new Set());
    assert.equal(count(a, poolKey), 0);
    assert.equal(a.records.length, 3);
    assert.match(a.warning, /讀取失敗，這次沒有更新這一池，其他卡池已更新/);
    down = false;
    const b = await mod.fetchRecords(AUTH, new Set(a.records.map((r) => r.id)));
    assert.equal(count(b, poolKey), 60);
    assert.equal(b.warning, undefined);
  });

  test(`${name}：官方說沒有這一池就不提醒；本機有這一池的紀錄才提醒；過期照樣丟錯`, async (t) => {
    let reply = { retcode: -1, message: 'invalid gacha type' };
    net(t, () => reply);
    assert.equal((await mod.fetchRecords(AUTH, new Set())).warning, undefined);
    assert.match((await mod.fetchRecords(AUTH, new Set(), null, { knownPools: new Set([poolKey]) })).warning, /讀取失敗/);
    reply = { retcode: -101, message: 'authkey timeout' };
    await assert.rejects(mod.fetchRecords(AUTH, new Set()), (e) => e.expired === true);
  });
}

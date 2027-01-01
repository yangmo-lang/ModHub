// 原神祈願紀錄：網址解析、網頁快取、紀錄轉換、UIGF、圖像化總覽
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const gi = require('../electron/gacha/gi.cjs');
const uigf = require('../electron/gacha/uigf.cjs');
const visual = require('../electron/gacha/visual.cjs');

const URL_OK = 'https://gs.hoyoverse.com/genshin/event/e20190909gacha-v3/index.html?win_mode=fullscreen&authkey_ver=1&sign_type=2&auth_appid=webview_gacha&init_type=301&lang=zh-tw&region=os_asia&game_biz=hk4e_global&authkey=abc%2Bdef#/log';

test('原神：祈願紀錄網址', () => {
  const a = gi.parseAuthUrl(URL_OK);
  assert.equal(a.authkey, 'abc+def');
  assert.equal(a.game_biz, 'hk4e_global');
  assert.equal(a.region, 'os_asia');
  assert.equal(a.host, 'public-operation-hk4e-sg.hoyoverse.com');
  assert.equal(gi.parseAuthUrl(URL_OK.replace('hk4e_global', 'hkrpg_global')), null, '星鐵網址不算');
  assert.equal(gi.parseAuthUrl('https://example.com/?x=1'), null);
});

test('原神：從網頁快取找連結（新的優先、去重）', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'gi-'));
  const f = path.join(dir, 'webCaches', '2.40.0.0', 'Cache', 'Cache_Data');
  fs.mkdirSync(f, { recursive: true });
  const old = URL_OK.replace('abc%2Bdef', 'old');
  fs.writeFileSync(path.join(f, 'data_2'), `\0${old}\0junk\0${URL_OK}\0${URL_OK}\0`);
  const c = gi.findFromCache([dir]);
  assert.deepEqual(c.map((x) => x.authkey), ['abc+def', 'old']);
});

test('原神：角色活動祈願-2（400）併到角色活動祈願', () => {
  assert.equal(gi.poolOfType('400').key, 'gi:301');
  assert.equal(gi.poolOfType(302).key, 'gi:302');
  const r = gi.norm({ id: '1', gacha_type: '400', name: '纳西妲', item_type: '角色', rank_type: '5', time: '2024-01-01 12:00:00', uid: '800000001' }, gi.poolOfType('400'), 'os_usa');
  assert.equal(r.pool, 'gi:301');
  assert.equal(r.gachaType, '400');
  assert.equal(r.poolName, '角色活動祈願-2');
  assert.equal(r.name, '納西妲');
  assert.equal(r.tier, 'top');
  assert.equal(r.time, Date.parse('2024-01-01T12:00:00-05:00'));
});

test('原神：UIGF v4 匯出 / 匯入（保留 400，uigf_gacha_type 為 301）', () => {
  const recs = [
    gi.norm({ id: '10', gacha_type: '301', name: '雷电将军', item_type: '角色', rank_type: '5', time: '2024-01-01 12:00:00' }, gi.POOLS[0], ''),
    gi.norm({ id: '11', gacha_type: '400', name: '香菱', item_type: '角色', rank_type: '4', time: '2024-01-01 12:01:00' }, gi.POOLS[0], ''),
    gi.norm({ id: '12', gacha_type: '302', name: '薙草之稻光', item_type: '武器', rank_type: '5', time: '2024-01-02 12:00:00' }, gi.POOLS[1], ''),
  ];
  const out = uigf.toUIGF('GIMI', [{ account: { id: '800000001', uid: '800000001', region: 'os_asia' }, records: recs }]);
  const list = out.hk4e[0].list;
  assert.deepEqual(list.map((x) => [x.gacha_type, x.uigf_gacha_type]), [['301', '301'], ['400', '301'], ['302', '302']]);
  const back = uigf.fromUIGF('GIMI', out);
  assert.equal(back[0].records.length, 3);
  assert.equal(back[0].records[1].pool, 'gi:301');
  assert.equal(back[0].records[1].gachaType, '400');
});

test('原神：圖像化總覽依卡池分期判斷 UP / 歪', () => {
  const T = (d) => Date.parse(`2024-${d}T12:00:00+08:00`);
  const bhPools = [
    { start: T('01-01'), end: T('01-20'), version: '4.3', phase: 1, characters: [{ name: '納維萊特' }, { name: '夏洛蒂' }] },
    { start: T('02-01'), end: T('02-20'), version: '4.4', phase: 1, characters: [{ name: '閒雲' }] },
  ];
  const mk = (id, name, d, rank = 3, pool = 'gi:301') => ({ id: String(id), pool, name, rarity: rank, tier: rank === 5 ? 'top' : rank === 4 ? 'mid' : 'low', time: T(d), bannerId: '' });
  const recs = [mk(1, '書', '01-02'), mk(2, '迪盧克', '01-03', 5), mk(3, '納維萊特', '01-04', 5), mk(4, '書', '02-02'), mk(5, '閒雲', '02-03', 5), mk(6, '天空之刃', '02-04', 5, 'gi:302')];
  const v = visual.buildGi(recs, {}, { bhPools });
  const ch = v.groups.find((g) => g.key === 'gi:301');
  assert.equal(ch.banners.length, 2, '依分期分成兩期');
  const all = ch.banners.flatMap((b) => b.entries.filter((e) => e.type === 'top'));
  assert.deepEqual(all.map((e) => [e.name, e.isUp]).sort(), [['納維萊特', true], ['迪盧克', false], ['閒雲', true]].sort());
  const wp = v.groups.find((g) => g.key === 'gi:302');
  assert.equal(wp.banners[0].entries[0].isUp, false, '常駐武器算歪');
  // 歪迪盧克 → 納維萊特是大保底（不列入）→ 閒雲沒歪；武器歪一次
  assert.deepEqual([v.totals.upWin, v.totals.upKnown, v.totals.upSure], [1 / 3, 3, 1]);
});

test('兩期相接：最後一天和開池當天各算各的期；只有資料對不上時才放寬一天', () => {
  const at = (s) => Date.parse(`${s}:00+08:00`);
  const pools = [
    { start: at('2026-11-04T11:00'), end: at('2026-11-24T18:00'), version: '7.2', phase: 1, kind: 'character', characters: [{ name: '乙乙' }] },
    { start: at('2026-10-13T18:00'), end: at('2026-11-03T15:00'), version: '7.1', phase: 2, kind: 'character', characters: [{ name: '甲甲' }] },
  ];
  const pull = (id, time, name, rank_type = '5') => gi.norm({ id, time, name, rank_type, gacha_type: '301' }, gi.POOLS[0], 'os_asia');
  const recs = [pull('1', '2026-10-18 18:00:00', 'z', '3'), pull('2', '2026-11-03 12:00:00', '甲甲'), pull('3', '2026-11-04 12:00:00', '乙乙'), pull('4', '2026-11-25 10:00:00', 'z', '3')];
  for (const bhPools of [pools, [...pools].reverse()]) {
    const [g] = visual.buildGi(recs, {}, { bhPools }).groups;
    assert.deepEqual(g.banners.map((b) => [b.name, b.pulls]), [['乙乙', 2], ['甲甲', 2]]);
  }
});

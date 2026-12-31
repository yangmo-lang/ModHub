// 全面稽核修復項目的回歸測試
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const permissions = require('../electron/permissions.cjs');
const logger = require('../electron/logger.cjs');
const maaend = require('../electron/maaend.cjs');
const odGame = require('../electron/onedragon-game.cjs');
const queue = require('../electron/daily-queue.cjs');
const dt = require('../electron/data-transfer.cjs');
const visual = require('../electron/gacha/visual.cjs');
const zzz = require('../electron/gacha/zzz.cjs');
const uigf = require('../electron/gacha/uigf.cjs');

test('權限：clipboard-read 僅對主程式頁面放行，外部網址與未知來源維持拒絕', () => {
  const h = {};
  const app = { on: (n, f) => { h[n] = f; } };
  const isAppUrl = (u) => String(u || '').startsWith('file:///app/index.html');
  permissions.restrictAllSessions(app, { isAppUrl });
  let req;
  let check;
  h['session-created']({ setPermissionRequestHandler: (f) => { req = f; }, setPermissionCheckHandler: (f) => { check = f; } });
  const appWc = { getURL: () => 'file:///app/index.html#main' };
  const extWc = { getURL: () => 'https://example.com/' };
  req(appWc, 'clipboard-read', (ok) => assert.equal(ok, true));
  assert.equal(check(appWc, 'clipboard-read'), true);
  req(extWc, 'clipboard-read', (ok) => assert.equal(ok, false));
  assert.equal(check(extWc, 'clipboard-read'), false);
  req(null, 'clipboard-read', (ok) => assert.equal(ok, false));
  assert.equal(check(null, 'clipboard-read'), false);
  req(appWc, 'media', (ok) => assert.equal(ok, false));
});

test('星鐵雙池交錯抽卡：共用保底須依時間順序計算，單隻出貨抽數不超過上限', () => {
  const mk = (id, bannerId, time, tier = 'low', name = '三星') => ({
    id: String(id), pool: 'hsr:11', bannerId, time, tier, name, rarity: tier === 'top' ? 5 : 3,
  });
  const records = [];
  let id = 1;
  let t = 1_700_000_000_000;
  // 先在 A 池抽 40 抽沒出，換去 B 池抽 35 抽在第 75 抽出 5★，再回 A 池抽 10 抽沒出
  for (let i = 0; i < 40; i++) records.push(mk(id++, 'A', t += 1000));
  for (let i = 0; i < 34; i++) records.push(mk(id++, 'B', t += 1000));
  records.push(mk(id++, 'B', t += 1000, 'top', '流螢'));
  for (let i = 0; i < 10; i++) records.push(mk(id++, 'A', t += 1000));

  const vis = visual.buildHsr(records, {});
  const g = vis.groups.find((x) => x.key === 'hsr:11');
  assert.equal(g.pityNow, 10);
  const bB = g.banners.find((b) => b.bannerId === 'B');
  const bA = g.banners.find((b) => b.bannerId === 'A');
  assert.equal(bB.entries[0].pity, 75);
  assert.equal(bB.pad, 0);
  assert.equal(bA.pad, 10);
});

test('絕區零抽卡時區：美服 -05:00、歐服 +01:00、亞服預設 +08:00', () => {
  const pool = zzz.POOLS[0];
  const raw = { id: '1', gacha_id: '10', name: '安比', item_id: '1', item_type: '代理人', rank_type: '3', time: '2026-01-01 12:00:00', uid: '1000000001' };
  const us = zzz.norm(raw, pool, 'prod_gf_us');
  const eu = zzz.norm(raw, pool, 'prod_gf_eu');
  const asia = zzz.norm(raw, pool, 'prod_gf_jp');
  assert.equal(us.time, Date.parse('2026-01-01T12:00:00-05:00'));
  assert.equal(eu.time, Date.parse('2026-01-01T12:00:00+01:00'));
  assert.equal(asia.time, Date.parse('2026-01-01T12:00:00+08:00'));
});

test('UIGF 匯入：timezone 為 null 或空字串時退回預設 +8 而非 UTC+0', () => {
  const item = { id: '1', gacha_type: '11', item_id: '1', time: '2026-01-01 12:00:00', name: '流螢', rank_type: '5' };
  const out = uigf.fromUIGF('SRMI', {
    hkrpg: [
      { uid: '800000001', timezone: null, list: [item] },
      { uid: '800000002', timezone: '', list: [item] },
      { uid: '800000003', timezone: 0, list: [item] },
    ],
  });
  assert.equal(out[0].timezone, 8);
  assert.equal(out[1].timezone, 8);
  assert.equal(out[2].timezone, 0);
});

test('診斷遮蔽：JSON 雙反斜線與正斜線路徑即使短帳號名也要遮蔽', () => {
  const raw = JSON.stringify({ root: 'C:\\Users\\li\\Games\\Mod', alt: 'c:/users/li/docs' });
  const out = logger.redact(raw, 'C:\\Users\\li', 'li');
  assert.ok(!/users[\\/]+li/i.test(out), out);
  assert.match(out, /%USERPROFILE%/);
});

test('parseJsonc：移除尾隨逗號時不能改壞字串內的 ,] 或 ,}', () => {
  const parsed = maaend.parseJsonc('{"re":"[^,}]","arr":[1,2,], /* note */ "b":"a,]b",}');
  assert.deepEqual(parsed, { re: '[^,}]', arr: [1, 2], b: 'a,]b' });
});

test('onedragon-game setField：保留路徑裡的 $ 字元與 CRLF 換行', () => {
  const src = 'account: a\r\ngame_path: C:\\old\r\nregion: asia\r\n';
  const out = odGame.setField(src, 'game_path', 'D:\\$Games\\$&\\ZZZ.exe');
  assert.ok(out.includes('D:\\$Games\\$&\\ZZZ.exe'), out);
  assert.equal(out.split('\r\n').length, 4);
});

test('定時排隊：listProcesses 失敗回傳 null 時繼續等而不誤開；chain 手動執行中不發誤導等待提示', async () => {
  queue._reset();
  let t = 0;
  let runs = 0;
  const errors = [];
  const waiting = [];
  const s = queue.createScheduler({
    id: 'od', due: () => t === 0, claim: () => {}, run: async () => { runs += 1; },
    onError: (e) => errors.push(e.message), onWaiting: (w) => waiting.push(w),
    list: async () => null, now: () => t, autoStart: false,
  });
  await s.tick();
  assert.deepEqual([runs, errors.length, s.pending()], [0, 0, true]);
  t = queue.MAX_WAIT_MS;
  await s.tick();
  assert.deepEqual([runs, errors.length, s.pending()], [0, 1, false]);

  queue._reset();
  queue.hold('chain');
  const w2 = [];
  const s2 = queue.createScheduler({
    id: 'chain', due: () => true, claim: () => {}, run: async () => { runs += 1; },
    onWaiting: (w) => w2.push(w), list: async () => new Set(['march7th assistant.exe']), now: () => 0, autoStart: false,
  });
  await s2.tick();
  assert.deepEqual(w2, []);
  queue._reset();
});

test('匯出再匯入：保留 randomOnLaunch 的 excludeTag 與 onlyActive', () => {
  const dst = fs.mkdtempSync(path.join(os.tmpdir(), 'mh-dt-rand-'));
  try {
    const settings = { randomOnLaunch: { SRMI: { on: true, tag: '日常', excludeTag: 'NSFW', onlyActive: true } } };
    const data = dt.buildExport(dst, settings, { settingKeys: ['randomOnLaunch'], now: 0 });
    const imported = dt.applyImport(dst, {}, data, ['settings'], { settingKeys: ['randomOnLaunch'], now: 1 });
    assert.deepEqual(imported.settings.randomOnLaunch.SRMI, { on: true, tag: '日常', excludeTag: 'NSFW', onlyActive: true });
  } finally {
    fs.rmSync(dst, { recursive: true, force: true });
  }
});

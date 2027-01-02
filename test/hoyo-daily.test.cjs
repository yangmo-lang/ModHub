const test = require('node:test');
const assert = require('node:assert');
const hd = require('../electron/hoyo-daily.cjs');

const NOW = Date.UTC(2026, 11, 5, 4, 0, 0);

test('星鐵便籤：開拓力回滿時間、派遣、每日實訓', () => {
  const n = hd.parseNote('SRMI', {
    current_stamina: 200, max_stamina: 300, stamina_recover_time: 36000, current_reserve_stamina: 1200, is_reserve_stamina_full: false,
    accepted_epedition_num: 4, total_expedition_num: 4, expeditions: [{ status: 'Finished', remaining_time: 0 }, { status: 'Ongoing', remaining_time: 3600 }],
    current_train_score: 500, max_train_score: 500, current_rogue_score: 0, max_rogue_score: 14000, weekly_cocoon_cnt: 1, weekly_cocoon_limit: 3,
  }, NOW);
  assert.equal(n.stamina.cur, 200);
  assert.equal(n.stamina.fullAt, NOW + 36000 * 1000);
  assert.equal(n.reserve.cur, 1200);
  assert.deepEqual(n.items.map((i) => i.done), [true, false, false]);
  assert.deepEqual(n.expeditions, { done: 1, total: 4, nextAt: NOW + 3600000 });
});

test('絕區零便籤：電量、活躍度、刮刮卡', () => {
  const n = hd.parseNote('ZZMI', {
    energy: { progress: { current: 240, max: 240 }, restore: 0 }, vitality: { current: 400, max: 400 },
    vhs_sale: { sale_state: 'SaleStateDoing' }, card_sign: 'CardSignNotDone', bounty_commission: { num: 1, total: 4 },
  }, NOW);
  assert.equal(n.stamina.fullAt, null);
  assert.equal(n.items.find((i) => i.label === '刮刮卡').done, false);
  assert.equal(n.items.find((i) => i.label === '今日活躍度').done, true);
});

test('原神便籤：樹脂、委託、派遣、質變儀', () => {
  const n = hd.parseNote('GIMI', {
    current_resin: 100, max_resin: 200, resin_recovery_time: '48000', finished_task_num: 4, total_task_num: 4, is_extra_task_reward_received: true,
    current_home_coin: 2400, max_home_coin: 2400, remain_resin_discount_num: 0, resin_discount_num_limit: 3,
    max_expedition_num: 5, expeditions: [{ status: 'Ongoing', remained_time: '600' }], transformer: { recovery_time: { Day: 2, Hour: 3, Minute: 0, reached: false } },
  }, NOW);
  assert.equal(n.stamina.fullAt, NOW + 48000000);
  assert.equal(n.items[0].value, '4/4（已領獎）');
  assert.equal(n.items.find((i) => i.label === '洞天寶錢').done, false);
  assert.equal(n.items.find((i) => i.label === '參量質變儀').value, '2 天 3 小時後');
  assert.deepEqual(n.expeditions, { done: 0, total: 5, nextAt: NOW + 600000 });
});

test('fetchNote：帶 server / role_id 與 DS；錯誤碼轉成看得懂的訊息', async () => {
  let seen;
  const r = await hd.fetchNote({ gameId: 'SRMI', role: { uid: '800', region: 'prod_official_asia', name: 'A' }, now: NOW, fetchJson: async (url, init) => { seen = { url, init }; return { retcode: 0, data: { current_stamina: 1, max_stamina: 300 } }; } });
  assert.match(seen.url, /hkrpg\/api\/note\?server=prod_official_asia&role_id=800/);
  assert.match(seen.init.headers.ds, /^\d+,[A-Za-z]{6},[0-9a-f]{32}$/);
  assert.equal(r.uid, '800');
  await assert.rejects(hd.fetchNote({ gameId: 'GIMI', role: { uid: '1', region: 'os_asia' }, fetchJson: async () => ({ retcode: 10102 }) }), /沒有公開/);
});

test('簽到：成功、已簽過、要人機驗證', async () => {
  let req;
  const ok = await hd.signIn({ gameId: 'ZZMI', fetchJson: async (url, init) => { req = { url, init }; return { retcode: 0, data: { risk_code: 0, gt: '', challenge: '', success: 0 } }; } });
  assert.deepEqual([ok.ok, ok.already], [true, false]);
  assert.equal(req.init.method, 'POST');
  assert.equal(req.init.headers['x-rpc-signgame'], 'zzz');
  assert.equal(JSON.parse(req.init.body).act_id, 'e202406031448091');
  assert.match(req.url, /luna\/zzz\/os\/sign/);
  const again = await hd.signIn({ gameId: 'GIMI', fetchJson: async () => ({ retcode: -5003, message: 'already' }) });
  assert.equal(again.already, true);
  const cap = await hd.signIn({ gameId: 'SRMI', fetchJson: async () => ({ retcode: 0, data: { gt_result: { risk_code: 375, gt: 'x', challenge: 'y', success: 1 } } }) });
  assert.equal(cap.captcha, true);
  await assert.rejects(hd.signIn({ gameId: 'SRMI', fetchJson: async () => ({ retcode: -100 }) }), /登入已失效/);
});

test('signInfo：今天的獎勵（已簽 → 第 days 天的獎勵）', async () => {
  const fetchJson = async (url) => (url.includes('/info')
    ? { retcode: 0, data: { is_sign: true, total_sign_day: 3, today: '2026-12-05' } }
    : { retcode: 0, data: { awards: [{ name: 'a', cnt: 1 }, { name: 'b', cnt: 2 }, { name: '星瓊', cnt: 20 }] } });
  const r = await hd.signInfo({ gameId: 'SRMI', fetchJson });
  assert.deepEqual(r, { signed: true, days: 3, today: '2026-12-05', reward: { name: '星瓊', cnt: 20, icon: '' } });
});

test('parseCodes：大寫、去重複、各種分隔符', () => {
  assert.deepEqual(hd.parseCodes('abcde12345, ABCDE12345\nXYZ99XYZ99、 hi  GENSHINGIFT'), ['ABCDE12345', 'XYZ99XYZ99', 'GENSHINGIFT']);
});

test('redeem：星鐵 / 絕區零用 POST、原神用 GET；錯誤碼對應中文', async () => {
  const role = { uid: '800', region: 'prod_gf_jp' };
  let req;
  const r1 = await hd.redeem({ gameId: 'SRMI', role, code: 'ABC12', now: NOW, uuid: () => 'u', fetchJson: async (url, init) => { req = { url, init }; return { retcode: 0 }; } });
  assert.equal(r1.ok, true);
  assert.equal(req.init.method, 'POST');
  assert.deepEqual(JSON.parse(req.init.body), { cdkey: 'ABC12', device_uuid: 'u', game_biz: 'hkrpg_global', lang: 'zh-tw', platform: '4', region: 'prod_gf_jp', t: NOW / 1000, uid: '800' });
  assert.equal(req.init.headers.Origin, 'https://hsr.hoyoverse.com');
  const r2 = await hd.redeem({ gameId: 'GIMI', role, code: 'ABC12', fetchJson: async (url, init) => { req = { url, init }; return { retcode: -2017 }; } });
  assert.equal(req.init.method, undefined);
  assert.match(req.url, /webExchangeCdkey\?uid=800&region=prod_gf_jp&lang=zh-tw&cdkey=ABC12&game_biz=hk4e_global/);
  assert.deepEqual([r2.ok, r2.used, r2.message], [false, true, '這個兌換碼已經用過了']);
});

test('signDue：時間到、今天還沒簽才簽；晚開也會補簽', () => {
  const at = (h, m) => new Date(2026, 11, 5, h, m);
  const s = { signScheduleEnabled: true, signScheduleTime: '09:00', signLastDate: '' };
  assert.equal(hd.signDue(at(8, 59), s), false);
  assert.equal(hd.signDue(at(9, 0), s), true);
  assert.equal(hd.signDue(at(22, 0), s), true);
  assert.equal(hd.signDue(at(22, 0), { ...s, signLastDate: '2026-12-05' }), false);
  assert.equal(hd.signDue(at(22, 0), { ...s, signScheduleEnabled: false }), false);
  assert.equal(hd.signDue(at(22, 0), { ...s, signScheduleTime: '25:00' }), false);
});

test('回應格式改變：不顯示「0/0 已滿」或「還沒簽到」，直接講讀不到', async () => {
  const fetchJson = async () => ({ retcode: 0, data: {} });
  for (const gameId of ['SRMI', 'ZZMI', 'GIMI']) {
    await assert.rejects(hd.fetchNote({ gameId, role: { uid: '1', region: 'x' }, fetchJson }), /格式和預期不同/);
    await assert.rejects(hd.signInfo({ gameId, fetchJson }), /格式和預期不同/);
  }
});

test('parseCodes：支援官方兌換連結（?code= / cdkey=）且不把網址網域當成碼', () => {
  assert.deepEqual(
    hd.parseCodes('https://hsr.hoyoverse.com/gift?code=STARRAILGIFT https://genshin.hoyoverse.com/en/gift?code=GENSHIN999&lang=en PLAINCODE1'),
    ['STARRAILGIFT', 'GENSHIN999', 'PLAINCODE1'],
  );
});

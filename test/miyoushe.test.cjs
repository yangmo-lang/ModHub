// 米游社（國服）：假的官方伺服器會檢查網址、簽名與 cookie，從登入分區一路跑到戰績、便籤、簽到
const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const { EventEmitter } = require('node:events');
const fs = require('node:fs');
const https = require('node:https');
const os = require('node:os');
const path = require('node:path');
const Module = require('node:module');

const jars = {}; // 分區 → cookie
const electron = {
  BrowserWindow: class {}, shell: { openExternal: () => {} }, dialog: {},
  session: {
    fromPartition: (p) => ({
      cookies: {
        get: async () => jars[p] || [], flushStore: async () => {},
        set: async (c) => { (jars[p] ||= []).push(c); },
      },
      fetch: async () => ({ ok: true, status: 200, json: async () => ({ retcode: -100, message: '沒登入' }) }),
      clearStorageData: async () => { delete jars[p]; },
    }),
  },
};
const origLoad = Module._load;
Module._load = function load(request, ...rest) { return request === 'electron' ? electron : origLoad.call(this, request, ...rest); };
const mys = require('../electron/gacha/miyoushe.cjs');
const login = require('../electron/gacha/login.cjs');
const recordsMain = require('../electron/records-main.cjs');
const daily = require('../electron/hoyo-daily-main.cjs');

const SALT = 'xV8v4Qu54lUKrEYFZkJhB8cuOh9Asafs';
const SIGN_SALT = 'LyD1rXqMv2GJhnwdvCBjFOKGiKuLY3aO';
const md5 = (s) => crypto.createHash('md5').update(s).digest('hex');
/** 官方怎麼驗簽名就怎麼驗：參數解碼後依名稱排序 */
function validDs(ds, query, body, sign) {
  const [t, r, h] = String(ds).split(',');
  if (sign) return h === md5(`salt=${SIGN_SALT}&t=${t}&r=${r}`);
  const q = [...new URLSearchParams(query)].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)).map(([k, v]) => `${k}=${v}`).join('&');
  return h === md5(`salt=${SALT}&t=${t}&r=${r}&b=${body}&q=${q}`);
}

let calls = [];
let answers = {};
const realRequest = https.request;
https.request = (url, { method, headers }, done) => {
  const u = new URL(url);
  const req = new EventEmitter();
  let body = '';
  Object.assign(req, {
    setTimeout() {}, destroy() {}, write: (b) => { body += b; },
    end() {
      const res = Object.assign(new EventEmitter(), { statusCode: 200, headers: {} });
      calls.push({ host: u.hostname, path: u.pathname, query: Object.fromEntries(u.searchParams), method, headers, body });
      let out;
      if (!/\.mihoyo\.com$/.test(u.hostname)) throw new Error(`國服登入被送到 ${u.hostname}`);
      const roles = u.pathname === '/binding/api/getUserGameRolesByCookie';
      if (!/cookie_token_v2=tok/.test(headers.Cookie || '')) out = { retcode: -100, message: '登录状态失效' };
      else if (!roles && !validDs(headers.ds, u.search.slice(1), body, u.pathname.includes('/luna/'))) out = { retcode: -10001, message: 'invalid request' };
      else {
        const a = answers[u.pathname];
        out = typeof a === 'function' ? a({ query: u.searchParams, body, res }) : a || { retcode: -500001, message: '网络出小差了' };
      }
      done(res);
      res.emit('data', Buffer.from(JSON.stringify(out)));
      res.emit('end');
    },
  });
  return req;
};
test.after(() => { https.request = realRequest; Module._load = origLoad; });

const ok = (data) => ({ retcode: 0, message: 'OK', data });
const HSR = '/game_record/app/hkrpg/api';
function reset() {
  for (const k of Object.keys(jars)) delete jars[k];
  jars['persist:modhub-miyoushe-sr'] = [
    { name: 'cookie_token_v2', value: 'tok', domain: '.miyoushe.com' }, { name: 'account_mid_v2', value: 'mid', domain: '.miyoushe.com' },
    { name: '_MHYUUID', value: 'uuid-1', domain: '.miyoushe.com' }, { name: 'DEVICEFP', value: 'fp-1', domain: '.miyoushe.com' }, { name: 'other', value: 'x', domain: '.example.com' },
  ];
  calls = [];
  answers = {
    '/binding/api/getUserGameRolesByCookie': ({ query }) => ok({ list: query.get('game_biz') === 'hkrpg_cn' ? [{ game_uid: '100000001', nickname: '开拓者小号', region: 'prod_gf_cn', region_name: '星穹列车', level: 70 }] : [] }),
    [`${HSR}/index`]: ok({ stats: { active_days: 100, avatar_num: 2 } }),
    [`${HSR}/avatar/info`]: ok({ avatar_list: [{ id: 1309, name: '知更鸟', level: 80, rarity: 5, rank: 1, icon: 'https://act-webstatic.mihoyo.com/鸟.png' }] }),
  };
}
const setup = () => {
  const userData = fs.mkdtempSync(path.join(os.tmpdir(), 'modhub-mys-'));
  const handlers = {};
  const ipcMain = { handle: (c, fn) => { handlers[c] = fn; } };
  const opened = [];
  const ctx = { userData: () => userData, emit: () => {}, getSettings: () => ({}), saveSettings: () => {}, shell: { openExternal: (u) => opened.push(u) } };
  recordsMain.register(ipcMain, ctx);
  const d = daily.register(ipcMain, ctx);
  return { call: (c, ...a) => handlers[c]({}, ...a), stop: d.stop, opened };
};

test('每款遊戲兩種登入：國際服、國服各自的分區', () => {
  assert.deepEqual(login.hoyoProvidersFor('hkrpg_global'), ['hoyolab-sr', 'miyoushe-sr']);
  assert.deepEqual(login.hoyoProvidersFor('hk4e_global'), ['hoyolab-gi', 'miyoushe-gi']);
  assert.ok(login.isHoyo('miyoushe'));
  const parts = Object.values(login.PROVIDERS).map((p) => p.partition);
  assert.equal(new Set(parts).size, parts.length);
});

test('不認得的國際服網址不轉送；中括號參數不編碼、照名稱排序簽名', () => {
  assert.throws(() => mys.translate('https://public-operation-hkrpg.hoyoverse.com/common/apicdkey/api/x'), /國服不支援/);
  assert.throws(() => mys.translate('https://bbs-api-os.hoyolab.com/game_record/hkrpg/apiX/index'), /國服不支援/);
  const r = mys.translate('https://sg-act-public-api.hoyolab.com/event/game_record_zzz/api/zzz/avatar/info?server=prod_gf_cn&role_id=1&id_list[]=1011&id_list[]=1021', { headers: { ds: '舊的', 'x-rpc-lang': 'zh-tw' } });
  assert.match(r.url, /^https:\/\/api-takumi-record\.mihoyo\.com\/event\/game_record_zzz\/api\/zzz\/avatar\/info\?.*id_list\[\]=1011&id_list\[\]=1021$/);
  assert.ok(validDs(r.init.headers.ds, 'server=prod_gf_cn&role_id=1&id_list[]=1011&id_list[]=1021', '', false));
  assert.equal(r.init.headers['x-rpc-lang'], undefined);
  const b = mys.translate('https://sg-act-public-api.hoyolab.com/common/badge/v1/login/account', { method: 'POST', body: '{"game_biz":"nap_global","lang":"zh-tw"}' });
  assert.deepEqual(JSON.parse(b.init.body), { game_biz: 'nap_cn', lang: 'zh-cn' });
});

test('戰績：只登入米游社也查得到，資料換成繁體、暱稱不動', async (t) => {
  reset();
  const h = setup();
  t.after(h.stop);
  const r = await h.call('records:refresh', 'SRMI');
  assert.equal(r.cn, true);
  assert.equal(r.role.name, '开拓者小号');
  assert.equal(r.characters[0].name, '知更鳥');
  assert.match(r.characters[0].icon, /鸟\.png$/, '網址不能被轉換');
  assert.ok(r.warnings.length && r.warnings.every((w) => !w.includes('HoYoLAB')));
  const index = calls.find((c) => c.path === `${HSR}/index`);
  assert.equal(index.headers['x-rpc-device_id'], 'uuid-1');
  assert.equal(index.headers['x-rpc-device_fp'], 'fp-1');
  assert.ok(!index.headers.Cookie.includes('other='), '其他網站的 cookie 不送');
});

test('戰績：官方要求驗證時請使用者去米游社', async (t) => {
  reset();
  answers[`${HSR}/index`] = { retcode: 1034, message: '' };
  const h = setup();
  t.after(h.stop);
  await assert.rejects(h.call('records:refresh', 'SRMI'), (e) => /米游社要求驗證（1034）/.test(e.message) && !/HoYoLAB/.test(e.message));
});

test('便籤與簽到：帶國服的活動代碼與角色；需要人機驗證時開米游社', async (t) => {
  reset();
  let signed = false;
  answers[`${HSR}/note`] = ok({ current_stamina: 100, max_stamina: 300, stamina_recover_time: 60, expeditions: [] });
  answers['/event/luna/hkrpg/info'] = () => ok({ is_sign: signed, total_sign_day: 3, today: '2026-12-26' });
  answers['/event/luna/hkrpg/home'] = ok({ awards: [{ name: '星琼', cnt: 20 }, { name: 'b', cnt: 1 }, { name: 'c', cnt: 1 }, { name: 'd', cnt: 1 }] });
  answers['/event/luna/hkrpg/sign'] = ({ body }) => { signed = JSON.parse(body); return ok({ code: '', risk_code: 0, gt: '', challenge: '', success: 0 }); };
  const h = setup();
  t.after(h.stop);
  const notes = await h.call('hoyo:notes');
  assert.equal(notes.SRMI.stamina.cur, 100);
  assert.equal(notes.ZZMI.loggedIn, false);
  const r = (await h.call('hoyo:sign', 'SRMI')).SRMI;
  assert.equal(r.ok, true);
  assert.deepEqual(signed, { act_id: 'e202304121516551', lang: 'zh-cn', region: 'prod_gf_cn', uid: '100000001' });
  answers['/event/luna/hkrpg/sign'] = ok({ risk_code: 375, gt: 'g', challenge: 'c', success: 1 });
  const c = (await h.call('hoyo:sign', 'SRMI')).SRMI;
  assert.equal(c.captcha, true);
  assert.match(c.message, /米游社要求人機驗證/);
  await h.call('hoyo:openSignPage', 'SRMI');
  assert.deepEqual(h.opened, ['https://www.miyoushe.com/sr/']);
  assert.deepEqual(await h.call('hoyo:roles', 'SRMI'), [], '國服不能在網頁兌換');
});

test('沒登入米游社時不送出任何國服請求；養成計算器給的票會留下來', async () => {
  reset();
  delete jars['persist:modhub-miyoushe-sr'];
  assert.equal(await login.hoyoRoles('hkrpg_global'), null);
  assert.equal(calls.length, 0);
  reset();
  answers['/common/badge/v1/login/account'] = ({ res }) => { res.headers['set-cookie'] = ['e_hkrpg_token=票; Path=/; Domain=mihoyo.com; Max-Age=100; HttpOnly']; return ok({}); };
  const [role] = await login.hoyoRoles('hkrpg_global');
  await require('../electron/planner/hoyosync.cjs').badgeLogin(role, 'hkrpg_global', (u, i) => login.hoyoFetchJson(u, i, role));
  await login.hoyoFetchJson('https://sg-act-public-api.hoyolab.com/event/rpgcultivate/avatar/list?game=hkrpg', {}, role);
  assert.match(calls.at(-1).headers.Cookie, /e_hkrpg_token=票/);
});

/** 假的登入：國際服、國服各自的狀態（'ok' 有角色、'off' 連不上、'none' 沒登入） */
function twoSides(t, os, cn) {
  const orig = { rolesOf: login.rolesOf, hoyoFetchJson: login.hoyoFetchJson, status: login.status };
  const state = { 'hoyolab-sr': os, 'miyoushe-sr': cn };
  const posts = [];
  login.rolesOf = async (p) => { if (state[p] === 'off') throw new Error('net::ERR_INTERNET_DISCONNECTED'); return state[p] === 'ok' ? [{ uid: p, region: 'r', ...(p.startsWith('miyoushe') && { cn: true, provider: p }) }] : null; };
  login.status = async (p) => (state[p] === 'off' ? { loggedIn: false, error: 'net::ERR_INTERNET_DISCONNECTED' } : { loggedIn: state[p] === 'ok' });
  login.hoyoFetchJson = async (_u, i, to) => { if (i?.method === 'POST') posts.push(to?.cn ? '國服' : '國際服'); return { retcode: 0, data: { is_sign: !(to?.cn), total_sign_day: 1 } }; };
  t.after(() => Object.assign(login, orig));
  return { state, posts };
}

test('國際服、國服都登入：兩邊都簽，訊息分開寫；有一邊沒簽就算還沒簽', async (t) => {
  const s = twoSides(t, 'ok', 'ok');
  const h = setup();
  t.after(h.stop);
  const r = (await h.call('hoyo:sign', 'SRMI')).SRMI;
  assert.deepEqual(s.posts, ['國際服', '國服']);
  assert.equal(r.ok, true);
  assert.equal(r.message, '國際服：簽到成功；國服：簽到成功');
  assert.equal((await h.call('hoyo:signStatus')).games.SRMI.signed, false);
});

test('國際服連不上時不能無聲改用國服：國服照簽，國際服回報並可重試', async (t) => {
  const s = twoSides(t, 'ok', 'ok');
  const h = setup();
  t.after(h.stop);
  await h.call('hoyo:sign', 'SRMI'); // 兩邊都登入過
  s.state['hoyolab-sr'] = 'off';
  s.posts.length = 0;
  const r = (await h.call('hoyo:sign', 'SRMI')).SRMI;
  assert.deepEqual(s.posts, ['國服']);
  assert.equal(r.ok, false);
  assert.equal(r.network, true);
  assert.match(r.message, /^國際服：連不上 HoYoLAB.*；國服：簽到成功$/);
  assert.match((await h.call('hoyo:notes')).SRMI.error, /連不上 HoYoLAB/);
  s.state['hoyolab-sr'] = 'none';
  const old = (await h.call('hoyo:sign', 'SRMI')).SRMI;
  assert.equal(old.ok, true, '國服照常：不能因為不用的國際服一直顯示失敗');
  assert.match(old.message, /^簽到成功（國際服的登入可能已過期/);
  assert.equal((await h.call('hoyo:sign', 'SRMI')).SRMI.message, '簽到成功', '只說一次');
  const st = (await h.call('hoyo:signStatus')).games.SRMI;
  assert.equal(st.error, undefined);
  assert.equal(st.signed, false, '國服還沒簽就要列進「今天還沒做」');
});

test('一邊過期、另一邊剛好連不上：重試成功時仍要提醒過期', async (t) => {
  const s = twoSides(t, 'ok', 'ok');
  const h = setup();
  t.after(h.stop);
  await h.call('hoyo:sign', 'SRMI');
  s.state['hoyolab-sr'] = 'none';
  s.state['miyoushe-sr'] = 'off';
  assert.equal((await h.call('hoyo:sign', 'SRMI')).SRMI.network, true);
  s.state['miyoushe-sr'] = 'ok';
  assert.match((await h.call('hoyo:sign', 'SRMI')).SRMI.message, /國際服的登入可能已過期/);
});

test('米游社暫時出錯不是登入過期：不能叫人重新登入', async () => {
  reset();
  answers['/binding/api/getUserGameRolesByCookie'] = { retcode: -500001, message: '网络出小差了' };
  assert.match((await login.status('miyoushe-sr')).error, /暫時讀不到角色/);
  answers['/binding/api/getUserGameRolesByCookie'] = { retcode: -100, message: '登录状态失效' };
  assert.deepEqual(await login.status('miyoushe-sr'), { loggedIn: false });
});

test('只登入國服：斷線時講米游社', async (t) => {
  const s = twoSides(t, 'none', 'ok');
  const h = setup();
  t.after(h.stop);
  assert.equal((await h.call('hoyo:sign', 'SRMI')).SRMI.message, '簽到成功');
  s.state['miyoushe-sr'] = 'off';
  const g = (await h.call('hoyo:signStatus')).games.SRMI;
  assert.equal(g.cn, true);
  assert.match(g.error, /^連不上米游社/);
});

test('戰績：指定的角色所在伺服器連不上時，不拿另一服的角色頂替', async (t) => {
  const orig = login.hoyoRoles;
  t.after(() => { login.hoyoRoles = orig; });
  login.hoyoRoles = async () => Object.defineProperty([{ uid: '國服', region: 'r', cn: true, provider: 'miyoushe-sr' }], 'offline', { value: ['hoyolab-sr'] });
  const h = setup();
  t.after(h.stop);
  await assert.rejects(h.call('records:refresh', 'SRMI', { uid: '國際服' }), /連不上官方伺服器/);
});

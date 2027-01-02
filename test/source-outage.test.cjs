// 來源讀不到或內容不完整時：講清楚是連不上、留著上次的好資料
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const Module = require('node:module');

const load = Module._load;
Module._load = function (name, ...rest) {
  return name === 'electron' ? { app: { getPath: () => os.tmpdir() }, dialog: {}, shell: {}, BrowserWindow: class {}, session: {} } : load.call(this, name, ...rest);
};
const login = require('../electron/gacha/login.cjs');
const ef = require('../electron/gacha/endfield.cjs');
const gacha = require('../electron/gacha/index.cjs');
const planner = require('../electron/planner/index.cjs');
const efData = require('../electron/planner/endfield.cjs');
const codex = require('../electron/codex.cjs');
const maps = require('../electron/maps.cjs');

const tmp = (t) => { const d = fs.mkdtempSync(path.join(os.tmpdir(), 'modhub-outage-')); t.after(() => fs.rmSync(d, { recursive: true, force: true })); return d; };
const reg = (m, ctx) => { const h = {}; m.register({ handle: (c, f) => { h[c] = f; } }, ctx); return (c, ...a) => h[c]({}, ...a); };

test('抽卡用帳號更新：斷線要講連不上，不能說沒登入；只有一服讀不到時另一服照樣更新並說明', async (t) => {
  const dir = tmp(t);
  const keep = { ...login };
  const keepEf = { ...ef };
  t.after(() => { Object.assign(login, keep); Object.assign(ef, keepEf); });
  const call = reg(gacha, { userData: () => dir, xxmiRoot: () => dir, emit() {}, getCodex: async () => null });
  login.hgRoles = async () => { throw new TypeError('fetch failed'); };
  login.hoyoRoles = async () => null;
  login.status = async () => ({ loggedIn: false, error: 'fetch failed' });
  await assert.rejects(call('gacha:update', 'EFMI', { mode: 'account' }), /連不上鷹角通行證/);
  await assert.rejects(call('gacha:update', 'ZZMI', { mode: 'account' }), /連不上官方帳號/);
  login.status = async () => ({ loggedIn: false });
  await assert.rejects(call('gacha:update', 'ZZMI', { mode: 'account' }), /尚未登入/);
  login.hoyoRoles = async () => Object.defineProperty([{ uid: 'C', cn: true }], 'offline', { value: ['hoyolab'] });
  await assert.rejects(call('gacha:update', 'ZZMI', { mode: 'account' }), /要從遊戲讀取/, '沒登入過國際服：照舊講國服怎麼更新');
  login.status = async () => ({ loggedIn: true, roles: [] });
  await assert.rejects(call('gacha:update', 'ZZMI', { mode: 'account' }), /剛才連不上/);
  login.hgRoles = async () => { throw Object.assign(new Error('鷹角帳號授權失敗，請重新登入'), { rejected: true }); };
  login.status = async () => ({ loggedIn: false, error: '鷹角帳號授權失敗，請重新登入', rejected: true });
  await assert.rejects(call('gacha:update', 'EFMI', { mode: 'account' }), /^Error: 鷹角帳號授權失敗/, '改過密碼不是連不上');
  login.status = async () => ({ loggedIn: false, error: 'fetch failed' });
  login.hgRoles = async (p) => { if (p === 'gryphline') throw new TypeError('fetch failed'); return { oauth: 'x', roles: [{ uid: '1', roleId: '200', name: '甲', serverId: '1' }] }; };
  login.hgU8Token = async () => 't';
  ef.fetchRecords = async () => ({ records: [{ id: '1', pool: 'standard', name: 'a', tier: 'low', time: 1 }], warning: '' });
  ef.fetchPoolContent = async () => null;
  const r = await call('gacha:update', 'EFMI', { mode: 'account' });
  assert.equal(r.accounts, 1);
  assert.match(r.warning, /^國際服這次讀不到/);
  login.status = async () => ({ loggedIn: false });
  assert.equal((await call('gacha:update', 'EFMI', { mode: 'account' })).warning, undefined, '沒登入過的那一服連不上不用講');
});

const people = (...names) => ({ version: 'v', pools: {}, items: {}, weapons: [], characters: names.map((name, i) => ({ game: 'EFMI', kind: 'character', id: `c${i}`, name, en: '', icon: null, rarity: 6, levels: [], stages: [], skills: [], nodes: [] })) });

test('終末地養成資料：新版是空的或下載到一半失敗，都沿用上次的、不刪', async (t) => {
  const dir = tmp(t);
  fs.mkdirSync(path.join(dir, 'planner'));
  fs.writeFileSync(path.join(dir, 'planner', 'endfield-1.json'), JSON.stringify(people('甲', '乙')));
  const fetchManifest = async () => ({ latest: '2', versions: [{ id: '2', tableCfgPath: 'x' }] });
  for (const fetchTableFn of [async () => ({}), async () => { throw new Error('斷線'); }]) {
    assert.equal((await efData.loadEndfield(dir, { fetchManifest, fetchTableFn })).characters.length, 2);
    assert.deepEqual(fs.readdirSync(path.join(dir, 'planner')), ['endfield-1.json']);
  }
  await assert.rejects(efData.loadEndfield(tmp(t), { fetchManifest, fetchTableFn: async () => ({}) }), /內容是空的/);
});

test('終末地養成圖示：超過一天在背景更新，這次先用舊的；少讀到一站也不丟掉原本的', async (t) => {
  const dir = tmp(t);
  const keep = efData.loadEndfield;
  t.after(() => { efData.loadEndfield = keep; });
  efData.loadEndfield = async () => people('甲', '乙');
  fs.mkdirSync(path.join(dir, 'planner'));
  const f = path.join(dir, 'planner', 'endfield-icons.json');
  fs.writeFileSync(f, JSON.stringify({ 甲: '/a' }));
  fs.utimesSync(f, 1e9, 1e9);
  let calls = 0;
  const call = reg(planner, { userData: () => dir, emit() {}, openEndfield: async () => null, getCodex: async () => null, loadWiki: async () => { calls++; return { catalogs: [{ sub: '干员', items: [{ name: '乙', cover: '/b' }] }] }; } });
  const icons = async () => (await call('planner:entities', 'EFMI')).map((x) => x.icon);
  assert.deepEqual(await icons(), ['/a', null]);
  await new Promise((r) => { setImmediate(r); });
  assert.deepEqual(await icons(), ['/a', '/b']);
  assert.equal(calls, 1);
});

test('圖鑑前瞻：正式服清單讀不到時照上次的標，半小時後再試；只有日期未到的角色時說明對得上', async (t) => {
  const keep = globalThis.fetch;
  t.after(() => { globalThis.fetch = keep; });
  const http = (live, latest, fail) => {
    globalThis.fetch = async (u) => {
      const J = (x) => new Response(JSON.stringify(x));
      u = String(u);
      if (u.includes('manifest')) return J({ hsr: { live, latest }, ww: { live, latest } });
      if (fail && u.includes(`/${live}/`)) return new Response('no', { status: 404 });
      const out = { 1: { zh: '甲', en: 'A', icon: '/Game/Aki/UI/a.a', release: 1 } };
      if (latest !== live && u.includes(`/${latest}/`)) out[2] = { zh: '乙', en: 'B', icon: '/Game/Aki/UI/b.b' };
      if (u.includes('/hsr/') && u.includes('character')) out[3] = { zh: '丙', en: 'C', release: Date.now() / 1000 + 864000 };
      return J(out);
    };
  };
  const names = (c) => c.preview.groups.map((g) => g.items.map((x) => x.name).join());
  http('3.0', '3.1', false);
  const good = await codex.nanokaCodex('WWMI');
  http('3.0', '3.1', true);
  const bad = await codex.nanokaCodex('WWMI', good);
  assert.deepEqual(names(bad), names(good));
  assert.ok(bad.retryAt > Date.now() && !good.retryAt);
  http('3.0', '3.0', false);
  const dated = await codex.nanokaCodex('SRMI');
  assert.deepEqual(names(dated), ['丙']);
  assert.match(dated.preview.note, /還沒到實裝日期/);
});

test('終末地圖鑑：只有 SKPORT 有的幹員，SKPORT 讀不到時留著上次的', () => {
  const cat = (sub, items) => ({ mainId: '1', subId: '1', sub, items: items.map(([id, name]) => ({ id, name, tagIds: [], cover: 'u' })) });
  const cn = { catalogs: [cat('干员', [['1', '甲']])], tagTrees: {}, charPools: [], weaponPools: [], activities: [] };
  const first = codex.sklandCodex({ ...cn, skport: { catalogs: [cat('幹員', [['9', '新人'], ['1', '甲']])], tagTrees: {}, charPools: [], weaponPools: [], activities: [], names: {} } }, () => '');
  const second = codex.sklandCodex({ ...cn, skport: null }, () => '', first);
  assert.deepEqual(second.sections[0].items.map((x) => x.id), ['sp-9', '1']);
});

test('內嵌網頁：只有整頁轉址才算離開，頁面裡嵌的小框轉址不攔也不開瀏覽器', () => {
  const sessions = {};
  const app = {};
  const opened = [];
  let notes = 0;
  const ses = { fromPartition: (q) => (sessions[q] ||= { setPermissionRequestHandler() {}, setPermissionCheckHandler() {}, on() {}, webRequest: { onBeforeRequest() {} } }) };
  maps.setupMapWebviews({ app: { on: (e, f) => { app[e] = f; } }, session: ses, shell: { openExternal: (u) => opened.push(u) }, isVideoHost: () => true, onVideoBlocked: () => { notes++; } });
  const on = {};
  app['web-contents-created'](null, { on: (e, f) => { on[e] = f; } });
  const params = { src: 'https://www.youtube.com/' };
  on['will-attach-webview']({ preventDefault() { assert.fail('不該擋'); } }, {}, params);
  const guest = {};
  on['did-attach-webview'](null, { session: sessions[params.partition], on: (e, f) => { guest[e] = f; }, setWindowOpenHandler() {}, loadURL() {} });
  const go = (main) => { let blocked = false; guest['will-redirect']({ preventDefault() { blocked = true; } }, 'https://example.com/x', false, main); return blocked; };
  assert.deepEqual([go(false), notes, opened.length], [false, 0, 0]);
  assert.deepEqual([go(true), notes], [true, 1]);
});

test('終末地養成資料寫到一半壞掉：刪掉重新下載，或改用上一版，不會一直同一個錯', async (t) => {
  const dir = tmp(t);
  fs.mkdirSync(path.join(dir, 'planner'));
  const f = (n) => path.join(dir, 'planner', n);
  fs.writeFileSync(f('endfield-1.json'), JSON.stringify(people('甲')));
  fs.utimesSync(f('endfield-1.json'), 1e9, 1e9);
  fs.writeFileSync(f('endfield-2.json'), '{"characters":[{"na');
  const d = await efData.loadEndfield(dir, { fetchManifest: async () => null });
  assert.equal(d.characters.length, 1);
  assert.ok(!fs.existsSync(f('endfield-2.json')));
});

test('終末地舊卡池的 UP：官方已經查不到的，匯入備份或檔案壞掉都不會被蓋成「查無」', async (t) => {
  const dir = tmp(t);
  const meta = path.join(dir, 'gacha', 'EFMI', '_meta');
  fs.mkdirSync(meta, { recursive: true });
  const pools = path.join(meta, 'pools.json');
  const old = { up6: '舊限定', all6: ['舊限定'], fetchedAt: 1 };
  fs.writeFileSync(path.join(dir, 'gacha', 'EFMI', 'a.json'), JSON.stringify({ account: { id: 'a', provider: 'gryphline' }, updatedAt: 1, records: [{ id: 'c:1', pool: 'char:E_CharacterGachaPoolType_Special', bannerId: 'OLD', name: '甲', tier: 'top', time: 1 }] }));
  const keep = ef.fetchPoolContent;
  t.after(() => { ef.fetchPoolContent = keep; });
  let during = null;
  ef.fetchPoolContent = async (_p, _s, id) => { if (id === 'OLD') during?.(); return null; };
  const run = async () => {
    const call = reg(gacha, { userData: () => dir, xxmiRoot: () => dir, emit() {}, getCodex: async () => null });
    await call('gacha:visual', 'EFMI', 'a');
    await new Promise((r) => { setTimeout(r, 30); });
    return JSON.parse(fs.readFileSync(pools, 'utf8')).OLD;
  };
  during = () => fs.writeFileSync(pools, JSON.stringify({ OLD: old })); // 查的途中匯入備份
  assert.deepEqual(await run(), old);
  fs.writeFileSync(`${pools}.bak`, JSON.stringify({ OLD: old }));
  fs.writeFileSync(pools, '{"OLD":{"up');
  during = null;
  assert.deepEqual(await run(), old);
});

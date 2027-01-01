// 抽卡紀錄的名稱是外文或空白時換成繁中；常駐名單、終末地本期 UP 的判定
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const Module = require('node:module');

let picked = '';
const load = Module._load;
Module._load = function (name, ...rest) {
  return name === 'electron'
    ? { dialog: { showOpenDialog: async () => ({ filePaths: [picked] }) }, shell: {}, BrowserWindow: class {}, session: {} }
    : load.call(this, name, ...rest);
};
const gacha = require('../electron/gacha/index.cjs');
const zzz = require('../electron/gacha/zzz.cjs');
const ef = require('../electron/gacha/endfield.cjs');
const visual = require('../electron/gacha/visual.cjs');

const codex = (...items) => JSON.stringify({ sections: [{ items }] });

test('不管遊戲用什麼語言，紀錄都用中文名稱抓（國服簡體）', () => {
  const url = (host, biz) => `https://${host}/common/gacha_record/api/getGachaLog?authkey=x&auth_appid=webview_gacha&game_biz=${biz}&lang=en`;
  assert.strictEqual(zzz.parseAuthUrl(url('public-operation-nap-sg.hoyoverse.com', 'nap_global')).lang, 'zh-tw');
  assert.strictEqual(zzz.parseAuthUrl(url('public-operation-nap.mihoyo.com', 'nap_cn')).lang, 'zh-cn');
  assert.strictEqual(ef.parseGachaUrl('https://ef-webview.gryphline.com/page/gacha_char?u8_token=x&server=2&lang=en-us').lang, 'zh-tw');
});

test('匯入英文或沒有名稱的紀錄：依物品 id 換成中文；圖鑑後來才有也會補上', async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'modhub-names-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const h = {};
  gacha.register({ handle: (c, f) => { h[c] = f; } }, { userData: () => dir, xxmiRoot: () => dir, emit() {}, getCodex: async () => ({ sections: [] }) });
  const row = (id, itemId, name) => ({ id, gacha_type: '301', item_id: itemId, name, item_type: 'Character', rank_type: '5', time: `2026-12-2${id} 10:00:00` });
  picked = path.join(dir, 'uigf.json');
  fs.writeFileSync(picked, JSON.stringify({ info: { version: 'v4.0' }, hk4e: [{ uid: '800000001', timezone: 8, lang: 'en-us', list: [row('1', '10000089', 'Furina'), row('2', '10000042', ''), row('3', '99', 'Someone')] }] }));
  const names = (r) => r.records.map((x) => x.name);
  assert.deepStrictEqual(names(await h['gacha:import']({}, 'GIMI')), ['Furina', '', 'Someone']);
  fs.mkdirSync(path.join(dir, 'codex'));
  fs.writeFileSync(path.join(dir, 'codex', 'GIMI.json'), codex({ id: '10000089', name: '芙宁娜', en: 'Furina' }, { id: '10000042', name: '刻晴' }, { id: '99', name: 'Someone' }));
  const v = await h['gacha:visual']({}, 'GIMI', '800000001');
  const tops = v.groups[0].banners.flatMap((b) => b.entries).filter((e) => e.type === 'top').map((e) => [e.name, e.isUp]).reverse();
  assert.deepStrictEqual(tops, [['芙寧娜', true], ['刻晴', false], ['Someone', true]]);
});

test('絕區零：歪到格莉絲的音擎「嵌合編譯器」算歪', () => {
  const recs = [{ id: '1', pool: 'zzz:3', name: '嵌合編譯器', tier: 'top', rarity: 4, time: 1.79e12 }];
  assert.strictEqual(visual.buildZzzFromRecords(recs, {}).groups[0].banners[0].entries[0].isUp, false);
});

test('終末地：這一期出的是以前的限定角色，不能說已經拿到本期 UP', () => {
  const pool = 'char:E_CharacterGachaPoolType_Special';
  const rec = (i, bannerId, name, tier = 'low') => ({ id: `c:${i}`, pool, bannerId, bannerName: bannerId, name, tier, rarity: tier === 'top' ? 6 : 4, time: 1.79e12 + i * 60000 });
  const recs = [rec(1, 'A', '甲', 'top'), ...Array.from({ length: 49 }, (_, i) => rec(i + 2, 'B', '小')), rec(51, 'B', '甲', 'top'), ...Array.from({ length: 60 }, (_, i) => rec(i + 52, 'B', '小'))];
  const g = visual.refineEndfieldUps(visual.buildEndfield(recs, {}, {})).groups[0];
  assert.deepStrictEqual([g.bigPity.paid, g.bigPity.gotUp, g.banners[0].gotUp, g.banners[1].gotUp], [110, false, false, true]);
});

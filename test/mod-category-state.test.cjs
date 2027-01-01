// 分類資料夾的狀態：標成「不是角色」、整個分類停用、還原封存時分類已經不在（走真正的 IPC，假的 electron）
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const Module = require('node:module');

const base = fs.mkdtempSync(path.join(os.tmpdir(), 'mh-cat-'));
const ud = path.join(base, 'ud');
const quit = [];
const fake = {
  app: { getPath: () => ud, on: (_e, f) => quit.push(f) },
  BrowserWindow: { getAllWindows: () => [], fromWebContents: () => null },
  dialog: {}, safeStorage: {}, shell: {},
};
const load = Module._load;
Module._load = function (req, ...rest) { return req === 'electron' ? fake : load.call(this, req, ...rest); };
const modsMain = require('../electron/mods-main.cjs');
const config = require('../electron/config.cjs');
const chars = require('../electron/characters.cjs');
const { removeTree } = require('../electron/installer.cjs');
const { createStore } = require('../electron/mod-tags.cjs');
Module._load = load;
test.after(() => { for (const f of quit) f(); removeTree(base); });

const list = [{ id: '1', name: '流萤', nameTw: '流螢', en: 'Firefly' }, { id: '2', name: '卡芙卡', nameTw: '卡芙卡', en: 'Kafka' }]
  .map((c) => ({ ...c, aliases: [c.name, c.nameTw, c.en].map(chars.normalizeName) }));
const index = chars.buildIndex(list);
const INI = '[TextureOverrideBody]\nhash = aabbccdd\nib = x\n';

let seq = 0;
function setup(manualMap = {}) {
  fs.rmSync(ud, { recursive: true, force: true });
  const xxmi = path.join(base, `x${++seq}`);
  const mods = path.join(xxmi, 'SRMI', 'Mods');
  fs.mkdirSync(mods, { recursive: true });
  let settings = { ...config.DEFAULT_SETTINGS, xxmiRoot: xxmi, qaqRoot: path.join(xxmi, 'no'), manualMap };
  const byId = new Map(list.map((c) => [c.id, c]));
  const manual = () => settings.manualMap?.SRMI || {};
  // 和 main.cjs 的 matcherFor 同一套：手動對應優先
  const matcher = {
    c: { data: { characters: list } }, byId, guessCharacter: (n) => chars.guessCharacter(index, n),
    matchCharacter: (n) => (Object.hasOwn(manual(), n) ? byId.get(manual()[n]) || null : chars.matchCharacter(index, n)),
  };
  const hs = new Map();
  modsMain.register({ handle: (c, f) => hs.set(c, f) }, {
    getSettings: () => settings, setSettings: (s) => { settings = s; }, gameById: (id) => config.GAMES.find((g) => g.id === id), gameLogo: () => null, effGameDir: () => '', effRoots: () => [],
    matcherFor: () => matcher, getChars: () => matcher.c, clearChars() {}, launchXxmi: async () => ({}),
  });
  const call = async (c, ...a) => hs.get(c)({ sender: { send() {}, isDestroyed: () => false } }, ...a);
  const put = (rel, text = INI) => { const f = path.join(mods, rel); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, text); return f; };
  const names = async () => (await call('mods:scan', 'SRMI')).mods.map((m) => `${m.category}/${m.folderName}`).sort();
  return { call, mods, put, names };
}

test('標成「不是角色」：沒有封面圖的分類還是分類，而且改得回來', async () => {
  const { call, put, names } = setup();
  put('流萤/A/mod.ini'); put('流萤/DISABLED_B/mod.ini');
  await call('chars:setMapping', 'SRMI', '流萤', '__none__');
  assert.deepEqual(await names(), ['流萤/A', '流萤/DISABLED_B']);
  const cat = (await call('mods:scan', 'SRMI')).categories.find((c) => c.name === '流萤');
  assert.equal(cat.character, null);
  assert.equal(cat.manual, true, '側欄的 ✎ 才有「改回自動辨識」');
  await call('chars:setMapping', 'SRMI', '流萤', null);
  assert.equal((await call('mods:scan', 'SRMI')).categories.find((c) => c.name === '流萤').character.id, '1');
});

test('標成「不是角色」：直接有 ini 的散裝 MOD 不會因此變成分類', async () => {
  const { put, names } = setup({ SRMI: { 流萤: '__none__' } });
  put('流萤/mod.ini'); put('流萤/res/part.ini');
  assert.deepEqual(await names(), ['未分類/流萤']);
});

test('整個分類停用：標出來、不算啟用、不算衝突與問題；MOD 自己的開關與預設組合不變', async () => {
  const { call, mods, put } = setup();
  put('流萤/A/mod.ini');
  put('DISABLED_卡芙卡/B/mod.ini', `${INI}[ResourceX]\nfilename = no.buf\n[CommandListY]\nvb0 = ResourceX\n`);
  const r = await call('mods:scan', 'SRMI');
  const b = r.mods.find((m) => m.name === 'B');
  assert.deepEqual([b.enabled, b.parentDisabled], [true, true]);
  assert.equal(r.mods.find((m) => m.name === 'A').parentDisabled, undefined);
  const cat = r.categories.find((c) => c.name === 'DISABLED_卡芙卡');
  assert.deepEqual([cat.enabled, cat.total, cat.disabled], [0, 1, true]);
  assert.deepEqual((await call('mods:conflicts', 'SRMI')).pairs, []);
  assert.equal((await call('prelaunch:check', 'SRMI')).total, 0);
  const h = (await call('mods:health', 'SRMI')).mods.find((m) => m.name === 'B');
  assert.deepEqual([h.enabled, h.parentDisabled, h.level], [false, true, 'bad']);
  const o = (await call('overview:get')).find((g) => g.id === 'SRMI');
  assert.deepEqual([o.mods, o.enabled], [2, 1]);
  const p = await call('presets:create', 'SRMI', '全部');
  assert.deepEqual(p.keys, ['DISABLED_卡芙卡/B', '流萤/A']);
  assert.ok(fs.existsSync(path.join(mods, 'DISABLED_卡芙卡')), '不動使用者的資料夾名稱');
});

test('前置 MOD 在停用的分類裡：算缺少，而且說得出是分類停用', async () => {
  const { call, mods, put } = setup();
  fs.writeFileSync(path.join(mods, '..', 'd3dx.ini'), '');
  put('流萤/A/mod.ini', '[TextureOverrideA]\nhash = 11112222\nrun = CommandList\\MyLib\\Draw\n');
  put('DISABLED_卡芙卡/Lib/lib.ini', 'namespace = MyLib\n[CommandListDraw]\ndraw = 1,0\n');
  const [lib] = (await call('mods:conflicts', 'SRMI')).libraries;
  assert.deepEqual([lib.name, lib.provider.name, lib.provider.parentDisabled], ['MyLib', 'Lib', true]);
});

test('還原封存：靠封面圖辨識的分類已經刪掉 → 放最外層、還是停用，標籤跟過去', async () => {
  const { call, mods, put, names } = setup();
  put('我的合集/_cover.png', 'x'); put('我的合集/DISABLED_Z/mod.ini'); put('我的合集/DISABLED_Z/_cover.png', 'z');
  const z = path.join(mods, '我的合集', 'DISABLED_Z');
  await call('tags:update', 'SRMI', [z], { tags: ['收藏'] });
  assert.equal((await call('archive:archive', 'SRMI', [z])).done, 1);
  const [a] = await call('archive:list', 'SRMI');
  fs.rmSync(path.join(mods, '我的合集'), { recursive: true });
  const r = await call('archive:restore', 'SRMI', a.id);
  assert.equal(r.movedFrom, z);
  assert.deepEqual(await names(), ['未分類/DISABLED_Z']);
  assert.deepEqual((await call('mods:scan', 'SRMI')).mods[0].tags, ['收藏']);
});

test('還原封存：分類還在，或角色名稱的分類被刪掉 → 照原位還原', async () => {
  const { call, mods, put, names } = setup();
  put('流萤/DISABLED_Z/mod.ini');
  await call('archive:archive', 'SRMI', [path.join(mods, '流萤', 'DISABLED_Z')]);
  fs.rmSync(path.join(mods, '流萤'), { recursive: true });
  const r = await call('archive:restore', 'SRMI', (await call('archive:list', 'SRMI'))[0].id);
  assert.equal(r.movedFrom, undefined);
  assert.deepEqual(await names(), ['流萤/DISABLED_Z']);
});

test('標籤：滿 12 個時同時移除與加上，新的放得進去；截斷後尾端不留空白', () => {
  const s = createStore(path.join(fs.mkdtempSync(path.join(base, 't-')), 'tags.json'));
  s.update('G', ['k'], { tags: Array.from({ length: 12 }, (_, i) => `t${i}`) });
  s.update('G', ['k'], { add: ['新'], remove: ['t0'] });
  assert.equal(s.get('G').k.tags.length, 12);
  assert.ok(s.get('G').k.tags.includes('新') && !s.get('G').k.tags.includes('t0'));
  s.update('G', ['l'], { tags: ['a very long english tag'] });
  assert.deepEqual(s.get('G').l.tags, ['a very long english']);
});

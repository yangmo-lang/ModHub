// MOD 判讀的準確度：分類、角色簡稱、按鍵、選項、衝突、分享的組合（ini 都是自己編的）
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const scanner = require('../electron/scanner.cjs');
const chars = require('../electron/characters.cjs');
const health = require('../electron/mod-health.cjs');
const conflicts = require('../electron/conflicts.cjs');
const keybinds = require('../electron/keybinds.cjs');
const mo = require('../electron/mod-options.cjs');
const presets = require('../electron/presets.cjs');
const share = require('../electron/preset-share.cjs');

const tmp = (t) => { const d = fs.mkdtempSync(path.join(os.tmpdir(), 'modhub-acc-')); t.after(() => fs.rmSync(d, { recursive: true, force: true })); return d; };
const put = (f, text = 'x') => { fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, text); };
const HSR = chars.buildCharacterList('hsr', {
  1002: { zh: '丹恒', en: 'Dan Heng' }, 1213: { zh: '丹恒•饮月', en: 'Dan Heng • Imbibitor Lunae' }, 1112: { zh: '托帕&账账', en: 'Topaz & Numby' },
  1310: { zh: '流萤', en: 'Firefly' }, 1005: { zh: '卡芙卡', en: 'Kafka' }, 1517: { zh: '星徽•流萤', en: 'Starlight • Firefly' },
});
const GI = chars.buildCharacterList('gi', { 10000002: { zh: '神里绫华', en: 'Kamisato Ayaka', element: 'Cryo' }, 10000021: { zh: '安柏', en: 'Amber', element: 'Pyro' } });

test('desktop.ini（換過資料夾圖示就會有）不是 MOD 的 ini：分類不會變成一個 MOD', (t) => {
  const root = tmp(t);
  for (const m of ['SkinA', 'SkinB']) put(path.join(root, 'UI', m, 'mod.ini'));
  put(path.join(root, 'UI', 'desktop.ini'), '[.ShellClassInfo]');
  put(path.join(root, 'UI', 'SkinA', 'desktop.ini'), Buffer.from('\ufeff[x]', 'utf16le'));
  assert.deepEqual(scanner.scanMods(root, { knownCategories: new Set(['ui']) }).mods.map((m) => [m.category, m.name]), [['UI', 'SkinA'], ['UI', 'SkinB']]);
  assert.deepEqual(health.checkMod(path.join(root, 'UI', 'SkinA')).issues, []);
});

test('角色簡稱：只寫名、只寫一半的也認得；會混淆的不加；英文不從單字中間比', () => {
  const [hsr, gi] = [chars.buildIndex(HSR), chars.buildIndex(GI)];
  const id = (idx, n) => chars.matchCharacter(idx, n)?.id;
  assert.deepEqual(['Topaz', '托帕', '饮月', 'Imbibitor Lunae', 'DanHengIL', '流萤', '丹恒'].map((n) => id(hsr, n)), ['1112', '1112', '1213', '1213', '1213', '1310', '1002']);
  assert.equal(id(hsr, 'Firefly'), '1310', '「星徽•流萤」不能搶走原本的名字');
  assert.equal(id(gi, 'Ayaka'), '10000002');
  const guess = (idx, n) => chars.guessCharacter(idx, n)?.id;
  assert.deepEqual(['Dan Heng IL Shirtless', 'Topaz Maid', 'fireflybikini', 'MyFirefly', 'FireflyV2', '泳裝流螢'].map((n) => guess(hsr, n)), ['1213', '1112', '1310', '1310', '1310', '1310']);
  assert.deepEqual(['Secret Chamber', 'Amber_Dress', '2Amber'].map((n) => guess(gi, n)), [undefined, '10000021', '10000021']);
  assert.deepEqual(['[NSFW] Amber', '[Amber] Dress', 'Hot, Amber', '#1 Amber', 'NSFWAmber', '[4.0] Kamisato Ayaka', 'Bikini + Ayaka!'].map((n) => guess(gi, n)), ['10000021', '10000021', '10000021', '10000021', '10000021', '10000002', '10000002']);
});

test('MOD 資料夾剛好叫角色簡稱：從 ModHub 裝的還是 MOD；舊組合記的整個資料夾變成分類後，裡面的不會被關掉', (t) => {
  const root = tmp(t);
  const idx = chars.buildIndex(HSR);
  const opts = { matchCharacter: (n) => chars.matchCharacter(idx, n) };
  const keys = () => presets.snapshot(root, opts);
  for (const p of ['Body', 'Hair']) { put(path.join(root, 'Topaz', p, 'a.ini')); put(path.join(root, '饮月', p, 'a.ini')); }
  put(path.join(root, 'Topaz', '.modhub.json'), '{"source":"gamebanana","modId":"5"}');
  put(path.join(root, 'Extra', 'a.ini'));
  assert.deepEqual(keys(), ['Extra', 'Topaz', '饮月/Body', '饮月/Hair']);
  const plan = presets.planApply(root, ['Topaz', '饮月'], opts);
  assert.deepEqual([plan.toDisable.map((m) => m.key), plan.toEnable, plan.missing], [['Extra'], [], []]);
  fs.renameSync(path.join(root, '饮月'), path.join(root, 'DISABLED_饮月'));
  const off = presets.planApply(root, ['Topaz', '饮月'], opts);
  assert.deepEqual([off.toDisable.map((m) => m.key), off.missing], [['Extra'], ['饮月']], '分類本身停用中：照實說缺少，但不再多關');
});

test('角色簡稱：以前同步好的快取讀進來也會補上', (t) => {
  const ud = tmp(t);
  const old = HSR.map((c) => ({ ...c, aliases: c.aliases.filter((a) => a !== 'topaz' && a !== '托帕') }));
  put(path.join(chars.cacheDir(ud, 'SRMI'), 'characters.json'), JSON.stringify({ characters: old }));
  assert.equal(chars.matchCharacter(chars.buildIndex(chars.loadCache(ud, 'SRMI').characters), 'Topaz')?.id, '1112');
});

test('按鍵：修飾鍵後面的分號是按鍵不是註解；標題少了「]」還是另一個鍵', () => {
  const keys = (text) => keybinds.parseKeyBinds(text).map((b) => [b.section, b.keys.map((k) => k.raw).join(), b.vars.map((v) => v.name).join()]);
  assert.deepEqual(keys('[KeyA]\nkey = ctrl ;\n$a = 0,1\n[KeyB]\nkey = no_modifiers ;\n$b = 0,1\n[KeyC]\nkey = 1 ; 說明\n$c = 0,1'), [['KeyA', 'ctrl ;', '$a'], ['KeyB', 'no_modifiers ;', '$b'], ['KeyC', '1', '$c']]);
  assert.deepEqual(keys('[KeyHat]\nkey = 1\n$hat = 0,1\n[KeyShoes\nkey = 2\n$shoes = 0,1'), [['KeyHat', '1', '$hat'], ['KeyShoes', '2', '$shoes']]);
});

test('MOD 選項：宣告時沒寫初始值就是 0；改得了也還原得回原樣；下一行才給值的以那行為準', (t) => {
  const dir = tmp(t);
  const ini = path.join(dir, 'mod.ini');
  const text = '[Constants]\nglobal persist $swap ; 衣服\npersist global $hat = 1\nglobal $late\n$late = 1\nglobal $odd = \n[KeyA]\nkey = 1\ntype = cycle\n$swap = 0,1,2\n$hat = 0,1\n$late = 0,1\n';
  put(ini, text);
  const now = () => Object.fromEntries(mo.modOptions(dir, '').map((o) => [o.name, o.current]));
  assert.deepEqual(now(), { $swap: '0', $hat: '1', $late: '1' });
  mo.setOption(dir, '', 'mod.ini', '$swap', '2');
  mo.setOption(dir, '', 'mod.ini', '$late', '0');
  assert.match(fs.readFileSync(ini, 'utf8'), /global persist \$swap = 2 ; 衣服/);
  assert.deepEqual(now(), { $swap: '2', $hat: '1', $late: '0' });
  mo.resetOptions(dir, '');
  assert.equal(fs.readFileSync(ini, 'utf8'), text);
});

test('衝突：只設變數的偵測區段不算會搶，不管寫法；有實際替換的照算', () => {
  const acts = (line) => conflicts.parseOverrideHashes(`[TextureOverrideA]\nhash = 1234abcd\n${line}\n`)[0].exclusive;
  for (const l of ['$active = 1', 'post $active = 0', 'pre $active = 1', 'local $x = 1', 'local $x', '$\\My Lib\\active = 1', '$\\流萤\\active = 1']) assert.equal(acts(l), false, l);
  for (const l of ['handling = skip', 'pre run = CommandListA', 'ps-t0 = ResourceA', 'this = ResourceB']) assert.equal(acts(l), true, l);
});

test('缺檔：資源名稱有括號時也看得出有沒有用到', (t) => {
  const dir = tmp(t);
  put(path.join(dir, 'mod.ini'), '[TextureOverrideA]\nhash = 1234abcd\nvb0 = ResourceBody(1)\n[ResourceBody(1)]\nfilename = body.buf\n[ResourceOld(2)]\nfilename = old.buf\n');
  assert.deepEqual(health.checkMod(dir).issues.map((i) => [i.level, /body|old/.exec(i.text)[0]]), [['bad', 'body'], ['info', 'old']]);
});

test('匯入分享的組合：同一頁的另一個檔案、別的角色的同名造型都不能說成已經有', () => {
  const o = (modId, fileId) => ({ source: 'gamebanana', modId, fileId });
  const idx = chars.buildIndex(HSR);
  const charOf = (n) => chars.matchCharacter(idx, n)?.id;
  const match = (mods, local) => share.matchShare({ mods }, local, charOf).map((m) => [m.status, m.localKey]);
  const local = [{ key: '流萤/A', name: 'A', category: '流萤', origin: o('5', '1') }];
  assert.deepEqual(match([{ key: '流萤/A', name: 'A', origin: o('5', '1') }, { key: '卡芙卡/B', name: 'B', origin: o('5', '2') }], local), [['have', '流萤/A'], ['download', null]]);
  assert.deepEqual(match([{ key: '流萤/A2', name: 'A2', origin: o('5', '9') }], local), [['have', '流萤/A']], '只裝了一個、版本不同照樣算有');
  const swim = [{ key: '流萤/Swimsuit', name: 'Swimsuit', category: '流萤', origin: o('12', '1') }];
  assert.deepEqual(match([{ key: '卡芙卡/Swimsuit', name: 'Swimsuit', origin: null }, { key: 'Firefly/Swimsuit', name: 'Swimsuit', origin: null }, { key: 'x/Swimsuit', name: 'Swimsuit', origin: o('77', '1') }], swim), [['missing', null], ['have', '流萤/Swimsuit'], ['download', null]]);
});

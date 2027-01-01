const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const o = require('../electron/mod-options.cjs');

const INI = [
  '[Constants]',
  'global persist $swapvar = 0',
  'global $plain = 1 ; 註解',
  'global persist $unused = 0',
  '',
  '; 換衣服',
  '[KeySwap]',
  'key = VK_UP',
  'type = cycle',
  '$swapvar = 0,1,2',
  '',
  '[KeyToggle]',
  'key = ctrl 5',
  'type = toggle',
  '$plain = 0',
].join('\r\n');

function setup(text = INI) {
  const imp = fs.mkdtempSync(path.join(os.tmpdir(), 'opt-'));
  const mod = path.join(imp, 'Mods', 'Firefly', 'Suit');
  fs.mkdirSync(mod, { recursive: true });
  fs.writeFileSync(path.join(mod, 'mod.ini'), text);
  return { imp, mod };
}

test('parseConstants 與 modOptions：只列有按鍵切換的變數、讀 d3dx_user.ini 的存檔值', () => {
  const { imp, mod } = setup();
  assert.deepStrictEqual(o.parseConstants(INI).map((c) => [c.name, c.value, c.persist]), [['$swapvar', '0', true], ['$plain', '1', false], ['$unused', '0', true]]);
  fs.writeFileSync(path.join(imp, 'd3dx_user.ini'), '$\\mods\\firefly\\suit\\mod.ini\\swapvar = 2\r\n');
  const opts = o.modOptions(mod, imp);
  assert.deepStrictEqual(opts.map((x) => x.name), ['$swapvar', '$plain']);
  assert.deepStrictEqual(opts[0], { file: 'mod.ini', name: '$swapvar', label: '換衣服', keys: ['↑'], type: 'cycle', values: ['0', '1', '2'], default: '0', current: '2', persist: true, saved: true });
  assert.deepStrictEqual(opts[1].values, ['0', '1']);
  assert.strictEqual(opts[1].current, '1');
});

test('唯讀的 ini：改得動也還原得了；改不成時不留下 .modhub-orig，原檔完整', (t) => {
  const { imp, mod } = setup();
  const ini = path.join(mod, 'mod.ini');
  fs.chmodSync(ini, 0o444);
  o.setOption(mod, imp, 'mod.ini', '$plain', '0');
  assert.ok(fs.readFileSync(ini, 'utf8').includes('$plain = 0'));
  fs.chmodSync(ini, 0o444);
  fs.chmodSync(ini + o.ORIG_EXT, 0o444); // 舊版留下來的備份是唯讀的
  assert.strictEqual(o.resetOptions(mod), 1);
  assert.strictEqual(fs.readFileSync(ini, 'utf8'), INI);
  fs.chmodSync(ini, 0o444);
  const m = t.mock.method(fs, 'renameSync', () => { throw Object.assign(new Error('EBUSY'), { code: 'EBUSY' }); });
  assert.throws(() => o.setOption(mod, imp, 'mod.ini', '$plain', '0'), /正被其他程式使用/);
  m.mock.restore();
  assert.deepStrictEqual(fs.readdirSync(mod), ['mod.ini']);
  assert.strictEqual(fs.readFileSync(ini, 'utf8'), INI);
  assert.ok(!(fs.statSync(ini).mode & 0o200), '唯讀屬性也放回去');
  fs.chmodSync(ini, 0o666);
});

test('setOption：只改數字、保留註解與換行，連 d3dx_user.ini 一起改；resetOptions 還原', () => {
  const { imp, mod } = setup();
  const uf = path.join(imp, 'd3dx_user.ini');
  fs.writeFileSync(uf, '$\\mods\\firefly\\suit\\mod.ini\\swapvar = 2\r\n$\\mods\\other\\x.ini\\swapvar = 2\r\n');
  const r = o.setOption(mod, imp, 'mod.ini', '$swapvar', '1');
  assert.deepStrictEqual(r, { userIni: true });
  const t = fs.readFileSync(path.join(mod, 'mod.ini'), 'utf8');
  assert.ok(t.includes('global persist $swapvar = 1\r\n'));
  assert.strictEqual(fs.readFileSync(uf, 'utf8'), '$\\mods\\firefly\\suit\\mod.ini\\swapvar = 1\r\n$\\mods\\other\\x.ini\\swapvar = 2\r\n');
  o.setOption(mod, imp, 'mod.ini', '$plain', '0');
  assert.ok(fs.readFileSync(path.join(mod, 'mod.ini'), 'utf8').includes('global $plain = 0 ; 註解'));
  assert.ok(o.hasEdits(mod));
  assert.strictEqual(o.resetOptions(mod), 1);
  assert.strictEqual(fs.readFileSync(path.join(mod, 'mod.ini'), 'utf8'), INI);
  assert.ok(!o.hasEdits(mod));
});

test('setOption：GBK 編碼的 ini 其他位元組不變；擋掉非數字與 MOD 外的檔案', () => {
  const gbk = Buffer.concat([Buffer.from('; '), Buffer.from([0xbb, 0xbb, 0xd2, 0xc2]), Buffer.from('\n[Constants]\nglobal $a = 0\n[KeyA]\nkey = x\n$a = 0,1\n')]);
  const { imp, mod } = setup(gbk);
  o.setOption(mod, imp, 'mod.ini', '$a', '1');
  const out = fs.readFileSync(path.join(mod, 'mod.ini'));
  assert.deepStrictEqual(out.subarray(0, 6), gbk.subarray(0, 6));
  assert.ok(out.toString('latin1').includes('global $a = 1'));
  assert.throws(() => o.setOption(mod, imp, 'mod.ini', '$a', 'evil'), /數字/);
  assert.throws(() => o.setOption(mod, imp, '../../x.ini', '$a', '1'), /不在這個 MOD/);
});

test('d3dx_user.ini 的中文路徑（UTF-8）：讀得到存檔值、setOption 一起改、resetOptions 改回原本的值', () => {
  const imp = fs.mkdtempSync(path.join(os.tmpdir(), 'opt-'));
  const mod = path.join(imp, 'Mods', '流萤', '泳装');
  fs.mkdirSync(mod, { recursive: true });
  fs.writeFileSync(path.join(mod, 'mod.ini'), INI);
  const uf = path.join(imp, 'd3dx_user.ini');
  const other = '$\\mods\\其他\\x.ini\\swapvar = 2\r\n';
  fs.writeFileSync(uf, `$\\mods\\流萤\\泳装\\mod.ini\\swapvar = 2\r\n${other}`, 'utf8');
  assert.strictEqual(o.modOptions(mod, imp)[0].current, '2');
  assert.strictEqual(o.modOptions(mod, imp)[0].saved, true);
  assert.deepStrictEqual(o.setOption(mod, imp, 'mod.ini', '$swapvar', '1'), { userIni: true });
  assert.strictEqual(fs.readFileSync(uf, 'utf8'), `$\\mods\\流萤\\泳装\\mod.ini\\swapvar = 1\r\n${other}`);
  assert.strictEqual(o.resetOptions(mod, imp), 1);
  // 還原後遊戲用的值也回到 ini 原本的預設值
  assert.strictEqual(fs.readFileSync(uf, 'utf8'), `$\\mods\\流萤\\泳装\\mod.ini\\swapvar = 0\r\n${other}`);
});

test('停用中的 MOD（DISABLED_）用啟用後的路徑比對 d3dx_user.ini；擋掉其他磁碟的 ini', () => {
  const imp = fs.mkdtempSync(path.join(os.tmpdir(), 'opt-'));
  const mod = path.join(imp, 'Mods', 'Firefly', 'DISABLED_Suit');
  fs.mkdirSync(mod, { recursive: true });
  fs.writeFileSync(path.join(mod, 'mod.ini'), INI);
  fs.writeFileSync(path.join(imp, 'd3dx_user.ini'), '$\\mods\\firefly\\suit\\mod.ini\\swapvar = 2\r\n');
  assert.strictEqual(o.modOptions(mod, imp)[0].current, '2');
  o.setOption(mod, imp, 'mod.ini', '$swapvar', '1');
  assert.strictEqual(fs.readFileSync(path.join(imp, 'd3dx_user.ini'), 'utf8'), '$\\mods\\firefly\\suit\\mod.ini\\swapvar = 1\r\n');
  if (process.platform === 'win32') {
    const other = /^c:/i.test(mod) ? 'D:\\other\\x.ini' : 'C:\\other\\x.ini';
    assert.throws(() => o.setOption(mod, imp, other, '$swapvar', '1'), /不在這個 MOD/);
  }
});

test('namespace = … 優先於路徑', () => {
  assert.strictEqual(o.userKey('C:\\imp', 'C:\\imp\\Mods\\a\\m.ini', 'namespace = My\\NS\n[Constants]', '$v'), '$\\my\\ns\\v');
});

test('按住時才有的暫存變數、只有一個值的變數不列成選項', () => {
  const mod = fs.mkdtempSync(path.join(os.tmpdir(), 'opt-'));
  fs.writeFileSync(path.join(mod, 'mod.ini'), `[Constants]
global $mouse_down = 0
global persist $coat = 0
global persist $mixed = 0
global $info = 0
global persist $hat = 1
[KeyMouse]
key = VK_LBUTTON
type = hold
$mouse_down = 1
$mixed = 1
[KeyCoat]
key = 1
type = cycle
$coat = 0,1
$mixed = 0,1
$info = 0
[KeyHat]
key = 2
type = toggle
$hat = 1
`);
  assert.deepStrictEqual(o.modOptions(mod, null).map((x) => [x.name, x.values]), [['$coat', ['0', '1']], ['$mixed', ['0', '1']], ['$hat', ['0', '1']]]);
});

test('還原選項只改回選項的值：之後用修正工具換過的 hash 留著', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'modhub-opt-'));
  const ini = path.join(dir, 'mod.ini');
  fs.writeFileSync(ini, `${INI}\r\n[TextureOverrideA]\r\nhash = aaaaaaaa\r\n`);
  o.setOption(dir, null, 'mod.ini', '$swapvar', 2);
  fs.writeFileSync(ini, fs.readFileSync(ini, 'utf8').replace('aaaaaaaa', 'bbbbbbbb'));
  assert.equal(o.resetOptions(dir, null), 1);
  const text = fs.readFileSync(ini, 'utf8');
  assert.match(text, /\$swapvar = 0/);
  assert.match(text, /hash = bbbbbbbb/);
  assert.equal(o.hasEdits(dir), false);
});

test('還原選項：原本的值不是一般數字（.5、別的變數）也改得回來', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'modhub-opt-'));
  const ini = path.join(dir, 'mod.ini');
  const text = '[Constants]\r\nglobal $d = 1\r\nglobal $s = $d\r\n';
  fs.writeFileSync(ini, text);
  o.setOption(dir, null, 'mod.ini', '$s', 2);
  o.resetOptions(dir, null);
  assert.equal(fs.readFileSync(ini, 'utf8'), text);
});

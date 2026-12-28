// 藍圖匯入：挑碼、檢查伺服器、在假的 MaaEnd 設定裡加 / 拿掉暫時實例
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const imp = require('../electron/maaend-import.cjs');
const me = require('../electron/maaend.cjs');

const CN = 'EF013Eo0Oo42ua450579';
const GL = 'EFO01abcDEF123456';

function fixture({ controller = ['Win32-Front'], task = true } = {}) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'modhub-bpimp-'));
  const w = (rel, v) => { const f = path.join(root, ...rel.split('/')); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, JSON.stringify(v)); };
  w('interface.json', { task: [], import: ['tasks/I.json'] });
  w('tasks/I.json', task ? {
    task: [{ name: 'ImportBluePrints', controller, option: ['ImportBluePrints'] }],
    option: { ImportBluePrints: { type: 'input', inputs: [{ name: 'ImportBluePrintsText' }] } },
  } : { task: [] });
  const original = {
    version: '1.0',
    settings: { keep: 1, autoStartInstanceId: 'i1' },
    instances: [{ id: 'i1', name: '日常', controllerName: 'Win32-Front', resourceName: '官服', savedDevice: { windowName: 'Endfield' }, tasks: [{ id: 't1', taskName: 'Credit' }], preActions: [1], schedulePolicies: [2] }],
  };
  w('config/mxu-MaaEnd.json', original);
  const config = () => JSON.parse(fs.readFileSync(me.configFile(root), 'utf8'));
  return { root, w, config, original };
}

test('挑碼：中文夾雜的文字、不重複、照順序；太短或黏在英數字裡的不算', () => {
  assert.deepEqual(imp.parseCodes(`分享码${CN} 请复制\n${GL}，再一次 ${CN}`), [CN, GL]);
  assert.deepEqual(imp.parseCodes(`EF01abc x${CN} EF02abcdefgh1234`), []);
  assert.deepEqual(imp.parseCodes(`${' '.repeat(200000)}${CN}`), []);
});

test('檢查：沒有碼、太多、伺服器不對、不知道伺服器時不能混著', () => {
  assert.throws(() => imp.checkCodes([], 'CN'), /沒有找到/);
  assert.throws(() => imp.checkCodes(Array.from({ length: 51 }, (_, i) => `EF01abcdefgh${i}`), 'CN'), /最多匯入 50/);
  for (const r of ['CN', 'Bilibili', 'TapTap']) assert.throws(() => imp.checkCodes([CN, GL], r), /有 1 個是國際服.*跨服轉換/, r);
  for (const r of ['Global', 'Steam', 'Epic']) assert.throws(() => imp.checkCodes([CN, GL], r), /有 1 個是國服.*跨服轉換/, r);
  assert.throws(() => imp.checkCodes([CN, GL], ''), /同時有/);
  assert.deepEqual(imp.checkCodes([GL], ''), [GL]);
  assert.deepEqual(imp.checkCodes([CN], 'CN'), [CN]);
});

test('暫時實例：只有匯入任務；拿掉後原本的設定原樣；清單裡不顯示', () => {
  const h = fixture();
  imp.addInstance(h.root, 'i1', [CN, GL]);
  imp.addInstance(h.root, 'i1', [CN, GL]); // 上次留下的換掉，不會有兩個
  const cfg = h.config();
  assert.equal(cfg.instances.length, 2);
  assert.deepEqual(cfg.instances[0], h.original.instances[0]);
  const { tasks, ...inst } = cfg.instances[1];
  assert.deepEqual(inst, { id: 'modhubbp', name: 'ModHub 匯入藍圖', controllerName: 'Win32-Front', resourceName: '官服', savedDevice: { windowName: 'Endfield' } });
  assert.equal(tasks.length, 1);
  assert.equal(tasks[0].taskName, 'ImportBluePrints');
  assert.deepEqual(tasks[0].enabledByController, { 'Win32-Front': true });
  assert.equal(tasks[0].optionValues.ImportBluePrints.values.ImportBluePrintsText, `${CN}\n${GL}`);
  assert.deepEqual(me.readInstances(h.root).instances.map((i) => i.id), ['i1']);
  assert.equal(imp.removeInstance(h.root), true);
  assert.deepEqual(h.config(), h.original);
});

test('拿掉：指到它的鍵一起拿掉；沒有就不寫檔', () => {
  const h = fixture();
  const before = fs.statSync(me.configFile(h.root)).mtimeMs;
  assert.equal(imp.removeInstance(h.root), false);
  assert.equal(fs.statSync(me.configFile(h.root)).mtimeMs, before);
  assert.equal(fs.existsSync(`${me.configFile(h.root)}.modhub-bak`), false);
  imp.addInstance(h.root, 'i1', [CN]);
  const cfg = h.config();
  h.w('config/mxu-MaaEnd.json', { ...cfg, lastActiveInstanceId: 'modhubbp', settings: { keep: 1, autoStartInstanceId: 'modhubbp' } });
  assert.equal(imp.removeInstance(h.root), true);
  assert.deepEqual(h.config().settings, { keep: 1 });
  assert.equal('lastActiveInstanceId' in h.config(), false);
});

test('版本沒有匯入功能或控制器不適用：不寫檔', () => {
  for (const [h, msg] of [[fixture({ task: false }), /請先更新 MaaEnd/], [fixture({ controller: ['MacOS-Front'] }), /只能用在電腦版/]]) {
    assert.throws(() => imp.addInstance(h.root, 'i1', [CN]), msg);
    assert.deepEqual(h.config(), h.original);
  }
});

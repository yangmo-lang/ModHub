const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const m7a = require('../electron/m7a.cjs');
const m7aSettings = require('../electron/m7a-settings.cjs');

test('三月七小助手：啟動參數與任務名稱驗證', () => {
  assert.deepEqual(m7a.launchArgs(), ['main']);
  assert.deepEqual(m7a.launchArgs({ m7aTask: 'universe' }), ['universe']);
  assert.throws(() => m7a.launchArgs({ m7aTask: 'main & calc' }), /不合法/);
  assert.throws(() => m7a.launchArgs({ m7aTask: 'a"b' }), /不合法/);
});

test('三月七小助手：偵測資料夾（設定優先、installs.json 登記優先、磁碟根目錄）', () => {
  const files = new Set([
    'D:\\March7thAssistant\\March7th Assistant.exe',
    'E:\\MyM7A\\March7th Assistant.exe',
    'L:\\March7thAssistant\\installs.json',
  ]);
  const dirs = {
    'C:\\': [],
    'D:\\': [{ name: 'March7thAssistant', isDirectory: () => true }],
  };
  const installsJson = JSON.stringify([{ path: 'E:\\MyM7A' }]);
  assert.equal(
    m7a.detect('', { home: '', localAppData: 'L:', drives: ['C', 'D'], exists: (p) => files.has(p), readdir: (d) => dirs[d] || [], readFile: () => installsJson }),
    'E:\\MyM7A',
    '優先採用 installs.json 登記的路徑',
  );
  assert.equal(
    m7a.detect('', { home: '', localAppData: '', drives: ['C', 'D'], exists: (p) => files.has(p), readdir: (d) => dirs[d] || [] }),
    'D:\\March7thAssistant',
  );
  assert.equal(m7a.detect('D:\\March7thAssistant', { exists: (p) => files.has(p) }), 'D:\\March7thAssistant');
  assert.equal(m7a.detect('Z:\\Missing', { exists: () => false }), '');
});

test('三月七小助手：configFile 優先讀取 userdata\\config.yaml，相容舊版根目錄', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'modhub-m7a-cfg-'));
  fs.writeFileSync(path.join(dir, 'config.yaml'), 'after_finish: None\n', 'utf8');
  assert.equal(m7a.configFile(dir), path.join(dir, 'config.yaml'));
  fs.mkdirSync(path.join(dir, 'userdata'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'userdata', 'config.yaml'), 'after_finish: Exit\n', 'utf8');
  assert.equal(m7a.configFile(dir), path.join(dir, 'userdata', 'config.yaml'));
});

test('三月七小助手：任務設定讀寫（巢狀副本、體力計畫、關卡範圍、首次備份與保留欄位）', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'modhub-m7a-set-'));
  fs.mkdirSync(path.join(dir, 'userdata'), { recursive: true });
  fs.mkdirSync(path.join(dir, 'assets', 'config'), { recursive: true });
  fs.writeFileSync(
    path.join(dir, 'assets', 'config', 'instance_names.json'),
    JSON.stringify({
      '拟造花萼（金）': { 无: '跳过', 回忆之蕾: '角色经验', 藏珍之蕾: '信用点' },
      侵蚀隧洞: { 无: '跳过', 睿治之径: '铁卫套 / 量子套' },
      历战余响: { 无: '跳过', 毁灭的开端: '末日兽' },
    }),
    'utf8',
  );
  const file = path.join(dir, 'userdata', 'config.yaml');
  const orig = [
    'after_finish: None',
    'power_enable: true',
    'power_plan: []',
    'instance_type: 拟造花萼（金）',
    'instance_names:',
    '  拟造花萼（金）: 回忆之蕾',
    '  侵蚀隧洞: 睿治之径',
    '  历战余响: 毁灭的开端',
    'forgottenhall_enable: false',
    'forgottenhall_level:',
    '  - 10',
    '  - 12',
    'game_path: ""',
    'custom_keep: hello',
    '',
  ].join('\n');
  fs.writeFileSync(file, orig, 'utf8');

  const init = m7aSettings.readAll(dir);
  assert.equal(init.exists, true);
  assert.equal(init.values.after_finish, 'None');
  assert.equal(init.values['instance_names.拟造花萼（金）'], '回忆之蕾');
  assert.ok(init.tasks.length >= 10);

  const updated = m7aSettings.patchSettings(dir, {
    after_finish: 'Exit',
    'instance_names.拟造花萼（金）': '藏珍之蕾',
    power_plan: [['侵蚀隧洞', '睿治之径', 4]],
    forgottenhall_enable: true,
    forgottenhall_level: [9, 12],
    unknown_key: 123,
  });
  assert.equal(updated.values.after_finish, 'Exit');
  assert.equal(updated.values['instance_names.拟造花萼（金）'], '藏珍之蕾');
  assert.deepEqual(updated.values.power_plan, [['侵蚀隧洞', '睿治之径', 4]]);
  assert.deepEqual(updated.values.forgottenhall_level, [9, 12]);
  assert.equal(updated.tasks.find((t) => t.id === 'forgottenhall').enabled, true);
  assert.equal(fs.readFileSync(`${file}.modhub-bak`, 'utf8'), orig, '首次修改前備份原檔');
  assert.match(fs.readFileSync(file, 'utf8'), /custom_keep: hello/, '保留原本的其他欄位');
  assert.doesNotMatch(fs.readFileSync(file, 'utf8'), /unknown_key/, '不寫入白名單外欄位');

  assert.equal(m7a.ensureGamePath(dir, 'C:\\Games\\Star Rail\\StarRail.exe'), true);
  assert.equal(m7aSettings.readAll(dir).gamePath, 'C:\\Games\\Star Rail\\StarRail.exe');
  assert.equal(m7a.ensureGamePath(dir, 'D:\\Other\\StarRail.exe'), false, '已有路徑不覆蓋');
});

test('三月七小助手：挑 GitHub 最新版壓縮檔（優先 Full 完整包）', () => {
  const rel = {
    tag_name: 'v2026.11.1',
    html_url: 'https://github.com/moesnow/March7thAssistant/releases/tag/v2026.11.1',
    assets: [
      { name: 'March7thAssistant_Lite.zip', browser_download_url: 'https://example.com/lite.zip', size: 100 },
      { name: 'March7thAssistant_Full.7z', browser_download_url: 'https://example.com/full.7z', size: 200, digest: `sha256:${'a'.repeat(64)}` },
    ],
  };
  const picked = m7a.pickPackage(rel);
  assert.equal(picked.version, '2026.11.1');
  assert.equal(picked.name, 'March7thAssistant_Full.7z');
  assert.equal(picked.sha256, 'a'.repeat(64));
});

test('寫回 config.yaml 只換有改的欄位：註解、日期、換行都保留', () => {
  const fs = require('node:fs');
  const path = require('node:path');
  const dir = fs.mkdtempSync(path.join(require('node:os').tmpdir(), 'm7a-yaml-'));
  const file = path.join(dir, 'config.yaml');
  const text = ['# 說明', 'check: true # 行尾說明', 'day: 2026-12-01', "text: '2026-12-01'", '', '# 計畫', 'plan:', '- - 金', '  - 1', 'last: 5', ''].join('\r\n');
  fs.writeFileSync(file, text);
  const { doc } = m7a.readYamlDoc(dir);
  doc.check = false;
  doc.plan = [['金', 12], ['紅', 3]];
  doc.extra = 'x';
  m7a.writeYamlDoc(file, doc);
  assert.strictEqual(fs.readFileSync(file, 'utf8'), ['# 說明', 'check: false # 行尾說明', 'day: 2026-12-01', "text: '2026-12-01'", '', '# 計畫', 'plan:', '  - - 金', '    - 12', '  - - 紅', '    - 3', 'last: 5', 'extra: x', ''].join('\r\n'));
  fs.writeFileSync(file, "a: 'y #1' # 註\nb: 'z #2'\n"); // 引號裡的「 #」不是註解
  const d2 = m7a.readYamlDoc(dir).doc;
  Object.assign(d2, { a: 1, b: 2 });
  m7a.writeYamlDoc(file, d2);
  assert.strictEqual(fs.readFileSync(file, 'utf8'), 'a: 1 # 註\nb: 2\n');
  delete doc.last; // 少了欄位：整份重寫，內容仍要對
  m7a.writeYamlDoc(file, doc);
  const again = m7a.readYamlDoc(dir).doc;
  assert.ok(!('last' in again) && again.plan[0][1] === 12 && again.day.raw === '2026-12-01' && again.text === '2026-12-01');
});

test('只改其中一個副本：那一段的其他註解都留著；整段換掉時標題行的註解也留著', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'modhub-m7a-'));
  fs.mkdirSync(path.join(dir, 'userdata'), { recursive: true });
  const file = path.join(dir, 'userdata', 'config.yaml');
  fs.writeFileSync(file, 'instance_names: # 每種副本\n  # 金花萼\n  拟造花萼（金）: 回忆之蕾 # 預設\n  凝滞虚影: 空海之形\npower_plan: [] # 體力\nz: 1\n');
  const r = m7a.readYamlDoc(dir);
  r.doc.instance_names['拟造花萼（金）'] = '以太之蕾';
  r.doc.power_plan = [['凝滞虚影', '空海之形', 2]];
  m7a.writeYamlDoc(r.file, r.doc);
  const text = fs.readFileSync(file, 'utf8');
  assert.match(text, /^instance_names: # 每種副本\n {2}# 金花萼\n {2}拟造花萼（金）: 以太之蕾 # 預設\n {2}凝滞虚影: 空海之形\npower_plan: # 體力\n/);
  assert.deepEqual(m7a.readYamlDoc(dir).doc, r.doc);
});

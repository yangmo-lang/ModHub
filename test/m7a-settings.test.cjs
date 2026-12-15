const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const yaml = require('js-yaml');
const ms = require('../electron/m7a-settings.cjs');

function install(doc, catalog) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'm7a-'));
  fs.mkdirSync(path.join(root, 'userdata'), { recursive: true });
  if (doc) fs.writeFileSync(path.join(root, 'userdata', 'config.yaml'), yaml.dump(doc), 'utf8');
  if (catalog) {
    fs.mkdirSync(path.join(root, 'assets', 'config'), { recursive: true });
    fs.writeFileSync(path.join(root, 'assets', 'config', 'instance_names.json'), JSON.stringify(catalog), 'utf8');
  }
  return root;
}
const readDoc = (root) => yaml.load(fs.readFileSync(path.join(root, 'userdata', 'config.yaml'), 'utf8'));

test('任務定義：欄位 key 不重複、select 都有選項', () => {
  const keys = [];
  for (const t of ms.TASK_DEFS) {
    keys.push(t.enableKey);
    for (const f of t.fields) {
      keys.push(f.key);
      if (f.type === 'select') assert.ok(f.options?.length, `${f.key} 沒有選項`);
    }
  }
  assert.strictEqual(new Set(keys).size, keys.length);
});

test('loadInstanceCatalog：轉繁體並附掉落、沒有檔案給空清單', () => {
  const root = install(null, { 凝滞虚影: { 空海之形: '风' , 无: '' } });
  const cat = ms.loadInstanceCatalog(root);
  assert.deepStrictEqual(cat['凝滞虚影'][0], { value: '空海之形', label: '空海之形（風）' });
  assert.strictEqual(cat['凝滞虚影'][1].label, '無');
  assert.deepStrictEqual(ms.loadInstanceCatalog('')['侵蚀隧洞'], []);
});

test('readAll：沒有 config.yaml 時回傳 exists=false，有的話讀出任務與巢狀欄位', () => {
  const empty = install(null);
  assert.strictEqual(ms.readAll(empty).exists, false);
  const root = install({ power_enable: true, instance_type: '凝滞虚影', instance_names: { 凝滞虚影: 'A' }, game_path: 'C:\\SR\\StarRail.exe' });
  const r = ms.readAll(root);
  assert.strictEqual(r.tasks.find((t) => t.id === 'power').enabled, true);
  assert.strictEqual(r.values['instance_names.凝滞虚影'], 'A');
  assert.strictEqual(r.gamePath, 'C:\\SR\\StarRail.exe');
});

test('patchSettings：只寫白名單欄位、數值夾在範圍內、無效選項報錯、第一次寫入先備份', () => {
  const root = install({ power_enable: false, other: 1 }, { 凝滞虚影: { A: 'x' } });
  ms.patchSettings(root, {
    power_enable: 1,
    build_target_ornament_weekly_count: 99,
    'instance_names.凝滞虚影': 'A',
    power_plan: [['凝滞虚影', 'A', 0], ['历战余响', 'B', 1], ['bad'], ['侵蚀隧洞', '无', 3]],
    not_allowed: 'x',
  });
  const doc = readDoc(root);
  assert.strictEqual(doc.power_enable, true);
  assert.strictEqual(doc.build_target_ornament_weekly_count, 7);
  assert.strictEqual(doc.instance_names['凝滞虚影'], 'A');
  assert.deepStrictEqual(doc.power_plan, [['凝滞虚影', 'A', 1]]);
  assert.strictEqual(doc.not_allowed, undefined);
  assert.strictEqual(doc.other, 1);
  assert.ok(fs.existsSync(path.join(root, 'userdata', 'config.yaml.modhub-bak')));
  assert.throws(() => ms.patchSettings(root, { instance_type: '不存在' }), /選項無效/);
  assert.throws(() => ms.patchSettings(root, { 'instance_names.凝滞虚影': 'Z' }), /找不到副本/);
  assert.throws(() => ms.patchSettings(install(null), { power_enable: true }), /找不到 config\.yaml/);
});

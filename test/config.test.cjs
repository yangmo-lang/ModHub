const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const config = require('../electron/config.cjs');

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'cfg-'));

test('hasFeature：原神只開放列出的分頁，其他遊戲全開', () => {
  assert.ok(config.hasFeature('GIMI', 'gacha'));
  assert.ok(!config.hasFeature('GIMI', 'daily'));
  assert.ok(config.hasFeature('SRMI', 'daily'));
  assert.ok(config.hasFeature('NOPE', 'anything'));
});

test('GAMES 的 id 不重複，modsDirFor 指向 XXMI 底下', () => {
  const ids = config.GAMES.map((g) => g.id);
  assert.strictEqual(new Set(ids).size, ids.length);
  assert.strictEqual(config.modsDirFor({ xxmiRoot: path.join('X', 'XXMI') }, 'SRMI'), path.join('X', 'XXMI', 'SRMI', 'Mods'));
});

test('loadSettings：沒有檔案用預設值、存檔後讀回、壞檔用 .bak', () => {
  const dir = tmp();
  const s = config.loadSettings(dir);
  assert.strictEqual(s.lastGame, 'SRMI');
  config.saveSettings(dir, { ...s, lastGame: 'ZZMI' });
  config.saveSettings(dir, { ...s, lastGame: 'EFMI' });
  assert.strictEqual(config.loadSettings(dir).lastGame, 'EFMI');
  fs.writeFileSync(path.join(dir, 'settings.json'), '{ broken');
  assert.strictEqual(config.loadSettings(dir).lastGame, 'ZZMI'); // 上一份存檔
  fs.rmSync(dir, { recursive: true, force: true });
});

test('QAQ 角色名單：有裝就讀、沒裝回傳預設分類與空別名', () => {
  const qaq = tmp();
  const game = config.GAMES[0];
  assert.ok(config.loadKnownCategories({ qaqRoot: qaq }, game).has('npc'));
  assert.deepStrictEqual(config.loadQaqAliases({ qaqRoot: qaq }, game), []);
  const f = path.join(qaq, 'resources', 'games', game.qaqId, 'character-config.json');
  fs.mkdirSync(path.dirname(f), { recursive: true });
  fs.writeFileSync(f, JSON.stringify({ defaultCharacters: ['Firefly'], manualMappings: { ly: { displayName: '流螢', canonicalEnName: 'Firefly' }, bad: null } }));
  const cats = config.loadKnownCategories({ qaqRoot: qaq }, game);
  assert.ok(cats.has('firefly') && cats.has('流螢'));
  assert.deepStrictEqual(config.loadQaqAliases({ qaqRoot: qaq }, game), [{ alias: 'ly', displayName: '流螢', en: 'Firefly' }]);
  fs.rmSync(qaq, { recursive: true, force: true });
});

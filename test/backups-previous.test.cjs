const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const backups = require('../electron/backups.cjs');
const scanner = require('../electron/scanner.cjs');

test('退回上一版：換回舊版後，原本的版本變成新的備份，可以再換回來', async (t) => {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'mh-prev-'));
  t.after(() => fs.rmSync(d, { recursive: true, force: true }));
  const mods = path.join(d, 'Mods');
  const root = path.join(d, 'backups');
  const put = (dir, v) => { fs.mkdirSync(dir, { recursive: true }); fs.writeFileSync(path.join(dir, 'mod.ini'), `; ${v}`); fs.writeFileSync(path.join(dir, '.modhub.json'), JSON.stringify({ source: 'gamebanana', modId: '1', version: v })); };
  const cur = path.join(mods, 'Kafka', 'Skin');
  put(cur, '2');
  fs.writeFileSync(path.join(mods, 'Kafka', '_cover.png'), ''); // 有封面才算分類
  const old = path.join(root, 'srmi', `Skin-${Date.now() - 86400000}`);
  put(old, '1');
  fs.writeFileSync(`${old}.json`, JSON.stringify({ gameId: 'SRMI', originalRel: 'Kafka\\Skin' }));
  const previous = () => { const list = scanner.scanMods(mods, {}).mods; return backups.list(root, { withSize: false }).find((b) => b.restorable && backups.currentOf(b, list, mods)?.path === cur); };
  const ini = () => fs.readFileSync(path.join(cur, 'mod.ini'), 'utf8');
  for (const want of ['; 1', '; 2']) {
    const p = previous();
    assert.ok(p);
    await backups.restoreAsync(root, p.id, { modsRoot: mods, current: { path: cur }, scanOpts: {} });
    assert.equal(ini(), want);
  }
});

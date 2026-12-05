const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const shots = require('../electron/screenshots.cjs');

function mk(root, rel, mtime) {
  const p = path.join(root, rel);
  fs.mkdirSync(path.dirname(p), { recursive: true });
  fs.writeFileSync(p, 'x');
  if (mtime) fs.utimesSync(p, mtime / 1000, mtime / 1000);
  return p;
}

test('找遊戲與 Windows 的截圖資料夾，列出最近的圖片', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'modhub-shots-'));
  const game = path.join(root, 'Star Rail Games');
  const home = path.join(root, 'home');
  const a = mk(game, 'StarRail_Data/ScreenShots/a.png', 1000e3);
  const b = mk(home, 'Pictures/Screenshots/b.jpg', 3000e3);
  mk(home, 'Videos/Captures/c.mp4', 4000e3); // 影片不算
  const d = mk(game, 'Extra/screenshot/d.webp', 2000e3); // 往下找到的
  mk(game, 'Mods/screenshot/no.png'); // Mods 底下不找
  const dirs = shots.candidateDirs({ gameId: 'SRMI', gameFolder: game, home });
  assert.ok(dirs.includes(path.join(game, 'StarRail_Data', 'ScreenShots')));
  assert.ok(dirs.includes(path.join(home, 'Pictures', 'Screenshots')));
  assert.ok(!dirs.some((x) => x.includes(`${path.sep}Mods${path.sep}`)));
  assert.equal(new Set(dirs.map((x) => x.toLowerCase())).size, dirs.length, '不重複');
  const files = shots.listRecent(dirs);
  assert.deepEqual(files.map((f) => f.path), [b, d, a]);
  assert.equal(shots.listRecent(dirs, { limit: 1 }).length, 1);
  shots.remember(dirs);
  assert.ok(shots.knownDirs().includes(dirs[0]));
});

test('沒有遊戲資料夾時只看 Windows 的', () => {
  const dirs = shots.candidateDirs({ gameId: 'GIMI', gameFolder: '', home: '' });
  assert.deepEqual(dirs, []);
});

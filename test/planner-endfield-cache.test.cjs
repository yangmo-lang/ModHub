const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const ef = require('../electron/planner/endfield.cjs');

// 終末地遊戲資料的快取：同一個資料夾還有圖示快取 endfield-icons.json，不能被當成遊戲資料或被刪掉
function setup(files) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'modhub-ef-cache-'));
  const dir = path.join(root, 'planner');
  fs.mkdirSync(dir, { recursive: true });
  let t = Date.now() - 100000;
  for (const [name, data] of Object.entries(files)) {
    const f = path.join(dir, name);
    fs.writeFileSync(f, JSON.stringify(data));
    t += 1000;
    fs.utimesSync(f, t / 1000, t / 1000); // 依物件順序由舊到新
  }
  return { root, dir };
}
const offline = async () => { throw new Error('offline'); };
const manifestOf = (id) => async () => ({ latest: id, versions: [{ id, tableCfgPath: 'x', gameVersion: id }] });
const emptyTables = async () => ({});

test('終末地快取：離線時讀最新的遊戲資料檔，不會讀到圖示快取', async () => {
  const { root } = setup({
    'endfield-1.7.2@1-5.json': { version: 'old', characters: [] },
    'endfield-1.7.2@2-6.json': { version: 'new', characters: [] },
    [ef.ICONS_FILE]: { 佩麗卡: 'icon' },
  });
  try {
    const d = await ef.loadEndfield(root, { fetchManifest: offline });
    assert.equal(d.version, 'new');
    assert.ok(Array.isArray(d.characters));
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});

test('終末地快取：離線又只有圖示快取時回報錯誤，不把圖示當資料', async () => {
  const { root } = setup({ [ef.ICONS_FILE]: { 佩麗卡: 'icon' } });
  try {
    await assert.rejects(ef.loadEndfield(root, { fetchManifest: offline }), /akedata/);
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});

test('終末地快取：下載新版後清掉舊版資料，保留圖示快取', async () => {
  const { root, dir } = setup({
    'endfield-1.7.2@1-5.json': { version: 'old' },
    [ef.ICONS_FILE]: { 佩麗卡: 'icon' },
  });
  try {
    const d = await ef.loadEndfield(root, { fetchManifest: manifestOf('1.8.0@3-7'), fetchTableFn: emptyTables });
    assert.equal(d.version, '1.8.0@3-7');
    assert.deepEqual(fs.readdirSync(dir).sort(), ['endfield-1.8.0@3-7.json', ef.ICONS_FILE].sort());
    assert.deepEqual(JSON.parse(fs.readFileSync(path.join(dir, ef.ICONS_FILE), 'utf8')), { 佩麗卡: 'icon' });
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});

test('終末地快取：已有最新版時不重新下載', async () => {
  const { root } = setup({ 'endfield-1.8.0@3-7.json': { version: 'cached' } });
  try {
    let fetched = 0;
    const d = await ef.loadEndfield(root, { fetchManifest: manifestOf('1.8.0@3-7'), fetchTableFn: async () => { fetched++; return {}; } });
    assert.equal(d.version, 'cached');
    assert.equal(fetched, 0);
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});

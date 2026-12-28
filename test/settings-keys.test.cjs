// 介面用 saveSettings 存的每個設定鍵，都要在 main.cjs 的 RENDERER_KEYS 白名單裡：
// 不在名單會被默默丟掉（三月七小助手的設定就曾經因此全部存不進去）
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.join(__dirname, '..');
const files = (dir) => fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory()
  ? (e.name === '__tests__' ? [] : files(path.join(dir, e.name)))
  : /\.jsx?$/.test(e.name) ? [path.join(dir, e.name)] : []));

test('介面會存的設定鍵都在白名單裡', () => {
  const main = fs.readFileSync(path.join(ROOT, 'electron', 'main.cjs'), 'utf8');
  const allowed = new Set([...main.match(/RENDERER_KEYS = new Set\(\[([\s\S]*?)\]\)/)[1].matchAll(/'(\w+)'/g)].map((m) => m[1]));
  const used = new Map();
  // 這幾個檔案裡的 save 是存自己的東西（抽卡規劃和配隊在 localStorage、一條龍細項寫進 OneDragon）
  const OWN_SAVE = new Set(['GachaPlanner.jsx', 'OneDragonSettingsForm.jsx', 'Teams.jsx']);
  for (const f of files(path.join(ROOT, 'src'))) {
    if (OWN_SAVE.has(path.basename(f))) continue;
    for (const m of fs.readFileSync(f, 'utf8').matchAll(/\b(?:save|saveSettings|onSave|onDone)\(\{([^{}]*)\}/g)) {
      for (const part of m[1].split(',')) {
        const key = /^\s*(\w+)\s*(?::|$)/.exec(part)?.[1];
        if (key) used.set(key, path.basename(f));
      }
    }
  }
  for (const k of ['m7aScheduleEnabled', 'odScheduleEnabled', 'meScheduleEnabled', 'chainOrder', 'chainSkip', 'chainScheduleEnabled', 'chainScheduleTime', 'trayOnClose']) assert.ok(used.has(k), `沒有掃到 ${k}，比對的寫法可能要更新`);
  assert.deepEqual([...used].filter(([k]) => !allowed.has(k)), []);
});

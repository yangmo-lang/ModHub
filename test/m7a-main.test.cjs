// m7a-main.cjs 的 IPC 層：沒裝三月七小助手時的狀態與錯誤、定時設定
const test = require('node:test');
const assert = require('node:assert/strict');
const m7aMain = require('../electron/m7a-main.cjs');

function setup(settings = {}) {
  const handlers = {};
  const events = [];
  let s = { ...settings };
  const ctx = {
    getSettings: () => s,
    saveSettings: (p) => { s = { ...s, ...p }; },
    emit: (ch, p) => events.push([ch, p]),
    xxmiRoot: () => '',
    shell: { openPath: async () => '', showItemInFolder: () => {} },
    startElevated: async () => { throw new Error('不該執行'); },
  };
  const api = m7aMain.register({ handle: (ch, fn) => { handlers[ch] = fn; } }, ctx);
  return { api, events, call: (ch, ...a) => handlers[ch]({}, ...a), handlers };
}

test('IPC 頻道都有註冊', (t) => {
  const h = setup({ m7aRoot: '/nope/m7a' });
  t.after(() => h.api.stop());
  for (const ch of ['m7a:status', 'm7a:run', 'm7a:openLauncher', 'm7a:openConfigDir', 'm7a:tasks', 'm7a:setSettings', 'm7a:downloadPackage']) assert.ok(h.handlers[ch], ch);
});

test('設定的資料夾不存在：狀態標示 configuredButMissing，沒有工作排程項目', (t) => {
  const h = setup({ m7aRoot: '/nope/m7a' });
  t.after(() => h.api.stop());
  const st = h.api.status();
  assert.equal(st.found, '');
  assert.equal(st.configuredButMissing, true);
  assert.equal(h.api.taskEntry(), null);
});

test('沒裝時執行：丟出找不到並通知畫面', async (t) => {
  const h = setup({ m7aRoot: '/nope/m7a' });
  t.after(() => h.api.stop());
  await assert.rejects(h.call('m7a:run'), /找不到三月七小助手/);
  assert.deepEqual(h.events.at(-1), ['m7a:error', { message: h.events.at(-1)[1].message, reason: 'manual' }]);
  await assert.rejects(h.call('m7a:tasks'), /找不到/);
  await assert.rejects(h.call('m7a:setSettings', {}), /找不到/);
});

test('下一次定時：補跑設定會影響今天是否還算數', (t) => {
  const h = setup({ m7aRoot: '/nope/m7a', m7aScheduleEnabled: true, m7aScheduleTime: '00:00' });
  t.after(() => h.api.stop());
  const late = new Date().getHours() * 60 + new Date().getMinutes() > 30;
  if (late) assert.equal(h.api.status().nextRun.day, 'tomorrow');
  const h2 = setup({ m7aRoot: '/nope/m7a', m7aScheduleEnabled: true, m7aScheduleTime: '00:00', dailyCatchUp: true });
  t.after(() => h2.api.stop());
  assert.equal(h2.api.status().nextRun.day, 'today');
});

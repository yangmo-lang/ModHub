// 自動每日的測試用：把 tasklist 與 cmd /c start 換成假的，絕不啟動任何程式。
// automation / daily-queue / eff-main 在載入時就取走 execFile、spawn，所以要在 require 它們之前載入這個檔案
const cp = require('node:child_process');
const { EventEmitter } = require('node:events');

// killable：taskkill（不帶 /f）關得掉的程序；killed：收到的 taskkill 參數
const state = { running: [], spawned: [], exitCode: 0, killable: true, killed: [] };

cp.execFile = (cmd, args, opts, cb) => {
  if (cmd === 'taskkill') {
    state.killed.push(args);
    if (state.killable) state.running = state.running.filter((n) => !args.includes(n));
    setImmediate(cb, null, '');
    return;
  }
  if (cmd !== 'tasklist') throw new Error(`測試不可以執行程式：${cmd}`);
  if (state.fail) { setImmediate(cb, new Error('timeout'), ''); return; }
  setImmediate(cb, null, state.running.map((n, i) => `"${n}","${100 + i}","Console","1","1,000 K"`).join('\r\n'));
};
cp.spawn = (cmd, args) => {
  state.spawned.push(args.join(' '));
  const child = new EventEmitter();
  setImmediate(() => child.emit('exit', state.exitCode));
  return child;
};

/** 假的 ipcMain + ctx：設定存在記憶體，事件與通知記下來 */
function fakeApp(settings, extra = {}) {
  let s = { ...settings };
  const handlers = {};
  const events = [];
  const notices = [];
  const dialogs = [];
  const shellCalls = [];
  const elevated = [];
  const ctx = {
    getSettings: () => s,
    saveSettings: (p) => { s = { ...s, ...p }; },
    emit: (ch, p) => events.push([ch, p]),
    notify: (n) => notices.push(n),
    dialog: { answer: 1, showMessageBox: async (w, o) => { dialogs.push(o || w); return { response: ctx.dialog.answer }; } },
    shell: {
      trashItem: async (p) => shellCalls.push(['trash', p]),
      showItemInFolder: (p) => shellCalls.push(['show', p]),
      openPath: async (p) => { shellCalls.push(['open', p]); return ''; },
      openExternal: async (p) => shellCalls.push(['external', p]),
    },
    BrowserWindow: { fromWebContents: () => null },
    startElevated: async (name, exe, args, dir) => { elevated.push({ name, exe, args, dir }); },
    ...extra,
  };
  return {
    ctx, handlers, events, notices, dialogs, shellCalls, elevated,
    ipcMain: { handle: (ch, fn) => { handlers[ch] = fn; } },
    call: async (ch, ...a) => handlers[ch]({ sender: {} }, ...a),
    settings: () => s,
  };
}

/** 讓已經排進來的 promise 與 setImmediate 跑完 */
const flush = async (n = 5) => { for (let i = 0; i < n; i++) await new Promise((r) => { setImmediate(r); }); };

module.exports = { state, fakeApp, flush };

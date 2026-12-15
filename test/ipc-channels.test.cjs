// preload 和主程序的 IPC 頻道要一一對得上：拼錯一個字，介面按下去就只會得到「No handler registered」
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');

const ELECTRON = path.join(__dirname, '..', 'electron');
const preload = fs.readFileSync(path.join(ELECTRON, 'preload.cjs'), 'utf8');

function sourceFiles(dir) {
  const out = [];
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, e.name);
    if (e.isDirectory()) out.push(...sourceFiles(full));
    else if (e.name.endsWith('.cjs') && e.name !== 'preload.cjs') out.push(full);
  }
  return out;
}
const main = sourceFiles(ELECTRON).map((f) => fs.readFileSync(f, 'utf8')).join('\n');
const all = (re, text) => [...text.matchAll(re)].map((m) => m[1]);

const invoked = new Set(all(/ipcRenderer\.invoke\('([^']+)'/g, preload));
const sent = new Set(all(/ipcRenderer\.send\('([^']+)'/g, preload));
const events = new Set(all(/\bon\('([^']+)'\)/g, preload));
const handled = new Set(all(/ipcMain\.(?:handle|handleOnce)\('([^']+)'/g, main));
const listened = new Set(all(/ipcMain\.(?:on|once)\('([^']+)'/g, main));

test('有抓到頻道（避免正規表示式失效時測試空跑）', () => {
  assert.ok(invoked.size > 100, `invoke ${invoked.size}`);
  assert.ok(handled.size > 100, `handle ${handled.size}`);
  assert.ok(events.size > 10, `events ${events.size}`);
});

test('preload 的每個 invoke 主程序都有 ipcMain.handle', () => {
  const missing = [...invoked].filter((c) => !handled.has(c));
  assert.deepStrictEqual(missing, [], `沒有對應 handle：${missing.join(', ')}`);
});

test('主程序的每個 handle 都有被 preload 用到（沒用到的要刪掉或補上 API）', () => {
  const unused = [...handled].filter((c) => !invoked.has(c));
  assert.deepStrictEqual(unused, [], `preload 沒用到：${unused.join(', ')}`);
});

test('preload 的 send 主程序都有 ipcMain.on', () => {
  const missing = [...sent].filter((c) => !listened.has(c));
  assert.deepStrictEqual(missing, []);
});

test('preload 訂閱的事件主程序都有送出', () => {
  // 送出的寫法很多（win.webContents.send、ctx.send、`${prefix}:progress` 樣板），
  // 所以只要求完整頻道名稱，或「前綴字串 + 樣板裡的 :後綴」出現在主程序原始碼裡
  const missing = [...events].filter((c) => {
    if (main.includes(`'${c}'`)) return false;
    const [prefix, suffix] = c.split(':');
    return !(main.includes(`}:${suffix}`) && main.includes(`'${prefix}'`));
  });
  assert.deepStrictEqual(missing, [], `沒有地方送出：${missing.join(', ')}`);
});

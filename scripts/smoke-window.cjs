// 冒煙測試專用：由 smoke.cjs 用 electron -r 在主程序之前載入，不會進安裝檔。
// 測試視窗若開在桌面上，會蓋住使用者正在用的程式；被隨手按下最小化後又會依設定縮到系統匣，
// 隱藏的視窗不再繪製，Playwright 就一直等不到按鈕「穩定」而逾時。
// 所以把會顯示的視窗開在螢幕外：照常顯示與繪製，但不搶焦點、不進工作列，被最小化也會自己還原。
const Module = require('node:module');

const OFFSCREEN = { x: -10000, y: 0 };

function wrapElectron(electron) {
  const BrowserWindow = new Proxy(electron.BrowserWindow, {
    construct(Target, [options = {}]) {
      if (options.show === false) return new Target(options); // 疊加面板等本來就隱藏的視窗照舊
      const win = new Target({ ...options, ...OFFSCREEN, show: false, focusable: false, skipTaskbar: true, minimizable: false });
      win.showInactive();
      // Win+D 之類仍可能把它最小化：等主程序縮到系統匣的處理跑完，再放回來
      win.on('minimize', () => setTimeout(() => {
        if (win.isDestroyed()) return;
        win.restore();
        win.showInactive();
      }, 100));
      return win;
    },
  });
  return new Proxy(electron, { get: (target, key) => (key === 'BrowserWindow' ? BrowserWindow : target[key]) });
}

const load = Module._load;
let wrapped = null;
Module._load = function (request, ...rest) {
  const loaded = load.call(this, request, ...rest);
  if (request !== 'electron') return loaded;
  wrapped ||= wrapElectron(loaded);
  return wrapped;
};

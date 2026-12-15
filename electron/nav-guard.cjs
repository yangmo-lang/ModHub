// 主視窗與疊加視窗的導覽防護：這兩個視窗帶著 preload（整套 window.modhub API），
// 不能被導到別的網址，也不能用 window.open / target=_blank 開出新的 Electron 視窗。
//   - 檔案拖到沒有接住 drop 的地方、或日後介面出現連結時，Chromium 預設會把整個視窗導走
//   - 新視窗預設會繼承 preload
// 外部網址只在白名單內時交給系統瀏覽器開啟，其他一律擋下並記錄
const path = require('node:path');
const { pathToFileURL } = require('node:url');

/** 允許留在 App 裡的網址：打包後的 dist/index.html，或開發模式的 vite */
function appUrlMatcher({ isDev, indexFile, devOrigin = 'http://localhost:5173' }) {
  const indexUrl = indexFile ? pathToFileURL(path.resolve(indexFile)).href : null;
  return (url) => {
    let u;
    try { u = new URL(url); } catch { return false; }
    if (isDev && u.origin === devOrigin) return true;
    if (indexUrl && u.protocol === 'file:') return u.href.split(/[?#]/)[0].toLowerCase() === indexUrl.toLowerCase(); // Windows 路徑不分大小寫
    return false;
  };
}

/**
 * @param wc            BrowserWindow.webContents
 * @param o.isAppUrl    (url) => boolean   App 自己的頁面
 * @param o.allowExternal (url) => boolean 可以交給系統瀏覽器的外部網址
 * @param o.openExternal (url) => void
 * @param o.log         (msg) => void
 */
function guard(wc, { isAppUrl, allowExternal = () => false, openExternal = () => {}, log = () => {} }) {
  const handOff = (url, why) => {
    if (allowExternal(url)) openExternal(url);
    else log(`擋下${why}：${String(url).slice(0, 200)}`);
  };
  wc.on('will-navigate', (ev, url) => {
    if (isAppUrl(url)) return;
    ev.preventDefault();
    handOff(url, '導覽');
  });
  wc.on('will-redirect', (ev, url) => {
    if (isAppUrl(url)) return;
    ev.preventDefault();
    log(`擋下轉址：${String(url).slice(0, 200)}`);
  });
  wc.setWindowOpenHandler(({ url }) => {
    handOff(url, '開新視窗');
    return { action: 'deny' };
  });
}

module.exports = { appUrlMatcher, guard };

// 自動更新
// - 安裝版（NSIS）：electron-updater 從 GitHub Releases 的 latest.yml 檢查，使用者按「下載」後背景下載，
//   下載完按「重新啟動並更新」（或下次關閉程式時）安裝。安裝包的 SHA-512 由 electron-updater 依 latest.yml 校驗。
// - 免安裝版（portable）：electron-updater 不支援，只查 GitHub 最新版並提示到 Releases 頁面下載。
// - 開發模式（npm start / dev）：不檢查。
const fs = require('node:fs');
const path = require('node:path');

// electron 在用到時才載入：newer() 是純函式，測試時不需要 Electron 本體
const electron = () => require('electron');

const REPO = 'yangmo-lang/ModHub';
const RELEASES_PAGE = `https://github.com/${REPO}/releases/latest`;
const RECHECK_EVERY = 4 * 60 * 60 * 1000; // 程式一直開著（或在系統匣）時，每 4 小時重新檢查
const RECHECK_TICK = 30 * 60 * 1000;
const SETTINGS_MAX_AGE = 30 * 60 * 1000; // 打開設定時，上次檢查超過 30 分鐘就重查
const CLEAN_AFTER = 30 * 1000; // 啟動後多久清掉已經裝好的安裝檔

/**
 * 是否該重新檢查：從沒檢查過、或上次檢查超過 maxAge；檢查中 / 下載中 / 已下載時不重查
 * @param state { status, checkedAt }
 */
function shouldRecheck(state, now, maxAge) {
  if (['dev', 'checking', 'downloading', 'downloaded'].includes(state.status)) return false;
  return !state.checkedAt || now - state.checkedAt >= maxAge;
}

/** 上次沒查成（剛從睡眠醒來、還沒有網路）：下一輪就再試，不用等 4 小時 */
const recheckAge = (state) => (state.status === 'error' ? RECHECK_TICK / 2 : RECHECK_EVERY);

/** 版本比較：'0.1.10' > '0.1.9' */
function newer(a, b) {
  const pa = String(a).replace(/^v/, '').split(/[.-]/).map((x) => parseInt(x, 10) || 0);
  const pb = String(b).replace(/^v/, '').split(/[.-]/).map((x) => parseInt(x, 10) || 0);
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    if ((pa[i] || 0) !== (pb[i] || 0)) return (pa[i] || 0) > (pb[i] || 0);
  }
  return false;
}

function mode() {
  const { app } = electron();
  if (!app.isPackaged) return 'dev';
  if (process.env.PORTABLE_EXECUTABLE_DIR) return 'portable';
  return 'installer';
}

/**
 * electron-updater 下載的安裝檔裝好後還留在 <快取>\pending（兩百多 MB）。
 * 裡面的版本都不比目前的新時刪掉；上一層的 installer.exe、current.blockmap 留著（差異下載要用）。
 * 位置的找法和 electron-updater 一樣：%LOCALAPPDATA%\<app-update.yml 的 updaterCacheDirName>
 * @returns 刪掉的大小（bytes）
 */
function cleanPendingUpdate({ localAppData, dirName, version }) {
  // 只認單一層的資料夾名稱，免得刪到別的地方
  if (!localAppData || !path.isAbsolute(localAppData) || !/^[\w.@-]+$/.test(dirName || '') || /^\.+$/.test(dirName)) return 0;
  const root = path.resolve(localAppData);
  const cache = path.join(root, dirName);
  const pending = path.join(cache, 'pending');
  let entries;
  try {
    // 捷徑 / junction 一律不跟：lstat 看到的不是真的資料夾就放棄
    if (!fs.lstatSync(cache).isDirectory() || !fs.lstatSync(pending).isDirectory()) return 0;
    const real = fs.realpathSync(cache);
    if (path.dirname(real).toLowerCase() !== fs.realpathSync(root).toLowerCase() || path.basename(real).toLowerCase() !== dirName.toLowerCase()) return 0;
    entries = fs.readdirSync(pending, { withFileTypes: true }).filter((e) => e.isFile());
  } catch { return 0; }
  const versions = entries.filter((e) => /\.exe$/i.test(e.name)).map((e) => /(\d+\.\d+\.\d+(?:-[\w.]+?)?)\.exe$/i.exec(e.name)?.[1]);
  // 看不出版本、或有比目前新的（下載好還沒裝）就整個不動
  if (!versions.length || versions.some((v) => !v || newer(v, version))) return 0;
  let freed = 0;
  for (const e of entries) {
    if (!/\.(exe|blockmap)$/i.test(e.name) && e.name !== 'update-info.json') continue;
    const file = path.join(pending, e.name);
    try { const { size } = fs.lstatSync(file); fs.unlinkSync(file); freed += size; } catch { /* 還被占用，下次再刪 */ }
  }
  return freed;
}

/** app-update.yml（electron-builder 打包時產生）裡的快取資料夾名稱 */
function updaterCacheDirName(resourcesPath) {
  try { return /^updaterCacheDirName:\s*['"]?([^'"\r\n]+?)['"]?\s*$/m.exec(fs.readFileSync(path.join(resourcesPath, 'app-update.yml'), 'utf8'))?.[1] || ''; } catch { return ''; }
}

/** 更新套件的錯誤是英文技術訊息：常見的兩種換成看得懂的話 */
function errText(e) {
  const msg = String(e?.message || e).split('\n')[0];
  if (e?.code === 'ERR_CHECKSUM_MISMATCH' || /checksum mismatch/i.test(msg)) return '下載的更新檔不完整，請重新下載';
  if (/net::ERR_|ENOTFOUND|EAI_AGAIN|ECONNRE|ETIMEDOUT/.test(msg)) return `連不上 GitHub，請檢查網路後再試（${msg.slice(0, 80)}）`;
  // 網站忙線或限流：electron-updater 給的是「503 Service Unavailable」這類文字
  const status = Number(e?.statusCode || /^HTTP_ERROR_(\d{3})$/.exec(e?.code || '')?.[1] || /^(?:HttpError: )?(429|5\d\d)\b/.exec(msg)?.[1]) || 0;
  if (status === 429 || status >= 500) return `GitHub 暫時沒有回應，請稍後再試（${status}）`;
  return msg;
}

function register(ipcMain, { emit, beforeInstall }) {
  const { app, shell } = electron();
  let state = { mode: mode(), version: app.getVersion(), status: 'idle' };
  const set = (patch) => { state = { ...state, ...patch }; emit('update:status', state); return state; };
  const done = (patch) => set({ ...patch, checkedAt: Date.now() }); // 一次檢查結束（有結果或失敗）

  // 已經查到有新版，之後只是一次沒連上：保留「有新版本」，不要讓提示消失
  let known = null;
  let checking = false; // 正在檢查：這時候的錯誤才是「沒查成」，安裝不起來的要照實講
  const found = (patch) => { known = patch; return done(patch); };
  const failed = (error, downloadFailed = false) => done(known && !downloadFailed && checking ? { ...known, error: null } : { status: 'error', error, downloadFailed });

  let updater = null;
  function ensureUpdater() {
    if (updater || state.mode !== 'installer') return updater;
    ({ autoUpdater: updater } = require('electron-updater'));
    updater.autoDownload = false;          // 使用者同意才下載
    updater.autoInstallOnAppQuit = true;   // 已下載的更新在關閉程式時安裝
    updater.disableWebInstaller = true;    // 只發完整安裝檔；不設的話每次檢查都會記一筆警告
    updater.on('checking-for-update', () => set({ status: 'checking', error: null, downloadFailed: false }));
    updater.on('update-available', (info) => found({ status: 'available', latest: info.version, notes: info.releaseNotes || null }));
    updater.on('update-not-available', (info) => { known = null; done({ status: 'latest', latest: info.version }); });
    updater.on('download-progress', (p) => set({ status: 'downloading', percent: Math.round(p.percent || 0) }));
    updater.on('update-downloaded', (info) => set({ status: 'downloaded', latest: info.version, percent: 100 }));
    updater.on('error', (e) => failed(errText(e), state.status === 'downloading' || Boolean(state.downloadFailed)));
    return updater;
  }

  async function check() {
    if (state.mode === 'dev') return set({ status: 'dev' });
    if (state.mode === 'installer') {
      if (['downloading', 'downloaded'].includes(state.status)) return state;
      checking = true;
      try { await ensureUpdater().checkForUpdates(); } catch (e) { failed(errText(e)); } finally { checking = false; }
      return state;
    }
    // portable：只查最新版號
    set({ status: 'checking', error: null });
    try {
      const j = await require('./net.cjs').getText(`https://api.github.com/repos/${REPO}/releases/latest`, { headers: { Accept: 'application/vnd.github+json', 'User-Agent': 'ModHub' }, as: 'json', timeoutMs: 15000 });
      const latest = String(j.tag_name || '').replace(/^v/, '');
      if (newer(latest, state.version)) return found({ status: 'available', latest });
      known = null;
      return done({ status: 'latest', latest });
    } catch (e) {
      checking = true;
      try { return failed(e.message); } finally { checking = false; }
    }
  }

  ipcMain.handle('update:state', () => state);
  ipcMain.handle('update:check', () => check());
  // 打開設定時呼叫：結果太舊才重查，否則直接回傳目前狀態
  ipcMain.handle('update:checkIfStale', () => (shouldRecheck(state, Date.now(), SETTINGS_MAX_AGE) ? check() : state));
  ipcMain.handle('update:download', async () => {
    if (state.mode !== 'installer') { shell.openExternal(RELEASES_PAGE); return state; }
    if (state.status !== 'available') return state;
    set({ status: 'downloading', percent: 0, downloadFailed: false });
    try { await ensureUpdater().downloadUpdate(); } catch (e) { set({ status: 'error', error: errText(e), downloadFailed: true }); }
    return state;
  });
  ipcMain.handle('update:install', () => {
    if (state.mode === 'installer' && state.status === 'downloaded') {
      if (beforeInstall && !beforeInstall()) return false; // 依序執行還沒跑完時先問
      // isSilent=true：不顯示安裝精靈；isForceRunAfter=true：裝完自動重開
      setImmediate(() => ensureUpdater().quitAndInstall(true, true));
      return true;
    }
    return false;
  });
  ipcMain.handle('update:openReleases', () => shell.openExternal(RELEASES_PAGE));

  // 啟動後稍等再檢查，不拖慢開啟速度
  if (state.mode !== 'dev') {
    setTimeout(() => { check(); }, 5000);
    if (state.mode === 'installer') {
      setTimeout(() => {
        if (['downloading', 'downloaded'].includes(state.status)) return;
        cleanPendingUpdate({ localAppData: process.env.LOCALAPPDATA, dirName: updaterCacheDirName(process.resourcesPath), version: state.version });
      }, CLEAN_AFTER);
    }
    // 一直開著（或縮在系統匣）也會發現新版本
    setInterval(() => { if (shouldRecheck(state, Date.now(), recheckAge(state))) check(); }, RECHECK_TICK);
  }
}

module.exports = { register, newer, shouldRecheck, recheckAge, cleanPendingUpdate, updaterCacheDirName, RELEASES_PAGE, RECHECK_EVERY, SETTINGS_MAX_AGE };

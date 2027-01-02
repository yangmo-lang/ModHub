const { app, BrowserWindow, ipcMain, dialog, shell, protocol, net, globalShortcut, screen, Tray, Menu, session, nativeImage } = require('electron');

// 冒煙測試（scripts/smoke.cjs）用另一個資料夾當 userData，不碰使用者真正的設定；要在單一實例鎖之前設定
if (app.isPackaged) delete process.env.MODHUB_USER_DATA;
if (process.env.MODHUB_USER_DATA) app.setPath('userData', process.env.MODHUB_USER_DATA); // 測試用的資料夾：各工具也不自動找（auto-detect.cjs），不會碰到真的
// 只允許一個 ModHub；第二次啟動（例如點 nxm:// 連結）在載入其餘模組前立即退出，省下數百毫秒
const gotLock = app.requestSingleInstanceLock();
if (!gotLock) {
  app.quit();
} else {
  main();
}

function main() {

const path = require('node:path');
const fs = require('node:fs');
const { pathToFileURL } = require('node:url');
const screenshots = require('./screenshots.cjs');
const config = require('./config.cjs');
const store = require('./json-store.cjs');
const chars = require('./characters.cjs');
const skland = require('./skland.cjs');

const charCache = new Map(); // gameId → { data, index }
function getChars(gameId) {
  if (!charCache.has(gameId)) {
    let data = chars.loadCache(app.getPath('userData'), gameId);
    if (data && !data.roleLabel) data = null; // 舊版快取沒有屬性資料 → 需重新同步
    const extra = settings ? config.loadQaqAliases(settings, gameById(gameId)) : [];
    // 沒有英文名的角色（終末地）用 QAQ 別名補上，優先用有空格的寫法（例如 "last rite"）
    if (data) {
      for (const c of data.characters) {
        if (c.en) continue;
        const cands = extra.filter((e) => chars.normalizeName(e.displayName) === chars.normalizeName(c.name) || e.displayName === c.zh);
        const spaced = cands.map((e) => e.alias).filter((a) => /^[a-z0-9 ]+$/i.test(a) && a.includes(' ')).sort((a, b) => b.length - a.length)[0];
        const en = spaced || cands.map((e) => e.en).find(Boolean) || '';
        if (en) c.en = en.replace(/\b\w/g, (m) => m.toUpperCase());
      }
    }
    charCache.set(gameId, data ? { data, index: chars.buildIndex(data.characters, extra) } : null);
  }
  return charCache.get(gameId);
}

const online = require('./online.cjs');
const codex = require('./codex.cjs');
const modsMain = require('./mods-main.cjs');
const thumbs = require('./thumbs.cjs');
const planner = require('./planner/index.cjs');
const gacha = require('./gacha/index.cjs');
const recordsMain = require('./records-main.cjs');
const charArt = require('./char-art.cjs');
const showcaseMain = require('./showcase-main.cjs');
const hoyoDailyMain = require('./hoyo-daily-main.cjs');
const updater = require('./updater.cjs');
const blueprint = require('./blueprint.cjs');
const bpConvert = require('./bp-convert.cjs');
const launcher = require('./launcher.cjs');
const overlayMod = require('./overlay.cjs');
const trayMod = require('./tray.cjs');
const maps = require('./maps.cjs');
const videoMod = require('./video-window.cjs');
const navGuard = require('./nav-guard.cjs');
const eff = require('./eff.cjs');
const epic = require('./epic.cjs');
const effMain = require('./eff-main.cjs');
const onedragonMain = require('./onedragon-main.cjs');
const maaendMain = require('./maaend-main.cjs');
const m7aMain = require('./m7a-main.cjs');
const farmMain = require('./farm-main.cjs');
const dailyChainMod = require('./daily-chain.cjs');
const elevated = require('./elevated.cjs');
const elevatedMain = require('./elevated-main.cjs');
const background = require('./background.cjs');
const releaseMod = require('./window-release.cjs');
const { createNotices, someoneWatching } = require('./notices.cjs');
const windowState = require('./window-state.cjs');
const { trimCaches } = require('./cache-trim.cjs');
const { restrictAllSessions } = require('./permissions.cjs');
const i18n = require('./i18n/main.cjs');

const isDev = process.argv.includes('--dev');
const logger = require('./logger.cjs');
const startup = require('./startup.cjs');
const crashGuard = require('./crash-guard.cjs');
// 錯誤紀錄：要在任何 ipcMain.handle 之前包好，IPC 丟出的錯誤才會記到
logger.captureProcess();
logger.captureConsole();
logger.wrapIpc(ipcMain);
// 用內建顯示卡畫：不然縮在系統匣時也一直佔著獨立顯示卡的記憶體，那是遊戲要用的
app.commandLine.appendSwitch('force_low_power_gpu');
const INDEX_FILE = path.join(__dirname, '..', 'dist', 'index.html');
const isAppUrl = navGuard.appUrlMatcher({ isDev, indexFile: INDEX_FILE });
restrictAllSessions(app, { isAppUrl });
i18n.install({ dialog, Menu });
let settings;

// 第二次啟動（例如點 nxm:// 連結）把參數交給既有視窗
let handleNxm = null;
let mainWin = null;
let overlay = null;
let video = null; // 攻略影片視窗
const pendingNxm = [];
const nxmFromArgv = (argv) => argv.filter((a) => /^nxm:\/\//i.test(a));
pendingNxm.push(...nxmFromArgv(process.argv));
app.on('second-instance', (_e, argv) => {
  // ModHub.exe --toggle-overlay：叫出 / 收起疊加介面（可綁到搖桿或其他快捷鍵工具）
  if (argv.includes('--toggle-overlay')) { overlay?.toggle(); return; }
  showMain();
  for (const l of nxmFromArgv(argv)) (handleNxm ? handleNxm(l) : pendingNxm.push(l));
});

protocol.registerSchemesAsPrivileged([
  { scheme: 'modimg', privileges: { standard: true, secure: true, supportFetchAPI: true } },
]);

function gameById(id) {
  const g = config.GAMES.find((x) => x.id === id);
  if (!g) throw new Error(`未知遊戲：${id}`);
  return g;
}

// XXMI Launcher 內建的遊戲 logo 圖塊（只讀這個資料夾）
const tilesDir = () => path.join(settings.xxmiRoot, 'Themes', 'Default', 'MainWindow', 'LauncherFrame');
function gameLogo(gameId) {
  const f = path.join(tilesDir(), `game-tile-${gameId.toLowerCase()}.png`);
  return fs.existsSync(f) ? f : null;
}

// 終末地的 EFF：MOD 在遊戲資料夾的 plugin/mods（停用的在 plugin/mods_disabled）
const effGameDir = () => eff.resolveGameDir(settings);
function effRoots() {
  const dir = effGameDir();
  if (!dir) return [];
  const p = eff.effPaths(dir);
  return [p.mods, p.disabled];
}

function staticModsRoots() {
  return [
    ...config.GAMES.map((g) => config.modsDirFor(settings, g.id)),
    path.join(app.getPath('userData'), 'characters'),
    background.bgDir(app.getPath('userData')),
    charArt.artDir(app.getPath('userData')),
    tilesDir(),
    ...screenshots.knownDirs(),
  ];
}

function isInsideAnyRoot(p) {
  const { isInside } = require('./installer.cjs');
  const inside = (root) => Boolean(root) && isInside(root, p);
  // 零例外純布林路徑檢查：先檢查靜態根目錄，沒命中才查 effRoots()
  return staticModsRoots().some(inside) || effRoots().some(inside);
}

// 主視窗與疊加介面共用同一份前端，疊加介面用 #overlay
const guardedWindows = new WeakSet();
function loadRenderer(win, hash) {
  if (!guardedWindows.has(win)) {
    guardedWindows.add(win);
    navGuard.guard(win.webContents, {
      isAppUrl,
      allowExternal: (url) => online.ALLOWED_EXTERNAL.test(String(url)),
      openExternal: (url) => shell.openExternal(url).catch(() => {}),
      log: (msg) => logger.write('WARN', msg),
    });
  }
  if (isDev) win.loadURL(`http://localhost:5173/${hash ? `#${hash}` : ''}`);
  else win.loadFile(INDEX_FILE, hash ? { hash } : undefined);
}

/** 畫面崩潰自動重新載入、沒有回應時詢問（每個視窗只掛一次） */
const guarded = new WeakSet();
function guardWindow(win, name, hash) {
  if (guarded.has(win)) return;
  guarded.add(win);
  crashGuard.attach(win, {
    name,
    reload: () => loadRenderer(win, hash),
    log: (level, msg, detail) => logger.write(level, msg, detail),
    ask: async (opts) => (await dialog.showMessageBox(win, { type: 'warning', defaultId: 0, cancelId: 1, noLink: true, ...opts })).response,
  });
}

/** 事件廣播給所有視窗 */
function emitAll(channel, payload) {
  const data = notices.mark(channel, payload);
  for (const w of BrowserWindow.getAllWindows()) if (!w.isDestroyed()) w.webContents.send(channel, data);
}

// ---------- 主視窗：需要時建立，在系統匣放久了釋放（electron/window-release.cjs） ----------
let appReady = false; // whenReady 裡的設定與 IPC 都好了，才能建立視窗
let windowless = false; // 刻意只留系統匣（開機自動啟動、已釋放），這時沒有視窗不代表要結束
let restoreView = false; // 釋放過：重新建立時回到原本的遊戲與分頁
const releasedWins = new WeakSet();
const loadedWins = new WeakSet();
let focusedAt = 0; // 主視窗最近一次得到焦點的時間

/** 圖片快取太大就清掉（啟動後一會兒、釋放主視窗時各看一次，並同步修剪縮圖快取） */
const sessionBusy = (ses) => require('electron').webContents.getAllWebContents().some((wc) => wc.session === ses); // 那個分區還有視窗開著
const trimCache = () => {
  const userDataDir = app.getPath('userData');
  thumbs.pruneAsync(path.join(userDataDir, 'thumbs')).catch(() => {});
  return trimCaches({ session, userDataDir, isOnline: () => net.isOnline(), isBusy: sessionBusy })
    .then((n) => { if (n) logger.write('INFO', `圖片快取超過上限，已清理 ${Math.round(n / 1048576)} MB`); });
};

let trimMainMemory = () => {};
const releaser = releaseMod.createReleaser({
  // 只有打包前的測試可以縮短等待時間
  delayMs: (!app.isPackaged && Number(process.env.MODHUB_RELEASE_MS)) || releaseMod.DEFAULT_DELAY_MS,
  canRelease: (win) => {
    if (!tray || quitting) return false;
    if (!win.isEnabled()) return false; // 開著原生對話框
    // 其他看得到的視窗（登入、離愁軒、叫出中的遊戲內面板）或主視窗的子視窗還在；攻略影片小視窗不算，邊玩邊看時正需要省記憶體
    return BrowserWindow.getAllWindows().every((w) => w === win || w === video?.window || w.isDestroyed() || (w.getParentWindow() !== win && !w.isVisible()));
  },
  release: async (win) => {
    // 設定、標籤備註等對話框開到一半：釋放會把打的字丟掉，先留著。安裝確認不算，重建時會再跳一次
    const editing = await win.webContents.executeJavaScript("Boolean(document.querySelector('.modal:not(.install), .card-title-input') || window.__modhubBusy)").catch(() => false);
    if (win.isDestroyed() || win.isVisible() || quitting) return;
    if (editing) { releaser.schedule(win); return; }
    logger.write('INFO', '主視窗在系統匣閒置，釋放畫面以節省記憶體');
    trimCache();
    try { trimMainMemory(); } catch {}
    windowless = true;
    restoreView = true;
    releasedWins.add(win);
    mainWin = null;
    win.destroy();
    // 看過很多圖之後，顯示卡程序留著幾百 MB 的快取不會自己放；影片還在播就先不動它
    if (!video?.window?.isVisible()) await freeGpuCache();
  },
});

/** 請 Chromium 放掉快取（要在視窗關掉之後才有用）。除錯協定的實驗性指令：不支援就算了 */
async function freeGpuCache() {
  const w = new BrowserWindow({ show: false, width: 100, height: 100 });
  try {
    await w.loadURL('about:blank');
    w.webContents.debugger.attach('1.3');
    await w.webContents.debugger.sendCommand('Memory.simulatePressureNotification', { level: 'critical' });
  } catch (e) { logger.write('WARN', '釋放顯示卡快取失敗', e); } finally { if (!w.isDestroyed()) w.destroy(); }
}

/** 換面板的快捷鍵：影片視窗的先放掉再重新註冊，兩邊才不會互相佔住、或留著已經不成立的錯誤 */
function setPanelHotkey(key) {
  video?.suspend(true);
  try { return overlay.setHotkey(key); } finally { video?.suspend(false); }
}

/** 叫出主視窗；沒有就建立 */
function showMain() {
  if (!appReady || quitting) return null;
  if (!mainWin || mainWin.isDestroyed()) createWindow();
  if (mainWin.isMinimized()) mainWin.restore();
  mainWin.show();
  mainWin.focus();
  return mainWin;
}

/** 叫出主視窗並送事件；剛建立的視窗要等頁面載入完，不然收不到 */
function focusMain(channel, payload) {
  const win = showMain();
  if (!win) return;
  const send = () => { if (!win.isDestroyed()) win.webContents.send(channel, payload); };
  if (loadedWins.has(win)) send();
  // 載入完後介面還要掛上事件監聽，稍等一下
  else win.webContents.once('did-finish-load', () => setTimeout(send, 500));
}

function createWindow() {
  const restore = restoreView;
  if (restore) logger.write('INFO', '重新建立主視窗');
  windowless = false;
  restoreView = false;
  // 大小、位置、最大化照上次（放在系統匣被釋放後重建也一樣）
  const stateFile = path.join(app.getPath('userData'), 'window-state.json');
  const { maximized, ...bounds } = windowState.load(stateFile, screen.getAllDisplays().map((d) => d.workArea));
  const win = new BrowserWindow({
    ...bounds,
    minWidth: 960,
    minHeight: 600,
    backgroundColor: '#14161c',
    title: 'ModHub',
    icon: APP_ICON,
    autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      webviewTag: true, // 內嵌互動地圖（maps.cjs 限制只能載入地圖網域）
    },
  });
  if (maximized) win.maximize();
  windowState.track(win, stateFile, { maximized });
  const hash = restore ? 'restore' : undefined;
  win.webContents.once('did-finish-load', () => loadedWins.add(win));
  win.on('focus', () => { focusedAt = Date.now(); });
  loadRenderer(win, hash);
  guardWindow(win, '主視窗', hash);
  mainWin = win;
  tray?.attach(win, () => quitting);
  releaser.attach(win);
  // 疊加視窗是隱藏的常駐視窗，主視窗關閉時一起關掉，程式才會結束
  win.on('closed', () => {
    if (releasedWins.has(win)) return; // 刻意釋放：系統匣與遊戲內面板照常
    mainWin = null; overlay?.destroy(); video?.destroy(); tray?.destroy(); tray = null;
  });
}

const APP_ICON = path.join(__dirname, 'assets', 'icon.png');
let tray = null;
let quitGuard = () => true; // 結束或安裝更新前確認（依序執行還沒跑完時）
let quitOkAt = 0;
/** 問過一次同意了，接下來一連串的關閉事件就不再問（安裝更新時第二次才按取消，安裝程式已經在跑了） */
function confirmQuit() {
  if (Date.now() - quitOkAt < 30000) return true;
  if (!quitGuard()) return false;
  quitOkAt = Date.now();
  return true;
}
let quitting = false; // 真的要結束時（系統匣「結束」、更新安裝）主視窗才會關閉，否則縮到系統匣

// 主視窗看不到時的通知（系統匣氣球 + 下次打開時補看）；tray 比較晚建立，用到才讀
const mainShown = () => Boolean(mainWin && !mainWin.isDestroyed() && mainWin.isVisible() && !mainWin.isMinimized());
const notices = createNotices({
  isVisible: mainShown,
  // 視窗開著但被遊戲蓋住、或人不在電腦前，畫面上的提示十幾秒就消失，等於沒講：焦點在 ModHub 而且有人在用才算看得到
  isSeen: () => {
    if (!mainShown() || !mainWin.isFocused() || !loadedWins.has(mainWin)) return false;
    const { systemState, PLAYING_IDLE_S } = require('./daily-queue.cjs');
    return someoneWatching(systemState(), { focusedAt, idleLimit: PLAYING_IDLE_S });
  },
  poke: () => { if (mainShown()) mainWin.webContents.send('daily:changed'); },
  balloon: (title, body, level) => tray?.balloon(title, body, level === 'error' ? 'error' : level === 'warn' || level === 'warning' ? 'warning' : 'info'),
});
const notify = (n) => notices.notify(n);
/** 看得到主視窗就跳提示，看不到就走系統匣通知（打開後補看） */
function warnUser(title, body) {
  if (notices.isSeen()) emitAll('app:warn', { message: `${title}：${body}` });
  else notify({ title, body, level: 'error' });
}

/**
 * 背景工作（定時、簽到、監看）用的存設定：存不進去不能中斷正在做的事，記憶體裡已經是新的；只提醒一次
 */
let saveFailedAt = 0;
function saveQuiet(patch) {
  settings = { ...settings, ...patch };
  try { config.saveSettings(app.getPath('userData'), settings); } catch (e) {
    logger.write('WARN', '存設定失敗', e);
    if (Date.now() - saveFailedAt > 10 * 60000) warnUser('設定沒有存到', e.message);
    saveFailedAt = Date.now();
  }
}

/** 各遊戲角色、武器的英文名：英文介面用來顯示 */
function gameNames() {
  const out = [];
  const add = (x) => { if (x?.en) for (const n of [x.nameTw, x.name, x.zh]) if (n && n !== x.en) out.push([n, x.en]); };
  for (const g of config.GAMES) {
    try { getChars(g.id)?.data.characters.forEach(add); } catch { /* 還沒同步過 */ }
    try { for (const s of require('./overview.cjs').readCodexCache(app.getPath('userData'), g.id)?.sections || []) s.items.forEach(add); } catch { /* 還沒有圖鑑 */ }
  }
  return out;
}
function applyLang() {
  const lang = i18n.resolve(settings?.language, app.getLocale());
  i18n.setLang(lang, lang === 'en' ? gameNames() : []);
}
/** 換語言：介面的文字在載入時決定，主視窗、遊戲內面板、攻略影片視窗各重新載入一次。main=false：主視窗會自己重新載入（匯入設定，要先讓人看完結果） */
function changeLang({ main = true } = {}) {
  const was = i18n.lang();
  applyLang();
  if (i18n.lang() === was) return;
  tray?.refreshMenu();
  setTimeout(() => { for (const w of [main && mainWin, overlay?.window, video?.window]) if (w && !w.isDestroyed()) w.webContents.reload(); }, 100);
}

app.whenReady().then(() => {
  if (!gotLock) return;
  // 檔案損毀：另存保留、能用備份就還原，並講出來，不然只會看到東西突然不見
  store.setOnCorrupt(({ file, kept, restored }) => {
    const name = path.basename(file);
    warnUser(`存檔損毀：${name}`, restored ? '已經用上一份備份還原，最後一次的修改可能不見了' : `沒有備份可以還原。損毀的檔案保留在 ${kept ? path.basename(kept) : '原處'}（設定 → 錯誤紀錄可以開啟資料夾）`);
  });
  for (;;) {
    try { settings = config.loadSettings(app.getPath('userData')); break; } catch (e) {
      // 不能用預設值開：之後一存檔就把原本的設定整份蓋掉
      const r = dialog.showMessageBoxSync({ type: 'warning', title: 'ModHub', message: '暫時讀不到設定檔', detail: `${e.message}\n\n為了不蓋掉原本的設定，先不開啟 ModHub。`, buttons: ['重試', '結束'], defaultId: 0, cancelId: 1, noLink: true });
      if (r === 1) { app.exit(0); return; }
    }
  }
  applyLang();
  // 介面載入時同步問一次，第一個畫面就是對的語言
  ipcMain.on('i18n:lang', (e) => { e.returnValue = i18n.lang(); });
  ipcMain.handle('i18n:names', () => gameNames());
  logger.init(path.join(app.getPath('userData'), 'logs'));
  logger.write('INFO', `ModHub ${app.getVersion()} 啟動`);
  app.on('render-process-gone', (_e, wc, d) => {
    logger.write('ERROR', 'render-process-gone', d);
    // 正在錄快捷鍵時當掉：把暫停的快捷鍵恢復
    if (wc === mainWin?.webContents) { overlay?.suspend(false); video?.suspend(false); }
  });
  app.on('child-process-gone', (_e, d) => logger.write('ERROR', 'child-process-gone', d));
  ipcMain.on('log:renderer', (_e, level, msg) => logger.write(level === 'warn' ? 'WARN' : 'ERROR', '[介面]', String(msg).slice(0, 4000)));
  const diagText = () => {
    const games = config.GAMES.map((g) => ({ id: g.id, modsDir: config.modsDirFor(settings, g.id), available: fs.existsSync(config.modsDirFor(settings, g.id)) }));
    return logger.diagnostics({ version: app.getVersion(), electron: process.versions.electron, settings, games });
  };
  ipcMain.handle('diag:export', async () => {
    const r = await dialog.showSaveDialog(mainWin, {
      title: '匯出診斷資訊',
      defaultPath: path.join(app.getPath('desktop'), `ModHub-診斷-${new Date().toLocaleDateString('sv-SE')}.txt`),
      filters: [{ name: '文字檔', extensions: ['txt'] }],
    });
    if (r.canceled || !r.filePath) return null;
    fs.writeFileSync(r.filePath, diagText(), 'utf8');
    return r.filePath;
  });
  ipcMain.handle('diag:copy', () => {
    require('electron').clipboard.writeText(diagText());
    return true;
  });
  ipcMain.handle('diag:openLogs', () => shell.openPath(path.join(app.getPath('userData'), 'logs')));
  ipcMain.handle('notices:take', () => {
    if (!notices.isSeen()) return []; // 人還沒回來就先留著，不然提示又在遊戲後面消失
    const list = notices.take();
    if (list.length && settings.chainLast && !settings.chainLast.told) saveQuiet({ chainLast: { ...settings.chainLast, told: true } });
    return list;
  });

  // modimg://img/?p=<絕對路徑>  只允許讀取 Mods 目錄內的圖片
  // &w=<寬>：卡片用的縮圖（electron/thumbs.cjs），做不了就給原圖
  const IMAGE_FILE = /\.(png|jpe?g|webp|gif|bmp|avif)$/i;
  const thumbDir = path.join(app.getPath('userData'), 'thumbs');
  const makeThumb = thumbs.nativeMakerAsync(nativeImage);
  setTimeout(() => { thumbs.pruneAsync(thumbDir).catch(() => {}); }, 10000);
  // modimg://banner/?v=<序號>：剛產生的角色圖（records-main.cjs）
  let bannerPng = () => null;
  protocol.handle('modimg', async (req) => {
    const { hostname, searchParams: q } = new URL(req.url);
    if (hostname === 'banner') {
      const png = bannerPng(q.get('v'));
      return png ? new Response(png, { headers: { 'Content-Type': 'image/png', 'Cache-Control': 'no-store' } }) : new Response('not found', { status: 404 });
    }
    const p = q.get('p');
    // 只給圖片：允許的資料夾裡也有 ini、設定檔等（例如使用者自己指定的截圖資料夾），不能被當成任意讀檔
    if (!p || !IMAGE_FILE.test(p) || !isInsideAnyRoot(p)) {
      return new Response('not found', { status: 404 });
    }
    const st = await fs.promises.stat(p).catch(() => null);
    if (!st || !st.isFile()) return new Response('not found', { status: 404 });
    const t = q.get('w') ? await thumbs.getThumbAsync(thumbDir, p, q.get('w'), makeThumb, { stat: st }).catch(() => null) : null;
    return net.fetch(pathToFileURL(t || p).toString());
  });

  const publicSettings = () => {
    const { nexusKeyEnc, ...rest } = settings;
    return rest;
  };

  // 第一次使用：找 XXMI 裝在哪（設定 onboarded 之後就不再自動跳出）
  ipcMain.handle('onboard:detect', () => {
    const onboarding = require('./onboarding.cjs');
    return { current: settings.xxmiRoot, currentInfo: onboarding.inspect(settings.xxmiRoot), found: onboarding.detect() };
  });

  // 自己選的資料夾對不對（不是 XXMI 就回 null）
  ipcMain.handle('onboard:inspect', (_e, dir) => require('./onboarding.cjs').resolve(dir));

  ipcMain.handle('state:get', () => ({
    settings: publicSettings(),
    games: config.GAMES.map((g) => ({
      ...g,
      modsDir: config.modsDirFor(settings, g.id),
      available: fs.existsSync(config.modsDirFor(settings, g.id)),
      logo: gameLogo(g.id),
    })),
  }));

  // 介面只能改這些設定；金鑰等由專用 IPC 處理
  const RENDERER_KEYS = new Set(['xxmiRoot', 'qaqRoot', 'lastGame', 'showAdult', 'trayOnMinimize', 'trayOnClose', 'effGameDir', 'odRoot', 'odAfter', 'odInstance', 'odLaunchVia', 'odScheduleEnabled', 'odScheduleTime', 'meRoot', 'meInstance', 'meQuit', 'meLaunchVia', 'meScheduleEnabled', 'meScheduleTime', 'meBypassModCheck', 'meRegion', 'backupKeep', 'language', 'prelaunchCheck', 'randomOnLaunch', 'theme', 'fontSize', 'screenshotDir', 'onboarded', 'signScheduleEnabled', 'signScheduleTime', 'autoRedeemCodes', 'remindEnabled', 'openAtLogin', 'dailyCatchUp',
    'm7aRoot', 'm7aTask', 'm7aLaunchVia', 'm7aScheduleEnabled', 'm7aScheduleTime',
    'chainOrder', 'chainSkip', 'chainScheduleEnabled', 'chainScheduleTime']);
  ipcMain.handle('settings:save', (_e, patch) => {
    const clean = Object.fromEntries(Object.entries(patch || {}).filter(([k]) => RENDERER_KEYS.has(k)));
    if ('qaqRoot' in clean && clean.qaqRoot !== settings.qaqRoot) charCache.clear(); // 角色別名是從 QAQ 資料夾讀的
    const next = { ...settings, ...clean };
    // 依序定時相關的改動不能讓今天已過的時間立刻開跑
    settings = { ...next, ...dailyChainMod.holdPast(settings, next) };
    config.saveSettings(app.getPath('userData'), settings);
    if ('language' in clean) changeLang();
    if ('openAtLogin' in clean) {
      try { startup.applyLoginItem(app, settings.openAtLogin); } catch (e) { logger.write('WARN', '開機啟動設定失敗', e); }
    }
    return publicSettings();
  });

  // 自訂背景：圖片複製到 userData/background；遮罩與模糊由介面調整
  ipcMain.handle('bg:pick', async () => {
    const r = await dialog.showOpenDialog(mainWin, {
      title: '選擇背景圖片',
      properties: ['openFile'],
      filters: [{ name: '圖片', extensions: background.IMAGE_EXTS }],
    });
    if (r.canceled || !r.filePaths[0]) return null;
    const bgImage = background.importBackground(app.getPath('userData'), r.filePaths[0]);
    settings = { ...settings, bgImage };
    config.saveSettings(app.getPath('userData'), settings);
    return publicSettings();
  });
  ipcMain.handle('bg:clear', () => {
    background.clearBackground(app.getPath('userData'));
    const { bgImage, ...rest } = settings;
    settings = rest;
    config.saveSettings(app.getPath('userData'), settings);
    return publicSettings();
  });
  ipcMain.handle('bg:style', (_e, patch) => {
    settings = { ...settings, ...background.clampStyle(patch) };
    config.saveSettings(app.getPath('userData'), settings);
    return publicSettings();
  });

  // 設定與資料的匯出 / 匯入（換電腦、重灌用；首次觸發才載入模組，加快啟動）
  let pendingImport = null;
  let dtCache = null;
  const getDataTransfer = () => {
    if (!dtCache) {
      const dataTransfer = require('./data-transfer.cjs');
      const TRANSFER_KEYS = [...RENDERER_KEYS, 'bgDim', 'bgBlur', 'overlayHotkey', 'meZhtw', 'meEssencePlaces', ...Object.keys(require('./m7a.cjs').DEFAULTS)]
        .filter((k) => !/Last(RunDate|RunAt|ScheduleKey)$/.test(k));
      const transferDefaults = Object.assign({}, ...['./config.cjs', './m7a.cjs', './onedragon.cjs', './maaend.cjs', './daily-chain.cjs'].map((f) => { const m = require(f); return m.DEFAULT_SETTINGS || m.DEFAULTS; }));
      dtCache = { dataTransfer, TRANSFER_KEYS, transferDefaults };
    }
    return dtCache;
  };
  ipcMain.handle('data:stashLocal', (_e, raw) => {
    getDataTransfer().dataTransfer.stashLocal(raw);
  });
  ipcMain.handle('data:export', async () => {
    const { dataTransfer, TRANSFER_KEYS } = getDataTransfer();
    const d = new Date();
    const stamp = `${d.getFullYear()}${String(d.getMonth() + 1).padStart(2, '0')}${String(d.getDate()).padStart(2, '0')}`;
    const r = await dialog.showSaveDialog(mainWin, {
      title: '匯出 ModHub 設定與資料',
      defaultPath: path.join(app.getPath('documents'), `ModHub-資料-${stamp}.json`),
      filters: [{ name: 'ModHub 資料', extensions: ['json'] }],
    });
    if (r.canceled || !r.filePath) return null;
    const data = dataTransfer.buildExport(app.getPath('userData'), settings, { settingKeys: TRANSFER_KEYS, version: app.getVersion() });
    fs.writeFileSync(r.filePath, JSON.stringify(data, null, 1), 'utf8');
    return { file: r.filePath, summary: dataTransfer.summarize(data) };
  });
  ipcMain.handle('data:importPick', async () => {
    const { dataTransfer, TRANSFER_KEYS } = getDataTransfer();
    const r = await dialog.showOpenDialog(mainWin, {
      title: '選擇 ModHub 匯出的資料檔',
      properties: ['openFile'],
      filters: [{ name: 'ModHub 資料', extensions: ['json'] }],
    });
    if (r.canceled || !r.filePaths[0]) return null;
    let data;
    try { data = JSON.parse(fs.readFileSync(r.filePaths[0], 'utf8')); } catch { throw new Error('讀不到檔案或不是 JSON'); }
    dataTransfer.validate(data);
    pendingImport = data;
    return { file: r.filePaths[0], version: data.version, exportedAt: data.exportedAt, summary: dataTransfer.summarize(data, { settingKeys: TRANSFER_KEYS }) };
  });
  ipcMain.handle('data:importApply', (_e, sections) => {
    const { dataTransfer, TRANSFER_KEYS, transferDefaults } = getDataTransfer();
    if (!pendingImport) throw new Error('請先選擇要匯入的檔案');
    const r = dataTransfer.applyImport(app.getPath('userData'), settings, pendingImport, sections, { settingKeys: TRANSFER_KEYS, defaults: transferDefaults });
    pendingImport = null;
    const before = settings;
    settings = { ...r.settings, ...require('./automation.cjs').skipToday(r.settings) };
    config.saveSettings(app.getPath('userData'), settings);
    // 這些設定不是用到才讀，匯入後要立刻套用
    if (before.qaqRoot !== settings.qaqRoot) charCache.clear();
    if (before.language !== settings.language) changeLang({ main: false });
    if (before.openAtLogin !== settings.openAtLogin) {
      try { startup.applyLoginItem(app, settings.openAtLogin); } catch (e) { logger.write('WARN', '開機啟動設定失敗', e); }
    }
    if (before.overlayHotkey !== settings.overlayHotkey && settings.overlayHotkey !== undefined) {
      try { setPanelHotkey(settings.overlayHotkey); } catch (e) {
        // 換不過去：現在用的那一組還在，設定要跟著留著，不然重開之後兩組都不能用
        logger.write('WARN', '匯入的面板快捷鍵無法使用', e);
        settings = { ...settings, overlayHotkey: before.overlayHotkey };
        config.saveSettings(app.getPath('userData'), settings);
        r.warnings = [`面板快捷鍵沒有換：${e.message}`];
      }
    }
    tray?.refreshMenu();
    trimMainMemory();
    return { done: r.done, backupDir: r.backupDir, skipped: r.skipped, warnings: r.warnings || [] };
  });

  ipcMain.handle('dialog:pickFolder', async () => {
    const r = await dialog.showOpenDialog({ properties: ['openDirectory'] });
    return r.canceled ? null : r.filePaths[0];
  });

  // 手動對應：settings.manualMap[gameId][資料夾名] = 角色 id，或 '__none__'（不是角色）
  function matcherFor(gameId) {
    const c = getChars(gameId);
    if (!c) return { c: null };
    const manual = settings.manualMap?.[gameId] || {};
    const byId = new Map(c.data.characters.map((x) => [x.id, x]));
    const matchCharacter = (name) => {
      if (Object.prototype.hasOwnProperty.call(manual, name)) {
        return manual[name] === '__none__' ? null : byId.get(manual[name]) || null;
      }
      return chars.matchCharacter(c.index, name);
    };
    return { c, byId, matchCharacter, guessCharacter: (name) => chars.guessCharacter(c.index, name) };
  }

  // ---- 圖鑑 / 前瞻 ----
  ipcMain.handle('codex:get', (_e, gameId, force) => {
    gameById(gameId);
    return codex.getCodex(app.getPath('userData'), gameId, { force: Boolean(force), loadWiki: () => skland.loadWiki({ maxAgeMs: force ? 0 : undefined }), DETAIL: skland.DETAIL });
  });
  const codexDetail = codex.createDetails((gameId) => codex.getCodex(app.getPath('userData'), gameId, { loadWiki: () => skland.loadWiki(), DETAIL: skland.DETAIL }));
  ipcMain.handle('codex:detail', (_e, gameId, kind, id) => codexDetail(gameId, kind, id));

  // ---- 養成計算機 ----
  const plannerApi = planner.register(ipcMain, {
    userData: () => app.getPath('userData'),
    getCodex: (gameId) => codex.getCodex(app.getPath('userData'), gameId, { loadWiki: () => skland.loadWiki(), DETAIL: skland.DETAIL }),
    loadWiki: () => skland.loadWiki(),
    emit: emitAll,
  });

  // ---- 終末地 AIC 藍圖（終末地一圖流） ----
  blueprint.register(ipcMain, { userData: () => app.getPath('userData') });
  // ---- 終末地藍圖跨服轉換（AKEBluePrint） ----
  bpConvert.register(ipcMain, { userData: () => app.getPath('userData') });

  // ---- 自動更新 ----
  updater.register(ipcMain, {
    emit: emitAll,
    beforeInstall: confirmQuit,
  });

  // ---- 抽卡紀錄 ----
  const gachaApi = gacha.register(ipcMain, {
    userData: () => app.getPath('userData'),
    appVersion: () => app.getVersion(),
    xxmiRoot: () => settings.xxmiRoot,
    getCodex: (gameId) => codex.getCodex(app.getPath('userData'), gameId, { loadWiki: () => skland.loadWiki(), DETAIL: skland.DETAIL }),
    emit: emitAll,
  });

  charArt.register(ipcMain, { userData: () => app.getPath('userData') });

  // ---- 展示櫃（用 UID 查別人公開展示的角色） ----
  const showcase = showcaseMain.register(ipcMain, {
    userData: () => app.getPath('userData'),
    getCodex: (gameId) => codex.getCodex(app.getPath('userData'), gameId, { loadWiki: () => skland.loadWiki(), DETAIL: skland.DETAIL }),
    ownUid: (gameId) => recordsMain.ownUid(app.getPath('userData'), gameId),
  });

  // ---- 戰績（角色狀況與深淵類挑戰） ----
  const recordsApi = recordsMain.register(ipcMain, {
    userData: () => app.getPath('userData'),
    getShowcase: (gameId, uid) => showcase.saved(gameId, uid),
    getCodex: (gameId) => codex.getCodex(app.getPath('userData'), gameId, { loadWiki: () => skland.loadWiki(), DETAIL: skland.DETAIL }),
    emit: emitAll,
  });
  ({ bannerPng } = recordsApi);
  trimMainMemory = () => {
    charCache.clear();
    codex.clearCache?.();
    codexDetail?.clear?.();
    thumbs.clearCache?.();
    try { require('./translate.cjs').clearCache?.(); } catch {}
    plannerApi?.trimMemory?.();
    showcase?.trimMemory?.();
    modsApi?.trimMemory?.();
    gachaApi?.trimMemory?.();
    recordsApi?.trimMemory?.();
  };

  // ---- HoYoLAB 每日：即時便籤、每日簽到（可定時）、兌換碼 ----
  const hoyoDaily = hoyoDailyMain.register(ipcMain, {
    userData: () => app.getPath('userData'),
    getSettings: () => settings,
    saveSettings: saveQuiet,
    shell,
    // 定時簽到失敗或背景自動兌換成功時，送出系統通知
    emit: (channel, payload) => {
      emitAll(channel, payload);
      const names = { SRMI: '星鐵', ZZMI: '絕區零', GIMI: '原神', EFMI: '終末地' };
      if (channel === 'hoyo:signed' && payload?.reason === 'schedule') {
        const bad = Object.values(payload.results || {}).filter((r) => r.loggedIn && !r.ok);
        if (bad.length) notify({ title: '自動簽到失敗', body: bad.map((r) => `${names[r.gameId]}：${r.message}`).join('；'), level: 'error' });
      } else if (channel === 'hoyo:autoRedeemed' && payload?.reason === 'auto') {
        const bad = Object.entries(payload.problems || {});
        if (bad.length) notify({ title: '自動兌換沒有成功', body: bad.map(([g, why]) => `${names[g] || g}：${why}`).join('；'), level: 'error' });
        const parts = Object.entries(payload.games || {})
          .filter(([, g]) => g?.ok?.length)
          .map(([gid, g]) => `${names[gid] || gid} +${g.ok.length}（${g.ok.slice(0, 3).join('、')}${g.ok.length > 3 ? '…' : ''}）`);
        if (parts.length) notify({ title: '自動兌換新碼成功', body: `${parts.join('、')}；獎勵已寄至遊戲內信箱`, level: 'info' });
      }
    },
  });

  // ---- 桌面提醒 ----
  require('./reminders.cjs').createReminders({
    userData: () => app.getPath('userData'),
    getSettings: () => settings,
    readNotes: hoyoDaily.readNotes,
    refreshPools: (gameId) => codex.getCodex(app.getPath('userData'), gameId, { loadWiki: () => skland.loadWiki(), DETAIL: skland.DETAIL }),
    notify,
    // 定時自動每日（含依序執行）的時間：滿之前就會跑的不用提醒
    dailyTime: (gameId) => {
      let takeover = null;
      try { takeover = dailyChain.takeover(({ SRMI: 'm7a', ZZMI: 'od', EFMI: 'me' })[gameId]); } catch { /* 沒有依序執行 */ }
      const d = require('./overview.cjs').dailyBrief(gameId, settings, null, false, takeover);
      return d?.scheduled ? d.time : '';
    },
  }).start();

  // ---- 離線翻譯 ----
  const offlineTranslate = require('./translate-main.cjs').register(ipcMain, {
    userData: () => app.getPath('userData'),
    emit: emitAll,
    characters: (gameId) => matcherFor(gameId)?.c?.data.characters || [],
  });

  const onlineApi = online.register(ipcMain, {
    offline: () => offlineTranslate,
    focusMain,
    recentScan: (gameId, root) => modsApi.recentScan(gameId, root),
    disableMods: (gameId, paths, label) => modsApi.disableMods(gameId, paths, label),
    // 下載完（等使用者確認安裝）或失敗時，主視窗看不到就用系統匣通知
    onJobSettled: (j) => notify(j.status === 'ready'
      ? { title: 'MOD 可以安裝了', body: `${j.title}：打開 ModHub 確認安裝`, level: 'info', replay: false, hiddenOnly: true }
      : { title: j.source === 'local' ? 'MOD 解壓失敗' : 'MOD 下載失敗', body: `${j.title}：${j.error}`, level: 'error', hiddenOnly: true }),
    getSettings: () => settings,
    saveSettings: saveQuiet,
    modsDirFor: (gameId) => config.modsDirFor(settings, gameById(gameId).id),
    // 和本機 MOD 頁相同的掃描選項（沒有 _cover 的角色資料夾也當成分類）；modsApi 在下面才建立
    scanOptions: (gameId) => { try { return modsApi.scanOptions(gameId); } catch { return {}; } },
    matcherFor,
    effGameDir,
    deferRestore: true,
  });

  // ---- 免確認啟動（工作排程以最高權限執行）：有對應的工作就不跳 UAC ----
  let odApi = null;
  let meApi = null;
  let m7aApi = null;
  let dailyChain = null; // 一鍵依序執行（三套都註冊完才建立）
  /** 除了 id 以外正在執行或準備的自動每日工具（含使用者自己開的），和定時排隊用同一套判斷 */
  async function dailyOthers(id) {
    const q = require('./daily-queue.cjs');
    return [...new Set([...q.othersBusy(id, await q.listProcesses()), ...(dailyChain?.preparing(id) || [])])];
  }
  const chainHooks = { preparing: (id) => dailyChain?.preparing(id) || [], chainBusy: () => Boolean(dailyChain?.active()), chainStopping: () => Boolean(dailyChain?.status().stopping), onRunEnd: (e) => dailyChain?.onRunEnd(e), takeover: (id) => dailyChain?.takeover(id) || null, powerNote: (id) => { try { return dailyChain?.powerNote(id) || null; } catch { return null; } }, dailyOthers };
  const elevApi = elevatedMain.register(ipcMain, {
    entries: () => {
      const list = [];
      const exe = launcher.launcherExe(settings.xxmiRoot);
      if (fs.existsSync(exe)) {
        for (const g of config.GAMES) list.push(elevated.entry({ name: `XXMI-${g.id}`, label: `透過 XXMI 啟動${g.short || g.name}`, exe, args: launcher.launchArgs(g.id), dir: path.dirname(exe) }));
      }
      for (const e of [...(odApi?.taskEntries() || []), meApi?.taskEntry(), m7aApi?.taskEntry()]) if (e) list.push(elevated.entry(e));
      return list;
    },
  });
  // 需要系統管理員權限的程式：工作排程 → 否則 fallback（預設 ShellExecute runas，跳 UAC）
  // 自動每日、匯入藍圖都靠看畫面和模擬滑鼠操作遊戲：置頂的影片小視窗、面板會擋住畫面、接走點擊，開始前先收起來
  const clearScreen = () => { video?.hide(); overlay?.hide(); };
  const startElevated = (name, exe, args, dir, fallback) => { clearScreen(); return elevApi.start(name, fallback || (() => elevated.runAsAdmin(exe, args, dir))); };
  // 透過 XXMI 啟動遊戲（gui = 只開 XXMI 視窗，不走工作排程）
  const launchXxmi = async (gameId, opts = {}) => {
    const id = gameById(gameId).id;
    const gui = Boolean(opts.gui);
    if (gui) return launcher.launch(settings.xxmiRoot, id, { gui });
    // 隨機換裝：設定成「每次啟動前自動換」的遊戲，先換一套再開
    //（介面的「▶ 啟動」會先換好再做開遊戲前檢查，這時帶 randomDone，不再換第二次）
    const rnd = settings.randomOnLaunch?.[id];
    if (rnd?.on && !opts.randomDone) {
      try { await modsApi.randomize(id, { tag: rnd.tag || '', excludeTag: rnd.excludeTag || '', onlyActive: Boolean(rnd.onlyActive) }); } catch (e) { logger.write('WARN', `隨機換裝失敗（${id}）`, e); warnUser('這次沒有隨機換裝', e?.message || String(e)); }
    }
    // Epic 版：遊戲還沒開、Epic 啟動器也沒在執行時，先在背景開啟啟動器（遊戲要向它取得登入，否則會自己關掉）
    try {
      const dir = id === 'EFMI' ? eff.resolveGameDir(settings) : epic.xxmiGameFolder(settings.xxmiRoot, id);
      if (epic.isEpicGameDir(dir) && !(await onedragonMain.processRunning(overlayMod.GAME_EXE[id] || ''))) {
        await epic.ensureLauncher({ processRunning: onedragonMain.processRunning, waitFor: onedragonMain.waitFor, sleep: onedragonMain.sleep });
      }
    } catch { /* 判斷不了就照常啟動 */ }
    let r = null;
    await elevApi.start(`XXMI-${id}`, async () => { r = await launcher.launch(settings.xxmiRoot, id, { gui }); });
    return r || { exe: launcher.launcherExe(settings.xxmiRoot), args: launcher.launchArgs(id) };
  };

  // ---- 絕區零一條龍（OneDragon）：啟動、定時、下載官方安裝程式 ----
  odApi = onedragonMain.register(ipcMain, {
    ...chainHooks,
    getSettings: () => settings,
    saveSettings: saveQuiet,
    dialog,
    shell,
    BrowserWindow,
    downloadsDir: () => app.getPath('downloads'),
    launchGame: () => { clearScreen(); return launchXxmi('ZZMI'); },
    xxmiRoot: () => settings.xxmiRoot,
    // ModHub 抽卡紀錄裡的絕區零 UID（最近更新的在前），用來分辨國際服的區服
    zzzUids: () => {
      const dir = path.join(app.getPath('userData'), 'gacha', 'ZZMI');
      try {
        return fs.readdirSync(dir).filter((f) => /^\d+\.json$/.test(f))
          .map((f) => ({ uid: f.slice(0, -5), t: fs.statSync(path.join(dir, f)).mtimeMs })).sort((a, b) => b.t - a.t).map((x) => x.uid);
      } catch { return []; }
    },
    startElevated,
    emit: emitAll,
    notify,
  });

  // ---- 終末地自動每日（MaaEnd）：啟動、定時、下載官方壓縮檔 ----
  meApi = maaendMain.register(ipcMain, {
    ...chainHooks,
    getSettings: () => settings,
    saveSettings: saveQuiet,
    dialog,
    shell,
    BrowserWindow,
    modsDir: () => config.modsDirFor(settings, 'EFMI'),
    downloadsDir: () => app.getPath('downloads'),
    userDataDir: () => app.getPath('userData'),
    launchGame: () => { clearScreen(); return launchXxmi('EFMI'); },
    startElevated,
    // 匯入藍圖的啟動參數和定時工作排程裡的不一樣，不能走工作排程
    runAsAdmin: (...a) => { clearScreen(); return elevated.runAsAdmin(...a); },
    emit: emitAll,
    notify,
  });

  // ---- 星鐵自動每日（三月七小助手 March7thAssistant）：啟動、定時、下載官方壓縮檔 ----
  m7aApi = m7aMain.register(ipcMain, {
    ...chainHooks,
    getSettings: () => settings,
    saveSettings: saveQuiet,
    dialog,
    shell,
    BrowserWindow,
    downloadsDir: () => app.getPath('downloads'),
    xxmiRoot: () => settings.xxmiRoot,
    launchGame: () => { clearScreen(); return launchXxmi('SRMI'); },
    startElevated,
    emit: emitAll,
    notify,
  });

  // ---- 養成計算 → 自動每日（要刷的材料寫進各工具的設定） ----
  farmMain.register(ipcMain, {
    access: { EFMI: meApi.farm, SRMI: m7aApi.farm, ZZMI: odApi.farm },
    getSettings: () => settings,
    saveSettings: saveQuiet,
    pools: plannerApi.pools,
  });

  // ---- 一鍵依序執行三套自動每日 ----
  dailyChain = dailyChainMod.createChain({ tools: { m7a: m7aApi.chain, od: odApi.chain, me: meApi.chain }, emit: emitAll, notify, remember: (ids) => { if (ids.join() !== (settings.chainLeft || []).join()) saveQuiet({ chainLeft: ids }); }, getSettings: () => settings, onStart: (at) => saveQuiet({ chainLastRunAt: at }),
    last: settings.chainLast, saveLast: (v) => saveQuiet({ chainLast: v && { ...v, told: notices.isSeen() } }) });
  // 跑完就關機的那次沒有人看到結果：下次開啟補說一次（看過會記下來）
  const unseen = settings.chainLast;
  if (unseen?.summary && !unseen.told && (unseen.bad || unseen.attention)) {
    const [title, ...rest] = String(unseen.summary).split('：');
    setTimeout(() => notify({ title, body: rest.join('：'), level: 'error', at: unseen.at }), 6000);
  }
  const warmMe = () => { const me = require('./maaend.cjs'); try { return me.warm(me.detect(me.options(settings).meRoot)); } catch { return null; } };
  dailyChainMod.register(ipcMain, dailyChain, { warm: warmMe });
  // 依序定時：和各工具的定時同一套規則；等太久放棄、不硬開
  require('./automation.cjs').startSchedule({
    ctx: { getSettings: () => settings, saveSettings: saveQuiet, emit: emitAll, notify },
    id: 'chain',
    options: dailyChainMod.scheduleSettings,
    run: (o) => dailyChain.startScheduled(o),
    queueOpts: { extraBusy: () => dailyChain.preparing() },
  });
  if (settings.chainLeft?.length) {
    const left = settings.chainLeft.map((id) => dailyChainMod.SHORT[id]).filter(Boolean).join('、');
    saveQuiet({ chainLeft: [] });
    if (left) setTimeout(() => warnUser('上次依序執行自動每日沒跑完', `ModHub 途中關掉了，${left}沒有執行；需要的話請再按一次`), 6000);
  }
  quitGuard = () => {
    const files = require('./file-ops.cjs').labels().join('、');
    if (files && dialog.showMessageBoxSync({ type: 'warning', title: 'ModHub', message: files, detail: '現在結束會停在一半，MOD 可能暫時不在遊戲裡（檔案還在備份或原位）。建議等它做完再結束。', buttons: ['仍然結束', '取消'], defaultId: 1, cancelId: 1, noLink: true }) !== 0) return false;
    const left = dailyChain.active() ? dailyChain.left().map((id) => dailyChainMod.SHORT[id]).join('、') : '';
    if (!left) return true;
    return dialog.showMessageBoxSync({ type: 'question', title: 'ModHub', message: '還在依序執行自動每日', detail: `${left}還沒跑。現在結束的話，已經在跑的那一套會繼續，還沒跑的不會執行。`, buttons: ['仍然結束', '取消'], defaultId: 1, cancelId: 1, noLink: true }) === 0;
  };

  // ---- EFF 框架本體：狀態、一鍵安裝 / 更新 ----
  const effApi = effMain.register(ipcMain, {
    getSettings: () => settings,
    userData: () => app.getPath('userData'),
    dialog,
    shell,
    BrowserWindow,
    emit: emitAll,
  });

  // ---------- 本機 MOD（electron/mods-main.cjs） ----------
  const modsApi = modsMain.register(ipcMain, {
    onPresetsChanged: () => tray?.refreshMenu(),
    getSettings: () => settings,
    setSettings: (next) => { settings = next; config.saveSettings(app.getPath('userData'), settings); },
    gameById, gameLogo, effGameDir, effRoots, matcherFor, getChars,
    clearChars: (gameId) => charCache.delete(gameId),
    dailyWarm: warmMe, // 總覽要看任務清單：先在背景讀好
    dailyReady: (gameId) => { try { return Boolean(({ SRMI: m7aApi, ZZMI: odApi, EFMI: meApi })[gameId]?.taskEntry()); } catch { return false; } },
    dailyResult: (gameId) => ({ SRMI: m7aApi, ZZMI: odApi, EFMI: meApi })[gameId]?.lastResult() || null,
    dailyTakeover: (gameId) => { try { return dailyChain.takeover(({ SRMI: 'm7a', ZZMI: 'od', EFMI: 'me' })[gameId]); } catch { return null; } },
    launchXxmi,
  });

  // ---------- 內嵌互動地圖 ----------
  maps.setupMapWebviews({ app, session, shell, isVideoHost: (wc) => video?.window?.webContents === wc, onVideoBlocked: () => video?.note('這個連結不能在小視窗裡開') });
  setTimeout(trimCache, 60000);
  require('./storage.cjs').register(ipcMain, { session, userData: () => app.getPath('userData'), isOnline: () => net.isOnline(), isBusy: sessionBusy, hasActiveJobs: () => Boolean(onlineApi?.hasActiveJobs?.() || effApi.installing()), tempInUse: () => onlineApi.tempInUse(), shell, onDataCacheCleared: () => trimMainMemory() });
  setTimeout(() => chars.shrinkStoredAvatars(app.getPath('userData')), 75000); // 舊的大頭像慢慢縮小
  ipcMain.handle('maps:list', () => maps.MAPS);
  ipcMain.handle('blueprint:sites', () => maps.blueprintSites(i18n.lang()));
  // 按「轉換剛複製的碼」才讀一次剪貼簿，而且只回傳藍圖碼
  ipcMain.handle('blueprint:copied', async () => maps.codeIn(await require('electron').clipboard.readText()));

  // ---------- 遊戲內疊加介面（全域快捷鍵） ----------
  overlay = overlayMod.createOverlay({
    BrowserWindow, globalShortcut, screen,
    preload: path.join(__dirname, 'preload.cjs'),
    load: (w, hash) => { loadRenderer(w, hash); guardWindow(w, '遊戲內面板', hash); },
    currentGame: () => settings.lastGame || 'SRMI',
  });
  const savedHotkey = settings.overlayHotkey ?? overlayMod.DEFAULT_HOTKEY;
  let hotkeyError = '';
  // 開機時剛好被別的程式占用：每分鐘再試一次，不用使用者重設
  const tryHotkey = () => {
    try { overlay.setHotkey(savedHotkey); hotkeyError = ''; } catch (e) { hotkeyError = e.message; }
  };
  tryHotkey();
  const hotkeyTimer = setInterval(() => {
    if (hotkeyError && (settings.overlayHotkey ?? overlayMod.DEFAULT_HOTKEY) === savedHotkey) tryHotkey();
    if (!hotkeyError) clearInterval(hotkeyTimer);
  }, 60000);
  ipcMain.handle('daily:others', (_e, id) => dailyOthers(String(id)));
  ipcMain.handle('game:running', (_e, gameId) => overlayMod.isGameRunning(gameById(gameId).id));
  ipcMain.handle('overlay:getHotkey', () => ({ hotkey: overlay.hotkey, saved: settings.overlayHotkey ?? overlayMod.DEFAULT_HOTKEY, default: overlayMod.DEFAULT_HOTKEY, error: hotkeyError }));
  ipcMain.handle('overlay:setHotkey', (_e, key) => {
    const hotkey = setPanelHotkey(String(key ?? ''));
    hotkeyError = '';
    settings = { ...settings, overlayHotkey: hotkey };
    config.saveSettings(app.getPath('userData'), settings);
    tray?.refreshMenu();
    return hotkey;
  });
  ipcMain.handle('overlay:suspend', (_e, on) => { overlay.suspend(Boolean(on)); video.suspend(Boolean(on)); });
  ipcMain.handle('overlay:hide', () => overlay.hide());
  ipcMain.handle('overlay:setWide', (_e, on) => overlay.setWide(Boolean(on)));
  let keySender = null;
  const getKeySender = () => (keySender ||= require('./send-key.cjs').createKeySender());
  ipcMain.handle('overlay:sendKey', (_e, gameId, raw) => {
    const id = gameId === 'EFF' ? 'EFF' : gameById(gameId).id;
    return overlay.holdBlur(() => getKeySender().send(id, String(raw || '')));
  });
  ipcMain.handle('overlay:openMain', () => {
    showMain();
    overlay.hide(); // 主視窗先拿到焦點，才不會繞去遊戲
  });
  // ---------- 攻略影片視窗 ----------
  video = videoMod.createVideoWindow({
    BrowserWindow, globalShortcut, screen,
    preload: path.join(__dirname, 'preload.cjs'),
    userData: app.getPath('userData'),
    load: (w, hash) => { loadRenderer(w, hash); guardWindow(w, '攻略影片', hash); },
    overlayHotkey: () => overlay.hotkey,
    emit: (state) => emitAll('video:state', state),
  });
  ipcMain.handle('video:open', (_e, opts) => {
    const opened = video.open({ gameId: gameById(opts?.gameId || settings.lastGame || 'SRMI').id });
    overlay.hide(); // 影片視窗先拿到焦點，才不會繞去遊戲
    return opened;
  });
  ipcMain.handle('video:type', () => video.type());
  ipcMain.handle('video:hide', () => video.hide());
  ipcMain.handle('video:close', () => video.close());
  ipcMain.handle('video:state', () => video.state());
  ipcMain.handle('video:set', (_e, patch) => video.set({ opacity: Number(patch?.opacity ?? NaN), danmaku: patch?.danmaku, muted: patch?.muted }));
  ipcMain.handle('video:size', (_e, size) => video.size(String(size)));
  ipcMain.handle('video:lock', (_e, on) => video.lock(Boolean(on)));
  ipcMain.handle('video:control', (_e, action) => video.control(String(action)));
  ipcMain.handle('video:setHotkey', (_e, name, key) => video.setHotkey(String(name), String(key ?? '')));
  ipcMain.handle('video:resetHotkeys', () => video.resetHotkeys());

  // 主視窗已釋放時結束程式：沒有視窗的 closed 事件可以收尾，在這裡移除系統匣圖示
  app.on('will-quit', () => { keySender?.destroy(); video?.destroy(); globalShortcut.unregisterAll(); tray?.destroy(); tray = null; });

  // ---------- 系統匣 ----------
  tray = trayMod.createTray({
    Tray, Menu,
    icon: path.join(__dirname, 'assets', 'tray.png'),
    getWindow: () => mainWin,
    showWindow: showMain,
    getSettings: () => settings,
    getHotkey: () => overlay?.hotkey || '',
    games: config.GAMES.map((g) => ({ id: g.id, name: g.name, short: g.short })),
    onLaunch: (gameId, opts) => launchXxmi(gameId, { gui: Boolean(opts?.gui) }),
    getPresets: () => modsApi.presetMenu(),
    onApplyPreset: (gameId, id) => modsApi.applyPreset(gameId, id),
    onRandomize: (gameId) => {
      const r = settings.randomOnLaunch?.[gameId] || {};
      return modsApi.randomize(gameId, { tag: r.tag || '', excludeTag: r.excludeTag || '', onlyActive: Boolean(r.onlyActive) });
    },
    onOverlay: () => overlay?.show(),
    canQuit: confirmQuit,
    onQuit: () => app.quit(), // quitting 在 before-quit 確認過才設
  });
  // 快捷鍵被別的程式佔用時，原本要打開設定才看得到；在遊戲裡按了沒反應會以為壞了
  if (hotkeyError) tray.balloon('遊戲內面板的快捷鍵無法使用', `${hotkeyError}。請到「設定 → 遊戲內面板」換一組。`, 'warning');

  // 開機啟動：以設定為準（重灌、換路徑後重新登記）；開機時帶 --hidden 只在系統匣
  try { if (settings.openAtLogin) startup.refreshLoginItem(app); } catch (e) { logger.write('WARN', '開機啟動設定失敗', e); }
  const hidden = startup.startHidden(process.argv, app.isPackaged ? app.getLoginItemSettings(startup.loginItem()) : null);
  appReady = true;
  if (hidden) {
    // 開機自動啟動：第一次需要時才建立主視窗
    windowless = true;
    logger.write('INFO', '開機自動啟動，縮在系統匣');
  } else createWindow();
  setImmediate(() => onlineApi.startRestore?.());
  handleNxm = onlineApi.handleNxm;
  for (const l of pendingNxm.splice(0)) handleNxm(l);
});

app.on('window-all-closed', () => { if (!windowless || quitting) app.quit(); });

// 關閉前把官方帳號登入分區的 cookie 寫回磁碟（Chromium 預設延遲寫入，太快關閉會遺失登入）
let flushed = false;
app.on('before-quit', (e) => {
  if (!flushed && !confirmQuit()) {
    e.preventDefault();
    quitting = false;
    return;
  }
  quitGuard = () => true;
  quitting = true;
  if (flushed) return;
  e.preventDefault();
  flushed = true;
  const login = require('./gacha/login.cjs');
  Promise.race([login.flushAll(), new Promise((r) => setTimeout(r, 2000))]).finally(() => app.quit());
});
}

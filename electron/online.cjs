// 線上瀏覽與下載安裝（GameBanana / Nexus Mods）
const fs = require('node:fs');
const { humanize } = require('./err-text.cjs');
const path = require('node:path');
const crypto = require('node:crypto');
const { app, dialog, shell, safeStorage, BrowserWindow } = require('electron');
const gb = require('./sources/gamebanana.cjs');
const nx = require('./sources/nexus.cjs');
const favs = require('./online-favs.cjs');
const net = require('./net.cjs');
const installer = require('./installer.cjs');
const scanner = require('./scanner.cjs');
const eff = require('./eff.cjs');
const translator = require('./translate.cjs');
const modUpdates = require('./mod-updates.cjs');
const { fileStem } = modUpdates;
const installed = require('./installed-mods.cjs');
const modLink = require('./mod-link.cjs');
const backups = require('./backups.cjs');
const store = require('./jobs-store.cjs');
const { createCache, withFallback } = require('./offline-cache.cjs');

const ALLOWED_EXTERNAL = /^https:\/\/((www\.)?gamebanana\.com|(www\.|next\.)?nexusmods\.com|users\.nexusmods\.com|(hsr|ww|zzz|gi)\.nanoka\.cc|m7a\.top|maaend\.com|one-dragon\.com|blueprint\.akedata\.wiki|([a-z0-9-]+\.)*(talospioneers\.com|endfieldtools\.dev|gamewith\.net|gamerch\.com|hongshanacademy\.com|zmdmap\.com)|wiki\.skland\.com|wiki\.skport\.com|www\.skland\.com|ef\.yituliu\.cn|cos\.yituliu\.cn|github\.com|creativecommons\.org|([a-z0-9-]+\.)?bilibili\.com|b23\.tv|(www\.|m\.)?youtube\.com|youtu\.be|bannerhistory\.app|wiki\.biligame\.com|www\.virustotal\.com|enka\.network)\//i;

function register(ipcMain, ctx) {
  // ctx: { getSettings, saveSettings, modsDirFor(gameId), matcherFor(gameId), toTw }
  const ud = () => app.getPath('userData');
  const dirs = () => ({
    downloads: path.join(ud(), 'downloads'),
    staging: path.join(ud(), 'staging'),
    backups: path.join(ud(), 'backups'),
  });
  const jobs = new Map();
  const controllers = new Map();
  // 同時最多下載幾個；其他的照順序等（清單上顯示「等待中」），一次更新幾十個才不會互相搶到逾時
  const MAX_DOWNLOADS = 3;
  let downloads = 0;
  const line = [];
  /** 輪到了就回 null，不然回一個輪到才完成的 Promise（等的時候按暫停、取消會丟 AbortError） */
  function takeTurn(signal) {
    if (signal?.aborted) return Promise.reject(signal.reason);
    if (downloads < MAX_DOWNLOADS && !line.length) { downloads++; return null; }
    return new Promise((resolve, reject) => {
      const leave = () => {
        const idx = line.indexOf(go);
        if (idx >= 0) line.splice(idx, 1);
        reject(signal.reason);
      };
      const go = () => { signal.removeEventListener('abort', leave); downloads++; resolve(); };
      signal.addEventListener('abort', leave, { once: true });
      line.push(go);
    });
  }
  const endTurn = () => { downloads--; line.shift()?.(); };
  /** 等 promise，但按了暫停、取消就馬上停：問下載連結時伺服器不回應，不能讓按鈕一分多鐘沒反應、還擋著一個下載名額 */
  function orAbort(promise, signal) {
    return new Promise((resolve, reject) => {
      const stop = () => reject(signal.reason);
      if (signal.aborted) stop();
      else signal.addEventListener('abort', stop, { once: true });
      promise.then(resolve, reject).finally(() => signal.removeEventListener('abort', stop));
    });
  }
  const storeFile = () => path.join(ud(), 'download-jobs.json');
  let saved = ''; // 上次寫進檔案的內容：進度回報很頻繁，內容沒變就不寫
  // 啟動時清單被占用、讀不到：上次的工作還在檔案裡，讀到之前不能寫，讀到後和這次的合在一起存，下次開啟再接回來
  let unread = false;
  let carried = [];
  let listRead = false; // 讀回清單之前不知道哪些暫存還有用
  let retryTimer = null;
  let retryMs = 2000;
  function persist() {
    if (unread) {
      if (retryTimer) return;
      const old = store.load(storeFile(), Date.now(), { tries: 1 });
      if (old.busy) {
        // 進度回報很頻繁，不要每次都去讀；沒有新的回報時也要記得補存
        retryTimer = setTimeout(() => { retryTimer = null; persist(); }, retryMs);
        retryTimer.unref?.();
        retryMs = Math.min(retryMs * 2, 60000);
        return;
      }
      unread = false;
      carried = old.records;
    }
    const records = [...carried, ...[...jobs.values()].filter(store.keepable).map(store.toRecord)];
    const text = JSON.stringify(records);
    if (text !== saved && store.save(storeFile(), records)) saved = text;
  }

  const publicJob = (j) => {
    const { analysis, ...rest } = j;
    for (const k of Object.keys(rest)) if (k.startsWith('_')) delete rest[k]; // _getUrl 等內部欄位不送到畫面
    // 上次一包多版本只裝了其中一個：更新時安裝視窗要預選同一個，預設「全部一起裝」會在遊戲裡互相衝突
    // 下載後停用、改名過的，路徑已經不在：用當時記下的
    const meta = j.replacePath ? installedMeta(j.replacePath) : null;
    if (meta) j.replaceSaw = { path: j.replacePath, variant: meta.variant, fileName: meta.fileName, version: meta.version };
    const old = j.status === 'ready' && j.replacePath ? meta || (j.replaceSaw?.path === j.replacePath ? j.replaceSaw : null) : null;
    // 版本資料夾常帶版本號（Red v1.0 → Red v1.1）：去掉版本號後只對得到一個就是它
    const list = analysis?.variants || [];
    const near = old?.variant && !list.includes(old.variant) ? list.filter((v) => fileStem(v) && fileStem(v) === fileStem(old.variant)) : [];
    // replaceFile：安裝前寫出「舊檔名 → 新檔名」，換錯造型時看得出來
    return { ...rest, replaceVariant: (near.length === 1 ? near[0] : old?.variant) || undefined, replaceFile: old ? { fileName: old.fileName || '', version: old.version || '' } : undefined, analysis: analysis ? { ...analysis, root: undefined } : null };
  };
  const installedMeta = (dir) => {
    try { return JSON.parse(fs.readFileSync(path.join(dir, '.modhub.json'), 'utf8')) || null; } catch { return null; }
  };
  const emptyArchive = () => new Error('壓縮檔裡沒有任何檔案');
  const emit = (j, { skipPersist = false } = {}) => {
    if (!skipPersist) persist();
    const payload = publicJob(j);
    for (const w of BrowserWindow.getAllWindows()) {
      if (w.isDestroyed()) continue;
      // 遊戲內疊加介面與攻略影片視窗不需要下載進度推播
      const u = w.webContents.getURL();
      if (u.endsWith('#overlay') || u.endsWith('#video')) continue;
      w.webContents.send('jobs:update', payload);
    }
  };
  const settled = new Set(); // 通知過的「工作:狀態」
  const update = (j, patch, opts) => {
    if (patch.status && patch.status !== j.status) j.updatedAt = Date.now(); // 14 天沒動的未完成項目用這個判斷
    Object.assign(j, patch);
    emit(j, opts);
    // 又重試了一次：再失敗要能再通知
    if (j.status === 'downloading' || j.status === 'extracting') settled.delete(`${j.id}:error`);
    const key = `${j.id}:${j.status}`;
    if ((j.status === 'ready' || j.status === 'error') && !settled.has(key)) {
      settled.add(key);
      ctx.onJobSettled?.(publicJob(j));
    }
  };

  // ---- Nexus API 金鑰（用 Windows DPAPI 加密存放） ----
  function getNexusKey() {
    const enc = ctx.getSettings().nexusKeyEnc;
    if (!enc) return null;
    try { return safeStorage.decryptString(Buffer.from(enc, 'base64')); } catch { return null; }
  }

  ipcMain.handle('nexus:status', async () => {
    const s = ctx.getSettings();
    return { hasKey: Boolean(s.nexusKeyEnc), user: s.nexusUser || null, premium: Boolean(s.nexusPremium), nxmRegistered: app.isDefaultProtocolClient('nxm', ...protocolArgs()) };
  });

  ipcMain.handle('nexus:setKey', async (_e, key) => {
    key = String(key || '').trim();
    if (!key) throw new Error('請輸入 API 金鑰');
    const info = await nx.validateKey(key);
    if (!safeStorage.isEncryptionAvailable()) throw new Error('此系統無法加密儲存金鑰');
    ctx.saveSettings({ nexusKeyEnc: safeStorage.encryptString(key).toString('base64'), nexusUser: info.name, nexusPremium: info.premium });
    return info;
  });

  ipcMain.handle('nexus:clearKey', () => {
    ctx.saveSettings({ nexusKeyEnc: null, nexusUser: null, nexusPremium: false });
    return true;
  });

  // ---- nxm:// 連結處理（使用者在設定裡按了才註冊） ----
  function protocolArgs() {
    return app.isPackaged ? [require('./startup.cjs').exePath()] : [process.execPath, [path.resolve(app.getAppPath())]];
  }
  ipcMain.handle('nxm:register', () => app.setAsDefaultProtocolClient('nxm', ...protocolArgs()));
  ipcMain.handle('nxm:unregister', () => app.removeAsDefaultProtocolClient('nxm', ...protocolArgs()));

  // ---- 瀏覽 ----
  /** 這款遊戲目前的所有 MOD，一個資料夾一筆（同一個網頁可能裝了好幾個檔案） */
  /** @param afterScan 介面剛掃描完接著問的：沿用那份清單，不重新查整個 Mods */
  function allMods(gameId, afterScan = false) {
    const root = ctx.modsDirFor(gameId);
    const list = [];
    if (fs.existsSync(root)) {
      const recent = afterScan ? ctx.recentScan?.(gameId, root) : null;
      list.push(...(recent || scanner.scanMods(root, { ...(ctx.scanOptions?.(gameId) || {}), light: true }).mods));
    }
    // 終末地：裝在 EFF 的 MOD 也算已安裝（更新時取代那一份；即使沒建 XXMI Mods 也要掃）
    const effDir = gameId === 'EFMI' ? ctx.effGameDir?.() : '';
    if (effDir) list.push(...eff.scanEff(effDir).mods);
    return list;
  }

  /** 記得線上來源的 */
  const tracked = (mods) => mods.filter((m) => m.origin?.source && m.origin.modId);

  // 短期快取：連續抓多頁列表時不重複同步掃描 Mods/；詳細頁剛抓過再按下載直接復用，省 1–3 秒與 Nexus 額度
  const ANNOTATE_TTL = 3000;
  const annotateMemo = new Map(); // gameId → { at, mods, checked }
  const DETAIL_TTL = 3 * 60000;
  const detailCache = new Map(); // gameId:source:modId → { at, data }
  const getDetailCached = async (gameId, source, modId, force = false) => {
    const key = `${gameId}:${source}:${modId}`;
    const hit = !force && detailCache.get(key);
    if (hit && Date.now() - hit.at < DETAIL_TTL) return hit.data;
    const d = source === 'nexus' ? await nx.details(gameId, modId) : await gb.details(modId);
    if (detailCache.size >= 24) detailCache.delete(detailCache.keys().next().value);
    detailCache.set(key, { at: Date.now(), data: d });
    return d;
  };
  const trackedSnapshot = (gameId, fresh = false) => {
    const hit = !fresh && annotateMemo.get(gameId);
    if (hit && Date.now() - hit.at < ANNOTATE_TTL) return hit;
    const mods = tracked(allMods(gameId));
    const checked = modUpdates.currentResult(ud(), gameId, mods).results;
    const entry = { at: Date.now(), mods, checked };
    annotateMemo.set(gameId, entry);
    return entry;
  };

  function annotate(gameId, items) {
    const { guessCharacter } = ctx.matcherFor(gameId);
    const { mods, checked } = trackedSnapshot(gameId);
    return items.map((it) => {
      const ch = guessCharacter ? guessCharacter(it.category) || guessCharacter(it.name) : null;
      const installs = installed.pageInstalls(mods, it, checked);
      const inst = installs.find((x) => x.hasUpdate) || installs[0] || null; // 卡片上只寫得下一個：有更新的優先
      return {
        ...it,
        suggest: ch ? { charId: ch.id, name: ch.name, nameTw: ch.nameTw } : null,
        installed: inst,
        installs,
        hasUpdate: Boolean(inst?.hasUpdate),
        gameId,
      };
    });
  }

  // 線上列表：第一頁存一份在本機，網路讀不到時先顯示上次的結果（畫面會註明時間）
  let listCache = null;
  ipcMain.handle('online:list', async (_e, gameId, source, opts = {}) => {
    listCache = listCache || createCache(path.join(ud(), 'online-list-cache.json'));
    const page = Number(opts.page) || 1;
    const key = [gameId, source, opts.sort || '', opts.search || ''].join('|');
    const fetchList = () => (source === 'nexus' ? nx.list(gameId, opts) : gb.list(gameId, opts));
    const r = page === 1 ? await withFallback(listCache, key, fetchList) : await fetchList();
    return { ...r, items: annotate(gameId, r.items) };
  });

  // 說明翻譯成繁體中文：texts = 字串陣列（說明、各檔案說明），用圖鑑角色名當詞彙表
  // opts.charId：這個 MOD 所屬的角色（annotate 的 suggest），和一般單字同名的角色名只在這時才換
  ipcMain.handle('online:translate', async (_e, gameId, texts, opts) => {
    const chars = ctx.matcherFor(gameId)?.c?.data.characters || [];
    const primaryId = opts?.charId == null ? null : String(opts.charId);
    const glossary = chars.map((c) => ({ en: c.en, zh: c.nameTw || c.name, primary: primaryId !== null && String(c.id) === primaryId }));
    const out = [];
    const list = (Array.isArray(texts) ? texts : []).slice(0, 40).map((t) => String(t || '').slice(0, 20000));
    // 長篇說明 Google 翻得比較好；連不上、被限制時才用離線翻譯（有裝的話）
    let down = null;
    for (const t of list) {
      try {
        if (down && !translator.isChinese(t)) throw down;
        out.push(await translator.translate(t, { glossary, to: require('./i18n/main.cjs').lang() === 'en' ? 'en' : 'zh-TW' }));
      } catch (e) {
        down = e; // 同一頁剩下的不用再一個一個等逾時
        const offline = ctx.offline?.();
        const [zh] = offline?.canUse() ? await offline.translate(gameId, [t], { chars: [primaryId] }).catch(() => [null]) : [null];
        if (zh == null) throw e;
        out.push({ text: zh, lang: translator.langOf(t), engine: 'local' });
      }
    }
    return out;
  });

  // ---- 收藏與追蹤作者 ----
  const favStore = () => favs.createStore(path.join(app.getPath('userData'), 'online-favs.json'));
  const favKeys = (gameId) => {
    const d = favStore().read();
    return {
      mods: d.mods.filter((m) => m.gameId === gameId).map((m) => `${m.source}:${m.id}`),
      authors: d.authors.map((a) => a.id),
    };
  };
  ipcMain.handle('favs:keys', (_e, gameId) => favKeys(gameId));
  ipcMain.handle('favs:toggleMod', (_e, gameId, item) => favStore().toggleMod(gameId, item));
  ipcMain.handle('favs:undo', (_e, kind, key) => favStore().undoRemove(kind === 'authors' ? 'authors' : 'mods', String(key)));
  ipcMain.handle('favs:toggleAuthor', (_e, author) => favStore().toggleAuthor(author));
  // cachedOnly：只讀存檔，讓收藏頁先畫出來
  ipcMain.handle('favs:mods', async (_e, gameId, cachedOnly) => {
    // GameBanana：還沒存分級的舊收藏改抓完整資料；Nexus：GraphQL details 不需要金鑰，也能檢查更新
    const fetchInfo = (id, m) => (m.source === 'nexus'
      ? nx.details(gameId, id)
      : (m.adult === undefined ? gb.details(id) : gb.info(id)));
    const list = cachedOnly ? favs.storedMods(favStore(), gameId) : await favs.refreshMods(favStore(), gameId, fetchInfo);
    return annotate(gameId, list);
  });
  ipcMain.handle('favs:feed', async (_e, gameId) => {
    const r = await favs.authorFeed(favStore(), gameId, async (id) => (await gb.byAuthor(gameId, id)).items);
    return { ...r, items: annotate(gameId, r.items) };
  });
  // kind 也可以是 { kind, except }：except = 這次沒讀到的作者，不算看過
  ipcMain.handle('favs:markSeen', (_e, gameId, arg) => {
    const { kind, except } = arg && typeof arg === 'object' ? arg : { kind: arg };
    return favStore().markSeen(gameId, kind === 'mods' || kind === 'authors' ? kind : undefined, Date.now(), Array.isArray(except) ? except.map(String) : []);
  });

  // 作者頁：第一頁順便抓作者資料（抓不到不影響 MOD 列表）
  ipcMain.handle('online:author', async (_e, gameId, authorId, page) => {
    const pg = Math.max(1, Number(page) || 1);
    const [mods, profile] = await Promise.all([
      gb.byAuthor(gameId, authorId, { page: pg, perPage: 20 }),
      pg === 1 ? gb.member(authorId).catch(() => null) : Promise.resolve(null),
    ]);
    return { ...mods, items: annotate(gameId, mods.items), profile };
  });

  ipcMain.handle('online:details', async (_e, gameId, source, modId) => {
    // 打開詳情頁一律抓最新資料並寫進短期快取，讓接著按「下載」直接復用、不必重複請求
    const d = await getDetailCached(gameId, source, modId, true);
    return annotate(gameId, [d])[0];
  });

  ipcMain.handle('shell:openExternal', (_e, url) => {
    if (!ALLOWED_EXTERNAL.test(String(url))) throw new Error('不允許開啟這個網址');
    return shell.openExternal(url);
  });

  // ---- 下載 → 解壓 → 分析（等待使用者確認） ----
  // 下載中可以暫停（保留 .part），之後按「繼續」從斷掉的地方接著下載；斷線失敗也能續傳
  async function prepare(j, getUrl, opts = {}) {
    const { headers, password } = opts;
    Object.assign(j, { note: undefined, needsLink: undefined, pageUrl: undefined, broken: undefined });
    j._getUrl = getUrl;
    j._opts = opts;
    j._pausing = false;
    const ac = new AbortController();
    controllers.set(j.id, ac);
    let downloading = false;
    let linking = false;
    let turn = false; // 占著一個下載名額
    try {
      let archive = j.localPath || j.archivePath; // 已經下載完（只是解壓沒成功）就不重抓
      if (!archive) {
        const clean = { error: undefined, resumable: undefined, retrying: undefined };
        const waitTurn = takeTurn(ac.signal);
        if (waitTurn) {
          update(j, { status: 'queued', ...clean });
          await waitTurn;
        }
        turn = true;
        update(j, { status: 'downloading', ...clean });
        linking = true;
        const url = await orAbort(j._getUrl(ac.signal), ac.signal); // 等的時候可能換成新的連結（handleNxm）
        linking = false;
        archive = path.join(dirs().downloads, j.id, net.safeFileName(j.fileName));
        downloading = true;
        await net.download(url, archive, {
          signal: ac.signal,
          headers,
          keepPartial: true,
          onProgress: (p) => update(j, { received: p.received, total: p.total || j.total, retrying: p.retrying || undefined }, { skipPersist: true }),
        });
        downloading = false;
        const md5 = j._opts?.md5; // 拿連結時可能換成網站上目前的值
        if (md5) {
          update(j, { status: 'verifying' });
          const got = await installer.md5File(archive);
          if (got.toLowerCase() !== md5.toLowerCase()) throw new Error('檔案校驗失敗（MD5 不符），已取消安裝');
        }
        j.archivePath = archive;
        turn = false;
        endTurn();
      }
      update(j, { status: 'extracting', error: undefined, resumable: undefined, needPassword: undefined });
      const staging = installer.newStagingDir(dirs().staging);
      j.stagingDir = staging;
      await installer.extractArchive(archive, staging, password, { signal: ac.signal });
      ac.signal.throwIfAborted(); // 解壓途中按了「移除」
      const analysis = installer.analyze(staging);
      if (!analysis.fileCount) throw emptyArchive();
      j._staged = stagedSize(analysis);
      update(j, { status: 'ready', analysis });
    } catch (e) {
      if (j._pausing) {
        update(j, { status: 'paused', retrying: undefined });
      } else if (ac.signal.aborted) {
        update(j, { status: 'cancelled' });
        cleanup(j);
      } else if (e.code === 'ARCHIVE_PASSWORD') {
        // 保留壓縮檔，在下載清單輸入密碼後重新解壓
        rmQuiet(j.stagingDir);
        update(j, { status: 'error', error: humanize(e), needPassword: true });
      } else if (isDiskFull(e) && (downloading || j.archivePath)) {
        // 空間不夠：保留已下載的部分，清出空間後按「繼續」
        rmQuiet(j.stagingDir);
        update(j, { status: 'error', error: diskFullText(j), resumable: true, retrying: undefined });
      } else if (isDiskFull(e)) {
        update(j, { status: 'error', error: diskFullText(j) });
        cleanup(j);
      } else if (linking && j.source === 'nexus' && e.status === 401) {
        // 金鑰無效：叫免費會員回網頁再按一次也沒用，會一直繞圈
        update(j, { status: 'error', error: 'Nexus 不接受 API 金鑰（HTTP 401）：請到「設定」重新貼上金鑰，再按「繼續」', resumable: true, retrying: undefined });
      } else if (linking && j.source === 'nexus' && [400, 403, 410].includes(e.status)) {
        // nxm 連結過期、或免費會員按了「繼續」：原文是英文，而且再按「繼續」只會一直失敗
        const ended = isPremium() && e.status === 403 && await premiumEnded();
        if (ac.signal.aborted && !j._pausing) { update(j, { status: 'cancelled' }); cleanup(j); } // 查的時候按了移除
        else if (isPremium() && !ended) update(j, { status: 'error', error: `Nexus 不接受這次下載要求（HTTP ${e.status}）：請到「設定」確認 API 金鑰還有效`, resumable: true, retrying: undefined });
        else {
          j.received = store.partialSize(path.join(dirs().downloads, j.id));
          update(j, needsLinkState(j));
        }
      } else if ((downloading || linking) && !j.localPath) {
        // 拿下載連結時離線也算：清掉的話，重開後按「繼續」會把已下載的部分丟掉
        // 下載到一半失敗：保留已下載的部分，可以按「繼續」續傳
        update(j, { status: 'error', error: humanize(e), resumable: true, retrying: undefined });
      } else {
        update(j, { status: 'error', error: humanize(e) });
        cleanup(j);
      }
    } finally {
      controllers.delete(j.id);
      if (turn) endTurn();
    }
  }

  /** Premium 到期了（金鑰還有效）：改走網頁下載；查不到就當還是 Premium */
  async function premiumEnded() {
    try {
      const { premium } = await nx.validateKey(getNexusKey());
      if (!premium) ctx.saveSettings({ nexusPremium: false });
      return !premium;
    } catch { return false; }
  }

  const isPremium = () => Boolean(getNexusKey() && ctx.getSettings().nexusPremium);
  /** Nexus 免費會員的下載連結過期了：只能請使用者回網頁再按一次 */
  const needsLinkState = (j) => ({
    status: 'paused', needsLink: true, error: undefined, resumable: undefined, retrying: undefined,
    pageUrl: `https://www.nexusmods.com/${nx.DOMAINS[j.gameId]}/mods/${j.modId}?tab=files&file_id=${j.fileId}`,
    note: 'Nexus 免費會員的下載連結已經過期：請開啟網頁再按一次「Mod Manager Download」，會接著下載',
  });

  const isDiskFull = (e) => e?.code === 'ENOSPC';
  const diskFullText = (j) => `磁碟空間不足${j.total ? `（壓縮檔 ${Math.ceil(j.total / 1048576)} MB，解壓後還要更多）` : ''}。清出空間後再試；更新 MOD 的舊版備份可以在「設定 → 備份」清除。`;

  /** 暫存刪不掉（剛好被掃毒開著）不影響結果，不能讓工作卡住或變成「安裝失敗」；下次開 ModHub 會再清 */
  function rmQuiet(p) { if (p) try { installer.removeTree(p); } catch (e) { console.warn('清暫存失敗，下次啟動再清：', e); } }

  function cleanup(j) {
    const rm = rmQuiet;
    if (j.stagingDir) rm(j.stagingDir);
    if (j.archivePath) rm(path.dirname(j.archivePath));
    else if (!j.localPath) rm(path.join(dirs().downloads, j.id)); // 沒下載完的 .part
  }

  /** 從清單拿掉並清掉暫存 */
  function dropJob(j) {
    cleanup(j);
    jobs.delete(j.id);
    persist();
    for (const w of BrowserWindow.getAllWindows()) if (!w.isDestroyed()) w.webContents.send('jobs:removed', j.id);
  }

  /** 安裝後補一張線上預覽圖：只是錦上添花，圖床卡住不能讓「安裝中」跟著卡住 */
  /** 預覽圖存成 preview.*；副檔名來自網址，只收圖片的 */
  const saveThumb = (url, dir) => {
    const ext = path.extname(new URL(url).pathname).toLowerCase();
    return net.download(url, path.join(dir, `preview${scanner.IMAGE_EXT.has(ext) ? ext : '.jpg'}`), { signal: AbortSignal.timeout(10000), retries: 1 });
  };

  const stagedSize = (a) => `${a.fileCount}:${a.totalSize}`;

  function newJob(fields) {
    const j = { id: crypto.randomUUID(), createdAt: Date.now(), updatedAt: Date.now(), received: 0, total: 0, status: 'queued', ...fields };
    jobs.set(j.id, j);
    emit(j);
    return j;
  }

  function suggestFor(gameId, category, name) {
    const { guessCharacter } = ctx.matcherFor(gameId);
    const ch = guessCharacter ? guessCharacter(category || '') || guessCharacter(name || '') : null;
    return ch ? { charId: ch.id, name: ch.name, nameTw: ch.nameTw } : null;
  }

  ipcMain.handle('online:download', (_e, gameId, source, modId, fileId) => startDownload(gameId, source, modId, fileId));
  // 依記錄的來源下載（分享的組合用）：原本的檔案還在就下載它，不然挑最新的
  ipcMain.handle('online:downloadOrigin', async (_e, gameId, origin) => {
    const { source, modId } = origin || {};
    if (!['gamebanana', 'nexus'].includes(source) || !modId) throw new Error('沒有線上來源');
    const d = source === 'nexus' ? await nx.details(gameId, modId) : await gb.details(modId);
    if (!d.files.length) throw new Error('這個 MOD 目前沒有可下載的檔案');
    // 原本的檔案不在、又有好幾個可以選：不要猜，猜錯會裝成別的造型
    const f = d.files.find((x) => x.id === String(origin.fileId)) || (d.files.length === 1 ? d.files[0] : null);
    if (!f) throw new Error('原本的檔案已經不在頁面上，請按「網頁」自己選一個');
    return startDownload(gameId, source, modId, f.id, d);
  });

  // Nexus 免費會員要到網頁下載，回來時（nxm 連結）只知道是哪個檔案：先記著是要更新哪一個 MOD
  const waiting = new Map(); // 「遊戲:MOD 編號:檔案編號」→ { job: 要取代誰（replaceFields）, at }
  const waitKey = (gameId, modId, fileId) => `${gameId}:${modId}:${fileId}`;
  const WAIT_MS = 60 * 60000;

  /** 這個工作是不是要更新同一個 MOD（沒指定、或還沒決定取代誰的都算） */
  const forSame = (j, mod, mods) => !mod || !j.replacePath || installed.samePath(installed.findReplaced(mods, j)?.path || j.replacePath, mod.path); // 下載後停用、改名過的，路徑會變

  /** @param target 按「更新」時指定要取代的 MOD；沒給就只在確定是同一個時才預設取代 */
  async function startDownload(gameId, source, modId, fileId, d, target = null) {
    // GameBanana 復用剛抓過的詳情快取省一次請求；Nexus 下載前必須即時核對最新掃毒／隔離狀態
    d = d || (source === 'nexus' ? await getDetailCached(gameId, source, modId, true) : await getDetailCached(gameId, source, modId));
    const f = d.files.find((x) => x.id === String(fileId));
    if (!f) throw new Error('找不到這個檔案');
    if (nx.scanBlock(f)) throw new Error(nx.scanBlock(f));
    // 同一個檔案已經在清單裡（連按兩次、批次更新又按一次）就不重抓
    const trackedMods = tracked(allMods(gameId));
    // 同一個檔案裝成兩個 MOD（一包兩種配色各裝一份）時，要更新的是另一個就另外下載一份，不能把前一個的更新搶走
    const dup = [...jobs.values()].find((j) => j.gameId === gameId && j.source === source && j.modId === d.id && j.fileId === f.id
      && (!['done', 'cancelled', 'error'].includes(j.status) || j.resumable || j.needPassword) && forSame(j, target, trackedMods));
    const old = target || installed.defaultReplace(trackedMods, d.files, { source, modId: d.id, fileId: f.id });
    if (dup && target && dup.status !== 'installing') Object.assign(dup, installed.replaceFields(target, trackedMods));
    if (dup && !dup.needsLink) {
      resume(dup); // 停著的那份：使用者又按了一次下載，就是要它繼續
      emit(dup);
      return { ...publicJob(dup), existing: true };
    }
    const base = {
      gameId, source, modId: d.id, fileId: f.id, title: d.name, fileName: f.name, total: f.size,
      thumb: d.thumb, suggest: suggestFor(gameId, d.category, d.name), ...installed.replaceFields(old, old ? trackedMods : []),
      // md5：作者用同一個檔案編號換過內容時，檢查更新才認得出來
      meta: { source, modId: d.id, fileId: f.id, name: d.name, version: f.version || d.version, url: d.url, updatedAt: d.updatedAt, fileName: f.name, ...(f.md5 && { md5: f.md5 }) },
    };
    if (source === 'gamebanana') {
      const j = newJob(base);
      prepare(j, async () => needUrl(f), { md5: f.md5 });
      return publicJob(j);
    }
    // Nexus
    const key = getNexusKey();
    const s = ctx.getSettings();
    if (target && (!key || !s.nexusPremium)) waiting.set(waitKey(gameId, d.id, f.id), { job: { source, modId: d.id, ...installed.replaceFields(target, trackedMods) }, at: Date.now() });
    if (dup?.needsLink && (!key || !s.nexusPremium)) return { needsBrowser: true, pageUrl: f.pageUrl, hasKey: Boolean(key), nxmRegistered: app.isDefaultProtocolClient('nxm', ...protocolArgs()) };
    if (!key || !s.nexusPremium) {
      // 免費會員（或沒設金鑰）只能從網頁按「Mod Manager Download」
      return { needsBrowser: true, pageUrl: f.pageUrl, hasKey: Boolean(key), nxmRegistered: app.isDefaultProtocolClient('nxm', ...protocolArgs()) };
    }
    const fileName = f.name.includes('.') ? f.name : `${f.name}-${f.id}.zip`;
    if (dup?.needsLink) { // 升級成 Premium 了：接著原本那一份下載
      prepare(dup, linkFor(dup));
      return { ...publicJob(dup), existing: true };
    }
    const j = newJob({ ...base, fileName });
    prepare(j, linkFor(j));
    return publicJob(j);
  }

  const needUrl = (f) => { if (!f.downloadUrl) throw new Error('網站目前沒有提供這個檔案的下載連結，請晚一點再試，或到 MOD 頁面看看'); return f.downloadUrl; };
  /**
   * 依工作記的來源重新取得下載連結（連結不存檔：重開後、續傳時都重新要）
   * signal 已經中止時不能再改工作的資料：使用者可能又按了「繼續」，晚到的舊結果會蓋掉新的
   */
  function linkFor(j, nxm) {
    return async (signal) => {
      if (j.source === 'nexus') {
        const url = await nx.downloadLink(nx.DOMAINS[j.gameId], j.modId, j.fileId, getNexusKey(), nxm);
        signal?.throwIfAborted();
        j.fileName = net.safeFileName(decodeURIComponent(new URL(url).pathname.split('/').pop() || j.fileName));
        return url;
      }
      const f = (await gb.details(j.modId)).files.find((x) => x.id === j.fileId);
      signal?.throwIfAborted();
      if (!f) throw new Error('網站上已經沒有這個檔案了（作者可能換了新版）。移除這一項，再到 MOD 頁面下載新的檔案');
      j._opts = { ...j._opts, md5: f.md5 };
      if (j.meta && f.md5) j.meta = { ...j.meta, md5: f.md5 };
      return needUrl(f);
    };
  }

  function resume(j) {
    if (!j._getUrl || j.needsLink || controllers.has(j.id) || !(j.status === 'paused' || (j.status === 'error' && j.resumable))) return false;
    // GameBanana 的連結重新問一次：原本的可能已經失效（作者換了檔案會講清楚，而不是一直 404）。
    // Nexus 免費會員的 _getUrl 帶著 nxm 的 key，要沿用；Premium 不需要，沿用過期的 key 反而一直失敗
    prepare(j, j.source === 'gamebanana' || isPremium() ? linkFor(j) : j._getUrl, j._opts);
    return true;
  }

  // ---- 本機 MOD 一鍵檢查更新（electron/mod-updates.cjs） ----
  /** 目前裝著、而且記得來源的 MOD（終末地含 EFF） */
  const installedList = (gameId) => tracked(allMods(gameId));
  const remoteInfo = (gameId) => async ({ source, modId }) => {
    if (source === 'nexus') {
      const d = await nx.details(gameId, modId);
      return { updatedAt: d.updatedAt, version: d.version, name: d.name, files: d.files };
    }
    return gb.info(modId);
  };
  const checking = new Map(); // gameId → Promise（同一個遊戲不重複檢查）

  ipcMain.handle('updates:get', (_e, gameId, afterScan) => modUpdates.currentResult(ud(), gameId, tracked(allMods(gameId, afterScan))));
  ipcMain.handle('updates:check', async (e, gameId) => {
    if (!checking.has(gameId)) {
      const run = (async () => {
        const list = installedList(gameId);
        const last = modUpdates.finder(modUpdates.loadStore(ud())[gameId]?.results);
        const results = await modUpdates.checkAll(list, remoteInfo(gameId), {
          known: (m) => last(m.path, m.origin),
          // 頁面比裝的時候新才會問：確認是檔案真的有新版，不是作者改了說明
          filesOf: async ({ modId }) => (await gb.details(modId)).files,
          onProgress: (p) => { if (!e.sender.isDestroyed()) e.sender.send('updates:progress', { gameId, ...p }); },
        });
        // 沒存到（檔案被占用）也把這次查到的回給畫面
        return modUpdates.currentResult(ud(), gameId, list, modUpdates.saveResult(ud(), gameId, results));
      })().finally(() => checking.delete(gameId));
      checking.set(gameId, run);
    }
    return checking.get(gameId);
  });
  ipcMain.handle('updates:skip', (_e, gameId, modPath, on) => {
    const m = installedList(gameId).find((x) => x.path === modPath);
    if (m) modUpdates.skipUpdate(ud(), gameId, m.origin, on !== false);
    return modUpdates.currentResult(ud(), gameId, installedList(gameId));
  });
  /**
   * 更新一個本機 MOD：確定是同一個檔案的新版才下載，之後走一般的確認安裝流程（會取代舊版並備份）
   * @param fileId 使用者選的檔案（上次回傳 choose 之後）
   * @returns 下載工作 | { same: true }（檔案沒變，不下載）| { choose: true, files, … }（分不出是哪一個，請使用者選）
   */
  ipcMain.handle('updates:start', async (_e, gameId, modPath, fileId) => {
    const m = installedList(gameId).find((x) => x.path === modPath);
    if (!m) throw new Error('這個 MOD 沒有線上來源記錄（不是從 ModHub 下載的）');
    const { source, modId } = m.origin;
    const d = source === 'nexus' ? await nx.details(gameId, modId) : await gb.details(modId);
    if (!d.files.length) throw new Error('這個 MOD 目前沒有可下載的檔案');
    if (fileId) return startDownload(gameId, source, modId, fileId, d, m);
    const r = modUpdates.compareFiles(d.files, m.origin);
    if (r.state === 'new') return startDownload(gameId, source, modId, r.file.id, d, m);
    if (r.state === 'same') {
      modUpdates.noteResult(ud(), gameId, m, { ...modUpdates.stateOf(d.files, m.origin), remoteUpdatedAt: d.updatedAt, remoteVersion: d.version || '' });
      return { same: true };
    }
    return {
      choose: true, title: d.name, url: d.url, fileName: m.origin.fileName, version: m.origin.version, unsure: Boolean(m.origin.unsure), known: Boolean(m.origin.fileId),
      gone: Boolean(m.origin.fileId && !d.files.some((f) => f.id === m.origin.fileId)),
      files: r.candidates.map((f) => ({ id: f.id, name: f.name, size: f.size, date: f.date, version: f.version, description: f.description, current: f.id === m.origin.fileId })),
    };
  });

  // ---- 替沒有來源的 MOD 連結線上頁面（electron/mod-link.cjs） ----
  const lookups = new Map(); // 剛讀過的頁面：確定時不用再問一次，內容也不必相信畫面送回來的
  const modAt = (gameId, modPath) => {
    const m = allMods(gameId).find((x) => installed.samePath(x.path, modPath));
    if (!m) throw new Error('找不到這個 MOD（可能已經改名或移走），請重新掃描');
    return m;
  };
  ipcMain.handle('link:lookup', async (_e, gameId, url) => {
    const at = modLink.parseUrl(url);
    if (!at) throw new Error('看不懂這個網址：請貼 GameBanana 或 Nexus 的 MOD 頁面網址');
    const other = (name) => new Error(`這是${name ? `「${name}」` : '其他遊戲'}的 MOD，不是目前這款`);
    if (at.domain && nx.gameIdForDomain(at.domain) !== gameId) throw other(at.domain);
    const d = at.source === 'nexus' ? await nx.details(gameId, at.modId) : await gb.details(at.modId);
    if (at.source === 'gamebanana' && d.game?.id !== gameId) throw other(d.game?.name);
    lookups.set(`${gameId}|${at.source}:${d.id}`, d);
    if (lookups.size > 5) lookups.delete(lookups.keys().next().value);
    const brief = (f) => ({ id: f.id, name: f.name, size: f.size, date: f.date, version: f.version, description: f.description });
    return { source: at.source, modId: d.id, name: d.name, author: d.author, url: d.url, adult: d.adult, hasThumb: Boolean(d.thumb), files: d.files.map(brief), archived: (d.archived || []).map(brief) };
  });
  ipcMain.handle('link:set', async (_e, gameId, modPath, o = {}) => {
    const d = lookups.get(`${gameId}|${o.source}:${o.modId}`);
    if (!d) throw new Error('請先讀取網址');
    const m = modAt(gameId, modPath);
    modLink.link(m.path, m.origin, modLink.originFor(d, o.fileId || null));
    let previewError = '';
    // 使用者勾了才補，而且原本真的沒有圖：不蓋掉任何既有的圖片
    if (o.preview && d.thumb && !scanner.findPreviewDeep(m.path)) {
      try { await saveThumb(d.thumb, m.path); } catch (e) { previewError = humanize(e); }
    }
    return { previewError };
  });
  ipcMain.handle('link:remove', (_e, gameId, modPath) => {
    const m = modAt(gameId, modPath);
    modLink.unlink(m.path, m.origin);
    return true;
  });

  /** 處理 nxm:// 連結（免費會員從網頁按 Mod Manager Download） */
  async function handleNxm(link) {
    const n = nx.parseNxm(link);
    if (!n) {
      return dialog.showErrorBox('ModHub', /^nxm:\/\/[^/]+\/collections\//i.test(String(link))
        ? 'ModHub 不支援 Nexus 的合集（Collection）連結。請打開合集裡各個 MOD 的頁面，再按「Mod Manager Download」。'
        : '看不懂這個 Nexus 連結，沒有開始下載。請回到 MOD 頁面的「Files」分頁，再按一次「Mod Manager Download」。');
    }
    const gameId = nx.gameIdForDomain(n.domain);
    const key = getNexusKey();
    if (!gameId) return dialog.showErrorBox('ModHub', `不支援的遊戲：${n.domain}`);
    if (!key) return dialog.showErrorBox('ModHub', '請先在「設定」輸入 Nexus API 金鑰，再從網頁按 Mod Manager Download。');
    let d = null;
    try { d = await nx.details(gameId, n.modId); } catch (e) { console.warn('讀取 Nexus MOD 資訊失敗：', e); }
    const f = d?.files.find((x) => x.id === n.fileId);
    if (nx.scanBlock(f)) return dialog.showErrorBox('ModHub', nx.scanBlock(f));
    const wait = waiting.get(waitKey(gameId, n.modId, n.fileId));
    waiting.delete(waitKey(gameId, n.modId, n.fileId));
    const mods = tracked(allMods(gameId));
    const inst = (wait && Date.now() - wait.at < WAIT_MS && installed.findReplaced(mods, wait.job)) // 等的時候停用、改名過也找得到
      || (d ? installed.defaultReplace(mods, d.files, { source: 'nexus', modId: n.modId, fileId: n.fileId }) : null);
    // 清單裡已經有同一個檔案（上次沒下載完、連結過期）：用這次的新連結接著下載
    const old = [...jobs.values()].find((x) => x.gameId === gameId && x.source === 'nexus' && x.modId === n.modId && x.fileId === n.fileId
      && (!['done', 'cancelled', 'error'].includes(x.status) || x.resumable || x.needPassword) && forSame(x, wait && inst, mods));
    if (old) {
      if (wait && inst && old.status !== 'installing') Object.assign(old, installed.replaceFields(inst, mods));
      if (old.status === 'queued') old._getUrl = linkFor(old, n); // 還在排隊：輪到時用這次的新連結
      if (!controllers.has(old.id) && (old.status === 'paused' || (old.status === 'error' && old.resumable))) prepare(old, linkFor(old, n));
      return focusJob(old);
    }
    const j = newJob({
      gameId, source: 'nexus', modId: n.modId, fileId: n.fileId, title: d?.name || `Nexus #${n.modId}`,
      fileName: `${n.modId}-${n.fileId}.zip`, total: f?.size || 0, thumb: d?.thumb || null,
      suggest: d ? suggestFor(gameId, d.category, d.name) : null, ...installed.replaceFields(inst, mods),
      // fileName 要記：之後更新靠它挑同一個檔案的新版，沒記的話一頁多檔的 MOD 會換成別的版本
      meta: { source: 'nexus', modId: n.modId, fileId: n.fileId, name: d?.name || '', version: f?.version || '', url: d?.url || '', updatedAt: d?.updatedAt || Date.now(), fileName: f?.name || '' },
    });
    prepare(j, linkFor(j, n));
    focusJob(j);
  }

  function focusJob(j) {
    // 主視窗可能已釋放（縮在系統匣）：交給 main.cjs 叫出主視窗並等頁面載入完再送
    if (ctx.focusMain) ctx.focusMain('jobs:focus', j.id);
    else {
      const w = BrowserWindow.getAllWindows()[0];
      if (w) { if (w.isMinimized()) w.restore(); w.focus(); w.webContents.send('jobs:focus', j.id); }
    }
  }

  // ---- 本機壓縮檔安裝（拖曳或選檔） ----
  function localJob(gameId, filePath) {
    const ext = path.extname(filePath).toLowerCase();
    if (!installer.ARCHIVE_EXT.has(ext)) throw new Error('只支援 zip / 7z / rar 壓縮檔');
    const name = path.basename(filePath, ext);
    const j = newJob({
      gameId, source: 'local', title: name, fileName: path.basename(filePath), localPath: filePath,
      total: fs.statSync(filePath).size, suggest: suggestFor(gameId, '', name), ...installed.replaceFields(null),
      meta: null,
    });
    prepare(j);
    return publicJob(j);
  }

  ipcMain.handle('local:pick', async (_e, gameId) => {
    const r = await dialog.showOpenDialog({ properties: ['openFile', 'multiSelections'], filters: [{ name: 'MOD 壓縮檔', extensions: ['zip', '7z', 'rar'] }] });
    if (r.canceled) return [];
    return r.filePaths.map((p) => localJob(gameId, p));
  });
  // 一次拖很多個：讀不到或不支援的略過，不要讓後面的跟著消失
  ipcMain.handle('local:fromPaths', (_e, gameId, paths) => {
    const out = [];
    let err = null;
    for (const p of paths) try { out.push(localJob(gameId, p)); } catch (e) { err = err || e; }
    if (!out.length && err) throw err;
    return out;
  });

  /**
   * 這次安裝要取代的 MOD；找不到回 null
   * @param picked 安裝視窗裡選的路徑；沒選別的就是工作自己記的那一個
   */
  function replacedMod(j, picked) {
    const mods = allMods(j.gameId);
    if (!picked || (j.replacePath && installed.samePath(picked, j.replacePath))) return installed.findReplaced(tracked(mods), j);
    return mods.find((m) => installed.samePath(m.path, picked)) || null;
  }
  // 安裝視窗問的：可以取代哪些（同一頁裝過的、名稱對得上但沒有來源的）
  ipcMain.handle('jobs:replaceChoices', (_e, id) => {
    const j = jobs.get(id);
    if (!j) return { list: [], current: null };
    const { matchCharacter } = ctx.matcherFor(j.gameId);
    const mods = allMods(j.gameId).map((m) => {
      const ch = matchCharacter?.(m.category);
      return { ...m, charId: ch?.id || null, categoryTw: ch?.nameTw || m.category };
    });
    // current：工作自己記的那一個現在在哪（停用、改名後路徑會變）
    return { list: installed.replaceChoices(mods, j, [j.fileName, j.analysis?.rootName, j.title]), current: installed.findReplaced(tracked(mods), j)?.path || null };
  });

  // ---- 工作清單 / 安裝 / 取消 ----
  ipcMain.handle('jobs:list', () => [...jobs.values()].map(publicJob));

  ipcMain.handle('jobs:cancel', (_e, id) => {
    const j = jobs.get(id);
    if (!j) return false;
    j._pausing = false; // 剛按過「暫停」、還沒停下來就按移除：以移除為準
    controllers.get(id)?.abort();
    // 排隊等重新解壓的（沒有 controller）也要移得掉
    if (['ready', 'error', 'cancelled', 'done', 'paused'].includes(j.status) || (!controllers.has(id) && j.status !== 'installing')) {
      dropJob(j);
    }
    return true;
  });

  ipcMain.handle('jobs:pause', (_e, id) => {
    const j = jobs.get(id);
    if (!j || !['downloading', 'queued'].includes(j.status) || !controllers.has(id) || controllers.get(id).signal.aborted) return false;
    j._pausing = true;
    controllers.get(id).abort();
    return true;
  });

  ipcMain.handle('jobs:resume', (_e, id) => {
    const j = jobs.get(id);
    return j ? resume(j) : false;
  });

  // 失敗的線上工作重試（清掉損毀暫存並重新取得下載連結）
  ipcMain.handle('jobs:retry', (_e, id) => {
    const j = jobs.get(id);
    if (!j || j.status !== 'error' || j.source === 'local' || !j.modId || !j.fileId || controllers.has(j.id)) return false;
    cleanup(j);
    j.archivePath = undefined;
    j.stagingDir = undefined;
    j.received = 0;
    if (j.source === 'nexus' && !isPremium()) {
      update(j, needsLinkState(j));
      return true;
    }
    prepare(j, linkFor(j), j._opts);
    return true;
  });

  // 本機壓縮檔安裝完成後：把原本拖入的壓縮檔移到資源回收筒以釋放空間（僅限已完成的 local job）
  ipcMain.handle('jobs:trashLocal', async (_e, id) => {
    const j = jobs.get(id);
    if (!j || j.source !== 'local' || j.status !== 'done' || !j.localPath || j.localTrashed) return false;
    if (fs.existsSync(j.localPath)) await shell.trashItem(j.localPath);
    update(j, { localTrashed: true });
    return true;
  });

  // 輸入壓縮檔密碼後重解；或改解「壓縮檔裡的壓縮檔」（一包多個版本常這樣放）
  ipcMain.handle('jobs:unpack', async (_e, id, o = {}) => {
    const j = jobs.get(id);
    const password = String(o.password || '');
    if (j?.needPassword && !o.nested) {
      prepare(j, j._getUrl, { ...j._opts, password });
      return publicJob(j);
    }
    if (!j || j.status !== 'ready' || !j.analysis.nestedArchives.includes(o.nested)) throw new Error('這個項目不能解壓');
    const archive = path.join(j.analysis.root, o.nested);
    if (!installer.isInside(j.analysis.root, archive)) throw new Error('壓縮檔路徑不正確');
    update(j, { status: 'extracting', error: undefined });
    const staging = installer.newStagingDir(dirs().staging);
    const ac = new AbortController(); // 解壓途中按「移除」：等解完再收掉
    controllers.set(id, ac);
    try {
      await installer.extractArchive(archive, staging, password, { signal: ac.signal });
      if (ac.signal.aborted) throw new Error('已移除');
      const analysis = installer.analyze(staging);
      if (!analysis.fileCount) throw emptyArchive();
      const before = j.stagingDir;
      j.stagingDir = staging; // 先換成新的再刪舊的：舊的刪到一半失敗也不影響
      j._staged = stagedSize(analysis);
      update(j, { status: 'ready', analysis });
      rmQuiet(before);
    } catch (e) {
      rmQuiet(staging);
      if (ac.signal.aborted) dropJob(j);
      else update(j, { status: 'ready' });
      throw e;
    } finally {
      controllers.delete(id);
    }
    return publicJob(j);
  });

  /** 從網頁開始下載時沒讀到 MOD 資訊：裝之前再問一次，不然之後不會提醒更新、也挑不到同一個檔案的新版 */
  async function fillMeta(j) {
    try {
      const d = await Promise.race([nx.details(j.gameId, j.modId), new Promise((_r, no) => { setTimeout(() => no(new Error('逾時')), 8000).unref?.(); })]);
      const f = d.files.find((x) => x.id === j.fileId);
      j.meta = { ...j.meta, name: d.name, url: d.url, updatedAt: d.updatedAt || j.meta.updatedAt, version: f?.version || d.version || '', fileName: f?.name || '' };
      if (!j.thumb) j.thumb = d.thumb || null;
    } catch (e) { console.warn('讀取 Nexus MOD 資訊失敗：', e); }
  }

  /** 壓縮檔裡的資料夾有時叫 DISABLED_…（作者停用時打包的）：裝好要是啟用的 */
  const enabledName = (n) => String(n || '').replace(/^DISABLED_?/i, '') || n;

  ipcMain.handle('jobs:install', async (_e, id, opts) => {
    const j = jobs.get(id);
    if (!j || j.status !== 'ready') throw new Error('這個項目還不能安裝');
    if (j.meta?.source === 'nexus' && !j.meta.fileName) {
      // 等的時候先標成安裝中：不能再按一次；要取代哪一個也等問完再找
      update(j, { status: 'installing', error: undefined });
      try { await fillMeta(j); } finally { update(j, { status: 'ready' }); }
    }
    if (j.analysis?.effFramework) throw new Error('這是 EFF 框架本體，不是 MOD；請到終末地「本機 MOD → EFF」按「安裝 EFF」');
    // 下載完到按安裝之間，舊版可能被停用、改名或搬走（路徑變了）：重新找一次
    const old = opts.replace ? replacedMod(j, opts.replacePath) : null;
    const loader = opts.loader === 'eff' ? 'eff' : 'xxmi';
    // 找不到就停下來：默默裝成新的一份，遊戲裡會同時有兩個；換掉別的造型更糟
    if (opts.replace && (!old || (old.loader || 'xxmi') !== loader)) {
      throw new Error(opts.updateOnly ? '找不到原本安裝的版本，請按「安裝…」自己選位置' : '找不到要取代的 MOD（可能已經移走或換過版本）。取消勾選「取代」，就會另外裝一份');
    }
    // 「全部安裝更新」：有可執行檔的要逐一看過
    if (opts.updateOnly && j.analysis.executables.length) throw new Error('含有可執行檔，請按「安裝…」確認');
    // 一包多個版本時只裝選的那一個
    let analysis = j.analysis;
    if (opts.variant) {
      if (!analysis.variants.includes(opts.variant)) throw new Error('找不到這個版本');
      analysis = installer.analyze(path.join(analysis.root, opts.variant));
    }
    if (j.meta) j.meta = { ...j.meta, variant: opts.variant || undefined };
    // 自己下載的新版取代有線上來源的：來源留著，但不知道是頁面上的哪個檔案（和「連結線上來源」選不確定一樣）
    const from = !j.meta && old ? installedMeta(old.path) : null;
    const meta = j.meta || (from?.source && from.modId ? { source: from.source, modId: from.modId, name: from.name, url: from.url, linked: true, unsure: true, fileId: null, fileName: '', version: '', updatedAt: Date.now(), ...(opts.variant && { variant: opts.variant }) } : null);
    // 這次取代的是哪一個，裝好才記到工作上：失敗（遊戲開著）時先記了，再按一次會對到工作原本記的那一個，換掉別的 MOD
    const replaced = old ? { replacePath: old.path, replaceLoader: old.loader === 'eff' ? 'eff' : null } : null;
    if (loader === 'eff') return installEff(j, opts, analysis, old?.path || null, replaced, meta);
    const root = ctx.modsDirFor(j.gameId);
    if (!fs.existsSync(root)) throw new Error(`找不到 Mods 資料夾：${root}。請先用 XXMI Launcher 啟動一次這個遊戲（它會建立資料夾），或到「設定」確認 XXMI 的位置`);
    update(j, { status: 'installing', error: undefined }); // 上次安裝失敗的訊息不要留到「已安裝」
    try {
      let categoryDir;
      let folderName = enabledName(opts.folderName);
      const scanOpts = { ...(ctx.scanOptions?.(j.gameId) || {}), matchCharacter: ctx.matcherFor(j.gameId).matchCharacter };
      if (old) {
        categoryDir = path.dirname(old.path); // 更新裝回原本的位置，不另外建角色資料夾
      } else if (opts.charId) {
        const { c, byId } = ctx.matcherFor(j.gameId);
        const ch = c && byId.get(String(opts.charId));
        if (!ch) throw new Error('找不到角色資料');
        const name = scanner.characterFolder(root, ch, scanOpts);
        categoryDir = fs.existsSync(path.join(root, name)) ? path.join(root, name) : scanner.createCategory(root, name, ch.avatar);
      } else if (opts.categoryName) {
        scanner.assertCategory(root, opts.categoryName, scanOpts);
        categoryDir = scanner.createCategory(root, opts.categoryName, null);
      } else {
        categoryDir = root; // 不分類
        folderName = scanner.looseName(analysis.root, installer.sanitizeEntryPath(folderName || analysis.rootName).split(path.sep).pop(), scanOpts);
      }
      const { onWarn, finish } = afterInstall(j, meta);
      const target = await installer.installAsync({ holdRoot: dirs().staging,
        onWarn,
        modsRoot: root,
        categoryDir,
        analysis,
        folderName,
        excludeExecutables: opts.excludeExecutables !== false,
        replacePath: old?.path || null,
        backupDir: path.join(dirs().backups, j.gameId),
        onPlan: (p) => plan(j, analysis, { ...p, meta }),
        meta,
        backupNote: { gameId: j.gameId },
      });
      // 裝好了才停用其他的：先停用的話，安裝失敗時整個分類會變成全部停用
      const note = opts.disableOthers ? await disableOthers(j.gameId, root, target) : undefined;
      await finish(target, analysis, { note, ...replaced });
      return target;
    } catch (e) {
      j._plan = undefined;
      const err = isDiskFull(e) ? new Error(diskFullText(j)) : e;
      update(j, { status: 'ready', error: err.message });
      throw err;
    }
  });

  /**
   * MOD 已經搬進遊戲資料夾之後的收尾。做不到的只寫在完成的項目上，不能變成「安裝失敗」：
   * 使用者會再按一次，結果找不到檔案，或裝成兩份
   */
  function afterInstall(j, meta) {
    const failed = new Set();
    const notes = [];
    const finish = async (target, analysis, patch) => {
      if (patch.note) notes.push(patch.note);
      backups.autoPrune(dirs().backups, ctx.getSettings().backupKeep, shell.trashItem).catch(() => {});
      // 壓縮檔裡沒有圖片時，存一張線上預覽圖（使用者自己換過的預覽圖已經帶過來，不要蓋掉）
      try {
        if (!analysis.hasImage && j.thumb && !scanner.customCover(target)) await saveThumb(j.thumb, target);
      } catch (e) { console.warn('下載預覽圖失敗：', e); }
      cleanup(j);
      // 清掉暫存後磁碟可能有空間了，再記一次
      if (failed.has('meta')) try { installer.writeMeta(target, meta); failed.delete('meta'); } catch { /* 下面會說 */ }
      if (failed.has('meta')) notes.push('MOD 裝好了，但沒有記到線上來源，之後不會提醒更新；可以在 MOD 卡片按「連結線上來源…」補上');
      if (failed.has('cover')) notes.push('MOD 裝好了，但裡面的 _cover 圖片沒有改名，可能會被當成分類資料夾');
      j._plan = undefined;
      annotateMemo.delete(j.gameId);
      update(j, { ...patch, status: 'done', installedPath: target, note: notes.join('；') || undefined });
    };
    return { onWarn: (kind) => failed.add(kind), finish };
  }

  /** 停用同一個分類裡的其他 MOD（可以復原）；有沒停用到的就回傳說明，MOD 已經裝好，不算安裝失敗 */
  async function disableOthers(gameId, root, target) {
    try {
      if (scanner.isLoose(root, target)) return undefined;
      const dir = path.dirname(target);
      const others = fs.readdirSync(dir, { withFileTypes: true })
        .filter((e) => e.isDirectory() && !scanner.isDisabledName(e.name)).map((e) => path.join(dir, e.name)).filter((p) => !installed.samePath(p, target));
      if (!others.length) return undefined;
      const { errors } = await ctx.disableMods(gameId, others, `安裝「${path.basename(target).replace(/^DISABLED_?/i, '')}」時停用 ${others.length} 個 MOD`);
      return errors.length ? `MOD 裝好了，但有 ${errors.length} 個其他的 MOD 沒有停用：${errors[0]}` : undefined;
    } catch (e) {
      return `MOD 裝好了，但其他的 MOD 沒有停用：${humanize(e)}`;
    }
  }

  /** 終末地的 EFF MOD：直接放到 <遊戲>/plugin/mods/<資料夾>（EFF 依內容判斷角色，不用分類資料夾） */
  async function installEff(j, opts, analysis, replacePath, replaced, meta) {
    if (j.gameId !== 'EFMI') throw new Error('只有終末地支援 EFF');
    const dir = ctx.effGameDir?.();
    const st = dir ? eff.status(dir) : null;
    if (!st?.gameFound) throw new Error('找不到終末地的遊戲資料夾，請到「設定」指定 EFF 遊戲資料夾');
    if (!st.installed) throw new Error('這台電腦還沒安裝 EFF，請先到「本機 MOD → EFF」安裝 EFF');
    const p = eff.effPaths(dir);
    update(j, { status: 'installing', error: undefined });
    try {
      fs.mkdirSync(p.mods, { recursive: true });
      const folderName = installer.sanitizeEntryPath(enabledName(opts.folderName) || analysis.rootName).split(path.sep).pop();
      // 不取代時先挑一個在 mods 與 mods_disabled 都沒用過的名稱
      const categoryDir = p.mods;
      const { onWarn, finish } = afterInstall(j, meta);
      const target = await installer.installAsync({ holdRoot: dirs().staging,
        onWarn,
        modsRoot: p.plugin, // 取代的舊版可能在 mods_disabled（停用中），兩邊都在 plugin 底下
        categoryDir,
        analysis,
        folderName: replacePath ? folderName : path.basename(eff.uniqueModTarget(dir, folderName)),
        excludeExecutables: opts.excludeExecutables !== false,
        replacePath,
        backupDir: path.join(dirs().backups, 'EFF'),
        onPlan: (x) => plan(j, analysis, { ...x, meta }, 'eff'),
        meta,
        backupNote: { gameId: 'EFF' },
      });
      await finish(target, analysis, { installedLoader: 'eff', ...replaced });
      return target;
    } catch (e) {
      j._plan = undefined;
      const err = isDiskFull(e) ? new Error(diskFullText(j)) : e;
      update(j, { status: 'ready', error: err.message });
      throw err;
    }
  }

  function plan(j, analysis, p, loader = 'xxmi') {
    j._plan = { ...p, loader, sourceRel: path.relative(j.stagingDir, analysis.root) };
    persist();
  }

  // ---- 上次沒做完的工作：讀回清單。下載不自動開始；解壓好的回到可安裝 ----
  function restore() {
    const { records, readable, busy } = store.load(storeFile());
    unread = Boolean(busy);
    const extract = []; // 要重新解壓的，排隊一個一個來
    for (const r of records) {
      const { archiveName, stagingName, md5, staged, plan: installPlan, ...fields } = r;
      const j = { received: 0, total: 0, ...fields };
      // 1.0.12 以前的清單只憑網頁決定要取代誰，同一頁的別的檔案也會被換掉：改成讓使用者在安裝視窗選
      if (j.replacePath && !j.replaceOf) Object.assign(j, installed.replaceFields(null));
      if (md5) j._opts = { md5 };
      const downloadDir = path.join(dirs().downloads, j.id);
      if (archiveName && fs.existsSync(path.join(downloadDir, archiveName))) j.archivePath = path.join(downloadDir, archiveName);
      const stagingDir = stagingName ? path.join(dirs().staging, stagingName) : null;
      if (j.source !== 'local') j._getUrl = linkFor(j);
      jobs.set(j.id, j);
      let status = j.status;

      if (status === 'installing') {
        const root = installPlan?.loader === 'eff'
          ? (ctx.effGameDir?.() ? eff.effPaths(ctx.effGameDir()).plugin : null)
          : ctx.modsDirFor(j.gameId);
        const state = root ? store.recoverInstall(installPlan, { modsRoot: root, stagingDir, backupsRoot: dirs().backups }) : 'broken';
        if (state === 'done') {
          const meta = path.join(installPlan.target, '.modhub.json');
          const origin = j.meta || installPlan.meta;
          try { if (origin && !fs.existsSync(meta)) fs.writeFileSync(meta, JSON.stringify({ ...origin, installedAt: new Date().toISOString() }, null, 2), 'utf8'); } catch {}
          cleanup(j);
          Object.assign(j, { status: 'done', installedPath: installPlan.target, installedLoader: installPlan.loader === 'eff' ? 'eff' : undefined, error: undefined });
          continue;
        }
        if (state === 'broken') {
          Object.assign(j, { status: 'error', broken: true, stagingDir, _plan: installPlan, error: `上次安裝到一半 ModHub 就關掉了，請檢查「${installPlan?.target || 'Mods 資料夾'}」是否完整（被取代的舊版可以在「設定 → 備份」還原），確認後移除這一項` });
          continue;
        }
        status = 'ready';
      }
      if (j.broken) { Object.assign(j, { stagingDir, _plan: installPlan }); continue; }

      if (status === 'ready' && stagingDir) {
        try {
          const analysis = installer.analyze(stagingDir);
          if (stagedSize(analysis) === staged) {
            Object.assign(j, { status: 'ready', stagingDir, analysis, _staged: staged });
            settled.add(`${j.id}:ready`); // 上次通知過了
            continue;
          }
        } catch {} // 暫存資料夾不見了或不完整：往下重新解壓
      }

      if (r.status === 'ready' || r.status === 'installing') settled.add(`${j.id}:ready`); // 重新解壓好也不用再通知一次
      const hasArchive = j.source === 'local' ? fs.existsSync(j.localPath) : Boolean(j.archivePath);
      const wasError = status === 'error' && !j.needPassword;
      if (j.needPassword && hasArchive) { Object.assign(j, { status: 'error' }); settled.add(`${j.id}:error`); continue; }
      if (hasArchive && !wasError) {
        Object.assign(j, { status: 'extracting', error: undefined });
        extract.push(j);
        continue;
      }
      if (j.source === 'local') {
        Object.assign(j, { status: 'error', needPassword: undefined, error: `找不到原本的壓縮檔（可能被移走或刪除）：${j.localPath}。移除這一項，再把檔案拖進 ModHub` });
        continue;
      }
      // 沒下載完
      j.received = store.partialSize(downloadDir);
      j.needPassword = undefined;
      if (!wasError) Object.assign(j, { status: 'paused', error: undefined, note: '上次沒下載完，按「繼續」接著下載' });
      else settled.add(`${j.id}:error`);
      // 檔案已經抓完（只是解壓沒成功）的不需要新連結
      if (j.source === 'nexus' && !j.archivePath && !isPremium()) Object.assign(j, needsLinkState(j));
    }
    // 只刪沒有工作在用的暫存；清單讀不出來時寧可先留著
    if (readable) {
      const list = [...jobs.values()].filter(store.keepable);
      store.removeOrphans(dirs().downloads, new Set(list.map((j) => j.id)));
      store.removeOrphans(dirs().staging, new Set(list.filter((j) => j.stagingDir).map((j) => path.basename(j.stagingDir))));
      persist();
    }
    extract.reduce((chain, j) => chain.then(() => (jobs.has(j.id) ? prepare(j, j._getUrl, j._opts) : null)), Promise.resolve())
      .catch((e) => console.warn('重新解壓失敗：', e));
    if (unread) persist(); // 清單被占用：排好之後重讀
    listRead = true;
  }
  let restored = false;
  const startRestore = () => {
    if (restored) return;
    restored = true;
    try { restore(); } catch (e) { console.warn('讀回下載清單失敗：', e); }
  };
  if (!ctx.deferRestore) startRestore();

  const hasActiveJobs = () => [...jobs.values()].some((j) => ['queued', 'downloading', 'verifying', 'extracting', 'installing'].includes(j.status));
  /** 清單上還要用的暫存（待安裝、暫停、可以重試的）；清單還沒讀回來就回傳 null，不能當成都沒在用 */
  const tempInUse = () => {
    if (!listRead || unread) return null;
    const list = [...jobs.values()].filter(store.keepable);
    return {
      downloads: new Set([...list, ...carried].map((j) => j.id)),
      staging: new Set([...list.filter((j) => j.stagingDir).map((j) => path.basename(j.stagingDir)), ...carried.map((r) => r.stagingName).filter(Boolean)]),
    };
  };
  return { handleNxm, hasActiveJobs, tempInUse, startRestore };
}

module.exports = { register, ALLOWED_EXTERNAL };

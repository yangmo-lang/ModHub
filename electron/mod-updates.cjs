// 本機 MOD 一鍵檢查更新：讀 .modhub.json 記錄的來源，問 GameBanana / Nexus 最新的更新時間
// 結果存在 %APPDATA%\modhub\mod-updates.json（每個遊戲分開），重開程式後卡片上的「有更新」還在
const path = require('node:path');
const { readJson, writeJson, writeJsonQuiet, isObject } = require('./json-store.cjs');
const { isTransient } = require('./net.cjs');

// 線上列表也是用這個規則（electron/online.cjs annotate）：遠端更新時間比安裝時記錄的晚 1 分鐘以上
const GRACE_MS = 60000;

function isNewer(remoteUpdatedAt, localUpdatedAt) {
  return Boolean(remoteUpdatedAt && localUpdatedAt && remoteUpdatedAt > localUpdatedAt + GRACE_MS);
}

/**
 * 頁面更新了，但使用者裝的那個檔案呢？state：
 * - same：檔案沒變（作者只改了說明，或上傳了別的造型）→ 不算有更新
 * - new：有同一個檔案的新版 → 算有更新
 * - choose：原本的檔案不在頁面上，分不出該換哪一個 → 算有更新，但要使用者選
 * - unsure：連結來源時就不知道裝的是哪一個 → 只提示頁面有更新
 */
const updatable = (state) => state === 'new' || state === 'choose';

/**
 * 檢查一批 MOD
 * @param installed [{ path, name, origin: { source, modId, fileId, fileName, updatedAt, version, md5, unsure } }]
 * @param remote    async ({ source, modId }) => { updatedAt, version, name, files? }
 * @param o.filesOf async ({ source, modId }) => files：頁面比較新、而且 remote 沒給檔案清單時才問
 * @param o.known   (mod) => 上次的結果：頁面沒再變過就不用重問檔案清單
 * @returns { [path]: { source, modId, fileId, hasUpdate, state?, newFile?, remoteUpdatedAt, remoteVersion, localVersion, error? } }
 */
async function checkAll(installed, remote, { concurrency = 4, onProgress, filesOf, known } = {}) {
  // 同一頁可能裝了好幾個檔案：頁面只問一次
  const asked = new Map();
  const once = (kind, origin, fn) => {
    const key = `${kind}|${origin.source}:${origin.modId}`;
    if (!asked.has(key)) asked.set(key, Promise.resolve().then(() => fn({ source: origin.source, modId: String(origin.modId) })));
    return asked.get(key);
  };
  const queue = installed.filter((m) => m.origin && (m.origin.source === 'gamebanana' || m.origin.source === 'nexus') && m.origin.modId);
  const out = {};
  const total = queue.length; // 先記總數：同時有好幾個在查，用 done + 剩下的會漏算查詢中的
  let done = 0;
  let offline = 0; // 因為連不上而失敗的個數
  let netError = '';
  let busyError = ''; // 連得上，但對方回 429 / 5xx
  let limited = false;
  const consec429 = new Map(); // 各來源連續 429 次數，達 2 次即熔斷該來源避免長時間重試風暴
  const tripped = new Set();
  const worker = async () => {
    while (queue.length) {
      const m = queue.shift();
      const src = m.origin.source;
      const base = { source: src, modId: String(m.origin.modId), fileId: m.origin.fileId || null, name: m.name, localVersion: m.origin.version || '', localUpdatedAt: m.origin.updatedAt || 0 };
      if (tripped.has(src)) {
        offline++;
        out[m.path] = { ...base, hasUpdate: false, offline: true, error: busyError || 'HTTP 429' };
        done++;
        onProgress?.({ done, total });
        continue;
      }
      try {
        const r = await once('info', m.origin, remote);
        consec429.set(src, 0);
        const res = { ...base, hasUpdate: isNewer(r.updatedAt, m.origin.updatedAt), remoteUpdatedAt: r.updatedAt || 0, remoteVersion: r.version || '' };
        if (res.hasUpdate) {
          const old = known?.(m);
          const files = r.files || (old?.state && old.remoteUpdatedAt === res.remoteUpdatedAt ? null : filesOf && await once('files', m.origin, filesOf));
          if (files) Object.assign(res, stateOf(files, m.origin));
          else if (old?.state) Object.assign(res, { state: old.state, newFile: old.newFile });
          if (res.state) res.hasUpdate = updatable(res.state);
        }
        out[m.path] = res;
      } catch (e) {
        out[m.path] = { ...base, hasUpdate: false, error: String(e?.message || e) };
        if (isTransient(e) || e?.temporary) { // temporary：來源自己知道是整站擋下連線（sources/nexus.cjs）
          offline++;
          out[m.path].offline = true;
          const status = Number(e.status || /^HTTP (\d{3})/.exec(out[m.path].error)?.[1]) || 0;
          if (status) busyError = out[m.path].error; else netError = out[m.path].error;
          if (status === 429) {
            limited = true;
            const n = (consec429.get(src) || 0) + 1;
            consec429.set(src, n);
            if (n >= 2) tripped.add(src);
          }
        }
      }
      done++;
      onProgress?.({ done, total });
    }
  };
  await Promise.all(Array.from({ length: Math.max(1, concurrency) }, worker));
  // 一個都沒連上就是沒網路：整次算失敗，不要說成「查不到（可能已下架）」，也不要蓋掉上次的結果
  // 有任何一個收到 HTTP 回應，網路就是通的：是對方限流或忙線，叫使用者檢查網路沒有用
  if (total && offline === total && busyError) throw new Error(!/^HTTP/.test(busyError) ? busyError : `${limited ? '查詢太頻繁，網站暫時限制了' : '網站忙線中'}，請過幾分鐘再試（${busyError}）`);
  if (total && offline === total) throw new Error(netError.startsWith('連') ? netError : `連不上伺服器，請檢查網路後再試（${netError}）`);
  return out;
}

/** 去掉副檔名，和 GameBanana 替重複檔名補的尾碼（packages_599fd.zip；要有數字才算，_faded 這種是單字） */
const bareName = (name) => String(name || '')
  .toLowerCase()
  .replace(/\.(zip|7z|rar)$/i, '')
  .replace(/_(?=[a-f]*\d)[0-9a-f]{5}$/, '');

/** 檔名去掉版本號與副檔名，用來找「同一個檔案的新版」：Firefly_v1.2.zip → firefly */
function fileStem(name) {
  return bareName(name)
    .replace(/[\s_.-]*v?\d+([._-]\d+)*[a-z]?$/i, '')
    .replace(/[\s_.-]+/g, '');
}

/** 檔案的版本 [2, 0]；沒寫就 null。作者填的欄位優先，其次檔名尾巴 */
function versionOf(f) {
  const own = /\d+(?:\.\d+)*/.exec(String(f?.version || ''));
  if (own) return { from: 'field', nums: own[0].split('.').map(Number) };
  const tail = /v?(\d+(?:[._-]\d+)*)[a-z]?$/i.exec(bareName(f?.name));
  return tail ? { from: 'name', nums: tail[1].split(/[._-]/).map(Number) } : null;
}
/** a 的版本號比 b 小；寫法不同（一個填欄位、一個在檔名）就不比 */
function isLower(a, b) {
  const [x, y] = [versionOf(a), versionOf(b)];
  if (!x || !y || x.from !== y.from) return false;
  for (let i = 0; i < Math.max(x.nums.length, y.nums.length); i++) {
    const d = (x.nums[i] || 0) - (y.nums[i] || 0);
    if (d) return d < 0;
  }
  return false;
}

/**
 * 拿裝著的檔案和頁面上目前的檔案比。寧可說「沒變」或請使用者選，也不要猜：
 * 同一頁常放好幾個造型，檔名只差一個數字（實際遇過 …_10.zip 是原版、…_20.zip 是另一個造型，同時上傳）
 * @param files  頁面上的檔案 [{ id, name, date, version, md5, category }]
 * @param origin 安裝時記的 { fileId, fileName, version, md5, unsure }
 * @returns { state: 'same' | 'new' | 'choose' | 'unsure', file?: 新檔, candidates: 可以選的檔案 }
 */
function compareFiles(files, origin = {}) {
  // Nexus 的作者會把舊版留在「Old files」：那些不是新版
  const live = (files || []).filter((f) => f.category !== 'OLD_VERSION');
  const candidates = [...live].sort((a, b) => (b.date || 0) - (a.date || 0));
  if (origin.unsure) return { state: 'unsure', candidates };
  if (!candidates.length) return { state: 'same', candidates };
  if (!origin.fileId) return { state: 'choose', candidates };
  const cur = (files || []).find((f) => String(f.id) === String(origin.fileId));
  if (cur && live.includes(cur) && origin.md5 && cur.md5 && origin.md5.toLowerCase() !== cur.md5.toLowerCase()) return { state: 'new', file: cur, candidates }; // 同一個檔案換了內容
  if (cur) {
    const stem = fileStem(cur.name || origin.fileName);
    const newer = stem ? candidates.filter((f) => f !== cur && fileStem(f.name) === stem && isNewer(f.date, cur.date || origin.updatedAt) && !isLower(f, cur)) : [];
    // 原檔還在、檔名只差尾巴一個單純的數字或編號（skin_10 / skin_20、acheron_1a / _1b、2k / 4k）：可能是另一個造型，不是新版
    // 寫成 v2、1.2，或有填版本欄位的才確定是版本
    const sure = (f) => /\d/.test(f.version || '') || /(?:^|[^a-z])v\d+[a-z]?$|\d[._-]\d+[a-z]?$/i.test(bareName(f.name));
    const vague = (f) => !sure(f) && /\d[a-z]?$/i.test(bareName(f.name));
    if (newer.length === 1 && live.includes(cur) && (vague(newer[0]) || (vague(cur) && !sure(newer[0])))) return { state: 'choose', candidates };
    if (newer.length === 1) return { state: 'new', file: newer[0], candidates };
    if (newer.length > 1) return { state: 'choose', candidates };
    if (live.includes(cur)) return { state: 'same', candidates };
  }
  // 原本的檔案不在了：只剩一個時就是它（安裝前會寫出新舊檔名），不只一個就請使用者選
  return candidates.length === 1 ? { state: 'new', file: candidates[0], candidates } : { state: 'choose', candidates };
}

/** 檢查結果裡要存的部分 */
function stateOf(files, origin) {
  const { state, file } = compareFiles(files, origin);
  return { state, ...(file && { newFile: { id: file.id, name: file.name, version: file.version || '' } }) };
}

function storeFile(userDataDir) {
  return path.join(userDataDir, 'mod-updates.json');
}

/** 顯示用：暫時讀不到就當沒有。讀完要寫回去的用 loadForSave */
function loadStore(userDataDir) {
  return readJson(storeFile(userDataDir), () => ({}), { validate: isObject, soft: true });
}
/** 要寫回去的：讀不到就丟錯，不能拿空的蓋掉其他遊戲的結果和「略過這一版」 */
const loadForSave = (userDataDir) => readJson(storeFile(userDataDir), () => ({}), { validate: isObject });

const pageKey = (o) => `${o.source}:${o.modId}`;
const fileKey = (o) => `${pageKey(o)}:${o.fileId || ''}`;

/**
 * 在上次的結果裡找某個 MOD 的那一筆：先看路徑，改名或搬移過就用來源＋檔案找回來。
 * 同一頁裝了兩個檔案時，不能拿另一個檔案的結果來用
 * @returns (path, { source, modId, fileId }) => 結果 | undefined
 */
function finder(results = {}) {
  const list = Object.values(results || {});
  const group = (key) => {
    const m = new Map();
    for (const v of list) {
      const k = key(v);
      let arr = m.get(k);
      if (!arr) { arr = []; m.set(k, arr); }
      arr.push(v);
    }
    return m;
  };
  const byFile = group(fileKey);
  const byPage = group(pageKey);
  return (p, o) => {
    const at = results?.[p];
    // 1.0.12 以前的結果沒記 fileId：那一頁只有一筆時才算數
    const fits = (v) => v && pageKey(v) === pageKey(o) && (v.fileId === undefined ? byPage.get(pageKey(o)).length === 1 : (v.fileId || '') === (o.fileId || ''));
    if (fits(at)) return at;
    return byFile.get(fileKey(o))?.find(fits) || byPage.get(pageKey(o))?.find((v) => v.fileId === undefined && fits(v));
  };
}

/** 存這次的檢查結果；檔案被占用就不存（下次檢查再存），仍回傳這次的結果給畫面用 */
function saveResult(userDataDir, gameId, results) {
  let all;
  try { all = loadForSave(userDataDir); } catch (e) {
    console.warn('檢查更新的結果沒有存到：', e);
    return { checkedAt: Date.now(), results };
  }
  // 這次剛好連不上的（例如只有 Nexus 掛了）：沿用上次查到的「有更新」，不要讓標記消失
  const find = finder(all[gameId]?.results);
  for (const [p, v] of Object.entries(results)) {
    const old = v.offline && find(p, v);
    if (old) Object.assign(v, { hasUpdate: old.hasUpdate, remoteUpdatedAt: old.remoteUpdatedAt, remoteVersion: old.remoteVersion, state: old.state, newFile: old.newFile });
  }
  all[gameId] = { checkedAt: Date.now(), results, skipped: all[gameId]?.skipped, skippedFiles: all[gameId]?.skippedFiles };
  writeJsonQuiet(storeFile(userDataDir), all);
  return all[gameId];
}

/** 按「更新」時才發現檔案其實沒變：把結果補進存檔，卡片上的「有更新」就會消失 */
function noteResult(userDataDir, gameId, mod, patch) {
  let all;
  try { all = loadForSave(userDataDir); } catch { return; }
  if (!all[gameId]) return;
  const base = { source: mod.origin.source, modId: String(mod.origin.modId), fileId: mod.origin.fileId || null, name: mod.name };
  all[gameId].results = { ...all[gameId].results, [mod.path]: { ...base, ...patch, hasUpdate: updatable(patch.state) } };
  writeJsonQuiet(storeFile(userDataDir), all);
}

/** 新版是哪個檔案；作者沿用同一個編號換內容時分不出版本，不記（照更新時間判斷） */
const fileSign = (r, origin) => (r.newFile?.id && String(r.newFile.id) !== String(origin.fileId || '') ? `${r.newFile.id}:${r.newFile.version || ''}` : '');

/**
 * 略過這一版：記下線上版本的更新時間，作者之後再更新才會再提醒（不是永遠忽略）
 * @param on false = 取消略過
 */
function skipUpdate(userDataDir, gameId, origin, on = true) {
  const all = loadForSave(userDataDir); // 讀不到就丟錯：使用者按了「略過」，沒存到要讓他知道
  const r = finder(all[gameId]?.results)('', origin);
  if (!r) return false;
  const skipped = { ...all[gameId].skipped };
  const skippedFiles = { ...all[gameId].skippedFiles }; // 略過的是哪個檔案：作者之後只改網頁說明，不要又提醒
  const file = fileSign(r, origin);
  if (on) { skipped[fileKey(origin)] = r.remoteUpdatedAt; if (file) skippedFiles[fileKey(origin)] = file; else delete skippedFiles[fileKey(origin)]; } else { delete skipped[fileKey(origin)]; delete skipped[pageKey(origin)]; delete skippedFiles[fileKey(origin)]; } // pageKey 是 1.0.12 以前的寫法
  all[gameId] = { ...all[gameId], skipped, skippedFiles };
  writeJson(storeFile(userDataDir), all);
  return true;
}

/**
 * 讀上次的結果，並對照目前的 MOD：
 * - MOD 已不在 → 拿掉
 * - 已經更新過（.modhub.json 的 updatedAt 追上遠端）→ hasUpdate 改成 false
 * @param r 剛查到的結果（saveResult 的回傳值）；沒給就讀存檔
 */
function currentResult(userDataDir, gameId, installed, r = loadStore(userDataDir)[gameId]) {
  if (!r) return { checkedAt: 0, results: {} };
  const results = {};
  const find = finder(r.results);
  for (const m of installed) {
    const v = m.origin && find(m.path, m.origin);
    if (!v) continue;
    const seen = Math.max(r.skipped?.[fileKey(m.origin)] || 0, r.skipped?.[pageKey(m.origin)] || 0) >= v.remoteUpdatedAt
      || Boolean(fileSign(v, m.origin) && r.skippedFiles?.[fileKey(m.origin)] === fileSign(v, m.origin));
    const newer = isNewer(v.remoteUpdatedAt, m.origin.updatedAt) && !seen;
    // pageUpdated：頁面有更新，但裝的檔案沒變（或不知道裝的是哪一個）
    results[m.path] = { ...v, hasUpdate: Boolean(v.hasUpdate && newer), ...(v.state && !updatable(v.state) && { pageUpdated: newer }), localVersion: m.origin.version || '' };
  }
  return { checkedAt: r.checkedAt, results };
}

module.exports = { GRACE_MS, isNewer, checkAll, bareName, fileStem, compareFiles, stateOf, finder, loadStore, saveResult, noteResult, skipUpdate, currentResult };

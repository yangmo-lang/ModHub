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
 * 檢查一批 MOD
 * @param installed [{ path, name, origin: { source, modId, updatedAt, version } }]
 * @param remote    async ({ source, modId }) => { updatedAt, version, name }
 * @returns { [path]: { source, modId, hasUpdate, remoteUpdatedAt, remoteVersion, localVersion, error? } }
 */
async function checkAll(installed, remote, { concurrency = 4, onProgress } = {}) {
  const queue = installed.filter((m) => m.origin && (m.origin.source === 'gamebanana' || m.origin.source === 'nexus') && m.origin.modId);
  const out = {};
  const total = queue.length; // 先記總數：同時有好幾個在查，用 done + 剩下的會漏算查詢中的
  let done = 0;
  let offline = 0; // 因為連不上而失敗的個數
  let netError = '';
  let busyError = ''; // 連得上，但對方回 429 / 5xx
  let limited = false;
  const worker = async () => {
    while (queue.length) {
      const m = queue.shift();
      const base = { source: m.origin.source, modId: String(m.origin.modId), name: m.name, localVersion: m.origin.version || '', localUpdatedAt: m.origin.updatedAt || 0 };
      try {
        const r = await remote({ source: m.origin.source, modId: String(m.origin.modId) });
        out[m.path] = { ...base, hasUpdate: isNewer(r.updatedAt, m.origin.updatedAt), remoteUpdatedAt: r.updatedAt || 0, remoteVersion: r.version || '' };
      } catch (e) {
        out[m.path] = { ...base, hasUpdate: false, error: String(e?.message || e) };
        if (isTransient(e)) {
          offline++;
          out[m.path].offline = true;
          const status = Number(e.status || /^HTTP (\d{3})/.exec(out[m.path].error)?.[1]) || 0;
          if (status) busyError = out[m.path].error; else netError = out[m.path].error;
          if (status === 429) limited = true;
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

/** 檔名去掉版本號與副檔名，用來找「同一個檔案的新版」：Firefly_v1.2.zip → firefly */
function fileStem(name) {
  return String(name || '')
    .toLowerCase()
    .replace(/\.(zip|7z|rar)$/i, '')
    .replace(/[\s_.-]*v?\d+([._-]\d+)*[a-z]?$/i, '')
    .replace(/[\s_.-]+/g, '');
}

/**
 * 更新時要下載哪個檔案：
 * 1. 和原本安裝的檔名（去掉版本號）相同的最新檔案
 * 2. 原本的檔案還在 → 沿用
 * 3. 否則日期最新的檔案
 */
function pickUpdateFile(files, origin = {}) {
  if (!files?.length) return null;
  const byDate = [...files].sort((a, b) => (b.date || 0) - (a.date || 0));
  const stem = fileStem(origin.fileName);
  if (stem) {
    const same = byDate.find((f) => fileStem(f.name) === stem);
    if (same) return same;
  }
  if (origin.fileId) {
    const keep = files.find((f) => f.id === String(origin.fileId));
    if (keep && byDate.length === 1) return keep;
  }
  return byDate[0];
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

/** 存這次的檢查結果；檔案被占用就不存（下次檢查再存），仍回傳這次的結果給畫面用 */
function saveResult(userDataDir, gameId, results) {
  let all;
  try { all = loadForSave(userDataDir); } catch (e) {
    console.warn('檢查更新的結果沒有存到：', e);
    return { checkedAt: Date.now(), results };
  }
  // 這次剛好連不上的（例如只有 Nexus 掛了）：沿用上次查到的「有更新」，不要讓標記消失
  const prev = new Map(Object.values(all[gameId]?.results || {}).map((v) => [`${v.source}:${v.modId}`, v]));
  for (const v of Object.values(results)) {
    const old = v.offline && prev.get(`${v.source}:${v.modId}`);
    if (old) Object.assign(v, { hasUpdate: old.hasUpdate, remoteUpdatedAt: old.remoteUpdatedAt, remoteVersion: old.remoteVersion });
  }
  all[gameId] = { checkedAt: Date.now(), results, skipped: all[gameId]?.skipped };
  writeJsonQuiet(storeFile(userDataDir), all);
  return all[gameId];
}

/**
 * 略過這一版：記下線上版本的更新時間，作者之後再更新才會再提醒（不是永遠忽略）
 * @param on false = 取消略過
 */
function skipUpdate(userDataDir, gameId, { source, modId }, on = true) {
  const all = loadForSave(userDataDir); // 讀不到就丟錯：使用者按了「略過」，沒存到要讓他知道
  const key = `${source}:${modId}`;
  const r = Object.values(all[gameId]?.results || {}).find((v) => `${v.source}:${v.modId}` === key);
  if (!r) return false;
  const skipped = { ...all[gameId].skipped };
  if (on) skipped[key] = r.remoteUpdatedAt; else delete skipped[key];
  all[gameId] = { ...all[gameId], skipped };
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
  const byKey = new Map(installed.filter((m) => m.origin).map((m) => [`${m.origin.source}:${m.origin.modId}`, m]));
  for (const v of Object.values(r.results || {})) {
    const m = byKey.get(`${v.source}:${v.modId}`);
    if (!m) continue; // 改名或移動後路徑會變，用來源 + modId 找回來
    results[m.path] = { ...v, hasUpdate: v.hasUpdate && isNewer(v.remoteUpdatedAt, m.origin.updatedAt) && !(r.skipped?.[`${v.source}:${v.modId}`] >= v.remoteUpdatedAt), localVersion: m.origin.version || '' };
  }
  return { checkedAt: r.checkedAt, results };
}

module.exports = { GRACE_MS, isNewer, checkAll, fileStem, pickUpdateFile, loadStore, saveResult, skipUpdate, currentResult };

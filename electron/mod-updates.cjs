// 本機 MOD 一鍵檢查更新：讀 .modhub.json 記錄的來源，問 GameBanana / Nexus 最新的更新時間
// 結果存在 %APPDATA%\modhub\mod-updates.json（每個遊戲分開），重開程式後卡片上的「有更新」還在
const path = require('node:path');
const { readJson, writeJson, isObject } = require('./json-store.cjs');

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
  const worker = async () => {
    while (queue.length) {
      const m = queue.shift();
      const base = { source: m.origin.source, modId: String(m.origin.modId), name: m.name, localVersion: m.origin.version || '', localUpdatedAt: m.origin.updatedAt || 0 };
      try {
        const r = await remote({ source: m.origin.source, modId: String(m.origin.modId) });
        out[m.path] = { ...base, hasUpdate: isNewer(r.updatedAt, m.origin.updatedAt), remoteUpdatedAt: r.updatedAt || 0, remoteVersion: r.version || '' };
      } catch (e) {
        out[m.path] = { ...base, hasUpdate: false, error: String(e?.message || e) };
      }
      done++;
      onProgress?.({ done, total });
    }
  };
  await Promise.all(Array.from({ length: Math.max(1, concurrency) }, worker));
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

function loadStore(userDataDir) {
  return readJson(storeFile(userDataDir), () => ({}), { validate: isObject });
}

function saveResult(userDataDir, gameId, results) {
  const all = loadStore(userDataDir);
  all[gameId] = { checkedAt: Date.now(), results, skipped: all[gameId]?.skipped };
  writeJson(storeFile(userDataDir), all);
  return all[gameId];
}

/**
 * 略過這一版：記下線上版本的更新時間，作者之後再更新才會再提醒（不是永遠忽略）
 * @param on false = 取消略過
 */
function skipUpdate(userDataDir, gameId, { source, modId }, on = true) {
  const all = loadStore(userDataDir);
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
 */
function currentResult(userDataDir, gameId, installed) {
  const r = loadStore(userDataDir)[gameId];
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

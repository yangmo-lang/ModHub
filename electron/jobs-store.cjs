// 下載 / 安裝清單跨重啟保留（%APPDATA%\modhub\download-jobs.json）
// 只存重建工作需要的資料：來源、modId、fileId、檔名、大小、建議分類、狀態…
// 金鑰、下載連結（含 nxm 的 key / expires）、壓縮檔密碼一律不寫進去。
// 暫存位置只存「資料夾名稱」，讀回來再接到 userData 的 downloads / staging 底下：
// 存檔被改過也不能讓我們刪到或讀到外面的東西。
const fs = require('node:fs');
const path = require('node:path');
const { writeJsonQuiet, readJson, isObject } = require('./json-store.cjs');
const { isInside, moveDir, removeTree, partialPath, ARCHIVE_EXT } = require('./installer.cjs');
const { safeFileName } = require('./net.cjs');

const MAX_AGE_MS = 14 * 24 * 60 * 60 * 1000; // 超過這麼久沒動的未完成項目自動清掉
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const KEPT_STATUS = new Set(['queued', 'downloading', 'verifying', 'extracting', 'ready', 'installing', 'paused', 'error']);
const COPY = ['id', 'gameId', 'source', 'modId', 'fileId', 'title', 'fileName', 'total', 'createdAt', 'updatedAt', 'status', 'error',
  'needPassword', 'resumable', 'broken', 'suggest', 'replacePath', 'replaceLoader', 'replaceOf', 'replaceSaw', 'meta', 'thumb', 'localPath'];

/** 這個工作重開後還有沒有用（裝完、取消、失敗且暫存已清掉的不留） */
function keepable(j) {
  if (!KEPT_STATUS.has(j.status)) return false;
  return j.status !== 'error' || Boolean(j.resumable || j.needPassword || j.broken);
}

/** 工作 → 要寫進檔案的資料 */
function toRecord(j) {
  const r = {};
  for (const k of COPY) if (j[k] !== undefined && j[k] !== null) r[k] = j[k];
  if (j.archivePath) r.archiveName = path.basename(j.archivePath);
  if (j.stagingDir) r.stagingName = path.basename(j.stagingDir);
  if (j._opts?.md5) r.md5 = j._opts.md5;
  if (j._staged) r.staged = j._staged; // 解壓完當時的檔案數與大小，重開時用來確認暫存資料夾還完整
  if (j._plan) r.plan = j._plan; // 安裝到一半關掉時，用來判斷搬到哪一步
  return r;
}

/** 檢查讀回來的一筆；欄位不合理就整筆丟掉（回傳 null） */
function sanitize(r) {
  if (!isObject(r) || !UUID.test(String(r.id)) || !/^[A-Z]{4}$/.test(String(r.gameId))) return null;
  if (!['gamebanana', 'nexus', 'local'].includes(r.source) || !keepable(r)) return null;
  if (r.source === 'local') {
    const p = r.localPath;
    if (typeof p !== 'string' || !path.isAbsolute(p) || !ARCHIVE_EXT.has(path.extname(p).toLowerCase())) return null;
  } else {
    if (!/^[\w-]+$/.test(String(r.modId)) || !/^[\w-]+$/.test(String(r.fileId))) return null;
    delete r.localPath;
  }
  const out = { ...r, title: String(r.title || ''), fileName: safeFileName(r.fileName) };
  if (out.archiveName !== undefined && safeFileName(out.archiveName) !== out.archiveName) delete out.archiveName;
  if (out.stagingName !== undefined && !UUID.test(String(out.stagingName))) delete out.stagingName;
  if (out.thumb && !/^https:\/\//i.test(String(out.thumb))) delete out.thumb;
  return out;
}

/**
 * 讀清單。readable = false 代表檔案在、但這次讀不出來：
 * 這時不能把暫存當成沒人要的刪掉。busy = true 是暫時讀不到（被占用），清單還在，不能拿新的蓋過去
 */
function load(file, now = Date.now(), { tries } = {}) {
  const exists = fs.existsSync(file);
  let data = null;
  try {
    data = readJson(file, null, { validate: (d) => isObject(d) && Array.isArray(d.jobs), tries });
  } catch { return { records: [], readable: false, busy: true }; }
  if (!data) return { records: [], readable: !exists };
  const records = data.jobs.map(sanitize).filter(Boolean)
    .filter((r) => now - (Number(r.updatedAt) || Number(r.createdAt) || 0) < MAX_AGE_MS);
  return { records, readable: true };
}

const save = (file, records) => writeJsonQuiet(file, { jobs: records }, { backup: true });

/** 刪掉 dir 底下沒有工作在用的東西 */
function removeOrphans(dir, keep) {
  let entries;
  try { entries = fs.readdirSync(dir); } catch { return; }
  for (const name of entries) {
    if (keep.has(name)) continue;
    try { removeTree(path.join(dir, name)); } catch {}
  }
}

/** 下載到一半的大小（.part） */
function partialSize(downloadDir) {
  try {
    return fs.readdirSync(downloadDir).filter((n) => n.endsWith('.part'))
      .reduce((m, n) => Math.max(m, fs.statSync(path.join(downloadDir, n)).size), 0);
  } catch { return 0; }
}

/** 存檔裡的備份路徑真的在備份資料夾底下 */
const hasBackupPath = (p, root) => typeof p === 'string' && isInside(root, p) && path.resolve(p) !== path.resolve(root);

/**
 * 安裝到一半 ModHub 被關掉：依磁碟上的狀況判斷，不重複安裝、也不刪任何可能已經裝好的東西
 * @param plan { target, backupPath?, replacePath?, sourceRel }
 * @param o { modsRoot, stagingDir, backupsRoot }
 * @returns 'done'（已經搬完）| 'ready'（還沒搬，可以再裝）| 'extract'（暫存不見了，要重新解壓）| 'broken'（搬到一半）
 */
function recoverInstall(plan, { modsRoot, stagingDir, backupsRoot }) {
  if (!plan) return 'ready';
  const { target, backupPath, sourceRel = '' } = plan;
  if (typeof target !== 'string' || !isInside(modsRoot, target) || !stagingDir) return 'broken';
  const source = path.resolve(stagingDir, String(sourceRel));
  if (!isInside(stagingDir, source)) return 'broken';
  const hasSource = fs.existsSync(source);
  const hasBackup = hasBackupPath(backupPath, backupsRoot) && fs.existsSync(backupPath);
  // 跨磁碟複製到一半留下的暫名資料夾：正本還在別處，刪掉就好
  for (const p of [target, hasBackupPath(backupPath, backupsRoot) ? backupPath : null]) {
    if (p) { try { removeTree(partialPath(p)); } catch {} }
  }
  // 舊版都還沒移走：暫存還在就能直接裝，不見了要重新解壓（不能當成已經裝好）
  if (backupPath && !hasBackup) return hasSource ? 'ready' : 'extract';
  const hasTarget = fs.existsSync(target);
  if (!hasSource) return hasTarget ? 'done' : 'extract';
  if (hasTarget) return 'broken'; // 跨磁碟複製到一半：兩邊都留著讓使用者自己看
  if (hasBackup) {
    // 舊版移走了、新版還沒搬進去：放回原位，不要讓 MOD 從遊戲裡消失
    try {
      moveDir(backupPath, target);
      fs.rmSync(`${backupPath}.json`, { force: true });
    } catch { return 'broken'; }
  }
  return 'ready';
}

module.exports = { MAX_AGE_MS, keepable, toRecord, sanitize, load, save, removeOrphans, partialSize, recoverInstall };

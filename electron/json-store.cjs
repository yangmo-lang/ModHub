// JSON 檔讀寫的共用做法：
// - 寫入：先寫 <檔名>.tmp 再改名蓋過去，寫到一半當機也不會留下半個檔案
// - backup: true 時，改名前把上一份好的留成 <檔名>.bak
// - 讀取：檔案暫時讀不到（被防毒、備份軟體占用）→ 等約 1 秒再試，仍不行就丟錯。不能當成沒有資料：
//   呼叫端接著存檔就會把原本的整份蓋掉。只是顯示用、或本來就是快取的，用 soft: true 改回 fallback
// - 讀取：檔案不存在 → fallback；檔案壞掉（不是合法 JSON）→ 先試 .bak，再把壞檔改名成
//   <檔名>.corrupt-<時間> 保留下來並寫進紀錄，回傳 fallback。不會拿預設值悄悄蓋掉原本的資料。
const fs = require('node:fs');
const path = require('node:path');

let warn = (...a) => { try { require('./logger.cjs').write('WARN', ...a); } catch {} };

/** 測試用：換掉紀錄函式 */
function setWarn(fn) { warn = fn; }

let onCorrupt = null;
/** 檔案損毀時通知使用者：fn({ file, kept, restored }) */
function setOnCorrupt(fn) { onCorrupt = fn; }

/** 寫進紀錄檔的檔名：抽卡紀錄的檔名是 UID，遮掉 */
const logName = (file) => path.basename(file).replace(/\d{6,}/g, '#');

const BUSY = new Set(['EBUSY', 'EPERM', 'EACCES', 'UNKNOWN', 'EMFILE']);
const pause = (ms) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
function readRetry(file, tries = 10) {
  for (let i = 0; ; i++) {
    try { return parseFile(file); } catch (e) {
      if (i >= tries - 1 || !BUSY.has(e?.code)) throw e;
      pause(100);
    }
  }
}
/** 換成看得懂的訊息（保留 code） */
function friendly(e, file, what) {
  const name = path.basename(file);
  const why = e.code === 'ENOSPC' ? `磁碟空間不足，「${name}」沒有存到。請清出空間後再試一次`
    : BUSY.has(e.code) || e.code === 'EROFS' ? `「${name}」${what === 'read' ? '暫時讀不到' : '寫不進去'}（${what === 'read' ? '' : '檔案是唯讀，或'}被防毒、備份軟體等程式占用），原本的資料沒有動到。請稍後再試一次`
      : '';
  return why ? Object.assign(new Error(why), { code: e.code, cause: e }) : e;
}

function parseFile(file) {
  const text = fs.readFileSync(file, 'utf8').replace(/^﻿/, '');
  return JSON.parse(text);
}

function stamp(now = new Date()) {
  return now.toISOString().replace(/[:.]/g, '-');
}

/** 把壞掉的檔案改名保留；回傳新路徑（失敗回 null） */
function quarantine(file) {
  const dest = `${file}.corrupt-${stamp()}`;
  try { fs.renameSync(file, dest); return dest; } catch { return null; }
}

/**
 * 讀 JSON。fallback 可以是值或函式（每次都要新物件時用函式）。
 * validate(data) 回傳 false 也當成壞檔。soft：暫時讀不到時回 fallback 而不丟錯（之後不會拿它存檔的才能用）
 * tries：被占用時最多試幾次（每次隔 0.1 秒，會卡住主程序；不值得等的用 1）
 */
function readJson(file, fallback = null, { validate, soft = false, tries = soft ? 1 : 10 } = {}) {
  const fb = () => (typeof fallback === 'function' ? fallback() : fallback);
  let data;
  try {
    data = readRetry(file, tries);
  } catch (e) {
    if (e && e.code === 'ENOENT') return fb();
    if (e && e.code && e.code !== 'ENOENT' && !(e instanceof SyntaxError)) {
      warn(`讀取 ${logName(file)} 失敗：`, e);
      if (!soft) throw friendly(e, file, 'read');
      return fb();
    }
    data = undefined;
  }
  if (data !== undefined && (!validate || validate(data))) return data ?? fb();
  // 壞檔：先試備份
  let restored;
  try {
    const b = readRetry(`${file}.bak`, tries);
    if (!validate || validate(b)) restored = b;
  } catch (e) {
    // 備份只是暫時被占用：先不動壞檔，不然改名後就當成沒有這個檔案，備份再也用不到
    if (BUSY.has(e?.code)) {
      warn(`${logName(file)} 內容損毀，備份 .bak 暫時讀不到：`, e);
      if (!soft) throw friendly(e, `${file}.bak`, 'read');
      return fb();
    }
  }
  const kept = quarantine(file);
  warn(`${logName(file)} 內容損毀，已另存為 ${kept ? logName(kept) : '(改名失敗)'}${restored !== undefined ? '，改用備份 .bak' : '，改用預設值'}`);
  try { onCorrupt?.({ file, kept, restored: restored !== undefined }); } catch { /* 通知失敗不影響讀取 */ }
  if (restored !== undefined) {
    try { writeJson(file, restored); } catch {}
    return restored;
  }
  return fb();
}

function renameWithRetry(from, to, tries = 5) {
  for (let i = 0; ; i++) {
    try { fs.renameSync(from, to); return; } catch (e) {
      // Windows 上防毒或索引程式暫時鎖住檔案時會 EPERM / EBUSY，稍等再試
      if (i >= tries - 1 || !['EPERM', 'EBUSY', 'EACCES'].includes(e.code)) throw e;
      const until = Date.now() + 20 * (i + 1);
      while (Date.now() < until) { /* 短暫等待 */ }
    }
  }
}

/** 原子寫入 JSON。space：縮排；backup：保留上一份為 .bak */
function writeJson(file, data, { space, backup = false } = {}) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.tmp`;
  try {
    // 重要的檔案（有 backup 的）確定寫進磁碟才改名：不然剛存完就斷電，可能留下空內容的檔案
    fs.writeFileSync(tmp, JSON.stringify(data, null, space), { encoding: 'utf8', flush: backup });
  } catch (e) {
    try { fs.unlinkSync(tmp); } catch {}
    throw friendly(e, file, 'write');
  }
  if (backup && fs.existsSync(file)) {
    try { fs.copyFileSync(file, `${file}.bak`); } catch {}
  }
  try {
    renameWithRetry(tmp, file);
  } catch (e) {
    try { fs.unlinkSync(tmp); } catch {}
    throw friendly(e, file, 'write');
  }
}

/** 同 writeJson，但失敗只寫紀錄不丟錯（快取類資料用） */
function writeJsonQuiet(file, data, opts) {
  try { writeJson(file, data, opts); return true; } catch (e) { warn(`寫入 ${logName(file)} 失敗：`, e); return false; }
}

/** 物件型 JSON（{ ... }）的檢查 */
const isObject = (d) => d !== null && typeof d === 'object' && !Array.isArray(d);

module.exports = { readJson, writeJson, writeJsonQuiet, quarantine, isObject, setWarn, setOnCorrupt };

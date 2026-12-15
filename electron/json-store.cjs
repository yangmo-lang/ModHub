// JSON 檔讀寫的共用做法：
// - 寫入：先寫 <檔名>.tmp 再改名蓋過去，寫到一半當機也不會留下半個檔案
// - backup: true 時，改名前把上一份好的留成 <檔名>.bak
// - 讀取：檔案不存在 → fallback；檔案壞掉（不是合法 JSON）→ 先試 .bak，再把壞檔改名成
//   <檔名>.corrupt-<時間> 保留下來並寫進紀錄，回傳 fallback。不會拿預設值悄悄蓋掉原本的資料。
const fs = require('node:fs');
const path = require('node:path');

let warn = (...a) => { try { require('./logger.cjs').write('WARN', ...a); } catch {} };

/** 測試用：換掉紀錄函式 */
function setWarn(fn) { warn = fn; }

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
 * validate(data) 回傳 false 也當成壞檔。
 */
function readJson(file, fallback = null, { validate } = {}) {
  const fb = () => (typeof fallback === 'function' ? fallback() : fallback);
  let data;
  try {
    data = parseFile(file);
  } catch (e) {
    if (e && e.code === 'ENOENT') return fb();
    if (e && e.code && e.code !== 'ENOENT' && !(e instanceof SyntaxError)) {
      warn(`讀取 ${path.basename(file)} 失敗：`, e);
      return fb();
    }
    data = undefined;
  }
  if (data !== undefined && (!validate || validate(data))) return data ?? fb();
  // 壞檔：先試備份
  let restored;
  try {
    const b = parseFile(`${file}.bak`);
    if (!validate || validate(b)) restored = b;
  } catch {}
  const kept = quarantine(file);
  warn(`${path.basename(file)} 內容損毀，已另存為 ${kept ? path.basename(kept) : '(改名失敗)'}${restored !== undefined ? '，改用備份 .bak' : '，改用預設值'}`);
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
  fs.writeFileSync(tmp, JSON.stringify(data, null, space), 'utf8');
  if (backup && fs.existsSync(file)) {
    try { fs.copyFileSync(file, `${file}.bak`); } catch {}
  }
  try {
    renameWithRetry(tmp, file);
  } catch (e) {
    try { fs.unlinkSync(tmp); } catch {}
    throw e;
  }
}

/** 同 writeJson，但失敗只寫紀錄不丟錯（快取類資料用） */
function writeJsonQuiet(file, data, opts) {
  try { writeJson(file, data, opts); return true; } catch (e) { warn(`寫入 ${path.basename(file)} 失敗：`, e); return false; }
}

/** 物件型 JSON（{ ... }）的檢查 */
const isObject = (d) => d !== null && typeof d === 'object' && !Array.isArray(d);

module.exports = { readJson, writeJson, writeJsonQuiet, quarantine, isObject, setWarn };

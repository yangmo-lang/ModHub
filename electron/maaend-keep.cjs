// MaaEnd 更新時會把整個 resource、tasks 資料夾換成新的，ModHub 補的繁中寫法就不見了；
// 它裝完會馬上重開並接著跑任務（實測換完檔案約 4 秒後讀 tasks、12 秒後讀 resource），只在 ModHub 開跑前補是來不及的。
// 這裡每秒看一次關鍵檔案有沒有被換掉，換完（連續兩次都一樣）就立刻補回去。只看檔案資訊，沒變就不讀內容。
const fs = require('node:fs');
const path = require('node:path');

const POLL_MS = 1000;
const ROOT_MS = 60000; // 重新找 MaaEnd 資料夾的間隔（沒指定資料夾時要掃磁碟，不能每秒找）
const RETRY = 10; // 更新程式還占用檔案時多試幾次
// 任務檔在 MaaEnd 開跑前約 9 秒就讀進去了；補得比這個晚，那一次就還是舊的
const LOAD_AHEAD_MS = 10000;
const WATCHED = ['interface.json', 'MaaEnd.exe', 'tasks', 'tasks/ProtocolSpace.json', 'resource/pipeline/nodes.json', 'resource_adb/pipeline/nodes.json'];

/** 關鍵檔案的大小與時間；主程式、介面檔或主要資源不在（還在換）回傳空字串 */
function signature(root, stat = fs.statSync) {
  const parts = WATCHED.map((rel) => {
    try { const s = stat(path.join(root, rel)); return `${s.size}:${s.mtimeMs}`; } catch { return '-'; }
  });
  return parts[0] === '-' || parts[1] === '-' || parts[4] === '-' ? '' : parts.join('|');
}

/** @param p { root() → 資料夾或空字串, apply(root) → { added: 補了幾行, left: 還剩幾行沒補到 }, now?, pollMs? } */
function createKeeper({ root, apply, now = () => Date.now(), pollMs = POLL_MS }) {
  let timer = null;
  let dir = '';
  let lookedAt = -Infinity;
  let seen = ''; // 上一次看到的樣子
  let done = ''; // 已經補好的樣子
  let tries = 0;
  let patchedAt = 0;

  function tick() {
    if (now() - lookedAt >= ROOT_MS) { lookedAt = now(); dir = root() || dir; } // 更新中 MaaEnd.exe 會短暫不在，先沿用原本的
    if (!dir) return;
    const sig = signature(dir);
    if (sig !== seen) { seen = sig; tries = 0; return; }
    if (!sig || sig === done || tries >= RETRY) return;
    try {
      const r = apply(dir);
      if (r.added > 0) patchedAt = now();
      if (r.left > 0) throw new Error(`還有 ${r.left} 行沒補到`); // 個別檔案被占用時只會跳過，等一下再試
      seen = signature(dir);
      done = seen;
    } catch (e) {
      tries++;
      if (tries === RETRY) console.warn('MaaEnd 更新後補回繁中寫法失敗：', e);
    }
  }
  const safeTick = () => { try { tick(); } catch (e) { console.warn('檢查 MaaEnd 補丁失敗：', e); } };

  return {
    tick,
    start() { if (!timer) { timer = setInterval(safeTick, pollMs); timer.unref?.(); } },
    stop() { clearInterval(timer); timer = null; },
    /** 這次執行是不是在補好之前就把舊的讀進去了 */
    late(summary) {
      const from = Math.min(...(summary?.tasks || []).map((t) => t.from).filter((x) => x > 0));
      return patchedAt > 0 && (!Number.isFinite(from) || patchedAt > from - LOAD_AHEAD_MS);
    },
  };
}

module.exports = { createKeeper, signature, WATCHED, LOAD_AHEAD_MS };

// 監看目前遊戲的 Mods 資料夾：在檔案總管新增 / 刪除 / 改名 MOD 後自動通知介面重新掃描
const fs = require('node:fs');
const path = require('node:path');

const OWN_MS = 3000;

// 只有「結構變動」才需要重新掃描；檔案內容修改（例如 MOD 的 .ini 被編輯）不影響清單
/**
 * @param onChange (key, skip)：skip = 這段期間的變動全是同一個視窗自己做的，它操作完已經重新掃描，不用再通知它（null = 都要通知）
 */
function createModsWatcher({ onChange, debounceMs = 800, maxWaitMs = debounceMs * 5, watch = fs.watch, now = Date.now } = {}) {
  const normDir = (d) => (process.platform === 'win32' ? path.resolve(d).toLowerCase() : path.resolve(d));
  let current = null; // { dir, norm, key, w, timer, maxTimer, who: Set }
  let paused = 0;
  let mine = []; // ModHub 自己剛改的路徑：{ rel, who, until }

  /** 記下自己改的路徑（要在檔案事件送到之前呼叫）；who = 做這件事的視窗，系統匣做的給 null */
  function own(paths, who) {
    if (!current) return;
    const until = now() + OWN_MS;
    mine = mine.filter((x) => x.until > now());
    for (const p of paths) {
      const rel = p && path.relative(current.dir, p).toLowerCase();
      if (rel && !rel.startsWith('..') && !path.isAbsolute(rel)) mine.push({ rel, who, until });
    }
  }
  function ownerOf(file) {
    const f = file && String(file).toLowerCase();
    // 同一個 MOD 剛被兩個視窗先後改過：算最後動手的
    const hit = f && mine.findLast((x) => x.until > now() && (f === x.rel || f.startsWith(`${x.rel}${path.sep}`)));
    return hit ? hit.who : null;
  }

  function stop() {
    mine = [];
    if (!current) return;
    clearTimeout(current.timer);
    clearTimeout(current.maxTimer);
    try { current.w?.close(); } catch { /* 已關閉 */ }
    current = null;
  }

  const flush = (c) => {
    clearTimeout(c.timer);
    clearTimeout(c.maxTimer);
    c.timer = null;
    c.maxTimer = null;
    const who = [...c.who];
    c.who.clear();
    onChange(c.key, who.length === 1 ? who[0] : null);
  };
  /** 記下有變動，安靜下來再通知 */
  function changed(c, who) {
    clearTimeout(c.timer);
    c.who.add(who);
    c.timer = setTimeout(() => flush(c), debounceMs);
    if (!c.maxTimer && maxWaitMs > debounceMs) c.maxTimer = setTimeout(() => flush(c), maxWaitMs);
  }
  /** 開始監看 c.dir；開不起來就回 false */
  function open(c) {
    const { dir, key } = c;
    let w;
    try {
      w = watch(dir, { recursive: true }, (event, file) => {
        if (event !== 'rename' || !current || current.w !== w) return;
        // 整個資料夾被刪掉時 Windows 不會發 error，而是一直送「絕對路徑」的事件，永遠等不到安靜下來
        if (file && path.isAbsolute(String(file)) && !fs.existsSync(dir)) { stop(); onChange(key, null); return; }
        changed(current, ownerOf(file));
      });
    } catch {
      return false;
    }
    // 資料夾被刪除或權限問題：停止監看並通知（清單要跟著變空），下次掃描時會再嘗試建立
    w.on('error', () => { if (current && current.w === w) { stop(); onChange(key, null); } });
    c.w = w;
    return true;
  }

  /**
   * 一次改很多個 MOD 時先停止監看：每改一個都要處理一串檔案事件，整批會慢好幾倍。
   * 做完（含出錯）一定要呼叫回傳的函式恢復；這段期間別的程式改了什麼看不到，所以恢復後照樣通知，
   * who 那個視窗自己會重新掃描（那時已經恢復監看，掃得到外面的改動），其他視窗靠這個通知更新
   */
  function pause(who = null) {
    const c = current;
    if (paused++ === 0 && c) { try { c.w?.close(); } catch { /* 已關閉 */ } c.w = null; }
    let done = false;
    return () => {
      if (done) return;
      done = true;
      paused--;
      // 期間換了資料夾或停止了：那邊自己會處理
      if (c && current === c) changed(c, who);
      if (paused || !current || current.w) return;
      const { key } = current;
      if (!fs.existsSync(current.dir) || !open(current)) { stop(); onChange(key, null); }
    };
  }

  // 同一個資料夾重複呼叫不會重建 watcher
  function set(key, dir) {
    const norm = dir ? normDir(dir) : '';
    if (current && current.norm === norm && current.key === key) return true;
    stop();
    if (!dir || !fs.existsSync(dir)) return false;
    const c = { dir, norm, key, w: null, timer: null, maxTimer: null, who: new Set() };
    if (!paused && !open(c)) return false; // 暫停中：恢復時才開
    current = c;
    return true;
  }

  return { set, stop, own, pause, get watching() { return current ? { key: current.key, dir: current.dir } : null; } };
}

module.exports = { createModsWatcher };

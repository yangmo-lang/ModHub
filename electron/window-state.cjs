// 主視窗的大小、位置、是否最大化：下次開啟（含在系統匣被釋放後重建）回到原樣
// 存在 userData/window-state.json，是這台電腦自己的狀態，不放進 settings.json（也就不會跟著匯出到別台）
const { readJson, writeJsonQuiet, isObject } = require('./json-store.cjs');

const DEFAULT_SIZE = { width: 1400, height: 900 };
const MIN = { width: 960, height: 600 };
const SAVE_DELAY = 500;

/**
 * 存下來的狀態 → BrowserWindow 的 { width, height, x?, y?, maximized }
 * 螢幕拔掉或解析度變小時：標題列不在任何螢幕上就不帶位置（由系統置中），免得視窗開在看不到的地方
 * @param workAreas [{ x, y, width, height }]
 */
function fit(state, workAreas = []) {
  const num = (v) => Number.isFinite(v);
  let { width, height } = DEFAULT_SIZE;
  if (num(state?.width) && num(state?.height)) ({ width, height } = state);
  width = Math.max(MIN.width, Math.round(width));
  height = Math.max(MIN.height, Math.round(height));
  const out = { width, height, maximized: Boolean(state?.maximized) };
  if (!num(state?.x) || !num(state?.y)) return out;
  // 標題列至少要有 100px 寬落在某個螢幕裡，才抓得到、拖得動
  const area = workAreas.find((a) => Math.min(state.x + width, a.x + a.width) - Math.max(state.x, a.x) >= 100
    && state.y >= a.y - 8 && state.y <= a.y + a.height - 40);
  if (!area) return out;
  return {
    ...out,
    x: Math.round(state.x),
    y: Math.round(state.y),
    width: Math.max(MIN.width, Math.min(width, area.width)),
    height: Math.max(MIN.height, Math.min(height, area.height)),
  };
}

const load = (file, workAreas) => fit(readJson(file, null, { validate: isObject, soft: true }), workAreas);

/** 接上視窗：移動、縮放、最大化、隱藏、關閉時記下來 */
function track(win, file, { maximized = false, delayMs = SAVE_DELAY } = {}) {
  let max = maximized;
  let timer = null;
  const save = () => {
    clearTimeout(timer);
    if (win.isDestroyed()) return;
    // getNormalBounds：最大化 / 最小化時也拿得到原本的大小
    writeJsonQuiet(file, { ...win.getNormalBounds(), maximized: max });
  };
  const later = () => { clearTimeout(timer); timer = setTimeout(save, delayMs); };
  // 最小化時 isMaximized() 會是 false，所以用事件記
  win.on('maximize', () => { max = true; later(); });
  win.on('unmaximize', () => { max = false; later(); });
  win.on('resize', later);
  win.on('move', later);
  win.on('hide', save);
  win.on('close', save);
  win.on('closed', () => clearTimeout(timer));
}

module.exports = { fit, load, track, DEFAULT_SIZE, MIN };

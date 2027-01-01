// 開機自動啟動：設定 openAtLogin 時登記到 Windows 的「啟動」項目，帶 --hidden 參數直接縮在系統匣
// （定時簽到、自動每日都要 ModHub 開著才會跑）
const HIDDEN_ARG = '--hidden';

/** 免安裝版執行時是解壓到暫存資料夾的，結束就刪掉：要登記的是使用者放著的那個檔案 */
const exePath = () => process.env.PORTABLE_EXECUTABLE_FILE || process.execPath;
const loginItem = () => ({ path: exePath(), args: [HIDDEN_ARG] });

/** 套用開機啟動設定（開發模式不登記，免得把 electron.exe 加進開機啟動） */
function applyLoginItem(app, enabled) {
  if (!app.isPackaged) return false;
  app.setLoginItemSettings({ openAtLogin: Boolean(enabled), ...loginItem() });
  return true;
}

/** 每次啟動重新登記（換過資料夾、重灌）；使用者在工作管理員停用的話不要又打開 */
function refreshLoginItem(app) {
  if (!app.isPackaged) return false;
  const items = app.getLoginItemSettings(loginItem()).launchItems || [];
  const mine = items.find((x) => x.scope !== 'machine');
  app.setLoginItemSettings({ openAtLogin: true, ...loginItem(), enabled: mine ? mine.enabled !== false : true });
  return true;
}

/** 這次啟動要不要先不顯示主視窗（開機自動啟動或手動帶 --hidden） */
function startHidden(argv, loginSettings) {
  return (argv || []).includes(HIDDEN_ARG) || Boolean(loginSettings?.wasOpenedAtLogin);
}

module.exports = { HIDDEN_ARG, exePath, loginItem, applyLoginItem, refreshLoginItem, startHidden };

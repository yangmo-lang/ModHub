// 開機自動啟動：設定 openAtLogin 時登記到 Windows 的「啟動」項目，帶 --hidden 參數直接縮在系統匣
// （定時簽到、自動每日都要 ModHub 開著才會跑）
const HIDDEN_ARG = '--hidden';

/** 套用開機啟動設定（開發模式不登記，免得把 electron.exe 加進開機啟動） */
function applyLoginItem(app, enabled) {
  if (!app.isPackaged) return false;
  app.setLoginItemSettings({ openAtLogin: Boolean(enabled), args: [HIDDEN_ARG] });
  return true;
}

/** 這次啟動要不要先不顯示主視窗（開機自動啟動或手動帶 --hidden） */
function startHidden(argv, loginSettings) {
  return (argv || []).includes(HIDDEN_ARG) || Boolean(loginSettings?.wasOpenedAtLogin);
}

module.exports = { HIDDEN_ARG, applyLoginItem, startHidden };

// 網頁權限：Electron 沒設的話，登入視窗、離愁軒這些外部網頁要相機、麥克風、定位、讀剪貼簿都會直接給，不會詢問。
// 用黑名單而不是全擋：官方登入頁會用到的（儲存空間存取等）照常，不要弄到不能登入
const DENY = new Set([
  'media', 'mediaKeySystem', 'geolocation', 'notifications', 'midi', 'midiSysex', 'pointerLock', 'keyboardLock',
  'clipboard-read', 'display-capture', 'openExternal', 'idle-detection', 'window-management', 'speaker-selection',
  'fileSystem', 'hid', 'serial', 'usb', 'bluetooth',
]);

const allowed = (permission, wc, isAppUrl) => (
  permission === 'clipboard-read' && isAppUrl?.(wc?.getURL?.())
    ? true
    : !DENY.has(permission)
);

function restrict(ses, { isAppUrl } = {}) {
  ses.setPermissionRequestHandler((wc, permission, cb) => cb(allowed(permission, wc, isAppUrl)));
  ses.setPermissionCheckHandler((wc, permission) => allowed(permission, wc, isAppUrl));
}

/** 要在 app ready 之前呼叫：之後建立的每個分區（含預設的）都會套用；地圖另外設成全部拒絕 */
const restrictAllSessions = (app, opts) => app.on('session-created', (ses) => restrict(ses, opts));

module.exports = { allowed, restrict, restrictAllSessions };

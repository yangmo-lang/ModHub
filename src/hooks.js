import { locale } from './i18n/index.js';
import { useCallback, useEffect, useState } from 'react';

const MAX_TOASTS = 3;
/** 停留時間：錯誤要來得及看完（依字數 10～20 秒，也可以按 ✕ 關掉），帶按鈕 7 秒，其他 3.5 秒 */
export function toastTtl({ msg, kind, action }) {
  if (kind === 'error') return Math.min(20000, Math.max(10000, String(msg).length * 150));
  return action ? 7000 : 3500;
}
let toastSeq = 0;

/** 畫面下方的提示訊息；最多同時三則，後來的訊息不會蓋掉還沒看完的錯誤 */
export function useToast() {
  const [toasts, setToasts] = useState([]);
  // slot：同一種連續操作（例如一個接一個開關 MOD）只留最新一則，不要疊起來擋住畫面
  const show = useCallback((msg, kind = 'info', action = null, slot = '') => setToasts((list) => {
    const t = { msg, kind, action, id: ++toastSeq, ...(slot && { slot }) };
    t.until = Date.now() + toastTtl(t);
    // 舊訊息的「復原」拿掉：按下去復原的是最新一次操作，不是那則訊息講的那次（plain 的按鈕各做各的，留著）。keepUndo：這則只是補充同一次操作，前一則的「復原」還有效
    const next = [...list.filter((x) => !(x.msg === msg && x.kind === kind) && !(slot && x.slot === slot)).map((x) => (x.action && !x.action.plain && !action?.keepUndo ? { ...x, action: null } : x)), t];
    while (next.length > MAX_TOASTS) {
      const i = next.findIndex((x) => x.kind !== 'error');
      next.splice(i >= 0 && i < next.length - 1 ? i : 0, 1);
    }
    return next;
  }), []);
  const dismiss = useCallback((id) => setToasts((list) => list.filter((x) => x.id !== id)), []);
  useEffect(() => {
    if (!toasts.length) return undefined;
    const t = setTimeout(() => setToasts((list) => list.filter((x) => x.until > Date.now())), Math.max(0, Math.min(...toasts.map((x) => x.until)) - Date.now()));
    return () => clearTimeout(t);
  }, [toasts]);
  // 給最新那則訊息加上按鈕（例如操作完成後發現可以復原）
  const attach = useCallback((action) => setToasts((list) => list.map((x, i) => {
    if (i !== list.length - 1) return x.action && !x.action.plain ? { ...x, action: null } : x;
    const t = { ...x, action };
    return { ...t, until: Date.now() + toastTtl(t) };
  })), []);
  return [toasts, show, attach, dismiss];
}

/** 位元組 → 好讀的大小 */
export function formatSize(n) {
  if (!n) return '0 B';
  const u = ['B', 'KB', 'MB', 'GB'];
  let i = 0;
  let v = n;
  while (v >= 1024 && i < u.length - 1) { v /= 1024; i++; }
  return `${v >= 100 || i === 0 ? Math.round(v) : v.toFixed(1)} ${u[i]}`;
}

/** 時間 → 「剛剛 / 5 分鐘前 / 3 小時前 / 2 天前 / 日期」 */
export function ago(t, now = Date.now()) {
  if (!t) return '';
  const d = now - t;
  if (d < 60000) return '剛剛';
  if (d < 3600000) return `${Math.floor(d / 60000)} 分鐘前`;
  if (d < 86400000) return `${Math.floor(d / 3600000)} 小時前`;
  if (d < 7 * 86400000) return `${Math.floor(d / 86400000)} 天前`;
  return new Date(t).toLocaleDateString(locale());
}

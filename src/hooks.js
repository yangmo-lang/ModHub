import { useCallback, useEffect, useState } from 'react';

/** 畫面下方的提示訊息，3.5 秒後消失；帶 action（例如「復原」按鈕）時留 7 秒 */
export function useToast() {
  const [toast, setToast] = useState(null);
  const show = useCallback((msg, kind = 'info', action = null) => setToast({ msg, kind, action, id: Date.now() }), []);
  useEffect(() => {
    if (!toast) return undefined;
    const t = setTimeout(() => setToast(null), toast.action ? 7000 : 3500);
    return () => clearTimeout(t);
  }, [toast]);
  // 給目前這則訊息加上按鈕（例如操作完成後發現可以復原）
  const attach = useCallback((action) => setToast((t) => (t ? { ...t, action, id: t.id } : t)), []);
  return [toast, show, attach];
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
  return new Date(t).toLocaleDateString();
}

import React, { useEffect, useRef, useState } from 'react';
import { api, errText } from './common.jsx';
import { formatSize } from './hooks.js';

/** 設定裡的「儲存空間」：大小等這一段捲到看得見時才算 */
export default function StorageSettings({ refresh, onManageBackups }) {
  const [info, setInfo] = useState(null);
  const [seen, setSeen] = useState(typeof IntersectionObserver === 'undefined');
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState(null);
  const ref = useRef(null);
  const load = () => api.storageUsage().then(setInfo).catch((e) => setMsg({ kind: 'error', text: errText(e) }));

  useEffect(() => {
    if (seen) return undefined;
    const io = new IntersectionObserver((entries) => { if (entries.some((e) => e.isIntersecting)) setSeen(true); });
    io.observe(ref.current);
    return () => io.disconnect();
  }, [seen]);
  useEffect(() => { if (seen) load(); }, [seen, refresh]);

  const clear = async () => {
    setBusy(true);
    setMsg(null);
    try {
      const r = await api.storageClearCache();
      setMsg({ kind: 'info', text: r.skipped ? `已清出 ${formatSize(r.freed)}；有登入或地圖視窗開著，那部分沒有清` : `已清出 ${formatSize(r.freed)}` });
    } catch (e) { setMsg({ kind: 'error', text: errText(e) }); } finally { setBusy(false); load(); }
  };
  const size = (k) => (info ? formatSize(info[k]) : '計算中…');
  const offline = info?.online === false;

  return (
    <div className="update-settings" ref={ref}>
      <b>儲存空間</b>
      <div className="storage-row"><span>MOD 備份</span><span className="storage-size">{size('backups')}</span>
        <button className="btn small" onClick={onManageBackups}>管理備份</button>
      </div>
      <div className="storage-row"><span>網頁與圖片快取</span><span className="storage-size">{size('cache')}</span>
        <button className="btn small" disabled={busy || !info || offline} onClick={clear}>{busy ? '清除中…' : '清除快取'}</button>
      </div>
      <div className="storage-row"><span>其他資料</span><span className="storage-size">{size('other')}</span></div>
      {offline && <span className="card-meta">目前沒有網路，清掉快取後圖片會看不到，連上網路後才能清。</span>}
      <span className="card-meta">清除快取不會登出，也不會動到 MOD、備份和紀錄</span>
      {msg && <div className={msg.kind === 'error' ? 'error-text' : 'card-meta ok-text'}>{msg.text}</div>}
    </div>
  );
}

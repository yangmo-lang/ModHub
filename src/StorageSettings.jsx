import React, { useEffect, useRef, useState } from 'react';
import { api, errText } from './common.jsx';
import { formatSize } from './hooks.js';

/** 設定裡的「儲存空間」：大小等這一段捲到看得見時才算 */
export default function StorageSettings({ refresh, onManageBackups }) {
  const [info, setInfo] = useState(null);
  const [seen, setSeen] = useState(typeof IntersectionObserver === 'undefined');
  const [busy, setBusy] = useState('');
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
    setBusy('cache');
    setMsg(null);
    try {
      const r = await api.storageClearCache();
      setMsg({ kind: 'info', text: r.skipped ? `已清出 ${formatSize(r.freed)}；有登入或地圖視窗開著，那部分沒有清` : `已清出 ${formatSize(r.freed)}` });
    } catch (e) { setMsg({ kind: 'error', text: errText(e) }); } finally { setBusy(''); load(); }
  };
  const clearData = async () => {
    setBusy('data');
    setMsg(null);
    try {
      const r = await api.storageClearDataCache();
      setMsg({ kind: 'info', text: `已清出 ${formatSize(r.freed)}（圖鑑與養成資料下次打開時重新下載）` });
    } catch (e) { setMsg({ kind: 'error', text: errText(e) }); } finally { setBusy(''); load(); }
  };
  const clearTemp = async () => {
    setBusy('temp');
    setMsg(null);
    try {
      const r = await api.storageClearTemp();
      setMsg({ kind: 'info', text: r.kept ? `已清出暫存 ${formatSize(r.freed)}；下載清單上還沒裝好的有留著` : `已清出暫存 ${formatSize(r.freed)}` });
    } catch (e) { setMsg({ kind: 'error', text: errText(e) }); } finally { setBusy(''); load(); }
  };
  const clearAll = async () => {
    setBusy('all');
    setMsg(null);
    let freed = 0;
    let skipped = false;
    try {
      if (info?.cache > 0 && !offline) {
        const r = await api.storageClearCache();
        freed += r.freed || 0;
        if (r.skipped) skipped = true;
      }
      if (info?.dataCache > 0 && !offline) {
        const r = await api.storageClearDataCache();
        freed += r.freed || 0;
      }
      if (info?.temp > 0 && api.storageClearTemp) {
        const r = await api.storageClearTemp();
        freed += r.freed || 0;
      }
      setMsg({ kind: 'info', text: skipped ? `共清出 ${formatSize(freed)}；有登入或地圖視窗開著，部分快取未清` : `共清出 ${formatSize(freed)}` });
    } catch (e) { setMsg({ kind: 'error', text: errText(e) }); } finally { setBusy(''); load(); }
  };
  const size = (k) => (info ? formatSize(info[k] || 0) : '計算中…');
  const offline = info?.online === false;
  const totalBytes = info ? (info.backups || 0) + (info.archives || 0) + (info.cache || 0) + (info.dataCache || 0) + (info.temp || 0) + (info.other || 0) : 0;
  const cleanableCount = info ? [!offline && info.cache > 0, !offline && info.dataCache > 0, Boolean(api.storageClearTemp && info.temp > 0)].filter(Boolean).length : 0;
  const cleanableBytes = info ? ((!offline ? (info.cache || 0) + (info.dataCache || 0) : 0) + (api.storageClearTemp ? info.temp || 0 : 0)) : 0;

  return (
    <div className="update-settings" ref={ref}>
      <div className="row" style={{ alignItems: 'center', gap: 8 }}>
        <b>儲存空間{info ? ` · 共 ${formatSize(totalBytes)}` : ''}</b>
        <span className="spacer" />
        {cleanableCount >= 2 && (
          <button className="btn small" disabled={Boolean(busy)} onClick={clearAll}>
            {busy === 'all' ? '清理中…' : `一鍵清理快取（${formatSize(cleanableBytes)}）`}
          </button>
        )}
        <button className="link" disabled={Boolean(busy)} onClick={() => { setMsg(null); load(); }}>↻ 重新計算</button>
      </div>
      <div className="storage-row"><span>MOD 備份</span><span className="storage-size">{size('backups')}</span>
        <button className="btn small" onClick={onManageBackups}>管理備份</button>
      </div>
      {info?.archives > 0 && (
        <div className="storage-row" title="可在各遊戲的「MOD 檢查 → 封存」分頁還原或刪除"><span>MOD 封存</span><span className="storage-size">{size('archives')}</span></div>
      )}
      <div className="storage-row"><span>網頁與圖片快取</span><span className="storage-size">{size('cache')}</span>
        <button className="btn small" disabled={Boolean(busy) || !info || !info.cache || offline} onClick={clear}>{busy === 'cache' ? '清除中…' : '清除快取'}</button>
      </div>
      {info?.dataCache > 0 && (
        <div className="storage-row"><span>圖鑑與養成資料快取</span><span className="storage-size">{size('dataCache')}</span>
          <button className="btn small" disabled={Boolean(busy) || !info || offline} onClick={clearData}>{busy === 'data' ? '清除中…' : '清除資料快取'}</button>
        </div>
      )}
      {info?.temp > 0 && (
        <div className="storage-row"><span>下載暫存</span><span className="storage-size">{size('temp')}</span>
          {api.storageClearTemp && (
            <button className="btn small" disabled={Boolean(busy) || !info} onClick={clearTemp}>{busy === 'temp' ? '清除中…' : '清除暫存'}</button>
          )}
        </div>
      )}
      <div className="storage-row"><span>其他資料</span><span className="storage-size">{size('other')}</span>
        {api.storageOpenDir && <button className="btn small" onClick={() => api.storageOpenDir()}>開啟資料夾</button>}
      </div>
      {offline && <span className="card-meta">目前沒有網路，清掉快取後圖片會看不到，連上網路後才能清。</span>}
      <span className="card-meta">清除快取不會登出，也不會動到 MOD、備份、養成計畫和紀錄</span>
      {msg && <div className={msg.kind === 'error' ? 'error-text' : 'card-meta ok-text'}>{msg.text}</div>}
    </div>
  );
}

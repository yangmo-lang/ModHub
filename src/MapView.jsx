import React, { useEffect, useRef, useState } from 'react';
import { api } from './common.jsx';

/**
 * 在 ModHub 裡打開一個網站（<webview>；主程序限制能載入的網域、獨立分區）：互動地圖與藍圖網站共用
 * site：{ name, url, site }；children 放在工具列右邊
 */
export function SiteFrame({ site: map, partition, compact = false, credit, children }) {
  const [loading, setLoading] = useState(true);
  const [failed, setFailed] = useState('');
  const ref = useRef(null);

  useEffect(() => {
    const wv = ref.current;
    if (!wv) return undefined;
    const onStart = () => { setLoading(true); setFailed(''); };
    const onStop = () => setLoading(false);
    // -3 = 被取消（換頁），不算失敗
    const onFail = (e) => { if (e.isMainFrame && e.errorCode !== -3) setFailed(e.errorDescription || `錯誤 ${e.errorCode}`); };
    wv.addEventListener('did-start-loading', onStart);
    wv.addEventListener('did-stop-loading', onStop);
    wv.addEventListener('did-fail-load', onFail);
    return () => {
      wv.removeEventListener('did-start-loading', onStart);
      wv.removeEventListener('did-stop-loading', onStop);
      wv.removeEventListener('did-fail-load', onFail);
    };
  }, [map]);

  const wv = () => ref.current;
  return (
    <div className={`mapview ${compact ? 'compact' : ''}`}>
      <div className="map-bar">
        <button className="btn small" onClick={() => wv()?.canGoBack() && wv().goBack()} title="上一頁">←</button>
        <button className="btn small" onClick={() => wv()?.reload()} title="重新整理">↻</button>
        <button className="btn small" onClick={() => wv()?.loadURL(map.url)} title="回到首頁">⌂</button>
        {!compact && <span className="map-title" translate="no">{map.name}</span>}
        {loading && <span className="map-status">載入中…</span>}
        <div className="spacer" />
        {children}
        <span className="map-credit">{credit}</span>
        <button className="link" onClick={() => api.openExternal(map.url)}>在瀏覽器開啟</button>
      </div>
      {failed && (
        <div className="warn-box" role="alert">
          網頁載入失敗（{failed}）。請檢查網路連線。
          <button className="btn small" onClick={() => wv()?.loadURL(map.url)}>重試</button>
        </div>
      )}
      <webview ref={ref} className="map-frame" src={map.url} partition={partition} />
    </div>
  );
}

/** 內嵌互動地圖：主視窗與疊加介面共用；compact = 疊加介面用的精簡工具列 */
export default function MapView({ gameId, compact = false }) {
  const [maps, setMaps] = useState(null);
  const map = maps?.[gameId];
  useEffect(() => { api.mapsList().then(setMaps).catch(() => setMaps({})); }, []);
  if (!maps) return <div className="empty">讀取中…</div>;
  if (!map) return <div className="empty">這個遊戲還沒有互動地圖</div>;
  return <SiteFrame site={map} partition="persist:zmdmap" compact={compact} credit={`資料與地圖來自 ${map.site}`} />;
}

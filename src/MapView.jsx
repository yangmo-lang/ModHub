import React, { useEffect, useRef, useState } from 'react';
import { api, errText } from './common.jsx';
import { t } from './i18n/index.js';

const CRASHED = 'crashed';
const REST_MS = 10 * 60 * 1000;
const ZOOM_KEY = 'modhub.siteZoom';
const lastByGame = new Map(); // 跨切換遊戲或分頁時保留上次互動地圖的網址與座標
const onSite = (url, site) => { try { const h = new URL(url).hostname; return h === site || h.endsWith(`.${site}`); } catch { return false; } };
function loadZoom(site) {
  try {
    const map = JSON.parse(localStorage.getItem(ZOOM_KEY) || '{}');
    const z = Number(map?.[site]);
    return Number.isFinite(z) && z >= 0.5 && z <= 2 ? z : 1;
  } catch { return 1; }
}
function saveZoom(site, z) {
  try {
    const map = JSON.parse(localStorage.getItem(ZOOM_KEY) || '{}');
    if (Math.abs(z - 1) < 0.01) delete map[site];
    else map[site] = Math.round(z * 100) / 100;
    localStorage.setItem(ZOOM_KEY, JSON.stringify(map));
  } catch {}
}

/**
 * 在 ModHub 裡打開一個網站（<webview>；主程序限制能載入的網域、獨立分區）：互動地圖與藍圖網站共用
 * site：{ name, url, site }；children 放在工具列右邊；tools(取得 webview)：要操作網頁的按鈕；start：一開始要打開的網址；onUrl：換頁時回報
 */
export function SiteFrame({ site: map, partition, compact = false, credit, children, tools, start, onUrl }) {
  const [src, setSrc] = useState(start || map.url); // 掛上後再改 src 會重新載入
  const [frameKey, setFrameKey] = useState(0);
  const [note, setNote] = useState('');
  const urlRef = useRef(onUrl);
  urlRef.current = onUrl;
  const [loading, setLoading] = useState(true);
  const [canBack, setCanBack] = useState(false);
  const [canFwd, setCanFwd] = useState(false);
  const [failed, setFailed] = useState('');
  const [failedUrl, setFailedUrl] = useState('');
  const [copied, setCopied] = useState(false);
  const [zoom, setZoom] = useState(() => loadZoom(map.site));
  const zoomRef = useRef(zoom);
  zoomRef.current = zoom;
  const copyTimerRef = useRef(null);
  const ref = useRef(null);

  useEffect(() => () => clearTimeout(copyTimerRef.current), []);

  const applyZoom = (next) => {
    const clamped = Math.max(0.5, Math.min(2, Math.round(next * 10) / 10));
    setZoom(clamped);
    saveZoom(map.site, clamped);
    try { ref.current?.setZoomFactor?.(clamped); } catch {}
  };

  useEffect(() => {
    const wv = ref.current;
    if (!wv) return undefined;
    setCanBack(false);
    setCanFwd(false);
    const syncNav = () => {
      try {
        setCanBack(Boolean(wv.canGoBack?.()));
        setCanFwd(Boolean(wv.canGoForward?.()));
      } catch {}
    };
    const onDomReady = () => {
      if (zoomRef.current !== 1) try { wv.setZoomFactor?.(zoomRef.current); } catch {}
    };
    const onStart = () => { setLoading(true); setFailed(''); setFailedUrl(''); };
    const onStop = () => { setLoading(false); syncNav(); };
    // -3 = 被取消（換頁），不算失敗
    const onFail = (e) => {
      if (e.isMainFrame && e.errorCode !== -3) {
        setFailed(e.errorDescription || `錯誤 ${e.errorCode}`);
        setFailedUrl(e.validatedURL || '');
      }
    };
    const onGone = (e) => { if (e.details?.reason !== 'clean-exit') { setLoading(false); setFailed(CRASHED); } };
    const onNav = (e) => { if (e.isMainFrame !== false) urlRef.current?.(e.url); syncNav(); };
    wv.addEventListener('dom-ready', onDomReady);
    wv.addEventListener('render-process-gone', onGone);
    wv.addEventListener('did-navigate', onNav);
    wv.addEventListener('did-navigate-in-page', onNav);
    wv.addEventListener('did-start-loading', onStart);
    wv.addEventListener('did-stop-loading', onStop);
    wv.addEventListener('did-fail-load', onFail);
    return () => {
      wv.removeEventListener('dom-ready', onDomReady);
      wv.removeEventListener('render-process-gone', onGone);
      wv.removeEventListener('did-navigate', onNav);
      wv.removeEventListener('did-navigate-in-page', onNav);
      wv.removeEventListener('did-start-loading', onStart);
      wv.removeEventListener('did-stop-loading', onStop);
      wv.removeEventListener('did-fail-load', onFail);
    };
  }, [map, frameKey]);

  const wv = () => ref.current;
  const callWv = (fn, fallback) => {
    const el = wv();
    if (!el) { fallback?.(); return; }
    try { fn(el); } catch { fallback?.(); }
  };
  const navigateTo = (url) => callWv((el) => el.loadURL(url), () => { setSrc(url); setFrameKey((k) => k + 1); });
  const reloadWv = () => callWv((el) => el.reload(), () => { setSrc(curUrl()); setFrameKey((k) => k + 1); });
  const curUrl = () => {
    try {
      const u = wv()?.getURL?.();
      if (u && /^https?:\/\//i.test(u)) return u;
    } catch {}
    return failedUrl || map.url;
  };
  // 主視窗有共用的提示（App 的 onAppWarn），面板裡要自己顯示
  const outside = () => { setNote(''); Promise.resolve(api.openExternal(curUrl())).catch((e) => { if (compact) setNote(errText(e)); }); };
  const copyUrl = () => {
    navigator.clipboard?.writeText(curUrl()).then(() => {
      setCopied(true);
      clearTimeout(copyTimerRef.current);
      copyTimerRef.current = setTimeout(() => setCopied(false), 1500);
    }).catch(() => {});
  };
  return (
    <div className={`mapview ${compact ? 'compact' : ''}`}>
      <div className="map-bar">
        <button className="btn small" disabled={!canBack} onClick={() => callWv((el) => el.canGoBack() && el.goBack())} title="上一頁">←</button>
        <button className="btn small" disabled={!canFwd} onClick={() => callWv((el) => el.canGoForward?.() && el.goForward())} title="下一頁">→</button>
        {loading
          ? <button className="btn small" onClick={() => callWv((el) => el.stop?.())} title="停止載入">✕</button>
          : <button className="btn small" onClick={reloadWv} title="重新整理">↻</button>}
        <button className="btn small" onClick={() => navigateTo(map.url)} title="回到首頁">⌂</button>
        <button className="btn small ghost" disabled={zoom <= 0.5} onClick={() => applyZoom(zoom - 0.1)} title="縮小網頁">−</button>
        <button className="link" onClick={() => applyZoom(1)} title="重設縮放為 100%">{Math.round(zoom * 100)}%</button>
        <button className="btn small ghost" disabled={zoom >= 2} onClick={() => applyZoom(zoom + 0.1)} title="放大網頁">＋</button>
        {!compact && <span className="map-title" translate="no">{t(map.name)}</span>}
        {loading && <span className="map-status">載入中…</span>}
        <div className="spacer" />
        {children}
        {tools?.(wv)}
        <span className="map-credit">{credit}</span>
        <button className="link" onClick={copyUrl} title="複製目前頁面網址">{copied ? '已複製 ✓' : '複製網址'}</button>
        <button className="link" onClick={outside}>在瀏覽器開啟</button>
      </div>
      {note && <div className="warn-box" role="alert">{note}</div>}
      {failed === CRASHED && (
        <div className="warn-box" role="alert">
          網頁當掉了。
          <button className="btn small" onClick={reloadWv}>重新載入</button>
        </div>
      )}
      {failed && failed !== CRASHED && (
        <div className="warn-box" role="alert">
          網頁載入失敗（{failed}）。請檢查網路連線。
          <button className="btn small" onClick={() => navigateTo(failedUrl || map.url)}>重試</button>
        </div>
      )}
      <webview key={frameKey} ref={ref} className="map-frame" src={src} partition={partition} />
    </div>
  );
}

/** 面板收起太久就放掉地圖網頁（約 100 MB 以上），再叫出時回到原本那一頁 */
function useRest(on) {
  const [rest, setRest] = useState(false);
  useEffect(() => {
    if (!on) return undefined;
    let timer;
    const check = () => {
      clearTimeout(timer);
      if (document.hidden) timer = setTimeout(() => setRest(true), REST_MS);
      else setRest(false);
    };
    check();
    document.addEventListener('visibilitychange', check);
    return () => { clearTimeout(timer); document.removeEventListener('visibilitychange', check); };
  }, [on]);
  return rest;
}

/** 內嵌互動地圖：主視窗與疊加介面共用；compact = 疊加介面用的精簡工具列 */
export default function MapView({ gameId, compact = false }) {
  const [maps, setMaps] = useState(null);
  const map = maps?.[gameId];
  const rest = useRest(compact);
  useEffect(() => { api.mapsList().then(setMaps).catch(() => setMaps({})); }, []);
  if (!maps || rest) return <div className="empty">讀取中…</div>;
  if (!map) return <div className="empty">這個遊戲還沒有互動地圖</div>;
  const savedUrl = lastByGame.get(gameId) || '';
  return <SiteFrame key={gameId} site={map} partition="persist:zmdmap" compact={compact} start={onSite(savedUrl, map.site) ? savedUrl : undefined} onUrl={(u) => { lastByGame.set(gameId, u); }} credit={`資料與地圖來自 ${map.site}`} />;
}

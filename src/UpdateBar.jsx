import React, { useEffect, useState } from 'react';
import { api } from './common.jsx';

// 從 Settings.jsx 拆出來：主畫面一開就要用，設定視窗本身則改成用到才載入
// ---------------- 自動更新 ----------------
export function useUpdate() {
  const [s, setS] = useState(null);
  useEffect(() => {
    api.updateState().then(setS).catch(() => {});
    return api.onUpdateStatus(setS);
  }, []);
  return s;
}

/** 自行管理自動更新訂閱與隱藏狀態，下載進度跳動時不會重繪整個 App */
export function AutoUpdateBar() {
  const update = useUpdate();
  const [hidden, setHidden] = useState(false);
  useEffect(() => {
    if (update?.status === 'downloaded' || update?.downloadFailed) setHidden(false);
  }, [update?.status, update?.downloadFailed]);
  if (hidden) return null;
  return <UpdateBar update={update} onHide={() => setHidden(true)} />;
}

/** 有新版時畫面右下角的提示 */
export function UpdateBar({ update, onHide }) {
  const [pending, setPending] = useState('');
  useEffect(() => { setPending(''); }, [update?.status, update?.downloadFailed]);
  const failed = update?.status === 'error' && update.downloadFailed; // 按了下載卻失敗：不能讓提示默默消失
  if (!update || (!failed && !['available', 'downloading', 'downloaded'].includes(update.status))) return null;
  const portable = update.mode === 'portable';
  const run = async (kind, fn) => {
    if (pending) return;
    setPending(kind);
    try {
      const r = await fn();
      if (r === false) setPending('');
    } catch { setPending(''); }
  };
  const pct = Math.max(0, Math.min(100, Math.round(update.percent || 0)));
  return (
    <div className="update-bar" role="status" aria-live="polite">
      {update.status === 'available' && (
        <>
          <span>ModHub 有新版本 <b>v{update.latest}</b>（目前 v{update.version}）</span>
          <button className="btn small primary" disabled={Boolean(pending)} onClick={() => run('dl', () => api.updateDownload())}>
            {pending === 'dl' ? '啟動中…' : portable ? '到下載頁面' : '下載更新'}
          </button>
          <button className="link" onClick={() => api.updateOpenReleases()}>這版改了什麼</button>
          <button className="link" onClick={onHide}>稍後</button>
        </>
      )}
      {failed && (
        <>
          <span>下載新版失敗：{update.error}</span>
          <button className="btn small primary" disabled={Boolean(pending)} onClick={() => run('chk', () => api.updateCheck())}>
            {pending === 'chk' ? '檢查中…' : '重新檢查'}
          </button>
          <button className="link" onClick={() => api.updateOpenReleases()}>到下載頁面</button>
          <button className="link" onClick={onHide}>稍後</button>
        </>
      )}
      {update.status === 'downloading' && (
        <>
          <span>正在下載 v{update.latest}… {pct}%</span>
          <div className="ov-bar" style={{ width: 96 }}><i style={{ width: `${pct}%` }} /></div>
          <button className="link" onClick={onHide} title="在背景繼續下載，下載完成會再提醒">背景下載</button>
        </>
      )}
      {update.status === 'downloaded' && (
        <>
          <span>v{update.latest} 已下載完成</span>
          <button className="btn small primary" disabled={Boolean(pending)} onClick={() => run('inst', () => api.updateInstall())}>
            {pending === 'inst' ? '準備重啟…' : '重新啟動並更新'}
          </button>
          <button className="link" onClick={onHide} title="下次關閉 ModHub 時自動安裝">稍後</button>
        </>
      )}
    </div>
  );
}


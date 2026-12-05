import React from 'react';
import { img } from './common.jsx';

// 卡片按鈕用的線條圖示（24×24，跟著文字顏色）
const ICONS = {
  move: <><path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z" /><path d="M10 13h6m-2.5-2.5L16 13l-2.5 2.5" /></>,
  keys: <><rect x="2.5" y="6" width="19" height="12" rx="2" /><path d="M6.5 10h1m3 0h1m3 0h1m3 0h.5M7 14h10" /></>,
  open: <><path d="M14 4h6v6" /><path d="M20 4l-9 9" /><path d="M19 14v4a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V7a2 2 0 0 1 2-2h4" /></>,
  trash: <><path d="M4 7h16" /><path d="M9 7V4.5h6V7" /><path d="M6.5 7l1 12.5a1.5 1.5 0 0 0 1.5 1.5h6a1.5 1.5 0 0 0 1.5-1.5l1-12.5" /><path d="M10 11v6m4-6v6" /></>,
};

export function Icon({ name, size = 17 }) {
  return (
    <svg className="ico" width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor"
      strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      {ICONS[name]}
    </svg>
  );
}

/** 本機 MOD 卡片：預覽圖、啟用開關、移動 / 按鍵 / 開啟 / 刪除 */
export default function ModCard({ m, busy, uncategorized, suggestedName, onToggle, onMoveSuggested, onPick, onOpen, onTrash, onKeys }) {
  const hasKeys = (m.keyCount > 0 || m.controlCount > 0) && onKeys;
  return (
    <article className={`card ${m.enabled ? 'on' : 'off'}`}>
      <div className="thumb" onDoubleClick={onToggle} title="雙擊切換啟用">
        {m.preview ? <img src={img(m.preview)} alt="" loading="lazy" /> : <div className="noimg">無預覽圖</div>}
        <span className="chip">{m.categoryTw}</span>
        {m.suggestedCategory && (
          <button className="chip suggest" disabled={busy} title={`移入「${m.suggestedCategory}」角色資料夾`} onClick={onMoveSuggested}>
            移入 {suggestedName}
          </button>
        )}
      </div>
      <div className="card-body">
        <div className="card-title" title={m.folderName}>{m.name}</div>
        <div className="card-meta">
          {m.loader === 'eff' ? `EFF${m.effFormat ? ` 格式 ${m.effFormat}` : ''}${m.effId ? ` · id ${m.effId}` : ''}` : `${m.iniCount} 個 ini`} · {new Date(m.mtime).toLocaleDateString()}
        </div>
        <div className="card-actions">
          <label className="switch" title={m.enabled ? '點擊停用' : '點擊啟用'}>
            <input type="checkbox" checked={m.enabled} onChange={onToggle} disabled={busy} />
            <span />
          </label>
          <div className="mc-tools">
            {onPick && (
              <button className={`mc-btn ${uncategorized ? 'attn' : ''}`} onClick={onPick} disabled={busy}
                title={uncategorized ? '移入角色或分類資料夾' : '移到其他角色或分類資料夾'} aria-label="移動">
                <Icon name="move" />
              </button>
            )}
            {hasKeys && (
              <button className="mc-btn keys-btn" onClick={onKeys}
                title={m.controlCount ? `按鍵 ${m.keyCount || 0} 個、滑桿 ${m.controlCount} 個` : `按鍵 ${m.keyCount} 個`} aria-label="按鍵設定">
                <Icon name="keys" /><span>{(m.keyCount || 0) + (m.controlCount || 0)}</span>
              </button>
            )}
            <button className="mc-btn" onClick={onOpen} title="在檔案總管開啟" aria-label="開啟資料夾"><Icon name="open" /></button>
            <button className="mc-btn danger" onClick={onTrash} disabled={busy} title="刪除（移到資源回收筒，可還原）" aria-label="刪除"><Icon name="trash" /></button>
          </div>
        </div>
      </div>
    </article>
  );
}

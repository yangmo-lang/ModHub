import React from 'react';
import { img } from './common.jsx';

// 卡片按鈕用的線條圖示（24×24，跟著文字顏色）
const ICONS = {
  move: <><path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z" /><path d="M10 13h6m-2.5-2.5L16 13l-2.5 2.5" /></>,
  keys: <><rect x="2.5" y="6" width="19" height="12" rx="2" /><path d="M6.5 10h1m3 0h1m3 0h1m3 0h.5M7 14h10" /></>,
  open: <><path d="M14 4h6v6" /><path d="M20 4l-9 9" /><path d="M19 14v4a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V7a2 2 0 0 1 2-2h4" /></>,
  update: <><path d="M12 4v11" /><path d="M7.5 10.5L12 15l4.5-4.5" /><path d="M5 19h14" /></>,
  solo: <><circle cx="12" cy="12" r="8" /><circle cx="12" cy="12" r="3" fill="currentColor" stroke="none" /></>,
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

/**
 * 本機 MOD 卡片：預覽圖、啟用開關、移動 / 按鍵 / 開啟 / 刪除
 * - 多選：Ctrl / Shift + 點卡片，或點左上角的勾選框（selecting 時點卡片就是選取）
 * - update：有新版時顯示「有更新」與更新按鈕
 * - conflicts：和這個 MOD 改到同一個模型的其他啟用中 MOD
 * - onSolo：同分類還有其他啟用中的 MOD 時，可以「只啟用這個」
 */
export default function ModCard({
  m, busy, uncategorized, suggestedName, onToggle, onMoveSuggested, onPick, onOpen, onTrash, onKeys,
  selected = false, selecting = false, onSelect, update, onUpdate, conflicts, onSolo,
}) {
  const hasKeys = (m.keyCount > 0 || m.controlCount > 0) && onKeys;
  const hasUpdate = Boolean(update?.hasUpdate);
  const conflictText = conflicts?.length
    ? `和這些啟用中的 MOD 改到同一個模型（ini 的 hash 相同），遊戲裡可能只會顯示其中一個：\n${conflicts.slice(0, 8).map((c) => `・${c.name}（${c.category}）`).join('\n')}${conflicts.length > 8 ? `\n…另外 ${conflicts.length - 8} 個` : ''}`
    : '';
  // Ctrl / Shift + 點，或已經在多選時直接點 → 選取；雙擊預覽圖照舊切換啟用
  // Shift + 點時不要順便反白文字
  const onMouseDown = (e) => { if (onSelect && e.shiftKey) e.preventDefault(); };
  const onCardClick = (e) => {
    if (!onSelect) return;
    if (e.target.closest('button, input, label, a')) return;
    if (selecting || e.ctrlKey || e.metaKey || e.shiftKey) {
      e.preventDefault();
      onSelect({ shift: e.shiftKey });
    }
  };
  return (
    <article className={`card ${m.enabled ? 'on' : 'off'} ${selected ? 'selected' : ''} ${selecting ? 'selecting' : ''}`} onClick={onCardClick} onMouseDown={onMouseDown} aria-selected={selected}>
      <div className="thumb" onDoubleClick={selecting ? undefined : onToggle} title={selecting ? '點一下選取或取消' : '雙擊切換啟用；Ctrl / Shift + 點可以多選'}>
        {m.preview ? <img src={img(m.preview)} alt="" loading="lazy" /> : <div className="noimg">無預覽圖</div>}
        {onSelect && (
          <label className="sel-box" title="選取（Ctrl / Shift + 點卡片也可以）" onClick={(e) => e.stopPropagation()}>
            <input type="checkbox" checked={selected} onChange={(e) => onSelect({ shift: e.nativeEvent?.shiftKey })} aria-label={`選取 ${m.name}`} />
          </label>
        )}
        <span className="chip">{m.categoryTw}</span>
        {m.suggestedCategory && (
          <button className="chip suggest" disabled={busy} title={`移入「${m.suggestedCategory}」角色資料夾`} onClick={onMoveSuggested}>
            移入 {suggestedName}
          </button>
        )}
        {hasUpdate && (
          <span className="chip update-chip" title={`線上有新版${update.remoteVersion ? ` ${update.remoteVersion}` : ''}（${new Date(update.remoteUpdatedAt).toLocaleDateString()} 更新）`}>
            有更新{update.remoteVersion ? ` ${update.remoteVersion}` : ''}
          </span>
        )}
        {conflicts?.length > 0 && (
          <span className="chip conflict-chip" title={conflictText}>⚠ 衝突 {conflicts.length}</span>
        )}
      </div>
      <div className="card-body">
        <div className="card-title" title={m.folderName}>{m.name}</div>
        <div className="card-meta">
          {m.loader === 'eff' ? `EFF${m.effFormat ? ` 格式 ${m.effFormat}` : ''}${m.effId ? ` · id ${m.effId}` : ''}` : `${m.iniCount} 個 ini`} · {new Date(m.mtime).toLocaleDateString()}
          {m.origin?.version ? ` · v${String(m.origin.version).replace(/^v/i, '')}` : ''}
        </div>
        <div className="card-actions">
          <label className="switch" title={m.enabled ? '點擊停用' : '點擊啟用'}>
            <input type="checkbox" checked={m.enabled} onChange={onToggle} disabled={busy} />
            <span />
          </label>
          <div className="mc-tools">
            {hasUpdate && onUpdate && (
              <button className="mc-btn attn update-btn" onClick={onUpdate} disabled={busy} title="下載新版並取代（舊版會備份，可在「設定 → 備份」還原）" aria-label="更新">
                <Icon name="update" />
              </button>
            )}
            {onSolo && (
              <button className="mc-btn" onClick={onSolo} disabled={busy} title="只啟用這個：同分類其他啟用中的 MOD 全部停用" aria-label="只啟用這個">
                <Icon name="solo" />
              </button>
            )}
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

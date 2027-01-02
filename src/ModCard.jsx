import { locale, t } from './i18n/index.js';
import React, { memo, useEffect, useRef, useState } from 'react';
import { api, img } from './common.jsx';

// 模組級日期格式化器快取，避免每張 MOD 卡片每次 render 重建 Intl.DateTimeFormat
let cachedFmtLoc = '';
let cachedFmt = null;
function fmtDate(ms) {
  const loc = locale();
  if (loc !== cachedFmtLoc) {
    cachedFmtLoc = loc;
    cachedFmt = new Intl.DateTimeFormat(loc);
  }
  return cachedFmt.format(ms);
}

// 卡片按鈕用的線條圖示（24×24，跟著文字顏色）
const ICONS = {
  move: <><path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z" /><path d="M10 13h6m-2.5-2.5L16 13l-2.5 2.5" /></>,
  keys: <><rect x="2.5" y="6" width="19" height="12" rx="2" /><path d="M6.5 10h1m3 0h1m3 0h1m3 0h.5M7 14h10" /></>,
  open: <><path d="M14 4h6v6" /><path d="M20 4l-9 9" /><path d="M19 14v4a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V7a2 2 0 0 1 2-2h4" /></>,
  update: <><path d="M12 4v11" /><path d="M7.5 10.5L12 15l4.5-4.5" /><path d="M5 19h14" /></>,
  solo: <><circle cx="12" cy="12" r="8" /><circle cx="12" cy="12" r="3" fill="currentColor" stroke="none" /></>,
  tag: <><path d="M3.5 12.2V5a1.5 1.5 0 0 1 1.5-1.5h7.2a1.5 1.5 0 0 1 1.06.44l7.3 7.3a1.5 1.5 0 0 1 0 2.12l-7.2 7.2a1.5 1.5 0 0 1-2.12 0l-7.3-7.3a1.5 1.5 0 0 1-.44-1.06z" /><circle cx="8.5" cy="8.5" r="1.4" /></>,
  image: <><rect x="3.5" y="4.5" width="17" height="15" rx="2" /><circle cx="9" cy="10" r="1.6" /><path d="M20.5 16l-5-5L6 19.5" /></>,
  zoom: <><circle cx="11" cy="11" r="6.5" /><path d="M20 20l-4.35-4.35M11 8.5v5M8.5 11h5" /></>,
  trash: <><path d="M4 7h16" /><path d="M9 7V4.5h6V7" /><path d="M6.5 7l1 12.5a1.5 1.5 0 0 0 1.5 1.5h6a1.5 1.5 0 0 0 1.5-1.5l1-12.5" /><path d="M10 11v6m4-6v6" /></>,
};

// 系統設定「減少動態效果」時不自動輪播（還是可以用左右箭頭切換）
const prefersReducedMotion = () => typeof window !== 'undefined' && Boolean(window.matchMedia?.('(prefers-reduced-motion: reduce)').matches);
const CAROUSEL_MS = 1500;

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
 * - update.pageUpdated：頁面有更新，但裝的檔案沒變（或不確定裝的是哪個檔案）
 * - onLink：沒有線上來源（或來源是自己連結的）時可以貼網址連結
 * - conflicts：和這個 MOD 改到同一個模型的其他啟用中 MOD
 * - onSolo：同分類還有其他啟用中的 MOD 時，可以「只啟用這個」
 */
const ModCard = memo(function ModCard({
  m, busy, uncategorized, suggestedName, onToggle, onMoveSuggested, onPick, onOpen, onTrash, onKeys,
  selected = false, selecting = false, onSelect, onDragStart, onContextMenu, focused = false, renameRequest = 0, canModel = false, update, onUpdate, onSkipUpdate, onLink, conflicts, onSolo, onRename, onSetPreview, onTags, onTagClick, onLightbox,
  actions, canSolo, canPick, canDrag, canTag, canSkipUpdate, canLightbox, thumbWidth = 400,
}) {
  // 支援直接傳單獨 callback（測試與簡用）或共用穩定 actions 物件（保護 React.memo 不因每次 render 建新函式失效）
  const doToggle = onToggle || (actions?.onToggle && (() => actions.onToggle(m)));
  const doMoveSuggested = onMoveSuggested || (actions?.onMoveSuggested && (() => actions.onMoveSuggested(m)));
  const doPick = onPick || (canPick && actions?.onPick && (() => actions.onPick(m)));
  const doOpen = onOpen || (actions?.onOpen && (() => actions.onOpen(m)));
  const doTrash = onTrash || (actions?.onTrash && (() => actions.onTrash(m)));
  const doKeys = onKeys || (actions?.onKeys && (() => actions.onKeys(m)));
  const doSelect = onSelect || (actions?.onSelect && ((o) => actions.onSelect(m, o)));
  const doDragStart = onDragStart || (canDrag && actions?.onDragStart && ((e) => actions.onDragStart(m, e)));
  const doContextMenu = onContextMenu || (actions?.onContextMenu && ((e) => actions.onContextMenu(m, e)));
  const doUpdate = onUpdate || (actions?.onUpdate && (() => actions.onUpdate(m)));
  const doSkipUpdate = onSkipUpdate || (canSkipUpdate && actions?.onSkipUpdate && (() => actions.onSkipUpdate(m)));
  const doLink = onLink || (actions?.onLink && (() => actions.onLink(m)));
  const doSolo = onSolo || (canSolo && actions?.onSolo && (() => actions.onSolo(m)));
  const doRename = onRename || (actions?.onRename && ((name) => actions.onRename(m, name)));
  const doModel = canModel && actions?.onModel && (() => actions.onModel(m));
  const doSetPreview = onSetPreview || (actions?.onSetPreview && (() => actions.onSetPreview(m)));
  const doTags = onTags || (canTag && actions?.onTags && (() => actions.onTags(m)));
  const doTagClick = onTagClick || (actions?.onTagClick && ((tag) => actions.onTagClick(tag)));
  const doFocus = actions?.onFocus && (() => actions.onFocus(m));
  const doLightbox = onLightbox || (canLightbox && actions?.onLightbox && (() => actions.onLightbox(m)));

  // 改名：雙擊名稱進入編輯，Enter 或點別處儲存、Esc 取消
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(m.name);
  const inputRef = useRef(null);
  const doneRef = useRef(false); // 已經儲存或取消（避免輸入框消失時的 blur 又存一次）
  useEffect(() => { if (editing) { doneRef.current = false; inputRef.current?.focus(); inputRef.current?.select(); } }, [editing]);
  useEffect(() => { if (!editing) setDraft(m.name); }, [m.name, editing]);
  useEffect(() => { if (renameRequest && doRename) setEditing(true); }, [renameRequest]); // eslint-disable-line react-hooks/exhaustive-deps
  const commit = async () => {
    if (doneRef.current) return;
    doneRef.current = true;
    const v = draft.trim();
    setEditing(false);
    if (v && v !== m.name && doRename) await doRename(v);
  };
  // 多張預覽圖：左右箭頭切換；滑鼠停在圖上時自動輪播
  const pics = m.previews?.length > 1 ? m.previews : m.preview ? [m.preview] : [];
  const [idx, setIdx] = useState(0);
  const [hover, setHover] = useState(false);
  useEffect(() => { setIdx(0); }, [m.preview, pics.length]);
  useEffect(() => {
    if (!hover || pics.length < 2 || prefersReducedMotion()) return undefined;
    const t = setInterval(() => setIdx((i) => (i + 1) % pics.length), CAROUSEL_MS);
    return () => clearInterval(t);
  }, [hover, pics.length]);
  const step = (d) => setIdx((i) => (i + d + pics.length) % pics.length);
  const shown = pics[Math.min(idx, pics.length - 1)] || null;
  const hasKeys = (m.keyCount > 0 || m.controlCount > 0) && doKeys;
  const hasUpdate = Boolean(update?.hasUpdate);
  const conflictText = conflicts?.length
    ? `和這些啟用中的 MOD 改到同一個模型（ini 的 hash 相同），遊戲裡可能只會顯示其中一個：\n${conflicts.slice(0, 8).map((c) => `・${c.name}（${c.category}）`).join('\n')}${conflicts.length > 8 ? `\n…另外 ${conflicts.length - 8} 個` : ''}`
    : '';
  // Ctrl / Shift + 點，或已經在多選時直接點 → 選取；雙擊預覽圖照舊切換啟用
  // Shift + 點時不要順便反白文字
  const onMouseDown = (e) => { if (doSelect && e.shiftKey) e.preventDefault(); };
  const onCardClick = (e) => {
    if (!doSelect) return;
    if (e.target.closest('button, input, label, a')) return;
    if (selecting || e.ctrlKey || e.metaKey || e.shiftKey) {
      e.preventDefault();
      doSelect({ shift: e.shiftKey });
    } else doFocus?.(); // 點過的那張就是接下來空白鍵、F2、Delete 的對象
  };
  return (
    <article className={`card ${m.enabled ? 'on' : 'off'} ${selected ? 'selected' : ''} ${selecting ? 'selecting' : ''} ${hasUpdate ? 'has-update' : ''} ${conflicts?.length ? 'has-conflict' : ''} ${focused ? 'kb-focus' : ''}`} onClick={onCardClick} onMouseDown={onMouseDown} onContextMenu={doContextMenu} aria-selected={selected}
      draggable={Boolean(doDragStart) && !editing} onDragStart={doDragStart}>
      <div className="thumb" data-mod-path={m.path} onDoubleClick={selecting ? undefined : doToggle}
        onMouseEnter={() => setHover(true)} onMouseLeave={() => { setHover(false); }}
        title={selecting ? '點一下選取或取消' : '雙擊切換啟用；Ctrl / Shift + 點可以多選；把圖片拖到這裡可以換預覽圖'}>
        {shown ? <img src={img(shown, { w: thumbWidth, v: m.mtime })} alt="" loading="lazy" decoding="async" /> : <div className="noimg"><div><span>無預覽圖</span>{doModel && <button type="button" className="btn small" onClick={(e) => { e.stopPropagation(); doModel(); }} onDoubleClick={(e) => e.stopPropagation()} title="不開遊戲直接看模型，也可以把畫面存成預覽圖">3D 預覽</button>}</div></div>}
        {pics.length > 1 && (
          <>
            <button className="thumb-nav prev" onClick={(e) => { e.stopPropagation(); step(-1); }} onDoubleClick={(e) => e.stopPropagation()} aria-label="上一張預覽圖">‹</button>
            <button className="thumb-nav next" onClick={(e) => { e.stopPropagation(); step(1); }} onDoubleClick={(e) => e.stopPropagation()} aria-label="下一張預覽圖">›</button>
            <span className="thumb-dots" aria-label={`第 ${idx + 1} / ${pics.length} 張`}>
              {pics.map((p, i) => <i key={p} className={i === idx ? 'on' : ''} />)}
            </span>
          </>
        )}
        {doSetPreview && (
          <button className="thumb-btn" onClick={(e) => { e.stopPropagation(); doSetPreview(); }} onDoubleClick={(e) => e.stopPropagation()}
            title="換預覽圖（也可以把圖片拖到這裡，或選取這張卡片後按 Ctrl+V 貼上）" aria-label="換預覽圖">
            <Icon name="image" size={15} />
          </button>
        )}
        {doTags && (
          <button className={`thumb-btn tag-btn ${m.tags?.length || m.note ? 'has-tags' : ''}`} onClick={(e) => { e.stopPropagation(); doTags(); }} onDoubleClick={(e) => e.stopPropagation()}
            title="標籤與備註" aria-label="標籤與備註">
            <Icon name="tag" size={15} />
          </button>
        )}
        {shown && doLightbox && (
          <button className="thumb-btn zoom-btn" onClick={(e) => { e.stopPropagation(); doLightbox(); }} onDoubleClick={(e) => e.stopPropagation()}
            title="檢視大圖（聚焦卡片後也可按 V）" aria-label="檢視大圖">
            <Icon name="zoom" size={15} />
          </button>
        )}
        {doSelect && (
          <label className="sel-box" title="選取（Ctrl / Shift + 點卡片也可以）" onClick={(e) => e.stopPropagation()}>
            <input type="checkbox" checked={selected} onChange={(e) => doSelect({ shift: e.nativeEvent?.shiftKey })} aria-label={`選取 ${m.name}`} />
          </label>
        )}
        <span className="chip">{m.categoryTw}</span>
        {m.suggestedCategory && (
          <button className="chip suggest" disabled={busy} title={`移入「${m.suggestedCategory}」角色資料夾`} onClick={doMoveSuggested}>
            移入 {suggestedName}
          </button>
        )}
        {hasUpdate && (
          <span className="chip update-chip" title={`${update.state === 'choose' ? '頁面上有新檔案，按更新後選要用哪一個' : `線上有新版${update.remoteVersion ? ` ${update.remoteVersion}` : ''}`}（${fmtDate(update.remoteUpdatedAt)} 更新）${update.newFile ? `\n新檔案：${update.newFile.name}` : ''}`}>
            有更新{update.remoteVersion ? ` ${update.remoteVersion}` : ''}
            {doSkipUpdate && (
              <button className="chip-x" title="略過這一版：作者再更新時才會提醒" aria-label={`略過「${m.name}」這一版更新`}
                onClick={(e) => { e.stopPropagation(); doSkipUpdate(); }}>✕</button>
            )}
          </span>
        )}
        {conflicts?.length > 0 && (
          <span className="chip conflict-chip" title={conflictText}>⚠ 衝突 {conflicts.length}</span>
        )}
      </div>
      <div className="card-body">
        {editing ? (
          <input ref={inputRef} className="card-title-input" value={draft} maxLength={120} aria-label="MOD 名稱"
            onChange={(e) => setDraft(e.target.value)} onBlur={commit}
            onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); commit(); } if (e.key === 'Escape') { e.preventDefault(); doneRef.current = true; setDraft(m.name); setEditing(false); } }} />
        ) : (
          <div className="card-title" translate="no" title={doRename ? `${m.folderName}${t('（雙擊改名）')}` : m.folderName}
            onDoubleClick={doRename && !busy ? (e) => { e.stopPropagation(); setEditing(true); } : undefined}>{m.name}</div>
        )}
        {(m.tags?.length > 0 || m.note) && (
          <div className="card-tags">
            {(m.tags || []).map((t) => (
              <button key={t} className="tag-chip" onClick={doTagClick ? (e) => { e.stopPropagation(); doTagClick(t); } : undefined} title={`只看「${t}」`}>#{t}</button>
            ))}
            {m.note && <span className="note-mark" title={m.note} translate="no">📝 {m.note.length > 24 ? `${m.note.slice(0, 24)}…` : m.note}</span>}
          </div>
        )}
        <div className="card-meta">
          <span className="card-cat">{m.categoryTw || m.category} · </span>
          {m.parentDisabled && <span className="badge manual" title="這個分類的資料夾名稱以 DISABLED 開頭，遊戲不會載入裡面的 MOD。要使用的話，在檔案總管把開頭的 DISABLED_ 刪掉">分類停用中</span>}
          {m.loader === 'eff' ? `EFF${m.effFormat ? ` 格式 ${m.effFormat}` : ''}${m.effId ? ` · id ${m.effId}` : ''}` : `${m.iniCount} 個 ini`} · {fmtDate(m.mtime)}
          {m.origin?.version ? ` · v${String(m.origin.version).replace(/^v/i, '')}` : ''}
          {m.origin?.unsure && ' · 不確定版本'}
          {m.origin?.url && <> · <button className="link" title={m.origin.url} onClick={(e) => { e.stopPropagation(); api.openExternal(m.origin.url); }}>線上頁面</button></>}
          {doLink && (!m.origin?.source || m.origin.linked) && (
            <> · <button className="link" onClick={(e) => { e.stopPropagation(); doLink(); }} title={m.origin?.linked ? '改連到別的頁面、改選檔案，或解除連結' : '貼上 GameBanana 或 Nexus 的網址，之後就能檢查更新'}>{m.origin?.linked ? '改連結' : '連結線上來源…'}</button></>
          )}
          {update?.pageUpdated && (
            <span className="page-updated" title={`${fmtDate(update.remoteUpdatedAt)} 更新`}>
              {update.state === 'unsure' ? <>頁面有更新 <button className="link" disabled={busy} onClick={(e) => { e.stopPropagation(); doUpdate?.(); }}>選檔案…</button></> : '頁面有更新，你的檔案沒變'}
            </span>
          )}
        </div>
        <div className="card-actions">
          <label className="switch" title={m.enabled ? '點擊停用' : '點擊啟用'}>
            <input type="checkbox" checked={m.enabled} onChange={doToggle} disabled={busy} />
            <span />
          </label>
          <div className="mc-tools">
            {hasUpdate && doUpdate && (
              <button className="mc-btn attn update-btn" onClick={doUpdate} disabled={busy} title="下載新版並取代（舊版會備份，可在「設定 → 備份」還原）" aria-label="更新">
                <Icon name="update" />
              </button>
            )}
            {doSolo && (
              <button className="mc-btn" onClick={doSolo} disabled={busy} title="只啟用這個：同分類其他啟用中的 MOD 全部停用" aria-label="只啟用這個">
                <Icon name="solo" />
              </button>
            )}
            {doPick && (
              <button className={`mc-btn ${uncategorized ? 'attn' : ''}`} onClick={doPick} disabled={busy}
                title={uncategorized ? '移入角色或分類資料夾' : '移到其他角色或分類資料夾'} aria-label="移動">
                <Icon name="move" />
              </button>
            )}
            {hasKeys && (
              <button className="mc-btn keys-btn" onClick={doKeys}
                title={m.controlCount ? `按鍵 ${m.keyCount || 0} 個、滑桿 ${m.controlCount} 個` : `按鍵 ${m.keyCount} 個`} aria-label="按鍵設定">
                <Icon name="keys" /><span>{(m.keyCount || 0) + (m.controlCount || 0)}</span>
              </button>
            )}
            <button className="mc-btn" onClick={doOpen} title="在檔案總管開啟" aria-label="開啟資料夾"><Icon name="open" /></button>
            <button className="mc-btn danger" onClick={doTrash} disabled={busy} title="刪除（移到資源回收筒，可還原）" aria-label="刪除"><Icon name="trash" /></button>
          </div>
        </div>
      </div>
    </article>
  );
});

export default ModCard;

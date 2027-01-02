import React, { Suspense, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import ModCard from '../ModCard.jsx';
import EffBar from '../EffBar.jsx';
import { lazyRetry } from '../PageBoundary.jsx';
import { api, errText, img } from '../common.jsx';
import MoreMenu from '../MoreMenu.jsx';
import { ago } from '../hooks.js';
import { ALL, UNCAT, MOD_SORTS, toggleTagToken, nextSelection, pruneSelection, followId, soloPlan, skippedNote, tagToken, nameQuery } from '../lib/localMods.js';
import { MOD_MIME, dragPaths } from '../lib/dragMods.js';
import { moveFocus, columnsOf } from '../lib/kbNav.js';
import { useDialog } from '../lib/useDialog.js';
import { locale, nameHit, t } from '../i18n/index.js';

// 對話框按需載入，減少啟動主包體積
const HealthDialog = lazyRetry(() => import('./HealthDialog.jsx'));
const TagDialog = lazyRetry(() => import('./TagDialog.jsx'));
const RandomDialog = lazyRetry(() => import('./RandomDialog.jsx'));
const ShotPicker = lazyRetry(() => import('./ShotPicker.jsx'));
const ModelDialog = lazyRetry(() => import('./ModelDialog.jsx'));
const FillPreviews = lazyRetry(() => import('./FillPreviews.jsx'));
const MODEL_GAMES = new Set(['GIMI', 'SRMI', 'ZZMI', 'EFMI', 'WWMI', 'EFF']); // 讀得懂模型格式的遊戲（electron/model3d.cjs）
const UpdateFileDialog = lazyRetry(() => import('./UpdateFileDialog.jsx'));
const LinkDialog = lazyRetry(() => import('./LinkDialog.jsx'));

const DENSITY_KEY = 'modhub.cardDensity';
// 卡片密度：大卡片（預設）、小卡片、清單；縮圖寬度跟著換
export const DENSITIES = [
  ['large', '大卡片', '▦', 400],
  ['small', '小卡片', '▪', 240],
  ['list', '清單', '☰', 160],
];
const PAGE = 120; // 一次先畫這麼多張，捲到底再多畫一批（MOD 很多時不會一次建幾千個卡片）

/** 多選時出現的操作列 */
function BulkBar({ count, hidden, total, busy, isEff, onAll, onInvert, onClear, onEnable, onDisable, onMove, onTrash, onUpdate, onTags, updatable }) {
  return (
    <div className="bulk-bar" role="toolbar" aria-label="多選操作">
      <b>已選 {count} 個</b>
      {hidden > 0 && <span className="card-meta" title="換分類、搜尋或篩選後，先前選的仍然選著，批次操作也會套用到它們">其中 {hidden} 個不在目前清單</span>}
      {count < total && <button className="link" onClick={onAll}>全選目前清單（{total}）</button>}
      {total > 1 && onInvert && <button className="link" onClick={onInvert} title="反轉目前清單的選取狀態">反選</button>}
      <button className="link" onClick={onClear}>取消選取</button>
      <div className="spacer" />
      <button className="btn small" disabled={busy} onClick={onEnable}>啟用</button>
      <button className="btn small" disabled={busy} onClick={onDisable}>停用</button>
      {!isEff && <button className="btn small" disabled={busy} onClick={onMove}>移動到…</button>}
      {!isEff && <button className="btn small" disabled={busy} onClick={onTags}>標籤…</button>}
      {updatable > 0 && <button className="btn small primary" disabled={busy} onClick={onUpdate}>更新 {updatable} 個</button>}
      <button className="btn small danger" disabled={busy} onClick={onTrash}>刪除</button>
    </div>
  );
}

/** 衝突清單：兩兩列出改到同一個模型的 MOD，各自可以停用 */
function ConflictsDialog({ pairs, pending, busy, modByPath, catLabel = (x) => x, onDisable, onShow, onClose }) {
  const dlg = useDialog({ onClose, label: 'MOD 衝突' });
  const [cfQ, setCfQ] = useState('');
  const [showMinor, setShowMinor] = useState(false);
  const hitCount = useMemo(() => {
    const map = new Map();
    for (const p of pairs) {
      map.set(p.a.path, (map.get(p.a.path) || 0) + 1);
      map.set(p.b.path, (map.get(p.b.path) || 0) + 1);
    }
    return map;
  }, [pairs]);
  const needle = cfQ.trim().toLowerCase();
  const filtered = useMemo(() => {
    if (!needle) return pairs;
    return pairs.filter((p) => nameHit(needle, p.a.name, p.b.name, catLabel(p.a.category), catLabel(p.b.category))); // 照畫面上翻譯過的角色名打也要找得到
  }, [pairs, needle, catLabel]);
  const major = filtered.filter((p) => p.major !== false);
  const minor = filtered.filter((p) => p.major === false);
  const row = (p) => (
    <div className="cf-row" key={`${p.a.path}|${p.b.path}`}>
      {[p.a, p.b].map((m, i) => {
        const full = modByPath?.get(m.path);
        const hits = hitCount.get(m.path) || 0;
        return (
          <React.Fragment key={m.path}>
            {i === 1 && <span className="cf-vs" title={`有 ${p.shared} 個部位重疊`}>⇄ {p.shared}</span>}
            <div className="cf-mod">
              {full?.preview && <img className="cf-thumb" src={img(full.preview, { w: 120, v: full.mtime })} alt="" decoding="async" />}
              <div className="cf-info">
                <button className="link" translate="no" onClick={() => onShow(m)} title={m.path}>{m.name}</button>
                <small>
                  {catLabel(m.category)}
                  {hits > 1 ? ` · 涉及 ${hits} 組` : ''}
                  {full?.mtime ? ` · ${new Date(full.mtime).toLocaleDateString()}` : ''}
                </small>
              </div>
              <button className="btn small" disabled={busy} onClick={() => onDisable(m)}>停用</button>
            </div>
          </React.Fragment>
        );
      })}
    </div>
  );
  return (
    <div className="modal-bg" onClick={onClose}>
      <div className="modal conflicts" onClick={(e) => e.stopPropagation()} {...dlg}>
        <h3>MOD 衝突{pending ? '' : `（${major.length} 組）`}</h3>
        {pairs.length >= 4 && (
          <div className="search-wrap" style={{ marginBottom: 8 }}>
            <input
              className="search"
              placeholder="篩選衝突 MOD 名稱或角色分類…"
              aria-label="篩選衝突"
              value={cfQ}
              onChange={(e) => setCfQ(e.target.value)}
              onKeyDown={(e) => { if (e.key === 'Escape' && cfQ) { e.stopPropagation(); setCfQ(''); } }}
            />
            {cfQ && <button type="button" className="search-clear" onClick={() => setCfQ('')} title="清除篩選" aria-label="清除篩選">✕</button>}
          </div>
        )}
        {pairs.length === 0 && <div className="empty small">{pending ? '檢查中…' : '目前沒有偵測到衝突'}</div>}
        {pairs.length > 0 && filtered.length === 0 && <div className="empty small">沒有符合「{cfQ.trim()}」的衝突</div>}
        <div className="cf-list">
          {major.length > 0 && <span className="card-meta">下面每一組的兩個 MOD 改到同一個模型的大部分，同時啟用時遊戲裡通常只會看到其中一個，或互相蓋掉。停用不要的那個即可；按名稱可以在清單裡找到它。</span>}
          {major.map(row)}
          {minor.length > 0 && (
            <button type="button" className="link" style={{ alignSelf: 'flex-start', marginTop: 4 }} onClick={() => setShowMinor((v) => !v)}>
              {showMinor ? '▾' : '▸'} 只有小部分重疊（{minor.length} 組）
            </button>
          )}
          {minor.length > 0 && showMinor && (
            <>
              <span className="card-meta">多半是兩個 MOD 剛好共用一個小零件或貼圖，通常看不出差別。遊戲裡那個部位不對時再處理。</span>
              {minor.map(row)}
            </>
          )}
        </div>
        <div className="row end"><button className="btn" onClick={onClose}>關閉</button></div>
      </div>
    </div>
  );
}

/** 預覽圖大圖檢視（支援左右切圖、↑/↓ 切上/下一個 MOD、空白鍵啟用停用、S 只啟用這個與設為封面） */
function Lightbox({ mod, modIndex = -1, modTotal = 0, onStepMod = null, busy, onToggle, onSolo, onSetCover, onClose }) {
  const pics = mod.previews?.length ? mod.previews : mod.preview ? [mod.preview] : [];
  const [idx, setIdx] = useState(0);
  useEffect(() => { setIdx(0); }, [mod.path]);
  const dlg = useDialog({ onClose, label: mod.name });
  const step = (d) => setIdx((i) => (i + d + pics.length) % pics.length);
  const actRef = useRef({ onToggle, onSolo, onStepMod, busy });
  actRef.current = { onToggle, onSolo, onStepMod, busy };
  useEffect(() => {
    const onKey = (e) => {
      if (e.key === 'ArrowLeft' && pics.length > 1) { e.preventDefault(); step(-1); }
      else if (e.key === 'ArrowRight' && pics.length > 1) { e.preventDefault(); step(1); }
      else if ((e.key === 'ArrowUp' || e.key === '[') && actRef.current.onStepMod && !e.target.closest?.('input')) {
        e.preventDefault();
        actRef.current.onStepMod(-1);
      } else if ((e.key === 'ArrowDown' || e.key === ']') && actRef.current.onStepMod && !e.target.closest?.('input')) {
        e.preventDefault();
        actRef.current.onStepMod(1);
      } else if ((e.key === ' ' || e.key === 'Spacebar') && actRef.current.onToggle && !actRef.current.busy && !e.target.closest?.('button, input')) {
        e.preventDefault();
        actRef.current.onToggle();
      } else if (e.key.toLowerCase() === 's' && !e.ctrlKey && !e.metaKey && !e.altKey && actRef.current.onSolo && !actRef.current.busy && !e.target.closest?.('button, input')) {
        e.preventDefault();
        actRef.current.onSolo();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [pics.length]); // eslint-disable-line react-hooks/exhaustive-deps
  const cur = pics[Math.min(idx, pics.length - 1)];
  if (!cur) return null;
  return (
    <div className="modal-bg lightbox-bg" onClick={onClose}>
      <div className="modal lightbox" onClick={(e) => e.stopPropagation()} {...dlg}>
        <div className="lightbox-head">
          <b translate="no">{mod.name}</b>
          {pics.length > 1 && <span className="card-meta">圖 {idx + 1} / {pics.length}</span>}
          {modTotal > 1 && onStepMod && (
            <span className="step-btns">
              <button className="btn small ghost" onClick={() => onStepMod(-1)} title="上一個 MOD（↑ 或 [）">↑ 上一個</button>
              <span className="card-meta">{modIndex + 1}/{modTotal}</span>
              <button className="btn small ghost" onClick={() => onStepMod(1)} title="下一個 MOD（↓ 或 ]）">↓ 下一個</button>
            </span>
          )}
          <span className="spacer" />
          {onSolo && (
            <button className="btn small" disabled={busy} title="停用同角色其他 MOD，只啟用這個（快捷鍵 S）" onClick={onSolo}>只啟用這個</button>
          )}
          {onToggle && (
            <button className={`btn small ${mod.enabled ? 'primary' : ''}`} disabled={busy} title="也可按空白鍵切換啟用／停用" onClick={onToggle}>
              {mod.enabled ? '✓ 已啟用' : '啟用 MOD'}
            </button>
          )}
          {onSetCover && idx > 0 && <button className="btn small" disabled={busy} onClick={() => onSetCover(cur)}>設為封面</button>}
          <button className="btn small ghost" onClick={onClose}>關閉</button>
        </div>
        <div className="lightbox-stage">
          {pics.length > 1 && <button className="lightbox-nav" onClick={() => step(-1)} aria-label="上一張預覽圖">‹</button>}
          <img src={img(cur, { v: mod.mtime })} alt={mod.name} />
          {pics.length > 1 && <button className="lightbox-nav" onClick={() => step(1)} aria-label="下一張預覽圖">›</button>}
        </div>
      </div>
    </div>
  );
}

/**
 * 本機 MOD 右側：工具列、EFF 列、多選操作列、MOD 卡片
 * App 用 scanId 當 key：換遊戲就重新掛載。memo（Map）記著每個遊戲的多選與捲到哪裡，切分頁、換遊戲回來照舊
 */
export default function LocalView({
  gameId, scanId, isEff, data, busy, visibleMods, query, setQuery, filter, setFilter, modSort = 'name', setModSort = null,
  rescan, setShowPresets, onShowSettings, showToast, act, setPicker, setKeysFor, setCategory,
  toggle, trash, moveMod, insights, settings = {}, gameName = '', onSaveSettings, onOpenOnline, onShowWelcome, xxmiOk = null, onOpenXxmi = null, findOnline = null, category = '',
  facetActive = false, onClearFacet, fixRequest = null, onFixHandled, memo = null,
}) {
  const searchRef = useRef(null);
  const [kept] = useState(() => memo?.get(scanId));
  const [selected, setSelected] = useState(() => kept?.selected || new Set());
  const [anchor, setAnchor] = useState(kept?.anchor ?? null);
  const [showConflicts, setShowConflicts] = useState(false);
  const [showHealth, setShowHealth] = useState(false);
  const [tagging, setTagging] = useState(null); // [mod]
  const [showRandom, setShowRandom] = useState(false);
  const [focusId, setFocusId] = useState(null); // 鍵盤焦點所在的卡片
  const followFocus = useRef(false); // 用方向鍵移動時才捲過去；滑鼠點的本來就看得到，捲了反而會點不準第二下
  const [lightboxMod, setLightboxMod] = useState(null); // 預覽圖大圖檢視
  const [shotFor, setShotFor] = useState(null); // 換預覽圖的 MOD
  const [modelFor, setModelFor] = useState(null); // 看 3D 模型的 MOD
  const [filling, setFilling] = useState(null); // 要補預覽圖的 MOD
  const [healthKey, setHealthKey] = useState(0);
  const [picks, setPicks] = useState([]); // 要使用者選檔案的更新，一個一個問
  const [linking, setLinking] = useState(null); // 連結線上來源的 MOD
  const [ctxMenu, setCtxMenu] = useState(null); // 卡片右鍵選單：{ mod, x, y }
  useEffect(() => { setPicks([]); setLinking(null); setCtxMenu(null); }, [scanId]);
  useEffect(() => {
    if (!ctxMenu) return undefined;
    const close = () => setCtxMenu(null);
    const onKey = (e) => { if (e.key === 'Escape') close(); };
    window.addEventListener('click', close);
    window.addEventListener('scroll', close, true);
    window.addEventListener('keydown', onKey);
    return () => { window.removeEventListener('click', close); window.removeEventListener('scroll', close, true); window.removeEventListener('keydown', onKey); };
  }, [ctxMenu]);
  const [density, setDensityState] = useState(() => localStorage.getItem(DENSITY_KEY) || 'large');
  const setDensity = (d) => { setDensityState(d); localStorage.setItem(DENSITY_KEY, d); };

  // 啟動前檢查按「先處理」：打開對應的視窗。換遊戲時等 gameId 對上才做
  useEffect(() => {
    if (!fixRequest || fixRequest.gameId !== gameId) return;
    if (!isEff) {
      if (fixRequest.open === 'health') setShowHealth(true);
      else if (fixRequest.open === 'conflicts') setShowConflicts(true);
    }
    onFixHandled?.();
  }, [fixRequest?.n, gameId]); // eslint-disable-line react-hooks/exhaustive-deps

  const clearSearch = () => { setQuery(''); searchRef.current?.focus(); };
  // 輸入法組字中的 Esc 是取消選字，不能把整串清掉
  const onSearchKey = (e) => {
    if (e.key !== 'Escape' || !query || e.nativeEvent.isComposing || e.keyCode === 229) return;
    e.preventDefault();
    setQuery('');
  };
  const narrowed = Boolean(query.trim() || filter !== 'all' || (category && category !== ALL) || facetActive);
  const clearAll = () => { setQuery(''); setFilter('all'); setCategory(ALL); onClearFacet?.(); };
  const thumbWidth = (DENSITIES.find((x) => x[0] === density) || DENSITIES[0])[3];

  const gridRef = useRef(null);
  // 分批畫卡片：清單換了（篩選、切分類）就從頭開始
  const [limit, setLimit] = useState(PAGE);
  // 剛換遊戲時 data 還是上一款的，或是空的：等這一款的到了才算
  const mine = data.scanId ? data.scanId === scanId : data.mods.length > 0;
  // 看的還是同一份清單才捲回去
  const listKey = JSON.stringify([category, query, filter, density, facetActive]);
  const back = useRef(kept?.listKey === listKey ? kept.at : null); // { id, top }：上次最上面那張卡片
  const listOf = `${scanId}|${mine}|${listKey}`;
  const lastList = useRef(listOf);
  useEffect(() => {
    const at = back.current && mine ? visibleMods.findIndex((m) => m.id === followId(back.current.id, visibleMods)) : -1;
    // 同一份清單只是少一張、多一張（停用、刪除、裝好）：已經畫出來的留著，不然會跳回前面
    const same = lastList.current === listOf;
    lastList.current = listOf;
    setLimit((l) => Math.max(same ? l : PAGE, at + PAGE));
  }, [visibleMods.length, listOf]); // eslint-disable-line react-hooks/exhaustive-deps
  useLayoutEffect(() => {
    if (!back.current || !mine || !gridRef.current) return;
    const i = visibleMods.findIndex((m) => m.id === followId(back.current.id, visibleMods));
    if (i >= limit) return; // 那張還沒畫出來，等下一輪
    const { top } = back.current;
    back.current = null;
    const align = () => {
      const card = gridRef.current?.children[i];
      if (card) gridRef.current.scrollTop += card.getBoundingClientRect().top - gridRef.current.getBoundingClientRect().top - top;
    };
    align();
    requestAnimationFrame(() => { align(); requestAnimationFrame(align); }); // 卡片畫出來後高度會變，再對一次
  }, [visibleMods, limit, mine]);
  const latest = useRef(null);
  latest.current = { selected, anchor, listKey, visibleMods, mine };
  useLayoutEffect(() => () => {
    if (!memo) return;
    const { visibleMods: list, mine: ready, ...rest } = latest.current;
    if (!ready) return; // 還沒載入就切走：上次記的留著
    const box = gridRef.current?.getBoundingClientRect();
    const i = box && gridRef.current.scrollTop > 0 ? [...gridRef.current.children].findIndex((el) => el.getBoundingClientRect().bottom > box.top) : -1;
    const at = list[i] ? { id: list[i].id, top: gridRef.current.children[i].getBoundingClientRect().top - box.top } : null;
    memo.set(scanId, { ...rest, at });
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  const sentinel = useRef(null);
  useEffect(() => {
    const el = sentinel.current;
    if (!el || typeof IntersectionObserver === 'undefined') return undefined;
    const io = new IntersectionObserver((ents) => { if (ents.some((x) => x.isIntersecting)) setLimit((l) => l + PAGE); }, { root: el.parentElement, rootMargin: '600px' }); // 以清單自己的捲動區為準：小視窗時清單下緣會在畫面外
    io.observe(el);
    return () => io.disconnect();
  }, [limit, visibleMods.length]);
  const shown = visibleMods.length > limit ? visibleMods.slice(0, limit) : visibleMods;
  const { updates, updateCount, checking, checkUpdates, conflicts, conflictPairs, conflictsPending, libraries = [], updatesCheckedAt } = insights;
  const majorConflicts = conflictPairs.filter((p) => p.major !== false).length;

  // 重新掃描後拿掉已不存在的；剛換遊戲、清單還沒到時先不動
  useEffect(() => {
    if (!mine) return;
    setSelected((s) => pruneSelection(s, data.mods));
    setAnchor((a) => followId(a, data.mods));
    setFocusId((f) => followId(f, data.mods)); // 用空白鍵啟用 / 停用後，鍵盤焦點留在同一張卡片
  }, [data.mods, mine]);

  const selectedMods = useMemo(() => data.mods.filter((m) => selected.has(m.id)), [data.mods, selected]);
  const selecting = selectedMods.length > 0;
  const hiddenCount = useMemo(() => {
    const shownIds = new Set(visibleMods.map((m) => m.id));
    return selectedMods.filter((m) => !shownIds.has(m.id)).length;
  }, [selectedMods, visibleMods]);
  const updatable = selectedMods.filter((m) => updates.get(m.path)?.hasUpdate);

  // Esc 取消選取、Ctrl+A 全選目前清單（輸入框裡不攔）
  useEffect(() => {
    const onKey = (e) => {
      // 對話框收到 Esc 後可能已經從頁面上拿掉了，所以也要看按鍵是從哪裡來的、有沒有處理過
      if (e.defaultPrevented || e.target.closest?.('input, textarea, select, .modal') || document.querySelector('.modal')) return;
      if (e.key === 'Escape' && ctxMenu) return; // 先關右鍵選單，選取留著
      if (e.key === 'Escape' && selected.size) { setSelected(new Set()); e.preventDefault(); }
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'a' && visibleMods.length) {
        setSelected(new Set(visibleMods.map((m) => m.id)));
        e.preventDefault();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [selected, visibleMods, ctxMenu]);

  // 鍵盤操作：方向鍵移動焦點（Shift + 方向鍵一路選取）、空白鍵切換啟用（Shift+空白只啟用這個）、Enter 開資料夾、Delete 刪除、F2 改名
  const [renameReq, setRenameReq] = useState({ id: null, n: 0 });
  const kbRef = useRef(null);
  useEffect(() => {
    const onKey = (e) => {
      if ((e.ctrlKey || e.metaKey) && !e.shiftKey && !e.altKey && e.key.toLowerCase() === 'f' && !document.querySelector('.modal')) {
        e.preventDefault();
        searchRef.current?.focus();
        searchRef.current?.select();
        return;
      }
      if (e.key === 'F5' && !e.ctrlKey && !document.querySelector('.modal')) { e.preventDefault(); if (!kbRef.current.busy) kbRef.current.rescan(); return; }
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      // 對話框、大圖開著時焦點可能掉回頁面上：不能操作到背後的卡片
      if (e.target.closest?.('input, textarea, select, button, .modal, [contenteditable]') || document.querySelector('.modal')) return;
      const { focusId: fid, visibleMods: list, busy: isBusy, toggle: doToggle, solo: doSolo, trash: doTrash, selected: sel, trashSelected: doTrashSelected, enabledInCat: catOn } = kbRef.current;
      const idx = list.findIndex((m) => m.id === fid);
      const NAV = ['ArrowRight', 'ArrowLeft', 'ArrowDown', 'ArrowUp', 'Home', 'End'];
      if (NAV.includes(e.key)) {
        const i = moveFocus(idx, e.key, columnsOf(gridRef.current), list.length);
        if (i < 0) return;
        e.preventDefault();
        if (i >= limit) setLimit((l) => Math.max(l, i + 1));
        const m = list[i];
        followFocus.current = true;
        setFocusId(m.id);
        if (e.shiftKey) {
          const r = nextSelection(kbRef.current.selected, list, m.id, { shift: true, anchor: kbRef.current.anchor ?? fid ?? m.id });
          setSelected(r.selected);
          setAnchor(r.anchor);
        }
        return;
      }
      const m = idx >= 0 ? list[idx] : null;
      if (!m) return;
      if (e.key === ' ' || e.key === 'Spacebar') {
        e.preventDefault();
        if (isBusy) return;
        if (e.shiftKey && m.category !== UNCAT && (catOn.get(m.category) || 0) - (m.enabled ? 1 : 0) > 0) doSolo(m);
        else doToggle(m);
      }
      else if (e.key === 'Enter') { e.preventDefault(); api.openPath(scanId, m.path); }
      else if (e.key === 'Delete') { e.preventDefault(); if (!isBusy) (sel.size > 1 && sel.has(m.id) ? doTrashSelected() : doTrash(m)); }
      else if (e.key === 'F2' && !isEff) { e.preventDefault(); setRenameReq((r) => ({ id: m.id, n: r.n + 1 })); }
      else if (e.key.toLowerCase() === 'v' && (m.preview || m.previews?.length > 0)) { e.preventDefault(); setLightboxMod(m); }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [scanId, isEff, limit]);
  useEffect(() => {
    if (!focusId || !followFocus.current) return;
    followFocus.current = false;
    gridRef.current?.querySelector('.card.kb-focus')?.scrollIntoView?.({ block: 'nearest' });
  }, [focusId]);
  useEffect(() => { setFocusId(null); }, [scanId]);

  const select = (m, { shift }) => {
    const r = nextSelection(selected, visibleMods, m.id, { shift, anchor });
    setSelected(r.selected);
    setAnchor(r.anchor);
  };
  const paths = () => selectedMods.map((m) => m.path);
  const report = (r, verb) => {
    if (r.cancelled) return;
    const did = { 啟用: '已啟用', 停用: '已停用', 刪除: '已刪除' }[verb] || verb;
    if (r.errors.length) showToast(`${did} ${r.done} 個，${r.errors.length} 個失敗：${r.errors[0]}`, 'error');
    else showToast(`${did} ${r.done} 個 MOD${verb === '刪除' ? '（在資源回收筒）' : '（遊戲內按 F10 重新載入）'}`);
  };
  const bulk = (fn, verb, clear = false) => act(async () => {
    const r = await fn();
    report(r, verb);
    if (clear && !r.cancelled) setSelected(new Set());
  });

  // 未分類裡認得出角色的：一次照建議移過去，復原也只要一次
  const suggested = category === UNCAT ? visibleMods.filter((m) => m.category === UNCAT && m.suggestedCharId) : [];
  const charName = (m) => data.allCharacters?.find((c) => c.id === m.suggestedCharId)?.nameTw || m.suggestedCategory;
  const moveSuggested = () => act(async () => {
    const opts = { group: `suggest-${Date.now()}`, label: `依建議移入 ${suggested.length} 個 MOD` };
    let done = 0;
    const errors = [];
    for (const id of new Set(suggested.map((m) => m.suggestedCharId))) {
      const r = await api.moveMany(scanId, suggested.filter((m) => m.suggestedCharId === id).map((m) => m.path), { charId: id }, opts);
      done += r.done;
      errors.push(...r.errors);
    }
    if (errors.length) showToast(`移入 ${done} 個，${errors.length} 個失敗：${errors[0]}`, 'error');
    else showToast(`已依建議移入 ${done} 個 MOD`);
  });
  function trashSelected() { return bulk(() => api.trashMany(scanId, paths()), '刪除', true); }

  const findPrevious = (m) => {
    if (MODEL_GAMES.has(scanId)) api.modHasModel?.(scanId, m.path).then((kind) => { if (kind) setCtxMenu((c) => (c?.mod.path === m.path ? { ...c, model: kind } : c)); }).catch(() => {});
    if (isEff) return;
    api.backupsPrevious?.(gameId, m.path).then((prev) => { if (prev) setCtxMenu((c) => (c?.mod.path === m.path ? { ...c, prev } : c)); }).catch(() => {});
  };
  const goBack = (m, prev) => act(async () => {
    await api.backupsRestore(prev.id);
    showToast(`「${m.name}」已換成備份的版本，原本的換進備份（遊戲內按 F10 重新載入）`);
  });

  // quiet：批次更新時不逐個開網頁、跳提示，結果交給 updateMany 一次處理
  const startUpdate = async (m, { quiet = false, fileId } = {}) => {
    try {
      const r = await (fileId ? api.updatesStart(gameId, m.path, fileId) : api.updatesStart(gameId, m.path));
      if (r?.same) insights.reloadUpdates?.();
      if (quiet) return r;
      if (r?.same) { showToast(`「${m.name}」的檔案沒有變，作者只更新了頁面，不用更新`); return r; }
      if (r?.choose) { setPicks([{ mod: m, ...r }]); return r; }
      if (r?.needsBrowser) {
        showToast('Nexus 免費會員要從網頁按「Mod Manager Download」，已開啟 MOD 頁面', 'error');
        if (r.pageUrl) api.openExternal(r.pageUrl);
      } else if (r?.existing) {
        showToast(r.status === 'ready' ? `「${m.name}」的新版已經下載好了：按「下載」清單的「安裝…」` : `「${m.name}」的新版已經在「下載」清單裡`);
      } else showToast(`開始下載「${m.name}」的新版，下載完會請你確認安裝`);
      return r;
    } catch (e) {
      if (fileId) throw e; // 選檔案的視窗自己顯示
      showToast(`「${m.name}」更新失敗：${errText(e)}`, 'error');
      return null;
    }
  };
  // Nexus 免費會員每個都要開網頁：先問過再一次開，免得突然跳出一堆分頁
  const updateMany = async (list) => {
    if (list.length === 1) { await startUpdate(list[0]); return; }
    const manual = [];
    let started = 0;
    let existing = 0;
    let same = 0;
    const choose = [];
    for (const m of list) {
      const r = await startUpdate(m, { quiet: true });
      if (r?.same) same++;
      else if (r?.choose) choose.push({ mod: m, ...r });
      else if (r?.needsBrowser) manual.push({ m, url: r.pageUrl });
      else if (r?.existing) existing++;
      else if (r) started++;
    }
    if (started || existing) showToast(`${started ? `開始下載 ${started} 個 MOD 的新版，全部好了可以在「下載」清單一次安裝` : '選取的更新'}${existing ? `${started ? '；另外 ' : ''}${existing} 個已經在「下載」清單裡` : ''}`);
    if (same && !started && !existing) showToast(`${same} 個 MOD 的檔案沒有變，不用更新`);
    if (choose.length) setPicks(choose);
    if (!manual.length) return;
    const names = manual.slice(0, 8).map((x) => `・${x.m.name}`).join('\n') + (manual.length > 8 ? `\n…等 ${manual.length} 個` : '');
    if (window.confirm(`Nexus 免費會員要到網頁按「Mod Manager Download」，有 ${manual.length} 個：\n${names}\n\n要一次開啟 ${manual.length} 個網頁嗎？按「取消」的話，可以在各張卡片上按「更新」一個一個開。`)) {
      for (const x of manual) if (x.url) api.openExternal(x.url);
    }
  };

  const solo = (m) => act(async () => {
    const plan = soloPlan(data.mods, m);
    const opts = { group: `solo-${Date.now()}`, label: `只啟用「${m.name}」` };
    const off = plan.disable.length ? await api.setEnabledMany(scanId, plan.disable, false, opts) : null;
    const on = plan.enable.length ? await api.setEnabledMany(scanId, plan.enable, true, opts) : null;
    const errors = [...(off?.errors || []), ...(on?.errors || [])];
    if (errors.length) showToast(`「${m.name}」沒有完全切換成功，${errors.length} 個失敗：${errors[0]}`, 'error');
    else showToast(`「${m.categoryTw}」只啟用「${m.name}」，停用了 ${plan.disable.length} 個（遊戲內按 F10 重新載入）`);
  });

  // 角色 id → 名稱對照（避免每張 MOD 卡片線性搜尋 allCharacters）
  const charById = useMemo(() => new Map((data.allCharacters || []).map((c) => [c.id, c])), [data.allCharacters]);

  // 衝突清單顯示分類的繁中名稱（預先 memo 避免每次 render 產生新陣列破壞 ModCard React.memo）
  const catLabel = useMemo(() => {
    const m = new Map((data.categories || []).map((c) => [c.name, c.displayName || c.name]));
    return (name) => m.get(name) || name;
  }, [data.categories]);
  const conflictsByPath = useMemo(() => {
    const out = new Map();
    for (const [p, list] of conflicts.entries()) out.set(p, list.map((c) => ({ ...c, category: catLabel(c.category) })));
    return out;
  }, [conflicts, catLabel]);
  const conflictsOf = (p) => conflictsByPath.get(p);

  const rename = (m, name) => act(async () => {
    const r = await api.renameMod(scanId, m.path, name);
    // 有些字不能當資料夾名稱會被拿掉：講實際改成什麼
    const now = r.path.split(/[\\/]/).pop().replace(/^DISABLED_/i, '');
    if (r.path === m.path) { showToast(`名稱沒有改變，還是「${now}」`); return; }
    showToast(`已改名為「${now}」${now !== name.trim() ? '（有些字不能用在資料夾名稱，已拿掉）' : ''}${r.presets ? `，${r.presets} 個預設組合已跟著更新` : ''}`);
  });
  const noPreview = useMemo(() => (MODEL_GAMES.has(scanId) ? (data?.mods || []).filter((m) => !m.preview) : []), [scanId, data]);
  const setPreview = (m, src) => act(async () => {
    const f = await api.setModPreview(scanId, m.path, src);
    if (f) showToast(`已更換「${m.name}」的預覽圖（舊的預覽圖在資源回收筒）`);
  });

  // 選取一張卡片（或鍵盤焦點在卡片上）時按 Ctrl+V：剪貼簿裡的圖片當預覽圖（透過 ref 避免每次 render 重掛監聽器）
  const pasteRef = useRef(null);
  pasteRef.current = { selectedMods, focusId, visibleMods, setPreview, showToast };
  useEffect(() => {
    const onPaste = (e) => {
      if (e.target.closest?.('input, textarea') || document.querySelector('.modal')) return;
      const { selectedMods: sm, focusId: fid, visibleMods: vm, setPreview: sp, showToast: toast } = pasteRef.current;
      const target = sm.length === 1 ? sm[0] : (!sm.length && fid ? vm.find((m) => m.id === fid) : null);
      if (!target) return;
      const item = [...(e.clipboardData?.items || [])].find((x) => x.type.startsWith('image/'));
      if (!item) return;
      e.preventDefault();
      const file = item.getAsFile();
      const reader = new FileReader();
      reader.onload = () => sp(target, { dataUrl: String(reader.result) });
      reader.onerror = () => toast(`讀取剪貼簿圖片失敗：${errText(reader.error)}`, 'error');
      reader.readAsDataURL(file);
    };
    window.addEventListener('paste', onPaste);
    return () => window.removeEventListener('paste', onPaste);
  }, []);

  const modByPath = useMemo(() => new Map((data.mods || []).map((m) => [m.path, m])), [data.mods]);

  const enabledInCat = useMemo(() => {
    const c = new Map();
    for (const m of data.mods) if (m.enabled) c.set(m.category, (c.get(m.category) || 0) + 1);
    return c;
  }, [data.mods]);
  kbRef.current = { focusId, visibleMods, selected, anchor, busy, toggle, solo, trash, trashSelected, rescan, enabledInCat };

  const filters = [['all', '全部'], ['on', '已啟用'], ['off', '已停用']];
  if (updateCount || filter === 'update') filters.push(['update', `有更新 ${updateCount}`]);
  if (conflicts.size > 0 || filter === 'conflict') filters.push(['conflict', `衝突 ${conflicts.size}`]);

  // 單一穩定的卡片動作表：避免每張 ModCard 在 render 時產生 17 個新函式而破壞 React.memo
  const cardRef = useRef({});
  cardRef.current = { select, selected, selectedMods, findPrevious, startUpdate, skipUpdate: insights.skipUpdate, solo, toggle, moveMod, setPicker, scanId, setKeysFor, trash, rename, setShotFor, setTagging, setQuery, query, setLightboxMod };
  const cardActions = useMemo(() => ({
    onFocus: (m) => setFocusId(m.id),
    onSelect: (m, o) => { setFocusId(m.id); cardRef.current.select(m, o); },
    onDragStart: (m, e) => {
      const paths = dragPaths(m, cardRef.current.selected, cardRef.current.selectedMods);
      e.dataTransfer.setData(MOD_MIME, JSON.stringify(paths));
      e.dataTransfer.effectAllowed = 'move';
    },
    onContextMenu: (m, e) => {
      if (e.target.closest('input, textarea')) return;
      e.preventDefault();
      setFocusId(m.id);
      const x = Math.max(8, Math.min(e.clientX, (window.innerWidth || 1000) - 196));
      const y = Math.max(8, Math.min(e.clientY, (window.innerHeight || 700) - 300));
      setCtxMenu({ mod: m, x, y });
      // 有備份才多一項「換成備份的版本」
      cardRef.current.findPrevious(m);
    },
    onUpdate: (m) => cardRef.current.startUpdate(m),
    onSkipUpdate: (m) => cardRef.current.skipUpdate?.(m),
    onLink: (m) => setLinking(m),
    onSolo: (m) => cardRef.current.solo(m),
    onToggle: (m) => cardRef.current.toggle(m),
    onMoveSuggested: (m) => cardRef.current.moveMod(m, { charId: m.suggestedCharId }, m.suggestedCategory),
    onPick: (m) => cardRef.current.setPicker({ mode: 'move', mod: m }),
    onOpen: (m) => api.openPath(cardRef.current.scanId, m.path),
    onKeys: (m) => cardRef.current.setKeysFor(m),
    onTrash: (m) => cardRef.current.trash(m),
    onRename: (m, name) => cardRef.current.rename(m, name),
    onSetPreview: (m) => cardRef.current.setShotFor(m),
    onModel: (m) => setModelFor(m),
    onTags: (m) => cardRef.current.setTagging([m]),
    onTagClick: (tag) => cardRef.current.setQuery(toggleTagToken(cardRef.current.query, tag)),
    onLightbox: (m) => cardRef.current.setLightboxMod(m),
  }), []);
  // 啟用 / 停用會改資料夾名稱（id 跟著變）：跟到新的，上下一個和空白鍵才接得下去
  const lightboxId = lightboxMod && followId(lightboxMod.id, data.mods);
  const liveLightboxMod = lightboxMod ? (data.mods.find((x) => x.id === lightboxId) || lightboxMod) : null;

  return (
    <>
      <header className="toolbar">
        <div className="search-wrap">
          <input ref={searchRef} className="search" title="Ctrl+F（支援空白多關鍵字與 -詞 排除，例如：流螢 #拍照 -舊）" placeholder="搜尋角色或 MOD" value={query} onChange={(e) => setQuery(e.target.value)} onKeyDown={onSearchKey} />
          {query && <button type="button" className="search-clear" onClick={clearSearch} title="清除搜尋（Esc）" aria-label="清除搜尋">✕</button>}
        </div>
        <div className="seg">
          {filters.map(([k, label]) => (
            <button key={k} className={`${filter === k ? 'active' : ''} ${k === 'update' ? 'seg-update' : k === 'conflict' ? 'seg-conflict' : ''}`} onClick={() => setFilter(k)}>{label}</button>
          ))}
        </div>
        {setModSort && (
          <select className="mod-sort" aria-label="MOD 排序" title="MOD 卡片排序方式" value={modSort} onChange={(e) => setModSort(e.target.value)}>
            {MOD_SORTS.map(([k, label]) => <option key={k} value={k}>{label}</option>)}
          </select>
        )}
        {!data.missing && data.modsDir && (
          <button className="btn" onClick={checkUpdates} disabled={!!checking}
            title={[t('查 GameBanana / Nexus 上有沒有新版（只限從 ModHub 下載安裝的 MOD）'), updatesCheckedAt && t(`上次檢查：${ago(updatesCheckedAt)}`)].filter(Boolean).join('\n')}>
            {checking ? `檢查中… ${checking.total ? `${checking.done}/${checking.total}` : ''}` : '⇩ 檢查更新'}
          </button>
        )}
        <div className="seg density-seg" role="group" aria-label="顯示方式">
          {DENSITIES.map(([k, label, ico]) => (
            <button key={k} className={density === k ? 'active' : ''} onClick={() => setDensity(k)} title={label} aria-label={label} aria-pressed={density === k}>{ico}</button>
          ))}
        </div>
        {libraries.map((l) => (
          <button key={l.name} className="btn warn-btn" onClick={() => setShowHealth(true)}
            title={`${l.users.length} 個啟用中的 MOD 需要「${l.name}」才能套用貼圖，${l.provider ? `它在「${l.provider.name}」裡，但停用中` : '但沒有安裝'}。按一下看是哪些、怎麼處理`}>
            ⚠ {l.users.length} 個 MOD 缺「{l.name}」
          </button>
        ))}
        {/* 平常只留上面的「衝突 N」：掃描後才算得出來，多一顆按鈕會把工具列擠成兩行，卡片整片往下跳 */}
        {filter === 'conflict' && conflictPairs.length > 0 && (majorConflicts > 0
          ? <button className="btn warn-btn" onClick={() => setShowConflicts(true)} title="啟用中的 MOD 改到同一個模型">⚠ {majorConflicts} 組衝突</button>
          : <button className="btn" onClick={() => setShowConflicts(true)} title="啟用中的 MOD 有一小部分重疊，通常看不出差別">{conflictPairs.length} 組小重疊</button>)}
        {!isEff && !data.missing && data.modsDir && <button className="btn" onClick={() => setShowPresets(true)} disabled={busy} title="儲存或切換一組 MOD 的啟用狀態">🗂 預設組合</button>}
        <MoreMenu label="更多動作" items={[
          { label: busy ? '掃描中…' : '↻ 重新掃描（F5）', disabled: busy, onClick: () => rescan() },
          // 只有小重疊時沒有「衝突」篩選可按
          !majorConflicts && conflictPairs.length > 0 && { label: `${conflictPairs.length} 組小重疊`, title: '啟用中的 MOD 有一小部分重疊，通常看不出差別', onClick: () => setShowConflicts(true) },
          ...(!data.missing && data.modsDir ? [
            { label: '🩺 檢查 MOD', title: '找出缺檔、缺少前置 MOD、不會載入或重複安裝的 MOD，看每個 MOD 占多少空間', onClick: () => setShowHealth(true) },
            !isEff && { label: '🎲 隨機換裝', title: '每個角色隨機挑一個 MOD 啟用', disabled: busy, onClick: () => setShowRandom(true) },
            noPreview.length > 0 && { label: `🖼 補上預覽圖（${noPreview.length}）`, title: '用 MOD 自己的 3D 模型或圖片，替沒有預覽圖的 MOD 補一張', disabled: busy, onClick: () => setFilling(noPreview) },
            { label: '🕰 備份管理', title: '檢視或還原更新 MOD 時自動建立的舊版備份', onClick: () => onShowSettings?.('MOD 備份') },
            { label: '📂 打開 Mods 資料夾', onClick: () => api.openPath(scanId, data.modsDir) },
          ] : []),
        ]} />
      </header>

      {!isEff && (data.allTags || []).length > 0 && (
        <div className="tag-filter" role="group" aria-label="依標籤篩選">
          {data.allTags.slice(0, 20).map(({ tag, count }) => {
            const toks = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
            const on = toks.includes(tagToken(tag).toLowerCase());
            return <button key={tag} className={`tag-chip ${on ? 'active' : 'ghost'}`} aria-pressed={on} onClick={() => setQuery(toggleTagToken(query, tag))}>#{tag} <small>{count}</small></button>;
          })}
        </div>
      )}

      {isEff && <EffBar eff={data.eff} showToast={showToast} onChanged={rescan} onSettings={onShowSettings} />}

      {!selecting && filter === 'update' && visibleMods.length > 1 && (
        <div className="tag-filter">
          <button className="btn small primary" disabled={busy} onClick={() => updateMany(visibleMods)}>
            ⇩ 全部下載更新（{visibleMods.length} 個）
          </button>
        </div>
      )}

      {!isEff && !selecting && category === UNCAT && suggested.length > 1 && (
        <div className="tag-filter">
          <button className="btn small" disabled={busy} onClick={moveSuggested}
            title={suggested.slice(0, 20).map((m) => `${m.name} → ${charName(m)}`).join('\n') + (suggested.length > 20 ? `\n…等 ${suggested.length} 個` : '')}>
            依建議移入角色資料夾（{suggested.length} 個）
          </button>
        </div>
      )}

      {selecting && (
        <BulkBar count={selectedMods.length} hidden={hiddenCount} total={visibleMods.length} busy={busy} isEff={isEff} updatable={updatable.length}
          onAll={() => setSelected(new Set(visibleMods.map((m) => m.id)))}
          onInvert={() => setSelected((prev) => {
            const next = new Set(prev);
            for (const m of visibleMods) {
              if (next.has(m.id)) next.delete(m.id);
              else next.add(m.id);
            }
            return next;
          })}
          onClear={() => setSelected(new Set())}
          onEnable={() => bulk(() => api.setEnabledMany(scanId, paths(), true), '啟用')}
          onDisable={() => bulk(() => api.setEnabledMany(scanId, paths(), false), '停用')}
          onMove={() => {
            const cats = [...new Set(selectedMods.map((m) => m.category))];
            setPicker({ mode: 'move', mods: selectedMods, mod: { name: `選取的 ${selectedMods.length} 個 MOD`, category: cats.length === 1 ? cats[0] : null } });
          }}
          onTrash={trashSelected}
          onUpdate={() => updateMany(updatable)}
          onTags={() => setTagging(selectedMods)} />
      )}

      {data.missing ? (
        isEff
          ? <div className="empty">找不到終末地的遊戲資料夾{data.eff?.gameDir ? <>：<code>{data.eff.gameDir}</code></> : ''}<br />請到「設定」指定 EFF 遊戲資料夾（Endfield.exe 所在的資料夾）。</div>
          : xxmiOk && onOpenXxmi ? (
            <div className="empty guide">
              <b>XXMI 還沒開過{gameName || '這個遊戲'}</b>
              <span>按「開啟 XXMI」，在裡面選這個遊戲啟動一次，它就會建立放 MOD 的資料夾；好了之後回來按「重新掃描」。</span>
              <code>{data.modsDir}</code>
              <div className="row">
                <button className="btn primary" onClick={onOpenXxmi}>開啟 XXMI</button>
                <button className="btn" disabled={busy} onClick={() => rescan()}>重新掃描</button>
                <button className="link" onClick={onShowSettings}>XXMI 裝在別的地方？</button>
              </div>
            </div>
          ) : (
            <div className="empty guide">
              <b>找不到 Mods 資料夾</b>
              <code>{data.modsDir}</code>
              <span>XXMI Launcher 裝在別的地方的話，到「設定」改 XXMI 資料夾；還沒用 XXMI 開過這個遊戲的話，先開一次，它會建立 Mods 資料夾。</span>
              <div className="row">
                <button className="btn primary" onClick={onShowSettings}>開啟設定</button>
                {onShowWelcome && <button className="btn" onClick={onShowWelcome}>自動尋找 XXMI…</button>}
              </div>
            </div>
          )
      ) : data.mods.length === 0 && !busy ? (
        <div className="empty guide">
          <b>這個遊戲還沒有 MOD</b>
          <span>可以這樣開始：</span>
          <ul>
            <li>到「線上下載」搜尋角色，按下載就會自動放進角色資料夾</li>
            <li>把下載好的 zip / 7z / rar 直接拖進這個視窗，或按上方「📦 從壓縮檔安裝」</li>
            <li>已經有 MOD 資料夾的話，放進 <code>{data.modsDir}</code> 就會自動出現</li>
          </ul>
          <div className="row">
            {onOpenOnline && <button className="btn primary" onClick={onOpenOnline}>去線上下載</button>}
            <button className="btn" onClick={() => api.openPath(scanId, data.modsDir)}>📂 開啟 Mods 資料夾</button>
          </div>
        </div>
      ) : visibleMods.length === 0 ? (
        <div className="empty">{busy ? '掃描中…' : filter === 'update' ? '沒有可以更新的 MOD' : filter === 'conflict' ? '沒有偵測到衝突' : '沒有符合條件的 MOD'}
          {!busy && narrowed && filter !== 'update' && filter !== 'conflict' && <><br /><button className="btn" onClick={clearAll}>清除搜尋與篩選</button></>}
          {!busy && findOnline && filter === 'all' && <><br /><button className="btn primary" onClick={findOnline.open}>去線上找「{findOnline.name}」的 MOD</button></>}
        </div>
      ) : (
        <div ref={gridRef} className={`grid density-${density} ${selecting ? 'selecting' : ''}`}>
          {shown.map((m) => (
            <ModCard key={m.id} m={m} busy={busy} uncategorized={m.category === UNCAT}
              suggestedName={m.suggestedCategory && (charById.get(m.suggestedCharId)?.nameTw || m.suggestedCategory)}
              selected={selected.has(m.id)} selecting={selecting}
              focused={focusId === m.id} renameRequest={renameReq.id === m.id ? renameReq.n : 0}
              update={updates.get(m.path)}
              conflicts={conflictsOf(m.path)}
              actions={cardActions} canModel={MODEL_GAMES.has(scanId)}
              canDrag={!isEff}
              canPick={!isEff}
              canTag={!isEff}
              canSkipUpdate={Boolean(insights.skipUpdate)}
              canSolo={m.category !== UNCAT && (enabledInCat.get(m.category) || 0) - (m.enabled ? 1 : 0) > 0}
              canLightbox
              thumbWidth={thumbWidth} />
          ))}
          {shown.length < visibleMods.length && (
            <div ref={sentinel} className="grid-more">還有 {visibleMods.length - shown.length} 個，捲動載入…</div>
          )}
          {data.links?.length > 0 && category === ALL && shown.length === visibleMods.length && (
            <div className="grid-more" title={data.links.join('\n')}>另有 {data.links.length} 個連結資料夾，ModHub 不管理</div>
          )}
        </div>
      )}

      {ctxMenu && (() => {
        const m = ctxMenu.mod;
        const canSolo = m.category !== UNCAT && (enabledInCat.get(m.category) || 0) - (m.enabled ? 1 : 0) > 0;
        const hasKeys = m.keyCount > 0 || m.controlCount > 0;
        const run = (fn) => () => { setCtxMenu(null); fn(); };
        return (
          <div className="ctx-menu" role="menu" aria-label={m.name} style={{ left: ctxMenu.x, top: ctxMenu.y }} onClick={(e) => e.stopPropagation()}>
            <button role="menuitem" disabled={busy} onClick={run(() => toggle(m))}>{m.enabled ? '停用 MOD' : '啟用 MOD'}</button>
            {canSolo && <button role="menuitem" disabled={busy} onClick={run(() => solo(m))}>只啟用這個</button>}
            <div className="ctx-sep" />
            {!isEff && <button role="menuitem" disabled={busy} onClick={run(() => setRenameReq((r) => ({ id: m.id, n: r.n + 1 })))}>重新命名</button>}
            {(m.preview || m.previews?.length > 0) && <button role="menuitem" onClick={run(() => setLightboxMod(m))}>檢視大圖…</button>}
            <button role="menuitem" disabled={busy} onClick={run(() => setShotFor(m))}>換預覽圖…</button>
            {ctxMenu.model && <button role="menuitem" onClick={run(() => setModelFor(m))}>{ctxMenu.model === 'pictures' ? '看 MOD 的圖片…' : '3D 預覽…'}</button>}
            {!isEff && <button role="menuitem" disabled={busy} onClick={run(() => setTagging([m]))}>標籤與備註…</button>}
            {!isEff && <button role="menuitem" disabled={busy} onClick={run(() => setPicker({ mode: 'move', mod: m }))}>移動到分類…</button>}
            {hasKeys && <button role="menuitem" onClick={run(() => setKeysFor(m))}>按鍵說明…</button>}
            {ctxMenu.prev && <button role="menuitem" disabled={busy} title="和最近一份備份互換；現在這份會留在備份裡，可以再換回來" onClick={run(() => goBack(m, ctxMenu.prev))}>換成備份的版本（{ctxMenu.prev.version ? `v${String(ctxMenu.prev.version).replace(/^v/i, '')}` : new Date(ctxMenu.prev.at).toLocaleDateString(locale(), { month: 'numeric', day: 'numeric' })}）</button>}
            <button role="menuitem" onClick={run(() => api.openPath(scanId, m.path))}>開啟資料夾</button>
            <div className="ctx-sep" />
            <button role="menuitem" className="danger" disabled={busy} onClick={run(() => trash(m))}>移到資源回收筒</button>
          </div>
        );
      })()}

      <Suspense fallback={null}>
      {modelFor && (
        <ModelDialog scanId={scanId} mod={modelFor} showToast={showToast} onClose={() => setModelFor(null)}
          onUse={(dataUrl) => { const m = modelFor; setModelFor(null); setPreview(m, { dataUrl }); }} />
      )}
      {filling && <FillPreviews scanId={scanId} mods={filling} onClose={() => setFilling(null)} onDone={() => rescan({ silent: true })} />}
      {shotFor && (
        <ShotPicker scanId={scanId} mod={shotFor} onClose={() => setShotFor(null)}
          onPick={(src) => { const m = shotFor; setShotFor(null); setPreview(m, src); }} />
      )}

      {picks.length > 0 && (
        <UpdateFileDialog key={picks[0].mod.path} pick={picks[0]} rest={picks.length - 1} onClose={() => setPicks((l) => l.slice(1))}
          onPick={async (m, fileId) => { await startUpdate(m, { fileId }); setPicks((l) => l.slice(1)); }} />
      )}
      {linking && (
        <LinkDialog gameId={gameId} mod={linking} showToast={showToast} onClose={() => setLinking(null)}
          onDone={() => { setLinking(null); rescan({ silent: true }); }} />
      )}

      {showRandom && (
        <RandomDialog gameName={gameName} allTags={data.allTags || []} busy={busy} saved={settings.randomOnLaunch?.[scanId]}
          onClose={() => setShowRandom(false)}
          onSaveAuto={(v) => onSaveSettings?.({ randomOnLaunch: { ...(settings.randomOnLaunch || {}), [scanId]: v } })}
          onRun={(tag, extra) => {
            setShowRandom(false);
            act(async () => {
              const r = await api.randomOutfit(scanId, { tag, ...(extra || {}) });
              if (r.errors.length) showToast(`換了 ${r.categories} 個角色，${r.errors.length} 個失敗：${r.errors[0]}`, 'error');
              else showToast(r.categories ? `隨機換裝：${r.categories} 個角色，啟用 ${r.enabled}、停用 ${r.disabled}（遊戲內按 F10 重新載入）${skippedNote(r)}` : `沒有可以換的 MOD${skippedNote(r)}`);
            });
          }} />
      )}

      {tagging && (
        <TagDialog mods={tagging} allTags={data.allTags || []} onClose={() => setTagging(null)}
          onSave={(patch) => {
            const list = tagging;
            setTagging(null);
            act(() => api.updateTags(scanId, list.map((m) => m.path), patch), list.length === 1 ? `已更新「${list[0].name}」的標籤與備註` : `已更新 ${list.length} 個 MOD 的標籤`);
          }} />
      )}

      {showHealth && (
        <HealthDialog scanId={scanId} busy={busy} refreshKey={healthKey}
          onClose={() => setShowHealth(false)}
          onShow={(m) => { setShowHealth(false); setCategory(m.category); setQuery(nameQuery(m.name)); setFilter('all'); }}
          onOpen={(m) => api.openPath(scanId, m.path)}
          onDisable={async (m) => { await act(() => api.setEnabled(scanId, m.path, false), `已停用：${m.name}（遊戲內按 F10 重新載入）`); setHealthKey((k) => k + 1); }}
          onEnable={async (m) => { await act(() => api.setEnabled(scanId, m.path, true), `已啟用：${m.name}（遊戲內按 F10 重新載入）`); setHealthKey((k) => k + 1); }}
          onTrash={async (m) => { await trash(m); setHealthKey((k) => k + 1); }}
          onChanged={() => setHealthKey((k) => k + 1)}
          canArchive={!isEff} showToast={showToast} onArchived={() => { rescan({ silent: true }); setHealthKey((k) => k + 1); }} />
      )}
      </Suspense>

      {showConflicts && (
        <ConflictsDialog pending={conflictsPending} pairs={conflictPairs} busy={busy} modByPath={modByPath} catLabel={catLabel}
          onClose={() => setShowConflicts(false)}
          onShow={(m) => { setShowConflicts(false); setCategory(m.category); setQuery(nameQuery(m.name)); setFilter('all'); }} // 「衝突」篩選只有大部分重疊的，小重疊會是空清單
          onDisable={(m) => act(() => api.setEnabled(scanId, m.path, false), `已停用：${m.name}（遊戲內按 F10 重新載入）`)} />
      )}

      {liveLightboxMod && (() => {
        const previewMods = visibleMods.filter((m) => m.preview || m.previews?.length);
        const modIdx = previewMods.findIndex((m) => m.path === liveLightboxMod.path);
        const stepMod = previewMods.length > 1 && modIdx >= 0
          ? (d) => setLightboxMod(previewMods[(modIdx + d + previewMods.length) % previewMods.length])
          : null;
        return (
          <Lightbox mod={liveLightboxMod} modIndex={modIdx} modTotal={previewMods.length} onStepMod={stepMod} busy={busy}
            onToggle={() => toggle(liveLightboxMod)}
            onSolo={!isEff && liveLightboxMod.category !== UNCAT && (enabledInCat.get(liveLightboxMod.category) || 0) > (liveLightboxMod.enabled ? 1 : 0) ? () => solo(liveLightboxMod) : null}
            onSetCover={(path) => { const m = liveLightboxMod; setLightboxMod(null); setPreview(m, { path }); }}
            onClose={() => setLightboxMod(null)} />
        );
      })()}
    </>
  );
}

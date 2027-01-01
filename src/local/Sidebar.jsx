import { locale, searchable } from '../i18n/index.js';
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { hasMods as dragsMods, readPaths } from '../lib/dragMods.js';
import { api } from '../common.jsx';
import { Avatar, metaLine } from '../common.jsx';
import { ALL, SORTS, EMPTY_FACET } from '../lib/localMods.js';

/** 用 div 做的按鈕：Tab 停得到、Enter / 空白鍵可以按（停在裡面的 ✎ 時不管；不往上傳，免得又切換了卡片） */
const keyClick = (fn) => ({
  tabIndex: 0,
  onKeyDown: (e) => {
    if (e.target !== e.currentTarget || (e.key !== 'Enter' && e.key !== ' ')) return;
    e.preventDefault();
    e.stopPropagation();
    fn();
  },
});

const SOURCE_LABEL = { 'nanoka.cc': 'nanoka', 'wiki.skland.com': '森空島 wiki' };

/** 拖 MOD 卡片（移動）或壓縮檔（安裝到這裡）進來：target 是 moveMany 的目標（{ categoryName } 或 { charId }） */
function useDropTarget(onDropMods, target, label, onDropFiles, fileTarget = target) {
  const [over, setOver] = useState(false);
  useEffect(() => {
    if (!over) return undefined;
    const clear = () => setOver(false);
    window.addEventListener('dragend', clear);
    window.addEventListener('drop', clear);
    return () => { window.removeEventListener('dragend', clear); window.removeEventListener('drop', clear); };
  }, [over]);
  if ((!onDropMods || !target) && (!onDropFiles || !fileTarget)) return [false, {}];
  const hasMods = (e) => Boolean(onDropMods && target) && dragsMods(e);
  const hasFiles = (e) => Boolean(onDropFiles && fileTarget) && [...(e.dataTransfer?.types || [])].includes('Files');
  return [over, {
    onDragOver: (e) => { if (!hasMods(e) && !hasFiles(e)) return; e.preventDefault(); e.dataTransfer.dropEffect = hasMods(e) ? 'move' : 'copy'; if (!over) setOver(true); },
    onDragLeave: (e) => { if (!e.currentTarget.contains(e.relatedTarget)) setOver(false); },
    onDrop: (e) => {
      if (!hasMods(e) && !hasFiles(e)) return;
      e.preventDefault();
      e.stopPropagation();
      setOver(false);
      if (!hasMods(e)) { onDropFiles(fileTarget, [...e.dataTransfer.files].map((f) => api.pathForFile(f)).filter(Boolean)); return; }
      const paths = readPaths(e);
      if (paths.length) onDropMods(target, label, paths);
    },
  }];
}

function CatRow({ c, active, showEdit, onSelect, onEdit, conflictCount, onDropMods, onDropFiles }) {
  const [over, drop] = useDropTarget(onDropMods, c.virtual ? null : { categoryName: c.name }, c.displayName, onDropFiles, c.virtual ? { none: true } : { categoryName: c.name, charId: c.character?.id });
  return (
    <div className={`cat ${active ? 'active' : ''} ${over ? 'drop-over' : ''}`} onClick={() => onSelect(c.name)} role="button" aria-pressed={active} {...keyClick(() => onSelect(c.name))} {...drop}>
      <Avatar src={c.cover} name={c.displayName} />
      <div className="cat-text">
        <b title={c.name !== c.displayName ? `資料夾：${c.name}` : c.name}>
          {c.displayName}
          {c.character?.meta?.preview && <span className="badge preview">前瞻</span>}
          {c.manual && <span className="badge manual" title="手動對應">手動</span>}
          {c.disabled && <span className="badge manual" title="這個分類的資料夾名稱以 DISABLED 開頭，遊戲不會載入裡面的 MOD。要使用的話，在檔案總管把開頭的 DISABLED_ 刪掉">分類停用中</span>}
        </b>
        <small title={c.character ? metaLine(c.character.meta) || c.character.en : undefined}>{c.enabled}/{c.total}{c.character ? ` · ${metaLine(c.character.meta) || c.character.en}` : ''}</small>
      </div>
      {conflictCount > 0
        ? <span className="warn" title={`這個分類有 ${conflictCount} 個啟用中的 MOD 和其他 MOD 改到同一個模型（ini 的 hash 相同）`}>!</span>
        : c.enabled > 1 && c.character && <span className="warn soft" title="同一角色啟用了多個 MOD，可能互相衝突">!</span>}
      {showEdit && (
        <button className="edit" title="手動對應角色" onClick={(e) => { e.stopPropagation(); onEdit(c); }}>✎</button>
      )}
    </div>
  );
}

/** 本機 MOD 左側：遊戲名稱、圖鑑同步、篩選、分類清單、尚未建立資料夾的角色 */
const Sidebar = React.memo(function Sidebar({
  game, gameId, isEff, setLoader, data, totalOn, visibleCount, syncing, busy, coversToFill,
  syncChars, fillCovers, sort, setSort, facet, setFacet, facetOptions, facetActive,
  category, setCategory, charCats, otherCats, missingChars, showMissing, setShowMissing, createCat, onEditCategory,
  conflictsByCat, onDropMods, onDropFiles, onPickMissing,
}) {
  const [catQ, setCatQ] = useState('');
  const listRef = useRef(null);
  const roleLabel = data.charDb?.roleLabel || '類型';
  const needle = catQ.trim().toLowerCase();
  const matchCat = (c) => searchable(c.displayName, c.name, c.character?.en).includes(needle); // 照畫面上翻譯過的名字打也要找得到
  const visCharCats = useMemo(() => (needle ? charCats.filter(matchCat) : charCats), [charCats, needle]); // eslint-disable-line react-hooks/exhaustive-deps
  const visOtherCats = useMemo(() => (needle ? otherCats.filter(matchCat) : otherCats), [otherCats, needle]); // eslint-disable-line react-hooks/exhaustive-deps
  const visMissing = useMemo(() => (needle ? missingChars.filter((c) => searchable(c.nameTw, c.name, c.en).includes(needle)) : missingChars), [missingChars, needle]);
  // 切換或從衝突／檢查／線上跳轉分類時，自動將選中項目捲入可視區
  useEffect(() => {
    listRef.current?.querySelector('.cat.active')?.scrollIntoView?.({ block: 'nearest' });
  }, [category]);
  const row = (c) => (
    <CatRow key={c.name} c={c} active={category === c.name} onSelect={setCategory}
      showEdit={!c.virtual && !c.grouped && Boolean(data.charDb)} onEdit={onEditCategory}
      conflictCount={conflictsByCat?.get(c.name) || 0} onDropMods={onDropMods} onDropFiles={onDropFiles} />
  );
  const showMissingList = showMissing || Boolean(needle);
  return (
    <aside className="cats">
      <div className="cats-head">
        <h2>{game?.name}</h2>
        {gameId === 'EFMI' && (
          <div className="seg loader-seg" title="終末地有兩種 MOD 載入方式，各自管理">
            <button className={!isEff ? 'active' : ''} onClick={() => setLoader('xxmi')}>XXMI</button>
            <button className={isEff ? 'active' : ''} onClick={() => setLoader('eff')}>EFF</button>
          </div>
        )}
        <p>{data.mods.length} 個 MOD · {totalOn} 個啟用</p>
        {charCats.length + otherCats.length + missingChars.length > 8 && (
          <div className="search-wrap" style={{ marginTop: 6 }}>
            <input
              className="search"
              placeholder="搜尋角色或分類…"
              aria-label="搜尋側欄角色或分類"
              value={catQ}
              onChange={(e) => setCatQ(e.target.value)}
              onKeyDown={(e) => { if (e.key === 'Escape' && catQ) { e.stopPropagation(); setCatQ(''); } }}
            />
            {catQ && <button type="button" className="search-clear" onClick={() => setCatQ('')} title="清除搜尋" aria-label="清除搜尋">✕</button>}
          </div>
        )}
        {data.charDbSupported && (
          <div className="chardb">
            <span title={data.charDb ? `同步於 ${new Date(data.charDb.syncedAt).toLocaleString(locale())}` : ''}>
              {syncing
                ? `同步圖鑑中… ${syncing.total ? `${syncing.done}/${syncing.total}` : ''}`
                : data.charDb
                  ? `${SOURCE_LABEL[data.charDb.source] || data.charDb.source} 圖鑑 ${data.charDb.version} · ${data.charDb.count} 位`
                  : '尚未同步角色圖鑑'}
            </span>
            <div className="chardb-actions">
              <button className="link" onClick={() => syncChars(false)} disabled={!!syncing}>↻ 同步</button>
              {coversToFill > 0 && (
                <button className="link" onClick={fillCovers} disabled={busy} title="把圖鑑頭像存成角色資料夾的 _cover（QAQ 也看得到）">補 {coversToFill} 個封面</button>
              )}
            </div>
          </div>
        )}
        {data.charDb && (
          <div className="facets">
            <select value={sort} onChange={(e) => setSort(e.target.value)} title="排序">
              {SORTS.map(([k, l]) => <option key={k} value={k}>{l}</option>)}
            </select>
            <select value={facet.rarity} onChange={(e) => setFacet((f) => ({ ...f, rarity: e.target.value }))}>
              <option value="">全部星級</option>
              {facetOptions.rarity.map((r) => <option key={r} value={String(r)}>{r}★</option>)}
            </select>
            <select value={facet.element} onChange={(e) => setFacet((f) => ({ ...f, element: e.target.value }))}>
              <option value="">全部屬性</option>
              {facetOptions.element.map((x) => <option key={x} value={x}>{x}</option>)}
            </select>
            <select value={facet.role} onChange={(e) => setFacet((f) => ({ ...f, role: e.target.value }))}>
              <option value="">全部{roleLabel}</option>
              {facetOptions.role.map((x) => <option key={x} value={x}>{x}</option>)}
            </select>
            <label className="check"><input type="checkbox" checked={facet.hasMods} onChange={(e) => setFacet((f) => ({ ...f, hasMods: e.target.checked }))} />只看有 MOD</label>
            {(facetActive || facet.hasMods) && <button className="link" onClick={() => setFacet(EMPTY_FACET)}>清除</button>}
          </div>
        )}
      </div>
      <div className="cat-list" ref={listRef}>
        {!needle && (
          <div className={`cat ${category === ALL ? 'active' : ''}`} onClick={() => setCategory(ALL)} role="button" aria-pressed={category === ALL} {...keyClick(() => setCategory(ALL))}>
            <div className="cat-cover all">全</div>
            <div className="cat-text"><b>全部</b><small>{visibleCount}</small></div>
          </div>
        )}
        {visCharCats.map(row)}
        {visOtherCats.length > 0 && visCharCats.length > 0 && <div className="section-label">其他分類</div>}
        {visOtherCats.map(row)}
        {visMissing.length > 0 && (
          <button className="missing-toggle" onClick={() => setShowMissing((v) => !v)}>
            {showMissingList ? '▾' : '▸'} 尚未建立資料夾的角色（{visMissing.length}）
          </button>
        )}
        {showMissingList && visMissing.map((c) => <MissingRow key={c.id} c={c} busy={busy} createCat={createCat} onDropMods={onDropMods} onDropFiles={onDropFiles} onPick={onPickMissing} />)}
        {needle && !visCharCats.length && !visOtherCats.length && !visMissing.length && (
          <div className="empty small">找不到「{catQ.trim()}」</div>
        )}
      </div>
    </aside>
  );
});

export default Sidebar;

/** 尚未建立資料夾的角色：按 ＋ 建立；也可以把 MOD 拖進來（建立資料夾並移入） */
function MissingRow({ c, busy, createCat, onDropMods, onDropFiles, onPick }) {
  const [over, drop] = useDropTarget(onDropMods, { charId: c.id }, c.nameTw, onDropFiles);
  return (
    <div className={`cat ghost ${over ? 'drop-over' : ''}`} {...drop} {...(onPick ? { role: 'button', title: `在線上找「${c.nameTw}」的 MOD`, onClick: () => onPick(c), ...keyClick(() => onPick(c)) } : {})}>
      <Avatar src={c.avatar} name={c.nameTw} />
      <div className="cat-text">
        <b>{c.nameTw}{c.meta?.preview && <span className="badge preview">前瞻</span>}</b>
        <small title={metaLine(c.meta) || c.en}>{metaLine(c.meta) || c.en}</small>
      </div>
      <button className="add" onClick={(e) => { e.stopPropagation(); createCat(c); }} disabled={busy} title={`在 Mods 建立「${c.name}」資料夾並放入頭像`}>＋</button>
    </div>
  );
}

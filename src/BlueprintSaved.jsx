import React, { useEffect, useMemo, useRef, useState } from 'react';
import { errText } from './lib/errText.js';
import { addToList, loadList, parseItems, saveList, subscribeImportList } from './lib/importList.js';
import { addSaved, guessRegion, loadSaved, subscribeSaved, updateSaved } from './lib/blueprintSaved.js';
import { removeWithUndo } from './lib/savedUndo.js';
import QrDialog from './QrDialog.jsx';
import { useFindKey } from './lib/useFindKey.js';

/** 跨來源個人藍圖收藏：整合藍圖庫、更多網站、跨服轉換、匯入清單與手動貼上的藍圖 */
export default function BlueprintSaved({ showToast, modeSwitch, onConvert }) {
  const [items, setItems] = useState(loadSaved);
  const [inImport, setInImport] = useState(() => new Set(loadList().map((x) => x.code)));
  const [q, setQ] = useState('');
  const [tagFilter, setTagFilter] = useState('');
  const [regionFilter, setRegionFilter] = useState('all'); // 'all' | 'cn' | 'global'
  const [quickInput, setQuickInput] = useState('');
  const [quickTag, setQuickTag] = useState('');
  const [editing, setEditing] = useState(null); // { code, label, tag, note }
  const [copied, setCopied] = useState('');
  const [qr, setQr] = useState(null); // 顯示 QR Code 的藍圖
  const copyTimer = useRef(null);
  const searchRef = useRef(null);

  useFindKey(searchRef);
  useEffect(() => () => clearTimeout(copyTimer.current), []);
  useEffect(() => subscribeSaved(setItems), []);
  useEffect(() => subscribeImportList((list) => setInImport(new Set(list.map((x) => x.code)))), []);

  const allTags = useMemo(() => {
    const counts = new Map();
    for (const x of items) if (x.tag) counts.set(x.tag, (counts.get(x.tag) || 0) + 1);
    return [...counts.entries()].sort((a, b) => b[1] - a[1]);
  }, [items]);

  // 篩選中的標籤已經沒有人用了：標籤鈕跟著消失，不能還照著篩
  useEffect(() => { if (tagFilter && !allTags.some(([t]) => t === tagFilter)) setTagFilter(''); }, [allTags, tagFilter]);

  const visible = useMemo(() => {
    const needle = q.trim().toLowerCase();
    return items.filter((x) => {
      if (regionFilter !== 'all' && x.region !== regionFilter) return false;
      if (tagFilter && x.tag !== tagFilter) return false;
      if (needle && ![x.label, x.tag, x.note, x.code].some((s) => s && s.toLowerCase().includes(needle))) return false;
      return true;
    });
  }, [items, q, tagFilter, regionFilter]);

  const addQuick = () => {
    const parsed = parseItems(quickInput);
    if (!parsed.length) { showToast('沒有找到藍圖碼（EF01 或 EFO01 開頭）', 'error'); return; }
    let added = 0;
    let full = false;
    for (const p of parsed) {
      const r = addSaved({ code: p.code, label: p.label, tag: quickTag.trim(), region: guessRegion(p.code) });
      if (r.added) added++;
      if (r.full) { full = true; break; }
    }
    if (full) showToast('個人收藏已滿（最多 200 個），部分未加入', 'error');
    else showToast(added ? `已收藏 ${added} 組藍圖碼` : '這些藍圖碼已在收藏中');
    setQuickInput('');
  };

  const copyOne = async (code, label) => {
    try {
      await navigator.clipboard.writeText(code);
      setCopied(code);
      showToast(`已複製${label ? `「${label}」的` : ''}藍圖碼`);
      clearTimeout(copyTimer.current);
      copyTimer.current = setTimeout(() => setCopied((c) => (c === code ? '' : c)), 1500);
    } catch (e) { showToast(`複製失敗：${errText(e)}`, 'error'); }
  };

  const copyAll = async () => {
    if (!visible.length) return;
    try {
      await navigator.clipboard.writeText(visible.map((x) => `${x.label ? `[${x.label}] ` : ''}${x.code}`).join('\n'));
      showToast(`已複製 ${visible.length} 組藍圖碼`);
    } catch (e) { showToast(`複製失敗：${errText(e)}`, 'error'); }
  };

  const saveEdit = () => {
    if (!editing) return;
    updateSaved(editing.code, { label: editing.label, tag: editing.tag, note: editing.note });
    setEditing(null);
    showToast('已更新收藏資訊');
  };

  const addable = visible.filter((x) => !inImport.has(x.code));

  return (
    <div className="blueprint">
      <header className="toolbar">{modeSwitch}</header>
      <div className="blueprint-body">
        <h2 className="bp-title">我的藍圖收藏{items.length ? `（${items.length}）` : ''}</h2>
        <p className="card-meta">集中管理你從藍圖庫、更多網站、跨服轉換或攻略文字收藏的藍圖碼，可加上標籤與備註，匯出資料時也會一併備份。</p>

        <div className="row bp-saved-add">
          <input
            className="bpc-code"
            value={quickInput}
            onChange={(e) => setQuickInput(e.target.value)}
            onKeyDown={(e) => { if (e.key === 'Enter' && quickInput.trim()) { e.preventDefault(); addQuick(); } }}
            placeholder="快速新增：貼上藍圖碼或攻略文字（Enter 收藏）"
            aria-label="新增收藏藍圖碼"
            spellCheck={false}
          />
          <input
            className="bp-tag-input"
            value={quickTag}
            onChange={(e) => setQuickTag(e.target.value)}
            placeholder="分類標籤（選填，如：主基地）"
            aria-label="分類標籤"
          />
          <button className="btn primary" onClick={addQuick} disabled={!quickInput.trim()}>＋ 收藏</button>
        </div>

        {items.length > 0 && (
          <>
            <div className="row bp-bar">
              <div className="search-wrap">
                <input ref={searchRef} className="search" title="Ctrl+F" placeholder="搜尋名稱、標籤、備註或藍圖碼" value={q} onChange={(e) => setQ(e.target.value)} aria-label="搜尋收藏藍圖" />
                {q && <button type="button" className="search-clear" onClick={() => setQ('')} title="清除搜尋" aria-label="清除搜尋">✕</button>}
              </div>
              <div className="seg small">
                <button className={regionFilter === 'all' ? 'active' : ''} onClick={() => setRegionFilter('all')}>全服</button>
                <button className={regionFilter === 'cn' ? 'active' : ''} onClick={() => setRegionFilter('cn')}>國服</button>
                <button className={regionFilter === 'global' ? 'active' : ''} onClick={() => setRegionFilter('global')}>國際服</button>
              </div>
              {visible.length > 1 && (
                <button className="btn small ghost" onClick={copyAll}>📋 複製全部碼（{visible.length}）</button>
              )}
              {addable.length > 1 && (
                <button className="btn small" onClick={() => addToList(showToast, addable.map((x) => ({ code: x.code, label: x.label })))}>
                  全部加入匯入（{addable.length}）
                </button>
              )}
            </div>

            {allTags.length > 0 && (
              <div className="bp-cat-chips" role="group" aria-label="依標籤篩選">
                <button type="button" className={`tag-chip ${!tagFilter ? 'active' : 'ghost'}`} onClick={() => setTagFilter('')}>全部標籤</button>
                {allTags.map(([tag, count]) => (
                  <button key={tag} type="button" className={`tag-chip ${tagFilter === tag ? 'active' : 'ghost'}`} onClick={() => setTagFilter(tagFilter === tag ? '' : tag)}>
                    <span translate="no">{tag}</span> <small>{count}</small>
                  </button>
                ))}
              </div>
            )}
          </>
        )}

        {items.length === 0 ? (
          <div className="card-meta">還沒有收藏任何藍圖。可以在上方直接貼上藍圖碼，或在其他分頁點 ☆ 加入這裡。</div>
        ) : !visible.length ? (
          <div className="card-meta">沒有符合篩選條件的收藏藍圖</div>
        ) : (
          <div className="bp-list">
            {visible.map((x) => {
              const isEd = editing?.code === x.code;
              const added = inImport.has(x.code);
              return (
                <div key={x.code} className="bp-item bp-saved-item">
                  {isEd ? (
                    <div
                      className="bp-saved-edit"
                      onKeyDown={(e) => {
                        if (e.target.tagName !== 'INPUT' || e.nativeEvent.isComposing) return;
                        if (e.key === 'Enter') { e.preventDefault(); saveEdit(); }
                        else if (e.key === 'Escape') setEditing(null);
                      }}
                    >
                      <input
                        className="bp-inline-edit"
                        value={editing.label}
                        onChange={(e) => setEditing({ ...editing, label: e.target.value })}
                        placeholder="藍圖名稱"
                        aria-label="藍圖名稱"
                        autoFocus
                      />
                      <input
                        className="bp-inline-edit"
                        value={editing.tag}
                        onChange={(e) => setEditing({ ...editing, tag: e.target.value })}
                        placeholder="分類標籤（選填）"
                        aria-label="分類標籤"
                      />
                      <input
                        className="bp-inline-edit"
                        value={editing.note}
                        onChange={(e) => setEditing({ ...editing, note: e.target.value })}
                        placeholder="備註（選填）"
                        aria-label="備註"
                      />
                      <div className="row" style={{ gap: 6 }}>
                        <button className="btn small primary" onClick={saveEdit}>儲存</button>
                        <button className="btn small ghost" onClick={() => setEditing(null)}>取消</button>
                      </div>
                    </div>
                  ) : (
                    <>
                      <div className="bp-label">
                        <div className="bp-saved-head">
                          {x.region && <span className="bp-site-badge">{x.region === 'cn' ? '國服' : '國際服'}</span>}
                          {x.label ? <span translate="no">{x.label}</span> : <span>（未命名藍圖）</span>}
                          {x.tag && <span className="bp-site-badge muted" translate="no">{x.tag}</span>}
                        </div>
                        {x.note && <small className="card-meta" translate="no">{x.note}</small>}
                      </div>
                      <code className="bp-code">{x.code}</code>
                      <span className="bp-acts">
                        <button className="btn small ghost" onClick={() => setEditing({ code: x.code, label: x.label, tag: x.tag, note: x.note })} title="編輯名稱、標籤與備註">編輯</button>
                        <button className="btn small" onClick={() => onConvert(x.code, x.region === 'cn' ? 'cn' : x.server || 'asia')} title="轉成其他伺服器的藍圖碼">轉換</button>
                        <button className={`btn small ${copied === x.code ? 'primary' : ''}`} onClick={() => copyOne(x.code, x.label)}>{copied === x.code ? '已複製' : '複製'}</button>
                        <button className="btn small" onClick={() => setQr(x)} title="顯示 QR Code，用手機掃描">QR</button>
                        <button
                          className={`btn small ${added ? 'ghost' : ''}`}
                          onClick={() => {
                            if (added) {
                              saveList(loadList().filter((it) => it.code !== x.code));
                              showToast('已從匯入清單移除');
                            } else {
                              addToList(showToast, [x.code], x.label);
                            }
                          }}
                        >
                          {added ? '✓ 已加入' : '＋匯入'}
                        </button>
                        <button className="link danger" onClick={() => removeWithUndo(x.code, showToast)} title="從個人收藏移除" aria-label={`移除 ${x.label || x.code}`}>✕</button>
                      </span>
                    </>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </div>
      {qr && <QrDialog text={qr.code} title={qr.label} note="掃描後會得到藍圖碼，複製到手機版遊戲貼上" onClose={() => setQr(null)} />}
    </div>
  );
}

import React, { useMemo, useState } from 'react';
import { useDialog } from '../lib/useDialog.js';

// 和 electron/mod-tags.cjs 的上限一樣：超過的會被截掉，要在存之前講
const MAX_TAGS = 12;
const MAX_TAG_LEN = 20;

/**
 * 標籤與備註
 * - 一個 MOD：直接編輯標籤與備註
 * - 多個 MOD：加上標籤到全部、從全部移除某個標籤（備註不動）
 */
export default function TagDialog({ mods, allTags = [], onSave, onClose }) {
  const single = mods.length === 1;
  const union = useMemo(() => {
    const m = new Map();
    for (const x of mods) for (const t of x.tags || []) m.set(t, (m.get(t) || 0) + 1);
    return [...m.entries()];
  }, [mods]);
  const first = { tags: single ? mods[0].tags || [] : [], note: single ? mods[0].note || '' : '' };
  const [tags, setTags] = useState(first.tags); // 單一：完整清單；多個：要加的
  const [removed, setRemoved] = useState([]); // 多個：要移除的
  const [note, setNote] = useState(first.note);
  const [input, setInput] = useState('');
  const [hi, setHi] = useState(-1); // 鍵盤選中的建議標籤索引
  const [warn, setWarn] = useState('');
  const isDirty = Boolean(input.trim() || removed.length || note !== first.note || tags.join('\n') !== first.tags.join('\n'));
  const dlg = useDialog({ onClose, label: '編輯標籤', dirty: () => isDirty });


  const splitRaw = (raw) => String(raw || '').split(/[,，、]+/).map((s) => s.replace(/^#+/, '').trim()).filter(Boolean);
  /** 存下去會被截掉的話，說明原因 */
  const overLimit = (next, gone = removed) => {
    const long = next.find((x) => x.length > MAX_TAG_LEN);
    if (long) return `標籤最多 ${MAX_TAG_LEN} 個字，「${long}」太長了`;
    if (next.length > MAX_TAGS) return `一個 MOD 最多 ${MAX_TAGS} 個標籤`;
    if (single) return '';
    const low = (x) => x.toLowerCase();
    const full = mods.filter((m) => new Set([...(m.tags || []).filter((x) => !gone.some((g) => low(g) === low(x))), ...next].map(low)).size > MAX_TAGS).length;
    return full ? `有 ${full} 個 MOD 加上後會超過 ${MAX_TAGS} 個標籤，先移除一些再加` : '';
  };
  const add = (raw) => {
    const parts = splitRaw(raw);
    if (!parts.length) { setInput(''); return; }
    const next = [...tags];
    for (const t of parts) {
      if (!next.some((x) => x.toLowerCase() === t.toLowerCase())) next.push(t);
    }
    const addedLow = new Set(parts.map((t) => t.toLowerCase()));
    const stillRemoved = removed.filter((x) => !addedLow.has(x.toLowerCase()));
    const problem = overLimit(next, stillRemoved);
    setWarn(problem);
    if (problem) return; // 打的字留著讓人改
    setTags(next);
    setRemoved(stillRemoved);
    setInput('');
    setHi(-1);
  };
  const suggestions = allTags.map((x) => x.tag).filter((t) => !tags.some((x) => x.toLowerCase() === t.toLowerCase()) && (!input || t.toLowerCase().includes(input.toLowerCase()))).slice(0, 12);
  const save = () => {
    const pending = [...tags];
    for (const t of splitRaw(input)) {
      if (!pending.some((x) => x.toLowerCase() === t.toLowerCase())) pending.push(t);
    }
    const problem = overLimit(pending);
    setWarn(problem);
    if (problem) return;
    onSave(single ? { tags: pending, note } : { add: pending, remove: removed });
  };
  const onModalKey = (e) => {
    if ((e.ctrlKey || e.metaKey) && e.key === 'Enter' && isDirty) { e.preventDefault(); save(); }
  };

  return (
    <div className="modal-bg" onClick={onClose}>
      <div className="modal tag-dialog" onClick={(e) => e.stopPropagation()} onKeyDown={onModalKey} {...dlg}>
        <h3>{single ? `標籤與備註：${mods[0].name}` : `替 ${mods.length} 個 MOD 加標籤`}</h3>
        <div className="tag-edit">
          {tags.map((t) => (
            <span key={t} className="tag-chip">#{t}<button className="link" aria-label={`移除 ${t}`} onClick={() => setTags(tags.filter((x) => x !== t))}>×</button></span>
          ))}
          <input autoFocus value={input} placeholder="輸入標籤後按 Enter（Tab 補全常用標籤）" aria-label="新增標籤" maxLength={60}
            onChange={(e) => { setInput(e.target.value); setHi(-1); setWarn(''); }}
            onKeyDown={(e) => {
              if (e.nativeEvent.isComposing || e.keyCode === 229) return;
              if (e.key === 'ArrowDown' && suggestions.length) { e.preventDefault(); setHi((n) => (n + 1) % suggestions.length); return; }
              if (e.key === 'ArrowUp' && suggestions.length) { e.preventDefault(); setHi((n) => (n <= 0 ? suggestions.length - 1 : n - 1)); return; }
              if (e.key === 'Tab' && input.trim() && suggestions.length) { e.preventDefault(); add(suggestions[hi >= 0 ? hi : 0]); return; }
              if ((e.key === 'Enter' && !e.ctrlKey && !e.metaKey) || e.key === ',' || e.key === '，' || e.key === '、') {
                e.preventDefault();
                add(e.key === 'Enter' && hi >= 0 && suggestions[hi] ? suggestions[hi] : input);
              }
              if (e.key === 'Backspace' && !input && tags.length) setTags(tags.slice(0, -1));
            }} />
        </div>
        {warn && <div className="error-text" role="alert">{warn}</div>}
        {suggestions.length > 0 && (
          <div className="tag-suggest">
            <small className="muted">常用：</small>
            {suggestions.map((t, i) => <button key={t} className={`tag-chip ${i === hi ? 'active' : 'ghost'}`} onClick={() => add(t)}>#{t}</button>)}
          </div>
        )}
        {!single && union.length > 0 && (
          <div className="tag-suggest">
            <small className="muted">從選取的 MOD 移除：</small>
            {union.map(([t, n]) => (
              <button key={t} className={`tag-chip ${removed.includes(t) ? 'removing' : 'ghost'}`} aria-pressed={removed.includes(t)}
                onClick={() => setRemoved(removed.includes(t) ? removed.filter((x) => x !== t) : [...removed, t])}>
                #{t} <small>{n}</small>
              </button>
            ))}
          </div>
        )}
        {single && (
          <label>備註
            <textarea rows={3} maxLength={500} value={note} onChange={(e) => setNote(e.target.value)} placeholder="例如：配 XX 武器用、作者說明的按鍵…" />
          </label>
        )}
        <span className="card-meta">標籤可以在搜尋框打「#標籤」篩選，也可以點卡片上的標籤。</span>
        <div className="row end">
          <button className="btn ghost" onClick={onClose}>取消</button>
          <button className="btn primary" disabled={!isDirty} onClick={save}>儲存</button>
        </div>
      </div>
    </div>
  );
}

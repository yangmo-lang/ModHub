import React, { useState } from 'react';
import { useDialog } from './lib/useDialog.js';
import { searchable } from './i18n/index.js';
import { Face } from './RecordFace.jsx';
import { charId } from './lib/teams.js';

// 角色圖用的兩個角色格子：挑一個換圖、勾選要放哪些

function Grid({ chars, pressed, onPick }) {
  return (
    <div className="team-pick">
      {chars.map((c) => (
        <button key={charId(c)} type="button" aria-pressed={pressed?.(c)} onClick={() => onPick(c)}>
          <Face m={c} size={56} />
          <span translate="no">{c.name}</span>
        </button>
      ))}
    </div>
  );
}

export function ChooseChar({ chars, onPick, onClose }) {
  const dlg = useDialog({ onClose, label: '要換哪一位的圖' });
  const [q, setQ] = useState('');
  const s = q.trim().toLowerCase();
  const shown = s ? chars.filter((c) => searchable(c.name, c.element, c.profession).includes(s)) : chars;
  return (
    <div className="modal-bg" onClick={onClose}>
      <div className="modal art-pick" onClick={(e) => e.stopPropagation()} {...dlg}>
        <h3>要換哪一位的圖</h3>
        {chars.length > 12 && (
          <div className="art-pick-bar">
            <input className="search" aria-label="搜尋角色" placeholder="搜尋角色" value={q} onChange={(e) => setQ(e.target.value)} />
          </div>
        )}
        <Grid chars={shown} onPick={onPick} />
        <div className="row end"><button type="button" className="btn" onClick={onClose}>取消</button></div>
      </div>
    </div>
  );
}

/** onApply 拿到沒勾的角色 id */
export function SelectChars({ chars, hidden, onApply, onClose }) {
  const dlg = useDialog({ onClose, label: '選角色' });
  const [off, setOff] = useState(() => new Set(hidden));
  const [q, setQ] = useState('');
  const s = q.trim().toLowerCase();
  const shown = s ? chars.filter((c) => searchable(c.name, c.element, c.profession).includes(s)) : chars;
  const on = chars.filter((c) => !off.has(charId(c))).length;
  const toggle = (c) => setOff((old) => { const n = new Set(old); if (!n.delete(charId(c))) n.add(charId(c)); return n; });
  const selectAll = () => setOff((old) => {
    if (!s) return new Set();
    const n = new Set(old);
    for (const c of shown) n.delete(charId(c));
    return n;
  });
  const selectNone = () => setOff((old) => {
    if (!s) return new Set(chars.map(charId));
    const n = new Set(old);
    for (const c of shown) n.add(charId(c));
    return n;
  });
  const invert = () => setOff((old) => {
    const n = new Set(old);
    for (const c of shown) { const id = charId(c); if (!n.delete(id)) n.add(id); }
    return n;
  });
  return (
    <div className="modal-bg" onClick={onClose}>
      <div className="modal art-pick art-select" onClick={(e) => e.stopPropagation()} {...dlg}>
        <h3>選角色</h3>
        <div className="art-pick-bar">
          {chars.length > 12 && <input className="search" aria-label="搜尋角色" placeholder="搜尋角色" value={q} onChange={(e) => setQ(e.target.value)} />}
          <button type="button" className="btn" onClick={selectAll}>{s ? '全選結果' : '全選'}</button>
          <button type="button" className="btn" onClick={selectNone}>{s ? '取消結果' : '全不選'}</button>
          <button type="button" className="btn" onClick={invert}>反選</button>
          <span className="card-meta">已選 {on} 位</span>
        </div>
        <Grid chars={shown} pressed={(c) => !off.has(charId(c))} onPick={toggle} />
        <div className="row end">
          <button type="button" className="btn" onClick={onClose}>取消</button>
          <button type="button" className="btn primary" disabled={!on} title={on ? undefined : '至少要選一位'} onClick={() => onApply(chars.map(charId).filter((id) => off.has(id)))}>套用</button>
        </div>
      </div>
    </div>
  );
}

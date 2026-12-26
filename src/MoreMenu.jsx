import React, { useEffect, useRef, useState } from 'react';

/** 「⋯」選單：不常按的動作收在一起。items：[{ label, title?, disabled?, onClick }]；空的項目會略過 */
export default function MoreMenu({ items, label = '更多' }) {
  const [open, setOpen] = useState(false);
  const [start, setStart] = useState(false);
  const box = useRef(null);
  const toggle = useRef(null);
  useEffect(() => {
    if (!open) return undefined;
    box.current?.querySelector('.more-list button:not(:disabled)')?.focus();
    const away = (e) => { if (!box.current?.contains(e.target)) setOpen(false); };
    document.addEventListener('mousedown', away);
    return () => document.removeEventListener('mousedown', away);
  }, [open]);
  const close = () => { setOpen(false); toggle.current?.focus(); };
  const onKey = (e) => {
    if (!open) return;
    if (e.key === 'Escape') { e.stopPropagation(); close(); return; }
    if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
    e.preventDefault();
    const list = [...box.current.querySelectorAll('.more-list button:not(:disabled)')];
    const at = list.indexOf(document.activeElement);
    list.at((at + (e.key === 'ArrowDown' ? 1 : -1)) % list.length)?.focus();
  };
  const shown = items.filter(Boolean);
  if (!shown.length) return null;
  return (
    <div className="more-menu" ref={box} onKeyDown={onKey} onBlur={(e) => { if (e.relatedTarget && !box.current?.contains(e.relatedTarget)) setOpen(false); }}>
      <button type="button" ref={toggle} className="btn" title={label} aria-label={label} aria-haspopup="menu" aria-expanded={open} onClick={() => { const b = toggle.current; const area = b.closest('header') || document.body; setStart(b.getBoundingClientRect().right - area.getBoundingClientRect().left < 200); setOpen((v) => !v); }}>⋯</button>
      {open && (
        <div className={`more-list ${start ? 'start' : ''}`} role="menu" aria-label={label}>
          {shown.map((x) => <button key={x.label} type="button" role="menuitem" disabled={x.disabled} title={x.title} onClick={() => { close(); x.onClick(); }}>{x.label}</button>)}
        </div>
      )}
    </div>
  );
}

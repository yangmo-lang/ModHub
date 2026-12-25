import React, { useEffect, useMemo, useRef, useState } from 'react';
import { searchCommands } from './lib/palette.js';
import { useDialog } from './lib/useDialog.js';

/**
 * Ctrl+K 指令面板：切遊戲、跳分頁、找角色或 MOD、執行常用動作
 * commands: [{ id, group, label, hint?, keywords?, hideWhenEmpty?, run }]
 */
export default function CommandPalette({ commands, onClose, note }) {
  const dlg = useDialog({ onClose, label: '指令面板' });
  const [q, setQ] = useState('');
  const [sel, setSel] = useState(0);
  const listRef = useRef(null);
  const results = useMemo(() => searchCommands(commands, q), [commands, q]);
  useEffect(() => { setSel(0); }, [q]);
  useEffect(() => {
    listRef.current?.querySelector('.pal-item.pal-on')?.scrollIntoView?.({ block: 'nearest' });
  }, [sel]);

  const run = (c) => { onClose(); c.run(); };
  const onKey = (e) => {
    // 注音 / 拼音選字時的 Enter、方向鍵是給輸入法的，不能拿來執行指令
    if (e.nativeEvent.isComposing || e.keyCode === 229) return;
    if (e.key === 'Escape') { e.preventDefault(); onClose(); }
    else if (e.key === 'ArrowDown') { e.preventDefault(); setSel((s) => Math.min(results.length - 1, s + 1)); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); setSel((s) => Math.max(0, s - 1)); }
    else if (e.key === 'Enter' && results[sel]) { e.preventDefault(); run(results[sel]); }
  };

  let lastGroup = null;
  return (
    <div className="modal-bg palette-bg" onClick={onClose}>
      <div className="palette" onClick={(e) => e.stopPropagation()} {...dlg}>
        <input autoFocus className="pal-input" placeholder="輸入遊戲、分頁、角色、MOD 或動作…（↑↓ 選擇，Enter 執行）"
          value={q} onChange={(e) => setQ(e.target.value)} onKeyDown={onKey} aria-label="搜尋指令" />
        <div className="pal-list" ref={listRef} role="listbox">
          {results.length === 0 && <div className="pal-empty">找不到符合「{q}」的項目</div>}
          {results.map((c, i) => {
            // 沒輸入時照分組顯示；有輸入時照分數排，分組改成每行右邊的小字
            const head = !q.trim() && c.group !== lastGroup ? c.group : null;
            lastGroup = c.group;
            return (
              <React.Fragment key={c.id}>
                {head && <div className="pal-group">{head}</div>}
                <button type="button" role="option" aria-selected={i === sel} className={`pal-item ${i === sel ? 'pal-on' : ''}`}
                  onMouseMove={() => setSel(i)} onClick={() => run(c)}>
                  <span className="pal-label" title={c.label}>{c.label}</span>
                  {c.hint && <small className="muted">{c.hint}</small>}
                  {q.trim() && <small className="pal-tag">{c.group}</small>}
                </button>
              </React.Fragment>
            );
          })}
        </div>
        <div className="pal-foot muted">Ctrl+K 開關 · Esc 關閉{note ? ` · ${note}` : ''}</div>
      </div>
    </div>
  );
}

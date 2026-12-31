import React, { useEffect, useMemo, useRef, useState } from 'react';
import { searchCommands } from './lib/palette.js';
import { useDialog } from './lib/useDialog.js';

const RECENT_KEY = 'modhub.paletteRecent';
const MAX_RECENT = 5;

function loadRecent() {
  try {
    const arr = JSON.parse(localStorage.getItem(RECENT_KEY));
    return Array.isArray(arr) ? arr.filter((x) => typeof x === 'string').slice(0, MAX_RECENT) : [];
  } catch { return []; }
}

function saveRecent(id) {
  try {
    const next = [id, ...loadRecent().filter((x) => x !== id)].slice(0, MAX_RECENT);
    localStorage.setItem(RECENT_KEY, JSON.stringify(next));
  } catch {}
}

/**
 * Ctrl+K 指令面板：切遊戲、跳分頁、找角色或 MOD、執行常用動作（支援最近使用置頂）
 * commands: [{ id, group, label, hint?, keywords?, hideWhenEmpty?, run }]
 */
export default function CommandPalette({ commands, onClose, note }) {
  const dlg = useDialog({ onClose, label: '指令面板' });
  const [q, setQ] = useState('');
  const [sel, setSel] = useState(0);
  const listRef = useRef(null);
  const mousePos = useRef({ x: -1, y: -1 });
  const [recentIds] = useState(loadRecent);

  const results = useMemo(() => {
    const base = searchCommands(commands, q);
    if (q.trim() || !recentIds.length) return base;
    const byId = new Map(commands.map((c) => [c.id, c]));
    const rec = recentIds.map((id) => byId.get(id)).filter(Boolean).map((c) => ({ ...c, group: '最近使用' }));
    if (!rec.length) return base;
    const used = new Set(rec.map((c) => c.id));
    return [...rec, ...base.filter((c) => !used.has(c.id))];
  }, [commands, q, recentIds]);

  const activeIdx = results.length ? Math.min(sel, results.length - 1) : -1;
  useEffect(() => { setSel(0); }, [q]);
  useEffect(() => {
    if (results.length && sel >= results.length) setSel(results.length - 1);
  }, [results.length, sel]);
  useEffect(() => {
    listRef.current?.querySelector('.pal-item.pal-on')?.scrollIntoView?.({ block: 'nearest' });
  }, [activeIdx]);

  const run = (c, alt = false) => { saveRecent(c.id); onClose(); (alt && c.altRun ? c.altRun : c.run)(); };
  const onKey = (e) => {
    // 注音 / 拼音選字時的 Enter、方向鍵是給輸入法的，不能拿來執行指令
    if (e.nativeEvent.isComposing || e.keyCode === 229) return;
    if (e.key === 'Escape') { e.preventDefault(); onClose(); }
    else if (e.key === 'ArrowDown' && results.length) { e.preventDefault(); setSel((s) => (s + 1) % results.length); }
    else if (e.key === 'ArrowUp' && results.length) { e.preventDefault(); setSel((s) => (s - 1 + results.length) % results.length); }
    else if (e.key === 'Enter' && activeIdx >= 0 && results[activeIdx]) { e.preventDefault(); run(results[activeIdx], e.shiftKey); }
  };

  let lastGroup = null;
  const activeCmd = activeIdx >= 0 ? results[activeIdx] : null;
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
              <React.Fragment key={`${c.group}:${c.id}`}>
                {head && <div className="pal-group">{head}</div>}
                <button type="button" role="option" aria-selected={i === activeIdx} className={`pal-item ${i === activeIdx ? 'pal-on' : ''}`}
                  onMouseMove={(e) => {
                    if (e.clientX !== mousePos.current.x || e.clientY !== mousePos.current.y) {
                      mousePos.current = { x: e.clientX, y: e.clientY };
                      if (sel !== i) setSel(i);
                    }
                  }}
                  onClick={(e) => run(c, e.shiftKey)}>
                  <span className="pal-label" title={c.label}>{c.label}</span>
                  {c.hint && <small className="muted">{c.hint}</small>}
                  {q.trim() && <small className="pal-tag">{c.group}</small>}
                </button>
              </React.Fragment>
            );
          })}
        </div>
        <div className="pal-foot muted">Ctrl+K 開關 · Esc 關閉{activeCmd?.altHint ? ` · ${activeCmd.altHint}` : ''}{note ? ` · ${note}` : ''}</div>
      </div>
    </div>
  );
}

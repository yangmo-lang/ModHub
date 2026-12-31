import React, { useEffect, useMemo, useRef, useState } from 'react';
import { api, errText } from './common.jsx';
import { ago, formatSize } from './hooks.js';

const KEEP_OPTIONS = [[0, '全部保留'], [1, '最近 1 份'], [2, '最近 2 份'], [3, '最近 3 份'], [5, '最近 5 份']];
const GAME_NAME = { SRMI: '星鐵', WWMI: '鳴潮', ZZMI: '絕區零', EFMI: '終末地', GIMI: '原神', EFF: '終末地 EFF' };

/**
 * 設定裡的「備份」：更新 MOD 時被取代的舊版
 * - 還原（目前裝著同一個 MOD 時會互換，等於退回上一版）
 * - 刪除（移到資源回收筒）、每個 MOD 只保留最近 N 份
 */
export default function BackupSettings({ keep: keepInit = 0, onSaved, openSignal, onChanged }) {
  const [list, setList] = useState(null);
  const [seen, setSeen] = useState(typeof IntersectionObserver === 'undefined');
  const [open, setOpen] = useState(false);
  const [gameFilter, setGameFilter] = useState('');
  const [q, setQ] = useState('');
  const [sort, setSort] = useState('newest'); // 'newest' | 'largest'
  const [keep, setKeep] = useState(Number(keepInit) || 0);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState(null);
  const ref = useRef(null);
  const load = () => api.backupsList().then(setList).catch((e) => setMsg({ kind: 'error', text: errText(e) }));
  useEffect(() => {
    if (seen) return undefined;
    const io = new IntersectionObserver((entries) => { if (entries.some((e) => e.isIntersecting)) setSeen(true); });
    io.observe(ref.current);
    return () => io.disconnect();
  }, [seen]);
  useEffect(() => { if (seen) load(); }, [seen]);
  useEffect(() => { if (openSignal) { setSeen(true); setOpen(true); } }, [openSignal]);
  const total = useMemo(() => (list || []).reduce((s, b) => s + b.size, 0), [list]);

  const run = async (fn) => {
    setBusy(true);
    setMsg(null);
    try { const t = await fn(); if (t) setMsg({ kind: 'info', text: t }); } catch (e) { setMsg({ kind: 'error', text: errText(e) }); } finally { setBusy(false); load(); onChanged?.(); }
  };
  const saveKeep = (v) => {
    setKeep(v);
    run(async () => {
      const s = await api.saveSettings({ backupKeep: v });
      if (s) onSaved?.(s); // 不更新的話，重開設定會看到舊的值
      if (v > 0) {
        const n = await api.backupsPrune(v);
        return `之後每次更新 MOD，每個 MOD 只保留最近 ${v} 份備份${n ? `；已把 ${n} 份較舊的移到資源回收筒` : ''}`;
      }
      return '備份會全部保留';
    });
  };

  return (
    <div className="update-settings backups" ref={ref}>
      <b>MOD 備份</b>
      <span className="card-meta">
        更新 MOD 時舊版會先備份，{list ? `目前 ${list.length} 份、共 ${formatSize(total)}` : '讀取中…'}。
      </span>
      <div className="row">
        <label className="inline">每個 MOD
          <select value={keep} disabled={busy} onChange={(e) => saveKeep(Number(e.target.value))}>
            {KEEP_OPTIONS.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
          </select>
        </label>
        <button className="btn small" onClick={() => setOpen((v) => !v)} disabled={!list?.length}>{open ? '收起' : '管理備份'}</button>
        <button className="link" onClick={() => api.backupsOpen()}>開啟資料夾</button>
        <button className="link" disabled={busy || !list?.length} onClick={() => {
          if (!window.confirm(`把全部 ${list.length} 份備份（${formatSize(total)}）移到資源回收筒？之後就不能在這裡退回舊版。`)) return;
          run(async () => { const n = await api.backupsRemove(list.map((b) => b.id)); return `已把 ${n} 份備份移到資源回收筒；清空回收筒後才會真的空出空間`; });
        }}>全部清除</button>
      </div>
      {msg && <div className={msg.kind === 'error' ? 'error-text' : 'card-meta ok-text'}>{msg.text}</div>}
      {open && list && (() => {
        const games = [...new Set(list.map((b) => b.gameId))];
        const needle = q.trim().toLowerCase();
        const filtered = Boolean(gameFilter || needle);
        const shown = list.filter((b) => (!gameFilter || b.gameId === gameFilter)
          && (!needle || `${b.name} ${b.originalRel || ''} ${GAME_NAME[b.gameId] || b.gameId}`.toLowerCase().includes(needle)))
          .sort((a, b) => (sort === 'largest' ? (b.size || 0) - (a.size || 0) : (b.createdAt || 0) - (a.createdAt || 0)));
        const shownSize = shown.reduce((n, b) => n + (b.size || 0), 0);
        return (
        <div className="bk-list">
          {(list.length > 3 || filtered) && (
            <div className="row bk-filter">
              {games.length > 1 && (
                <select aria-label="依遊戲篩選備份" value={gameFilter} onChange={(e) => setGameFilter(e.target.value)}>
                  <option value="">全部遊戲</option>
                  {games.map((g) => <option key={g} value={g}>{GAME_NAME[g] || g}</option>)}
                </select>
              )}
              <select aria-label="備份排序" value={sort} onChange={(e) => setSort(e.target.value)}>
                <option value="newest">最新優先</option>
                <option value="largest">空間最大優先</option>
              </select>
              <div className="search-wrap" style={{ flex: 1, minWidth: 140 }}>
                <input className="search" placeholder="搜尋備份名稱…" aria-label="搜尋備份名稱" value={q} onChange={(e) => setQ(e.target.value)} onKeyDown={(e) => { if (e.key === 'Escape' && q) { e.stopPropagation(); setQ(''); } }} />
                {q && <button type="button" className="search-clear" onClick={() => setQ('')} title="清除搜尋" aria-label="清除搜尋">✕</button>}
              </div>
              {filtered && shown.length > 0 && (
                <>
                  <small className="muted">已篩選 {shown.length}/{list.length} 份（{formatSize(shownSize)}）</small>
                  <button className="link danger" disabled={busy} onClick={() => {
                    if (!window.confirm(`把篩選出的 ${shown.length} 份備份（${formatSize(shownSize)}）移到資源回收筒？`)) return;
                    run(async () => {
                      const n = await api.backupsRemove(shown.map((b) => b.id));
                      setQ(''); setGameFilter('');
                      return `已把 ${n} 份備份移到資源回收筒`;
                    });
                  }}>清除篩選結果</button>
                </>
              )}
            </div>
          )}
          {shown.map((b) => (
            <div key={b.id} className="bk-row">
              <div className="bk-main">
                <b title={b.path}><span translate="no">{b.name}</span>{b.version ? <small> v{String(b.version).replace(/^v/i, '')}</small> : null}</b>
                <small>{GAME_NAME[b.gameId] || b.gameId}{b.originalRel ? ` · ${b.originalRel.split(/[\\/]/)[0]}` : ''} · {ago(b.createdAt)} · {formatSize(b.size)}</small>
              </div>
              {b.restorable
                ? <button className="btn small" disabled={busy} title="放回 Mods；目前裝著同一個 MOD 時，會和目前的版本互換" onClick={() => run(async () => {
                  const r = await api.backupsRestore(b.id);
                  if (r.asDisabled) return `已還原「${b.name}」，先保持停用：同一頁下載的另一個 MOD 還開著`;
                  return r.swapped ? `已還原「${b.name}」，原本的版本換進備份（遊戲內按 F10 重新載入）` : `已還原「${b.name}」到 ${r.path}`;
                })}>還原</button>
                : <button className="btn small" onClick={() => api.backupsOpen(b.id)} title="EFF 的備份請手動處理">開啟</button>}
              <button className="btn small danger" disabled={busy} title="移到資源回收筒" onClick={() => run(async () => { await api.backupsRemove([b.id]); return `已把「${b.name}」的備份移到資源回收筒`; })}>刪除</button>
            </div>
          ))}
          {!shown.length && <div className="card-meta">沒有符合條件的備份</div>}
        </div>
        );
      })()}
    </div>
  );
}

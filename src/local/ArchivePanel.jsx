import { locale, searchable } from '../i18n/index.js';
import React, { useEffect, useState } from 'react';
import { api, errText } from '../common.jsx';
import { formatSize } from '../hooks.js';

const DAYS = [[30, '停用超過 30 天'], [90, '停用超過 90 天'], [180, '停用超過半年'], [0, '所有停用中的']];
const fmtDay = (t) => (t ? new Date(t).toLocaleDateString(locale()) : '');

/**
 * MOD 檢查 →「封存」：停用很久的 MOD 壓成 7z 收起來（原資料夾刪掉省空間），需要時還原回原本的位置
 */
export default function ArchivePanel({ scanId, busy, onChanged, showToast }) {
  const [days, setDays] = useState(30);
  const [cands, setCands] = useState(null);
  const [archived, setArchived] = useState(null);
  const [picked, setPicked] = useState(() => new Set());
  const [working, setWorking] = useState('');
  const [err, setErr] = useState('');
  const [tick, setTick] = useState(0);
  const [q, setQ] = useState('');

  useEffect(() => {
    let alive = true;
    setCands(null);
    api.archiveCandidates(scanId, days).then((r) => { if (alive) { setCands(r); setPicked(new Set()); } }).catch((e) => alive && setErr(errText(e)));
    api.archiveList(scanId).then((r) => alive && setArchived(r)).catch(() => alive && setArchived([]));
    return () => { alive = false; };
  }, [scanId, days, tick]);

  const run = async (label, fn) => {
    setWorking(label);
    setErr('');
    try { await fn(); } catch (e) { setErr(errText(e)); } finally {
      setWorking('');
      setTick((t) => t + 1);
      onChanged?.();
    }
  };
  const doArchive = (paths) => run('封存中…', async () => {
    const r = await api.archiveMods(scanId, paths);
    if (r.errors.length) showToast?.(`封存 ${r.done} 個，${r.errors.length} 個失敗：${r.errors[0]}`, 'error');
    else showToast?.(`已封存 ${r.done} 個 MOD，省下約 ${formatSize(r.saved)}`);
  });
  const toggle = (p) => setPicked((s) => { const n = new Set(s); if (n.has(p)) n.delete(p); else n.add(p); return n; });
  const needle = q.trim().toLowerCase();
  const match = (x) => !needle || searchable(x.name, x.categoryTw, x.category).includes(needle); // 照畫面上翻譯過的角色名打也要找得到
  const visCands = cands ? cands.filter(match) : null;
  const visArchived = archived ? archived.filter(match) : null;
  const pickedSize = (cands || []).filter((m) => picked.has(m.path)).reduce((s, m) => s + (m.size || 0), 0);
  const disabled = busy || Boolean(working);
  const allPicked = Boolean(visCands?.length) && visCands.every((m) => picked.has(m.path));
  const totalSize = (visCands || []).reduce((s, m) => s + (m.size || 0), 0);
  const archivedTotal = (archived || []).reduce((s, a) => s + (a.archiveSize || 0), 0);
  const archivedOrig = (archived || []).reduce((s, a) => s + (a.size || 0), 0);
  const archivedSaved = Math.max(0, archivedOrig - archivedTotal);

  return (
    <div className="hc-list archive-panel">
      <span className="card-meta">
        把停用很久的 MOD 壓成 7z 收到 ModHub 的資料夾，原本的資料夾會刪掉來省空間；需要時按「還原」放回原本的位置（還是停用狀態）。
        預設組合裡有這些 MOD 的話，封存期間會顯示「找不到」。
      </span>
      <div className="row">
        <select value={days} onChange={(e) => setDays(Number(e.target.value))} aria-label="停用多久">
          {DAYS.map(([d, l]) => <option key={d} value={d}>{l}</option>)}
        </select>
        {((cands?.length || 0) + (archived?.length || 0) > 0 || q) && (
          <div className="search-wrap" style={{ maxWidth: 200 }}>
            <input className="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="搜尋 MOD 或角色…" aria-label="搜尋封存清單" />
            {q && <button type="button" className="search-clear" onClick={() => setQ('')} title="清除搜尋" aria-label="清除搜尋">✕</button>}
          </div>
        )}
        {visCands?.length > 0 && (
          <button className="btn small" disabled={disabled} onClick={() => setPicked(allPicked ? new Set([...picked].filter((p) => !visCands.some((m) => m.path === p))) : new Set([...picked, ...visCands.map((m) => m.path)]))}>
            {allPicked ? '取消全選' : `全選（${visCands.length} 個・${formatSize(totalSize)}）`}
          </button>
        )}
        <span className="spacer" />
        {picked.size > 0 && <small className="muted">選了 {picked.size} 個 · {formatSize(pickedSize)}</small>}
        <button className="btn small primary" disabled={disabled || !picked.size} onClick={() => doArchive([...picked])}>封存選取的</button>
      </div>
      {err && <div className="error-text">{err}</div>}
      {working && <div className="card-meta">{working}</div>}
      {!visCands ? <div className="empty small">計算中…</div> : visCands.length === 0 ? <div className="empty small">{needle ? '沒有符合搜尋的停用 MOD' : '沒有符合條件的停用 MOD'}</div> : (
        visCands.map((m) => (
          <label key={m.path} className="hc-mod archive-row">
            <input type="checkbox" checked={picked.has(m.path)} onChange={() => toggle(m.path)} />
            <span className="archive-name" translate="no" title={m.path}>{m.name}</span>
            <small>{m.categoryTw || m.category} · {formatSize(m.size)} · {m.sinceKnown ? `${fmtDay(m.since)} 停用` : `最後修改 ${fmtDay(m.since)}`}</small>
            <span className="spacer" />
            <button className="btn small" disabled={disabled} onClick={(e) => { e.preventDefault(); doArchive([m.path]); }}>封存</button>
          </label>
        ))
      )}
      <b>
        已封存{archived?.length ? `（${needle ? `${visArchived?.length || 0}/${archived.length}` : archived.length}）` : ''}
        {archived?.length > 0 && <small className="muted" style={{ fontWeight: 'normal', marginLeft: 8 }}>佔 {formatSize(archivedTotal)}{archivedSaved > 0 ? ` · 已省約 ${formatSize(archivedSaved)}` : ''}</small>}
      </b>
      {visArchived && visArchived.length === 0 && <div className="empty small">{needle ? '沒有符合搜尋的已封存 MOD' : '還沒有封存的 MOD'}</div>}
      {(visArchived || []).map((a) => (
        <div key={a.id} className="hc-mod">
          <span className="archive-name" translate="no" title={a.rel}>{a.name}</span>
          <small>{a.category} · {formatSize(a.archiveSize)}{a.size ? `（原本 ${formatSize(a.size)}）` : ''} · {fmtDay(a.archivedAt)} 封存</small>
          <span className="spacer" />
          <button className="btn small" disabled={disabled} onClick={() => run('還原中…', async () => {
            const r = await api.archiveRestore(scanId, a.id);
            showToast?.(r.movedFrom ? `已還原「${r.name}」（停用中）。原本的分類已經不在，改放在「未分類」` : `已還原「${r.name}」（停用中）`);
          })}>還原</button>
          <button className="btn small danger" disabled={disabled} title="把封存檔移到資源回收筒" onClick={() => run('刪除中…', () => api.archiveRemove(a.id))}>刪除</button>
        </div>
      ))}
    </div>
  );
}

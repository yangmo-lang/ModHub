import React, { useEffect, useMemo, useState } from 'react';
import { api, errText } from '../common.jsx';
import { formatSize } from '../hooks.js';
import ArchivePanel from './ArchivePanel.jsx';

const KIND_LABEL = { missing: '缺少檔案', syntax: 'ini 格式', empty: '空資料夾', noini: '沒有 ini' };

/**
 * MOD 檢查：問題（缺檔、ini 格式、空資料夾、沒有 ini）、重複安裝、占用空間
 * 只讀；列表上的按鈕交給本機清單原本的動作（開啟資料夾、停用、刪除、在清單裡找）
 */
export default function HealthDialog({ scanId, busy, onClose, onShow, onOpen, onDisable, onTrash, refreshKey, canArchive = true, onArchived, showToast }) {
  const [tab, setTab] = useState('issues');
  const [data, setData] = useState(null);
  const [err, setErr] = useState('');
  const [progress, setProgress] = useState(null);

  useEffect(() => {
    let alive = true;
    setErr('');
    const off = api.onModHealthProgress?.((p) => alive && setProgress(p));
    api.modHealth(scanId).then((r) => alive && setData(r)).catch((e) => alive && setErr(errText(e))).finally(() => alive && setProgress(null));
    return () => { alive = false; off?.(); };
  }, [scanId, refreshKey]);

  useEffect(() => {
    const k = (e) => { if (e.key === 'Escape') onClose(); };
    window.addEventListener('keydown', k);
    return () => window.removeEventListener('keydown', k);
  }, [onClose]);

  const withIssues = useMemo(() => (data?.mods || []).filter((m) => m.issues.length), [data]);
  const byPath = useMemo(() => new Map((data?.mods || []).map((m) => [m.path, m])), [data]);
  const bySize = useMemo(() => [...(data?.mods || [])].sort((a, b) => b.size - a.size).slice(0, 50), [data]);
  const maxCat = data?.categories?.[0]?.size || 1;
  const offSize = useMemo(() => (data?.mods || []).filter((m) => !m.enabled).reduce((n, m) => n + (m.size || 0), 0), [data]);

  const ModLine = ({ m, extra }) => (
    <div className="hc-mod">
      <button className="link" onClick={() => onShow(m)} title={m.path}>{m.name}</button>
      <small>{m.categoryTw || m.category}{m.enabled ? '' : '・停用中'}{extra ? ` · ${extra}` : ''}</small>
      <span className="spacer" />
      <button className="btn small ghost" onClick={() => onOpen(m)}>📂</button>
      {m.enabled && <button className="btn small" disabled={busy} onClick={() => onDisable(m)}>停用</button>}
      <button className="btn small danger" disabled={busy} onClick={() => onTrash(m)}>刪除</button>
    </div>
  );

  return (
    <div className="modal-bg" onClick={onClose}>
      <div className="modal health" onClick={(e) => e.stopPropagation()}>
        <h3>MOD 檢查</h3>
        <div className="seg" role="tablist">
          <button role="tab" aria-selected={tab === 'issues'} className={tab === 'issues' ? 'active' : ''} onClick={() => setTab('issues')}>問題{data ? ` ${withIssues.length}` : ''}</button>
          <button role="tab" aria-selected={tab === 'dups'} className={tab === 'dups' ? 'active' : ''} onClick={() => setTab('dups')}>重複{data ? ` ${data.duplicates.length}` : ''}</button>
          <button role="tab" aria-selected={tab === 'size'} className={tab === 'size' ? 'active' : ''} onClick={() => setTab('size')}>空間{data ? ` ${formatSize(data.totalSize)}` : ''}</button>
          {canArchive && <button role="tab" aria-selected={tab === 'archive'} className={tab === 'archive' ? 'active' : ''} onClick={() => setTab('archive')}>封存</button>}
        </div>
        {err && <div className="error-text">{err}</div>}
        {tab === 'archive' && <ArchivePanel scanId={scanId} busy={busy} onChanged={onArchived} showToast={showToast} />}
        {!data && !err && tab !== 'archive' && <div className="empty small">檢查中…{progress ? ` ${progress.done}/${progress.total}` : ''}</div>}
        {data && tab === 'issues' && (
          withIssues.length === 0 ? <div className="empty small">沒有發現問題 👍</div> : (
            <div className="hc-list">
              <span className="card-meta">ini 用到的檔案不見、格式有錯，或資料夾裡根本沒有 ini。這些 MOD 在遊戲裡可能沒效果或出現破圖。</span>
              {withIssues.map((m) => (
                <div key={m.path} className="hc-item">
                  <ModLine m={m} />
                  <ul>
                    {m.issues.slice(0, 6).map((it, i) => (
                      <li key={i}><span className={`hc-kind k-${it.kind}`}>{KIND_LABEL[it.kind] || it.kind}</span> {it.text}{it.file ? <small> · {it.file}{it.line ? `:${it.line}` : ''}</small> : null}</li>
                    ))}
                    {m.issues.length > 6 && <li><small>…另外 {m.issues.length - 6} 個</small></li>}
                  </ul>
                </div>
              ))}
            </div>
          )
        )}
        {data && tab === 'dups' && (
          data.duplicates.length === 0 ? <div className="empty small">沒有重複安裝的 MOD</div> : (
            <div className="hc-list">
              <span className="card-meta">同一個 MOD 裝了不只一份，通常留一份就好（刪除會移到資源回收筒）。</span>
              {data.duplicates.map((g) => (
                <div key={g.paths.join('|')} className="hc-item">
                  <b className="hc-reason">{g.reason}</b>
                  {g.paths.map((p) => byPath.get(p)).filter(Boolean).map((m) => <ModLine key={m.path} m={m} extra={formatSize(m.size)} />)}
                </div>
              ))}
            </div>
          )
        )}
        {data && tab === 'size' && (
          <div className="hc-list">
            <span className="card-meta">共 {data.mods.length} 個 MOD、{formatSize(data.totalSize)}（含停用中的）</span>
            <b>分類</b>
            {data.categories.slice(0, 15).map((c) => (
              <div key={c.category} className="hc-bar">
                <span className="hc-bar-label">{c.categoryTw || c.category}</span>
                <span className="hc-bar-track"><span style={{ width: `${Math.max(2, (c.size / maxCat) * 100)}%` }} /></span>
                <small>{formatSize(c.size)} · {c.count} 個</small>
              </div>
            ))}
            {offSize > 0 && canArchive && (
              <div className="info-box archive-hint">
                停用中的 MOD 占了 {formatSize(offSize)}。<button className="link" onClick={() => setTab('archive')}>封存久沒用的 →</button>
              </div>
            )}
            <b>最大的 MOD</b>
            {bySize.map((m) => <ModLine key={m.path} m={m} extra={`${formatSize(m.size)} · ${m.files} 個檔案`} />)}
          </div>
        )}
        <div className="row end"><button className="btn" onClick={onClose}>關閉</button></div>
      </div>
    </div>
  );
}

import React, { useEffect, useMemo, useState } from 'react';
import { api, errText } from '../common.jsx';
import { formatSize } from '../hooks.js';
import { recentAt } from '../lib/localMods.js';
import ArchivePanel from './ArchivePanel.jsx';
import { useDialog } from '../lib/useDialog.js';

const KIND_LABEL = { missing: '缺少檔案', syntax: 'ini 格式', empty: '空資料夾', noini: '不會載入', shaderfix: '放錯位置', fixextra: '著色器修正', library: '缺少前置' };
const GROUPS = [
  ['bad', '會出問題', '在遊戲裡沒有效果，或模型會消失、破圖'],
  ['warn', '可能不正常', '少了部分貼圖或設定：多半還能用，但看起來可能不對'],
];
const SHOWN = 4;

/** 一個 MOD 的問題清單；很多個時先列前幾個 */
function IssueItem({ line, issues, onApplyFix, busy }) {
  const [all, setAll] = useState(false);
  return (
    <div className="hc-item">
      {line}
      <ul>
        {(all ? issues : issues.slice(0, SHOWN)).map((it, i) => (
          <li key={i}><span className={`hc-kind k-${it.kind}`}>{KIND_LABEL[it.kind] || it.kind}</span> {it.text}{it.file ? <small> · {it.file}{it.line ? `:${it.line}` : ''}</small> : null}</li>
        ))}
        {onApplyFix && issues.some((it) => it.canApply) && (
          <li><button className="btn small primary" disabled={busy} onClick={onApplyFix} title="只複製著色器修正檔，不會覆蓋你自己或別的 MOD 放的檔案；之後可以在這裡移除">複製到 ShaderFixes</button></li>
        )}
        {issues.length > SHOWN && <li><button className="link" onClick={() => setAll((v) => !v)}>{all ? '收起' : `…另外 ${issues.length - SHOWN} 個`}</button></li>}
      </ul>
    </div>
  );
}

/**
 * MOD 檢查：會影響遊戲的問題（分輕重）、缺少的前置 MOD、重複安裝、占用空間
 * 只讀；列表上的按鈕交給本機清單原本的動作（開啟資料夾、停用、刪除、在清單裡找）
 */
export default function HealthDialog({ scanId, busy, onClose, onShow, onOpen, onDisable, onEnable, onTrash, refreshKey, canArchive = true, onArchived, onChanged, showToast }) {
  const dlg = useDialog({ onClose, label: 'MOD 檢查' });
  const [tab, setTab] = useState('issues');
  const [data, setData] = useState(null);
  const [err, setErr] = useState('');
  const [progress, setProgress] = useState(null);
  const [manualRev, setManualRev] = useState(0);
  const [rechecking, setRechecking] = useState(false);
  // 按過停用、刪除的列：資料夾已經改名，重查完之前清單上還是舊路徑，再按只會跳找不到或同名的錯誤
  const [acted, setActed] = useState(() => new Set());
  const stale = (paths) => setActed((s) => new Set([...s, ...paths]));
  const once = (fn) => (m) => { stale([m.path]); return fn(m); };

  useEffect(() => {
    let alive = true;
    setErr('');
    setRechecking(true);
    const off = api.onModHealthProgress?.((p) => alive && setProgress(p));
    api.modHealth(scanId).then((r) => alive && setData(r)).catch((e) => alive && setErr(errText(e))).finally(() => {
      if (alive) { setProgress(null); setRechecking(false); setActed(new Set()); }
    });
    return () => { alive = false; off?.(); };
  }, [scanId, refreshKey, manualRev]);

  const [working, setWorking] = useState(false);
  const work = async (fn) => {
    setWorking(true);
    try { showToast?.(await fn()); } catch (e) { showToast?.(errText(e), 'error'); } finally { setWorking(false); onChanged?.(); }
  };
  const applyFix = (m) => work(async () => {
    const r = await api.shaderFixApply(scanId, m.path);
    return r.copied ? `已把 ${r.copied} 個檔案複製到 ShaderFixes（遊戲內按 F10 重新載入）` : 'ShaderFixes 裡已經有一樣的檔案';
  });
  const removeFix = (f) => work(async () => {
    const r = await api.shaderFixRemove(scanId, [f.name]);
    if (r.kept.length) throw new Error(`${f.name} 之後被改過，沒有移除`);
    return `已從 ShaderFixes 移除 ${f.name}（在資源回收筒）`;
  });
  // MOD 停用或刪掉了，著色器修正還在生效
  const leftover = (data?.shaderFixes || []).filter((f) => f.mod !== 'on');
  const removableLeftover = leftover.filter((f) => !f.changed);

  const [showMinor, setShowMinor] = useState(false);
  const [onlyEnabled, setOnlyEnabled] = useState(false);
  const [onlyDupHot, setOnlyDupHot] = useState(false);
  const [sizeDisabledOnly, setSizeDisabledOnly] = useState(false);
  const [sizeCat, setSizeCat] = useState('');
  // 啟用中的排前面：停用的有問題也不影響現在的遊戲
  const withIssues = useMemo(() => (data?.mods || []).filter((m) => m.level === 'bad' || m.level === 'warn').sort((a, b) => b.enabled - a.enabled), [data]);
  const visibleIssues = useMemo(() => (onlyEnabled ? withIssues.filter((m) => m.enabled) : withIssues), [withIssues, onlyEnabled]);
  const disableAllBad = (list) => work(async () => {
    const paths = list.filter((m) => m.enabled).map((m) => m.path);
    if (!paths.length) return '沒有啟用中的問題 MOD';
    stale(paths);
    const r = await api.setEnabledMany(scanId, paths, false, { label: `停用 ${paths.length} 個問題 MOD` });
    onArchived?.();
    if (r.errors.length) throw new Error(`已停用 ${r.done} 個，${r.errors.length} 個失敗：${r.errors[0]}`);
    return `已停用 ${r.done} 個有問題的 MOD（遊戲內按 F10 重新載入）`;
  });
  /** 重複群組批次停用：每組只保留最新（修改或安裝時間最大）的一個啟用，其餘啟用中的一次停用 */
  const disableExtraDups = (groups, label) => work(async () => {
    const toOff = [];
    for (const g of groups) {
      const mods = g.paths.map((p) => byPath.get(p)).filter(Boolean);
      const on = mods.filter((m) => m.enabled).sort((a, b) => recentAt(b) - recentAt(a)); // 一樣或沒有時間就照原本順序
      for (const m of on.slice(1)) toOff.push(m.path);
    }
    const uniq = [...new Set(toOff)];
    if (!uniq.length) return '沒有需要停用的重複啟用 MOD';
    stale(uniq);
    const r = await api.setEnabledMany(scanId, uniq, false, { label: label || `停用 ${uniq.length} 個重複 MOD` });
    onArchived?.();
    if (r.errors.length) throw new Error(`已停用 ${r.done} 個，${r.errors.length} 個失敗：${r.errors[0]}`);
    return `已停用 ${r.done} 個重複 MOD，每組保留最新版本（遊戲內按 F10 重新載入）`;
  });
  const removeAllLeftover = () => work(async () => {
    const names = removableLeftover.map((f) => f.name);
    if (!names.length) return '沒有可移除的殘留檔案';
    const r = await api.shaderFixRemove(scanId, names);
    return `已從 ShaderFixes 移除 ${r.removed} 個殘留檔案（在資源回收筒）${r.kept.length ? `；${r.kept.length} 個因被修改而保留` : ''}`;
  });
  const minor = useMemo(() => (data?.mods || []).filter((m) => m.level === 'info'), [data]);
  const byPath = useMemo(() => new Map((data?.mods || []).map((m) => [m.path, m])), [data]);
  const sortedDups = useMemo(() => {
    const list = data?.duplicates || [];
    const rank = (g) => (g.paths.filter((p) => byPath.get(p)?.enabled).length > 1 ? 0 : g.kind === 'same' ? 1 : 2);
    return [...list].sort((a, b) => rank(a) - rank(b));
  }, [data, byPath]);
  const visibleDups = useMemo(() => (onlyDupHot
    ? sortedDups.filter((g) => g.kind === 'same' || g.paths.filter((p) => byPath.get(p)?.enabled).length > 1)
    : sortedDups), [sortedDups, onlyDupHot, byPath]);
  const bySize = useMemo(() => (data?.mods || [])
    .filter((m) => (!sizeDisabledOnly || !m.enabled) && (!sizeCat || m.category === sizeCat))
    .sort((a, b) => b.size - a.size)
    .slice(0, 50), [data, sizeDisabledOnly, sizeCat]);
  const maxCat = data?.categories?.[0]?.size || 1;
  const offSize = useMemo(() => (data?.mods || []).filter((m) => !m.enabled).reduce((n, m) => n + (m.size || 0), 0), [data]);

  const ModLine = ({ m, extra }) => (
    <div className="hc-mod">
      <button className="link" translate="no" onClick={() => onShow(m)} title={m.path}>{m.name}</button>
      <small title={`${m.categoryTw || m.category}${extra ? ` · ${extra}` : ''}`}>{m.categoryTw || m.category}{m.parentDisabled ? '・分類停用中' : m.enabled ? '' : '・停用中'}{extra ? ` · ${extra}` : ''}</small>
      <span className="spacer" />
      {m.origin?.url && <button className="link" title={m.origin.url} onClick={() => api.openExternal(m.origin.url)}>線上頁面</button>}
      <button className="btn small ghost" title="開啟資料夾" aria-label={`開啟 ${m.name} 資料夾`} onClick={() => onOpen(m)}>📂</button>
      {m.enabled && <button className="btn small" disabled={busy || acted.has(m.path)} onClick={() => once(onDisable)(m)}>停用</button>}
      <button className="btn small danger" disabled={busy || acted.has(m.path)} onClick={() => once(onTrash)(m)}>刪除</button>
    </div>
  );

  return (
    <div className="modal-bg" onClick={onClose}>
      <div className="modal health" onClick={(e) => e.stopPropagation()} {...dlg}>
        <div className="row" style={{ alignItems: 'center' }}>
          <h3 style={{ margin: 0 }}>MOD 檢查</h3>
          <span className="spacer" />
          <button className="btn small ghost" disabled={rechecking} onClick={() => setManualRev((v) => v + 1)}>
            {rechecking ? `檢查中…${progress ? ` ${progress.done}/${progress.total}` : ''}` : '↻ 重新檢查'}
          </button>
        </div>
        <div className="seg" role="tablist">
          <button role="tab" aria-selected={tab === 'issues'} className={tab === 'issues' ? 'active' : ''} onClick={() => setTab('issues')}>問題{data ? ` ${withIssues.length}` : ''}</button>
          <button role="tab" aria-selected={tab === 'dups'} className={tab === 'dups' ? 'active' : ''} onClick={() => setTab('dups')}>重複{data ? ` ${data.duplicates.length}` : ''}</button>
          <button role="tab" aria-selected={tab === 'size'} className={tab === 'size' ? 'active' : ''} onClick={() => setTab('size')}>空間{data ? ` ${formatSize(data.totalSize)}` : ''}</button>
          {canArchive && <button role="tab" aria-selected={tab === 'archive'} className={tab === 'archive' ? 'active' : ''} onClick={() => setTab('archive')}>封存</button>}
        </div>
        {err && <div className="error-text">{err} <button className="link" onClick={() => setManualRev((v) => v + 1)}>重試</button></div>}
        {tab === 'archive' && <ArchivePanel scanId={scanId} busy={busy} onChanged={onArchived} showToast={showToast} />}
        {!data && !err && tab !== 'archive' && <div className="empty small">檢查中…{progress ? ` ${progress.done}/${progress.total}` : ''}</div>}
        {data && tab === 'issues' && (
          <div className="hc-list">
            {/* 勾著的時候一定要畫出來，不然啟用中的都停用後就沒有地方取消 */}
            {(onlyEnabled || (withIssues.some((m) => !m.enabled) && withIssues.some((m) => m.enabled))) && (
              <div className="row">
                <label className="check"><input type="checkbox" checked={onlyEnabled} onChange={(e) => setOnlyEnabled(e.target.checked)} />只看啟用中</label>
              </div>
            )}
            {visibleIssues.length === 0 && leftover.length === 0 && <div className="empty small">{onlyEnabled && withIssues.length > 0 ? '啟用中的 MOD 沒有發現問題 👍' : '沒有發現會影響遊戲的問題 👍'}</div>}
            {(data.libraries || []).map((l) => (
              <div key={l.name} className="hc-item hc-lib">
                <b>{l.users.length} 個啟用中的 MOD 需要「{l.name}」才能套用貼圖，{l.provider ? `它在「${l.provider.name}」裡，但停用中` : '但沒有安裝'}</b>
                <small>{l.users.map((p) => byPath.get(p)?.name).filter(Boolean).join('、')}</small>
                {l.provider
                  ? l.provider.parentDisabled ? <small>它所在的分類資料夾停用中：在檔案總管把資料夾名稱開頭的 DISABLED_ 刪掉才會載入。</small>
                    : onEnable && <div><button className="btn small primary" disabled={busy || acted.has(l.provider.path)} onClick={() => once(onEnable)(byPath.get(l.provider.path) || l.provider)}>啟用「{l.provider.name}」</button></div>
                  : <small>到這些 MOD 的網頁看「前置需求」（Requirements），下載後裝進同一個遊戲。</small>}
              </div>
            ))}
            {GROUPS.map(([level, title, effect]) => {
              // 缺少前置的已經在上面集中列出，這裡不再每個 MOD 重複一次
              const rest = (m) => m.issues.filter((i) => i.level !== 'info' && !(i.kind === 'library' && data.libraries?.some((l) => l.name === i.library && l.users.includes(m.path))));
              const list = visibleIssues.filter((m) => m.level === level && rest(m).length);
              if (!list.length) return null;
              const badEnabled = level === 'bad' ? list.filter((m) => m.enabled) : [];
              return (
                <React.Fragment key={level}>
                  <div className="row">
                    <b className={`hc-level l-${level}`}>{title}（{list.length}）</b>
                    <span className="spacer" />
                    {badEnabled.length >= 2 && (
                      <button className="btn small" disabled={busy || working || rechecking} onClick={() => disableAllBad(badEnabled)}>一鍵停用全部（{badEnabled.length}）</button>
                    )}
                  </div>
                  <span className="card-meta">{effect}</span>
                  {list.map((m) => <IssueItem key={m.path} m={m} line={<ModLine m={m} />} issues={rest(m)} busy={busy || working || acted.has(m.path)} onApplyFix={() => applyFix(m)} />)}
                </React.Fragment>
              );
            })}
            {data.shaderFixes?.length > 0 && (
              <>
                <div className="row">
                  <b className="hc-level">ModHub 放進 ShaderFixes 的檔案（{data.shaderFixes.length}）</b>
                  <span className="spacer" />
                  {removableLeftover.length >= 2 && (
                    <button className="btn small" disabled={busy || working} onClick={removeAllLeftover}>一鍵移除殘留（{removableLeftover.length}）</button>
                  )}
                </div>
                {leftover.length > 0 && <span className="card-meta">停用或刪除 MOD 不會一起移除這些檔案，它們還在遊戲裡生效。不要的話按「移除」。</span>}
                {data.shaderFixes.map((f) => (
                  <div key={f.name} className="hc-item">
                    <div className="hc-mod">
                      <span className="hc-file" translate="no">{f.name}</span>
                      <small><span translate="no">{f.modName}</span>{f.mod === 'off' ? '・停用中，但這個檔案還在生效' : f.mod === 'gone' ? '・找不到這個 MOD，但這個檔案還在生效' : ''}{f.changed ? '・之後被改過' : ''}</small>
                      <span className="spacer" />
                      <button className="btn small" disabled={busy || working || f.changed} title={f.changed ? '內容和 ModHub 放的不同，請自己確認後處理' : ''} onClick={() => removeFix(f)}>移除</button>
                    </div>
                  </div>
                ))}
              </>
            )}
            {minor.length > 0 && (
              <>
                <button className="link" onClick={() => setShowMinor((v) => !v)}>{showMinor ? '▾' : '▸'} 不影響使用的小問題（{minor.length} 個 MOD）</button>
                {showMinor && <span className="card-meta">例如作者留下、但沒有任何地方用到的檔案設定。不用處理。</span>}
                {showMinor && minor.map((m) => <IssueItem key={m.path} m={m} line={<ModLine m={m} />} issues={m.issues} busy={busy || working || acted.has(m.path)} onApplyFix={() => applyFix(m)} />)}
              </>
            )}
          </div>
        )}
        {data && tab === 'dups' && (
          data.duplicates.length === 0 ? <div className="empty small">沒有重複安裝的 MOD</div> : (() => {
            const extraEnabledCount = visibleDups.reduce((n, g) => {
              const on = g.paths.filter((p) => byPath.get(p)?.enabled).length;
              return n + Math.max(0, on - 1);
            }, 0);
            const dupExtra = (m) => [
              formatSize(m.size),
              m.mtime ? new Date(m.mtime).toLocaleDateString() : '',
              m.origin?.url ? '已追蹤來源' : '',
            ].filter(Boolean).join(' · ');
            return (
              <div className="hc-list">
                <div className="row" style={{ alignItems: 'center', gap: 8 }}>
                  {sortedDups.some((g) => g.kind !== 'same' && g.paths.filter((p) => byPath.get(p)?.enabled).length <= 1) && (
                    <label className="check"><input type="checkbox" checked={onlyDupHot} onChange={(e) => setOnlyDupHot(e.target.checked)} />只看衝突或完全相同</label>
                  )}
                  <span className="spacer" />
                  {extraEnabledCount >= 2 && (
                    <button className="btn small" disabled={busy || working || rechecking} onClick={() => disableExtraDups(visibleDups)}>
                      一鍵停用重複啟用項（{extraEnabledCount}）
                    </button>
                  )}
                </div>
                {visibleDups.length === 0 && <div className="empty small">沒有衝突或完全相同的重複 MOD 👍</div>}
                {visibleDups.map((g) => {
                  const groupMods = g.paths.map((p) => byPath.get(p)).filter(Boolean);
                  const onCount = groupMods.filter((m) => m.enabled).length;
                  return (
                    <div key={g.paths.join('|')} className="hc-item">
                      <div className="row" style={{ alignItems: 'center', gap: 8 }}>
                        <b className="hc-reason">{g.reason}</b>
                        <span className="spacer" />
                        {onCount > 1 && (
                          <button className="btn small ghost" disabled={busy || working || rechecking} onClick={() => disableExtraDups([g], '重複 MOD 只留最新')}>
                            只留最新（停用其餘 {onCount - 1}）
                          </button>
                        )}
                      </div>
                      <span className="card-meta">{g.kind === 'same'
                        ? '留一份就好（刪除會移到資源回收筒）。'
                        : onCount > 1 ? '同時啟用會互相搶，建議只開一個；不同配色想留著可以停用。' : '目前沒有同時啟用，不會互相影響；想留著換就不用處理。'}</span>
                      {groupMods.map((m) => <ModLine key={m.path} m={m} extra={dupExtra(m)} />)}
                    </div>
                  );
                })}
              </div>
            );
          })()
        )}
        {data && tab === 'size' && (
          <div className="hc-list">
            <span className="card-meta">共 {data.mods.length} 個 MOD、{formatSize(data.totalSize)}（含停用中的）· 點分類可篩選下方清單</span>
            <b>分類</b>
            {data.categories.slice(0, 15).map((c) => {
              const active = sizeCat === c.category;
              return (
                <div
                  key={c.category}
                  className={`hc-bar ${active ? 'active' : ''}`}
                  role="button"
                  tabIndex={0}
                  style={{ cursor: 'pointer', opacity: sizeCat && !active ? 0.55 : 1 }}
                  onClick={() => setSizeCat(active ? '' : c.category)}
                  onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); setSizeCat(active ? '' : c.category); } }}
                >
                  <span className="hc-bar-label">{c.categoryTw || c.category}</span>
                  <span className="hc-bar-track"><span style={{ width: `${Math.max(2, (c.size / maxCat) * 100)}%` }} /></span>
                  <small>{formatSize(c.size)} · {c.count} 個</small>
                </div>
              );
            })}
            {offSize > 0 && canArchive && (
              <div className="info-box archive-hint">
                停用中的 MOD 佔了 {formatSize(offSize)}。<button className="link" onClick={() => setTab('archive')}>封存久沒用的 →</button>
              </div>
            )}
            <div className="row" style={{ alignItems: 'center', gap: 10 }}>
              <b>最大的 MOD{sizeCat ? `（${data.categories.find((c) => c.category === sizeCat)?.categoryTw || sizeCat}）` : ''}</b>
              {sizeCat && <button className="link" onClick={() => setSizeCat('')}>顯示全部</button>}
              <span className="spacer" />
              {offSize > 0 && (
                <label className="check"><input type="checkbox" checked={sizeDisabledOnly} onChange={(e) => setSizeDisabledOnly(e.target.checked)} />只看停用中</label>
              )}
            </div>
            {bySize.length === 0 ? <div className="empty small">沒有符合條件的 MOD</div> : bySize.map((m) => <ModLine key={m.path} m={m} extra={`${formatSize(m.size)} · ${m.files} 個檔案`} />)}
          </div>
        )}
        <div className="row end"><button className="btn" onClick={onClose}>關閉</button></div>
      </div>
    </div>
  );
}

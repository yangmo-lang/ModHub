import { locale } from './i18n/index.js';
import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { useDialog } from './lib/useDialog.js';
import { presetDiff } from './lib/localMods.js';
import { errText } from './lib/errText.js';
import { fixesNow } from './lib/fixLeftover.js';

const api = window.modhub;
const when = (t) => (t ? new Date(t).toLocaleString(locale()) : '');

/** 預覽清單：最多列 12 個，其餘收合 */
function KeyList({ title, keys, kind, labelOf }) {
  const [open, setOpen] = useState(false);
  if (!keys.length) return null;
  const shown = open ? keys : keys.slice(0, 12);
  return (
    <div className={`ps-keys ${kind}`}>
      <b>{title}（{keys.length}）</b>
      <ul>{shown.map((k) => <li key={k} title={k} translate="no">{labelOf ? labelOf(k) : k}</li>)}</ul>
      {keys.length > 12 && <button className="link" onClick={() => setOpen((v) => !v)}>{open ? '收起' : `顯示全部 ${keys.length} 個`}</button>}
    </div>
  );
}

/** 預設組合：把目前「哪些 MOD 啟用」存起來，之後一鍵切換 */
export default function Presets({ gameId, gameName, enabledCount, mods = [], onClose, onApplied, showToast }) {
  const [list, setList] = useState(null);
  const [name, setName] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const [renaming, setRenaming] = useState(null); // { id, name, was }
  const [expanded, setExpanded] = useState(null); // 展開檢視內容的組合 id
  const [confirm, setConfirm] = useState(null); // { preset, plan }
  const [importing, setImporting] = useState(null); // { name, was, items }
  const closeOrBack = () => {
    if (busy) return;
    if (importing) { setImporting(null); return; }
    if (confirm) { setConfirm(null); return; }
    onClose();
  };
  const dlg = useDialog({ onClose: busy ? null : closeOrBack, label: `${gameName} 的組合`, dirty: () => Boolean(name.trim() || (renaming && renaming.name !== renaming.was) || (importing && importing.name !== importing.was)) });

  const refresh = useCallback(() => api.presetList(gameId).then(setList).catch((e) => setErr(errText(e))), [gameId]);
  useEffect(() => { refresh(); }, [refresh]);

  const run = async (fn) => {
    setBusy(true);
    setErr('');
    try { return await fn(); } catch (e) { setErr(errText(e)); return undefined; } finally { setBusy(false); refresh(); }
  };

  const create = () => run(async () => {
    const p = await api.presetCreate(gameId, name);
    setName('');
    showToast(`已儲存組合「${p.name}」（${p.count} 個啟用的 MOD）`);
  });
  const overwrite = (p) => {
    if (!window.confirm(`用目前的啟用狀態（${enabledCount} 個 MOD）覆蓋「${p.name}」？`)) return;
    run(async () => { await api.presetUpdate(gameId, p.id, { capture: true }); showToast(`已更新組合「${p.name}」`); });
  };
  const rename = () => run(async () => {
    await api.presetUpdate(gameId, renaming.id, { name: renaming.name });
    setRenaming(null);
  });
  const remove = (p) => {
    if (!window.confirm(`刪除組合「${p.name}」？（只刪除組合紀錄，不會動到 MOD 檔案）`)) return;
    run(() => api.presetRemove(gameId, p.id));
  };
  const preview = (p) => run(async () => setConfirm({ preset: p, plan: await api.presetPreview(gameId, p.id) }));
  const apply = () => run(async () => {
    const fixes = fixesNow(gameId);
    const r = await api.presetApply(gameId, confirm.preset.id);
    setConfirm(null);
    onApplied(confirm.preset, r, fixes);
  });

  const share = (p) => run(async () => {
    const r = await api.presetExport(gameId, p.id);
    if (r) showToast(`已匯出「${p.name}」到 ${r.file}（${r.count} 個 MOD，${r.withSource} 個有線上來源可以讓對方一鍵下載）`);
  });
  const pickImport = () => run(async () => {
    const r = await api.presetImportPick(gameId);
    if (r) setImporting({ ...r, was: r.name });
  });
  const createImported = () => run(async () => {
    const p = await api.presetImportCreate(gameId, importing.name);
    setImporting(null);
    showToast(`已建立組合「${p.name}」（${p.count} 個 MOD）`);
  });
  // 先建立再下載：只下載就關掉的話，組合要重新匯入；裝好後套用時會自己對上
  const createAndDownload = () => run(async () => {
    const todo = importing.items.filter((m) => m.status === 'download');
    const p = await api.presetImportCreate(gameId, importing.name);
    setImporting(null);
    let ok = 0;
    const fails = [];
    for (const m of todo) {
      try {
        const r = await api.onlineDownloadOrigin(gameId, m.origin);
        if (r?.needsBrowser && r.pageUrl) api.openExternal(r.pageUrl);
        ok++;
      } catch (e) { fails.push(`${m.name}：${errText(e)}`); }
    }
    showToast(fails.length ? `已建立「${p.name}」，開始下載 ${ok} 個，${fails.length} 個失敗：${fails[0]}` : `已建立「${p.name}」，開始下載 ${ok} 個 MOD，下載完會請你確認安裝位置`, fails.length ? 'error' : 'info');
  });

  const [showAllKeys, setShowAllKeys] = useState(false);
  const diffById = useMemo(() => {
    const map = new Map();
    if (Array.isArray(list)) for (const p of list) map.set(p.id, presetDiff(p, mods));
    return map;
  }, [list, mods]);

  /** 和目前狀態比：是不是現在這一組、差幾個 */
  const now = (p) => {
    const d = diffById.get(p.id);
    if (!d) return null;
    const gone = d.missing ? `，${d.missing} 個已經找不到` : '';
    return d.diff ? <span className="card-meta"> · 和目前差 {d.diff} 個{gone}</span> : <span className="ps-now"> · ✓ 目前{gone}</span>;
  };
  const nothingToDo = confirm && !confirm.plan.toEnable.length && !confirm.plan.toDisable.length;
  const modByKey = useMemo(() => new Map((mods || []).map((m) => [m.key, m])), [mods]);
  const labelOf = (k) => {
    const m = modByKey.get(k);
    if (!m) return k;
    const cat = m.categoryTw || m.category;
    return cat && cat !== '未分類' ? `${cat} / ${m.name}` : m.name;
  };
  const isEnter = (e) => e.key === 'Enter' && !e.nativeEvent.isComposing && e.keyCode !== 229;

  return (
    <div className="modal-bg" onClick={busy ? undefined : onClose}>
      <div className="modal presets" onClick={(e) => e.stopPropagation()} {...dlg}>
        <h3>預設組合 · {gameName}</h3>
        {importing ? (
          <ImportView importing={importing} setImporting={setImporting} busy={busy} err={err}
            onCreate={createImported} onDownload={createAndDownload} onCancel={() => setImporting(null)} />
        ) : confirm ? (
          <>
            <p className="ps-hint">套用「{confirm.preset.name}」：組合裡的 MOD 會啟用，其他 MOD 會停用（只改資料夾名稱的 DISABLED_ 前綴，可以隨時切回）。</p>
            {nothingToDo ? (
              <div className="empty small">目前狀態已經和這個組合相同</div>
            ) : (
              <div className="ps-plan">
                <KeyList title="會啟用" keys={confirm.plan.toEnable} kind="on" labelOf={labelOf} />
                <KeyList title="會停用" keys={confirm.plan.toDisable} kind="off" labelOf={labelOf} />
              </div>
            )}
            <KeyList title="找不到（已刪除或改名，會略過）" keys={confirm.plan.missing} kind="missing" labelOf={labelOf} />
            {!nothingToDo && !confirm.preset.auto && <small className="card-meta">套用前會自動記下目前狀態，存成「套用前的狀態」（目前就是某個存好的組合時不另外記）。</small>}
            {err && <div className="error-text">{err}</div>}
            <div className="row end">
              <button className="btn ghost" onClick={() => setConfirm(null)} disabled={busy}>返回</button>
              {!nothingToDo && <button className="btn primary" onClick={apply} disabled={busy}>{busy ? '套用中…' : '套用'}</button>}
            </div>
          </>
        ) : (
          <>
            <p className="ps-hint">把目前「哪些 MOD 啟用」存成組合，之後一鍵切換。套用後到遊戲內按 F10 重新載入。</p>
            <div className="row">
              <input placeholder="組合名稱，例如：日常、拍照用" value={name} maxLength={60}
                onChange={(e) => setName(e.target.value)} onKeyDown={(e) => { if (isEnter(e) && name.trim() && !busy) create(); }} />
              <button className="btn primary" onClick={create} disabled={busy || !name.trim()}>儲存目前狀態（{enabledCount} 個啟用）</button>
            </div>
            {err && <div className="error-text">{err}</div>}
            <div className="ps-list">
              {list === null ? <div className="empty small">載入中…</div>
                : list.length === 0 ? <div className="empty small">還沒有組合</div>
                  : list.map((p) => {
                    const isOpen = expanded === p.id;
                    const d = diffById.get(p.id);
                    const isCurrent = Boolean(d && d.diff === 0);
                    const keysToShow = isOpen ? (showAllKeys ? p.keys : p.keys.slice(0, 12)) : [];
                    return (
                    <div key={p.id} className={`ps-item ${p.auto ? 'auto' : ''} ${isOpen ? 'expanded' : ''}`}>
                      <div className="ps-row-top">
                        <div className="ps-text">
                          {renaming?.id === p.id ? (
                            <div className="row">
                              <input autoFocus value={renaming.name} maxLength={60} onChange={(e) => setRenaming({ ...renaming, name: e.target.value })}
                                onKeyDown={(e) => { if (isEnter(e) && renaming.name.trim() && !busy) rename(); if (e.key === 'Escape') { e.preventDefault(); setRenaming(null); } }} />
                              <button className="btn small" onClick={rename} disabled={busy || !renaming.name.trim()}>確定</button>
                              <button className="link" onClick={() => setRenaming(null)}>取消</button>
                            </div>
                          ) : (
                            <b><span translate="no">{p.name}</span>{p.auto && <span className="badge manual">自動</span>}</b>
                          )}
                          <small>{p.count} 個 MOD · {p.auto ? '上次套用組合前' : '更新於'} {when(p.updatedAt)}{now(p)}</small>
                        </div>
                        <div className="ps-actions">
                          <button className={`btn small ${isCurrent ? 'ghost' : 'primary'}`} onClick={() => preview(p)} disabled={busy || isCurrent}>
                            {isCurrent ? '已套用' : '套用…'}
                          </button>
                          {p.keys?.length > 0 && <button className="link" onClick={() => { setExpanded(isOpen ? null : p.id); setShowAllKeys(false); }}>{isOpen ? '收起' : '內容'}</button>}
                          {!p.auto && <button className="link" onClick={() => overwrite(p)} disabled={busy} title="用目前的啟用狀態覆蓋這個組合">覆蓋</button>}
                          {!p.auto && <button className="link" onClick={() => setRenaming({ id: p.id, name: p.name, was: p.name })} disabled={busy}>改名</button>}
                          {!p.auto && <button className="link" onClick={() => share(p)} disabled={busy} title="匯出成檔案給別人；裡面記了每個 MOD 的線上來源">分享</button>}
                          <button className="link danger" onClick={() => remove(p)} disabled={busy}>刪除</button>
                        </div>
                      </div>
                      {isOpen && (
                        <>
                          <ul className="ps-keys">
                            {keysToShow.map((k) => {
                              const m = modByKey.get(k);
                              return (
                                <li key={k} className={m ? (m.enabled ? 'on' : 'off') : 'missing'} title={k} translate="no">
                                  {labelOf(k)}{!m ? <small>（找不到）</small> : m.enabled ? <small>（目前啟用）</small> : <small>（目前停用）</small>}
                                </li>
                              );
                            })}
                          </ul>
                          {p.keys.length > 12 && (
                            <button type="button" className="link" style={{ alignSelf: 'flex-start' }} onClick={() => setShowAllKeys((v) => !v)}>
                              {showAllKeys ? '收起部分項目' : `顯示全部（共 ${p.keys.length} 個）`}
                            </button>
                          )}
                        </>
                      )}
                    </div>
                    );
                  })}
            </div>
            <div className="row end">
              <button className="btn" onClick={pickImport} disabled={busy} title="匯入別人用「分享」匯出的組合檔">匯入別人的組合…</button>
              <span className="spacer" />
              <button className="btn ghost" onClick={onClose}>關閉</button>
            </div>
          </>
        )}
      </div>
    </div>
  );
}

const STATUS = { have: '已有', download: '可下載', missing: '找不到' };

/** 匯入分享的組合：列出本機已有、可以下載、找不到的 MOD */
export function ImportView({ importing, setImporting, busy, err, onCreate, onDownload, onCancel }) {
  const count = (k) => importing.items.filter((m) => m.status === k).length;
  const order = { download: 0, missing: 1, have: 2 };
  const items = [...importing.items].sort((a, b) => order[a.status] - order[b.status]);
  return (
    <>
      <p className="ps-hint">別人分享的組合：本機已有 {count('have')} 個、可以從線上下載 {count('download')} 個、找不到 {count('missing')} 個（沒有線上來源，要自己找）。</p>
      <label>組合名稱
        <input value={importing.name} maxLength={50} onChange={(e) => setImporting({ ...importing, name: e.target.value })} />
      </label>
      <div className="ps-import-list">
        {items.map((m) => (
          <div key={m.key} className={`ps-import-row st-${m.status}`}>
            <span className="ps-st">{STATUS[m.status]}</span>
            <span className="ps-name" title={m.key}><span translate="no">{m.name}</span>{m.category ? <small> · {m.category}</small> : null}</span>
            {m.status === 'have' && m.localName !== m.name && <small className="muted" translate="no">→ {m.localName}</small>}
            {m.origin?.url && <button className="link" onClick={() => window.modhub.openExternal(m.origin.url)}>網頁</button>}
          </div>
        ))}
      </div>
      <small className="card-meta">下載完照平常的流程確認安裝位置。建立的組合包含所有 MOD；還沒裝的在套用時會列為找不到，裝好後會自動對上。</small>
      {err && <div className="error-text">{err}</div>}
      <div className="row end">
        <button className="btn ghost" onClick={onCancel} disabled={busy}>取消</button>
        {count('download') > 0 && <button className="btn primary" onClick={onDownload} disabled={busy || !importing.name.trim()}>建立並下載缺少的 {count('download')} 個</button>}
        <button className={`btn ${count('download') > 0 ? '' : 'primary'}`} onClick={onCreate} disabled={busy || !importing.name.trim()}>建立組合</button>
      </div>
    </>
  );
}

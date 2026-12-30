import React, { useEffect, useRef, useState } from 'react';
import useOdReload from './useOdReload.js';
import { api, errText, GearButton, MoveButtons } from './common.jsx';

/**
 * 絕區零一條龍的任務清單（讀寫 OneDragon 的 one_dragon\_group.yml）：勾選要跑的任務、調整順序
 * detail(task, idx) → 該任務的設定元件（有的話顯示 ⚙ 展開）；compact = 精簡（不顯示排序按鈕）
 */
export default function OneDragonTasks({ compact = false, detail = null }) {
  const [data, setData] = useState(null);
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  const [open, setOpen] = useState(null); // 展開設定的任務 id
  const [q, setQ] = useState('');
  const [onlyOn, setOnlyOn] = useState(false);
  const [dragId, setDragId] = useState(null);
  const [overId, setOverId] = useState(null);

  const seq = useRef(0); // 較早送出的讀取比較晚回來時不能蓋掉新的
  const saving = useRef(false);
  const load = (idx) => {
    const n = ++seq.current;
    return api.odTasks(idx).then((d) => { if (n === seq.current) { setData(d); setErr(''); } }).catch((e) => { if (n === seq.current) setErr(errText(e)); });
  };
  useEffect(() => { load(); }, []);
  const root = useOdReload(() => load(data?.idx ?? undefined), saving);

  if (!data) return err ? <div className="error-text">{err}</div> : <div className="card-meta">讀取一條龍任務…</div>;
  if (!data.found) return <div className="card-meta">找不到 OneDragon，請在上方指定 OneDragon 資料夾。</div>;
  if (data.idx == null) return <div className="card-meta">{data.note || '還沒有帳號實例'}</div>;

  /** 只把這次的改動套到檔案裡最新的清單：畫面上的可能是舊的，整份存回去會蓋掉在 OneDragon 裡改的 */
  const change = async (fn) => {
    const prev = data.tasks;
    seq.current += 1;
    saving.current = true;
    setData({ ...data, tasks: fn(prev) });
    setBusy(true);
    try {
      const fresh = (await api.odTasks(data.idx)).tasks;
      const r = await api.odSetTasks(data.idx, fn(fresh).map((t) => ({ id: t.id, enabled: t.enabled })));
      setData((d) => ({ ...d, ...r }));
      setErr('');
    } catch (e) {
      setData((d) => ({ ...d, tasks: prev }));
      setErr(errText(e));
    } finally { saving.current = false; setBusy(false); }
  };
  const toggle = ({ id, enabled }) => change((list) => list.map((t) => (t.id === id ? { ...t, enabled: !enabled } : t)));
  const move = (id, d) => change((list) => {
    const i = list.findIndex((t) => t.id === id);
    const next = [...list];
    if (i >= 0 && next[i + d]) [next[i], next[i + d]] = [next[i + d], next[i]];
    return next;
  });
  const moveTo = (fromId, toIndex) => change((list) => {
    const i = list.findIndex((t) => t.id === fromId);
    if (i < 0 || toIndex < 0 || toIndex >= list.length || i === toIndex) return list;
    const next = [...list];
    const [item] = next.splice(i, 1);
    next.splice(toIndex, 0, item);
    return next;
  });
  const setAll = (on) => change((list) => list.map((t) => ({ ...t, enabled: on })));
  const on = data.tasks.filter((t) => t.enabled).length;
  const qq = q.trim().toLowerCase();
  const filtering = Boolean(qq || onlyOn);
  const shown = data.tasks.filter((t) => (!onlyOn || t.enabled) && (!qq || `${t.name} ${t.id}`.toLowerCase().includes(qq)));

  return (
    <div ref={root} className={`od-tasks ${compact ? 'compact' : ''}`}>
      <div className="od-tasks-head">
        <span>一條龍任務（{on}/{data.tasks.length}）</span>
        {data.instances.length > 1 && (
          <select className="sel" value={data.idx} disabled={busy} onChange={(e) => load(Number(e.target.value))} title="OneDragon 的帳號實例">
            {data.instances.map((i) => <option key={i.idx} value={i.idx}>{i.name}</option>)}
          </select>
        )}
        {!compact && (
          <>
            <span className="spacer" />
            <button className="link" disabled={busy} onClick={() => load(data.idx)}>重新讀取</button>
            {api.odOpenConfigDir && <button className="link" onClick={() => api.odOpenConfigDir().catch((e) => setErr(errText(e)))}>開啟設定檔位置</button>}
          </>
        )}
      </div>
      {!compact && (
        <div className="od-task-tools">
          <input className="search od-task-search" placeholder="搜尋任務…" value={q} onChange={(e) => setQ(e.target.value)} aria-label="搜尋任務" />
          <label className="check"><input type="checkbox" checked={onlyOn} onChange={(e) => setOnlyOn(e.target.checked)} />只看已啟用</label>
          <button type="button" className="link" disabled={busy || on === data.tasks.length} onClick={() => setAll(true)}>全選</button>
          <button type="button" className="link" disabled={busy || on === 0} onClick={() => setAll(false)}>全不選</button>
        </div>
      )}
      <div className="od-task-list">
        {shown.map((t) => {
          const i = data.tasks.findIndex((x) => x.id === t.id);
          const extra = detail && open === t.id ? detail(t, data.idx) : null;
          const hasDetail = Boolean(detail && detail(t, data.idx));
          const canDrag = !compact && !busy && !filtering;
          return (
          <React.Fragment key={t.id}>
          <div
            className={`od-task ${t.enabled ? 'on' : ''} ${open === t.id ? 'open' : ''} ${dragId === t.id ? 'dragging' : ''} ${overId === t.id && dragId !== t.id ? 'drop-over' : ''}`}
            draggable={canDrag}
            onDragStart={(e) => { if (!canDrag) return; setDragId(t.id); e.dataTransfer.effectAllowed = 'move'; }}
            onDragOver={(e) => { if (!dragId || dragId === t.id) return; e.preventDefault(); setOverId(t.id); }}
            onDrop={(e) => { e.preventDefault(); if (dragId && dragId !== t.id) moveTo(dragId, i); setDragId(null); setOverId(null); }}
            onDragEnd={() => { setDragId(null); setOverId(null); }}
          >
            {canDrag && <span className="drag-grip" title="拖曳調整順序" aria-hidden="true">⋮⋮</span>}
            <label className="check" title={t.id}>
              <input type="checkbox" checked={t.enabled} disabled={busy} onChange={() => toggle(t)} />
              {t.name}
            </label>
            {!compact && (
              <span className="od-move">
                {hasDetail && <GearButton open={open === t.id} onClick={() => setOpen(open === t.id ? null : t.id)} />}
                <MoveButtons index={i} count={data.tasks.length} disabled={busy} onMove={(_i, d) => move(t.id, d)} onTop={() => moveTo(t.id, 0)} />
              </span>
            )}
          </div>
          {extra && <div className="od-task-detail">{extra}</div>}
          </React.Fragment>
          );
        })}
        {shown.length === 0 && <div className="card-meta">沒有符合的任務</div>}
      </div>
      {!data.exists && (
        <span className="card-meta">{data.migrated ? '已從 OneDragon 舊版設定讀出；' : '這個帳號實例還沒有一條龍設定；'}勾選或調整順序後 ModHub 會自動建立。</span>
      )}
      {err && <div className="error-text">{err}</div>}
      {!compact && <span className="card-meta">勾選與順序直接寫回 OneDragon 的設定（{'config\\<實例>\\one_dragon\\_group.yml'}，第一次會先備份）。有 ⚙ 的任務可以在這裡調整細項（OneDragon 設定畫面上的項目，寫回它的 one_dragon\&lt;任務&gt;.yml，第一次會先備份）；預備編隊成員、自動戰鬥與挑戰配置的內容仍在 OneDragon 裡編輯。</span>}
    </div>
  );
}

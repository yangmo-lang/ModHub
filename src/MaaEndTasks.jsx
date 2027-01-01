import React, { useCallback, useEffect, useState } from 'react';
import useSaveQueue from './lib/useSaveQueue.js';
import { loadWithRunning } from './lib/loadWithRunning.js';
import { api, errText, GearButton, MoveButtons } from './common.jsx';
import { MaaEndEssenceSummary, useEssence } from './Essence.jsx';

const YES = ['Yes', 'yes', 'Y', 'y'];
const valueOf = (def, v) => (v && v.type === def.type ? v : def.dflt);

/** 目前值下有子選項的 case（與 MaaEnd 相同：switch / select 一個，checkbox 可能多個） */
function activeCases(def, v) {
  const cases = def.cases || [];
  if (def.type === 'checkbox') return cases.filter((c) => v.caseNames.includes(c.name) && c.option?.length);
  if (def.type === 'switch') return cases.filter((c) => (v.value ? YES : ['No', 'no', 'N', 'n']).includes(c.name) && c.option?.length).slice(0, 1);
  if (def.type === 'select') return cases.filter((c) => c.name === v.caseName && c.option?.length).slice(0, 1);
  return [];
}

const short = (s) => String(s || '').replace(/[#*_`>]/g, '').replace(/\s+/g, ' ').trim();

/**
 * 複選。MaaEnd 有些選項限制項數（例如基質刷取的地點剛好要 3 項）：想換一項必須先取消再勾選，
 * 中途項數不符時先留在畫面上不存，項數對了才寫進 MaaEnd。
 */
export function MultiField({ def, value, busy, onSave, tip }) {
  const [draft, setDraft] = useState(null);
  const names = def.cases.map((c) => c.name);
  const picked = draft || value;
  const min = def.min_count || 0;
  const max = def.max_count || 0;
  const apply = (next) => {
    if (next.length < min || (max && next.length > max)) { setDraft(next); return; }
    setDraft(null);
    onSave(next);
  };
  const limit = min && min === max ? `（選 ${min} 項）` : [min > 1 && `至少 ${min} 項`, max && `最多 ${max} 項`].filter(Boolean).join('、').replace(/^(.+)$/, '（$1）');
  const off = picked.length < min ? `還要再選 ${min - picked.length} 項` : max && picked.length > max ? `要取消 ${picked.length - max} 項` : '';
  return (
    <div className="me-opt-multi" title={tip}>
      <span className="me-opt-label">{def.label}{limit}</span>
      <div className="me-opt-cases">
        {def.cases.map((c) => (
          <label key={c.name} className="check" title={short(c.description)}>
            <input type="checkbox" checked={picked.includes(c.name)} disabled={busy} onChange={(e) => apply(names.filter((n) => (n === c.name ? e.target.checked : picked.includes(n))))} />{c.label}
          </label>
        ))}
      </div>
      <span className="me-opt-all">
        {(!max || max >= names.length) && <button className="link" disabled={busy} onClick={() => apply(names)}>全選</button>}
        {!min && <button className="link" disabled={busy} onClick={() => apply([])}>全不選</button>}
        {draft && <button className="link" disabled={busy} onClick={() => setDraft(null)}>復原</button>}
      </span>
      {draft && <span className="error-text" role="status">還沒儲存：{off}</span>}
    </div>
  );
}

/** 一個選項（含子選項，遞迴） */
function OptionField({ k, ctx, depth = 0 }) {
  const def = ctx.options[k];
  const [draft, setDraft] = useState(null);
  if (!def) return null;
  if (def.controller && ctx.controller && !def.controller.includes(ctx.controller)) return null;
  if (def.resource && ctx.resource && !def.resource.includes(ctx.resource)) return null;
  const v = valueOf(def, ctx.values[k]);
  const set = (nv, soft) => ctx.save(k, nv, soft);
  const tip = short(def.description);
  let field;
  if (def.type === 'switch') {
    field = <label className="check me-opt-label" title={tip}><input type="checkbox" checked={v.value} disabled={ctx.busy} onChange={(e) => set({ type: 'switch', value: e.target.checked })} />{def.label}</label>;
  } else if (def.type === 'select') {
    field = (
      <label className="inline me-opt-label" title={tip}>{def.label}
        <select className="sel" value={v.caseName} disabled={ctx.busy} onChange={(e) => set({ type: 'select', caseName: e.target.value })}>
          {def.cases.map((c) => <option key={c.name} value={c.name} title={short(c.description)}>{c.label}</option>)}
        </select>
      </label>
    );
  } else if (def.type === 'checkbox') {
    field = <MultiField def={def} value={v.caseNames} busy={ctx.busy} tip={tip} onSave={(caseNames) => set({ type: 'checkbox', caseNames })} />;
  } else if (def.type === 'input') {
    const values = draft || v.values;
    const commit = () => { if (draft && JSON.stringify(draft) !== JSON.stringify(v.values)) set({ type: 'input', values: draft }, true); setDraft(null); };
    field = (
      <div className="me-opt-inputs" title={tip}>
        {def.inputs.length > 1 && <span className="me-opt-label">{def.label}</span>}
        {def.inputs.map((i) => (
          <label key={i.name} className="inline me-opt-label" title={short(i.description) || tip}>
            {def.inputs.length > 1 ? i.label : def.label}
            {i.password
              ? <span className="card-meta">（密碼欄位請在 MaaEnd 裡設定）</span>
              : <input className={i.pipeline_type === 'int' ? 'me-num' : 'me-text'} value={values[i.name] ?? ''} disabled={ctx.busy}
                  placeholder={i.default} onChange={(e) => setDraft({ ...values, [i.name]: e.target.value })} onBlur={commit}
                  onKeyDown={(e) => { if (e.key === 'Enter') e.currentTarget.blur(); }} />}
          </label>
        ))}
      </div>
    );
  } else {
    field = <span className="card-meta me-opt-label">{def.label}：請在 MaaEnd 裡設定</span>;
  }
  return (
    <div className={`me-opt ${depth ? 'nested' : ''}`}>
      {field}
      {activeCases(def, v).flatMap((c) => c.option).map((sub) => <OptionField key={sub} k={sub} ctx={ctx} depth={depth + 1} />)}
    </div>
  );
}

/**
 * 終末地 MaaEnd 的任務清單（讀寫 MaaEnd 的 config\mxu-MaaEnd.json）：勾選、排序、新增 / 移除任務、每個任務的選項
 * 啟動遊戲的前置任務與切換帳號不顯示
 */
export default function MaaEndTasks({ instanceId, instanceName, onPickWeapons, reloadKey = 0 }) {
  const [data, setData] = useState(null);
  const [err, setErr] = useState('');
  const { busy, run, saving } = useSaveQueue();
  const [open, setOpen] = useState(null);
  const [adding, setAdding] = useState('');
  const [q, setQ] = useState('');
  const [onlyOn, setOnlyOn] = useState(false);
  const [dragId, setDragId] = useState(null);
  const [overId, setOverId] = useState(null);
  const hasEssence = Boolean(data?.tasks?.some((t) => t.name === 'AutoEssence'));
  const ess = useEssence('EFMI', hasEssence);

  const load = useCallback((keepErr = false) => loadWithRunning(api.meTasks(instanceId), api.meRunning, setData).then(() => { if (!keepErr) setErr(''); }).catch((e) => setErr(errText(e))), [instanceId]);
  const { reload: reloadEss } = ess;
  useEffect(() => {
    setData(null);
    setOpen(null);
    if (!instanceId) return undefined;
    load();
    reloadEss();
    const onFocus = () => load(true); // 使用者可能剛在 MaaEnd 裡改過，或剛關掉 MaaEnd
    window.addEventListener('focus', onFocus);
    return () => window.removeEventListener('focus', onFocus);
  }, [instanceId, load, reloadEss]);

  useEffect(() => {
    if (instanceId && reloadKey > 0) load(true);
  }, [reloadKey, instanceId, load]);

  if (!instanceId) return <span className="card-meta">MaaEnd 裡還沒有實例：請先打開 MaaEnd，建立實例（分頁）。</span>;
  if (!data) return err ? <div className="error-text">{err}</div> : <div className="card-meta">讀取 MaaEnd 任務…</div>;

  const act = (fn, after, soft = false) => {
    if (!saving.current) setErr(''); // 排在後面的那筆存成功，不能把前一筆的錯誤清掉
    return run(async () => {
      try {
        const r = await fn();
        if (saving.current === 1) setData(r); // 後面還有沒存的，等最後一筆的回應
        ess.reload(); after?.();
      } catch (e) { setErr(errText(e)); load(true); }
    }, soft);
  };
  const saveOption = (id, k, v, soft) => {
    // 先反映在畫面上：同一個選項有好幾格時，接著填的那一格才不會把剛改的蓋回去
    setData((d) => ({ ...d, tasks: d.tasks.map((x) => (x.id === id ? { ...x, values: { ...x.values, [k]: v } } : x)) }));
    return act(() => api.meSetOption(instanceId, id, k, v), null, soft);
  };
  const saveList = (next) => {
    setData({ ...data, tasks: next });
    act(() => api.meSetTasks(instanceId, next.map((t) => ({ id: t.id, enabled: t.enabled }))));
  };
  const toggle = (i) => saveList(data.tasks.map((t, k) => (k === i ? { ...t, enabled: !t.enabled } : t)));
  const move = (i, d) => {
    const j = i + d;
    if (j < 0 || j >= data.tasks.length) return;
    const next = [...data.tasks];
    [next[i], next[j]] = [next[j], next[i]];
    saveList(next);
  };
  const moveTo = (fromIdx, toIdx) => {
    if (fromIdx < 0 || toIdx < 0 || toIdx >= data.tasks.length || fromIdx === toIdx) return;
    const next = [...data.tasks];
    const [item] = next.splice(fromIdx, 1);
    next.splice(toIdx, 0, item);
    saveList(next);
  };
  const setAll = (onFlag) => saveList(data.tasks.map((t) => ({ ...t, enabled: onFlag })));
  const on = data.tasks.filter((t) => t.enabled).length;
  const qq = q.trim().toLowerCase();
  const filtering = Boolean(qq || onlyOn);
  const shown = data.tasks.filter((t) => (!onlyOn || t.enabled) && (!qq || `${t.label} ${t.name}`.toLowerCase().includes(qq)));
  const groupLabel = Object.fromEntries((data.groups || []).map((g) => [g.name, g.label]));
  const byGroup = new Map();
  for (const a of data.available) {
    const g = groupLabel[a.group] || '其他';
    if (!byGroup.has(g)) byGroup.set(g, []);
    byGroup.get(g).push(a);
  }

  return (
    <div className="od-tasks">
      <div className="od-tasks-head">
        <span>「{instanceName}」的任務（{on}/{data.tasks.length}）</span>
        <div className="spacer" />
        <button className="link" disabled={busy} onClick={() => { load(); ess.reload(); }}>重新讀取</button>
        <button className="link" onClick={() => api.meOpenConfigDir().catch((e) => setErr(errText(e)))}>開啟設定檔位置</button>
      </div>
      {data.running && <div className="error-text">MaaEnd 正在執行：要調整任務請先關閉 MaaEnd（它關閉時會用自己記憶體裡的設定蓋掉這裡的修改）。關閉後回到這個視窗會自動重新讀取。</div>}
      <div className="od-task-tools">
        <input className="search od-task-search" placeholder="搜尋任務…" value={q} onChange={(e) => setQ(e.target.value)} aria-label="搜尋任務" />
        <label className="check"><input type="checkbox" checked={onlyOn} onChange={(e) => setOnlyOn(e.target.checked)} />只看已啟用</label>
        <button type="button" className="link" disabled={busy || data.running || on === data.tasks.length} onClick={() => setAll(true)}>全選</button>
        <button type="button" className="link" disabled={busy || data.running || on === 0} onClick={() => setAll(false)}>全不選</button>
      </div>
      <div className="od-task-list">
        {shown.map((t) => {
          const i = data.tasks.findIndex((x) => x.id === t.id);
          const isOpen = open === t.id;
          const canDrag = !busy && !data.running && !filtering;
          const ctx = { options: data.options, values: t.values, controller: data.controller, resource: data.resource, busy: busy || data.running, save: (k, v, soft) => saveOption(t.id, k, v, soft) };
          return (
            <React.Fragment key={t.id}>
              <div
                className={`od-task ${t.enabled ? 'on' : ''} ${isOpen ? 'open' : ''} ${dragId === t.id ? 'dragging' : ''} ${overId === t.id && dragId !== t.id ? 'drop-over' : ''}`}
                draggable={canDrag}
                onDragStart={(e) => { if (!canDrag) return; setDragId(t.id); e.dataTransfer.effectAllowed = 'move'; }}
                onDragOver={(e) => { if (!dragId || dragId === t.id) return; e.preventDefault(); setOverId(t.id); }}
                onDrop={(e) => { e.preventDefault(); if (dragId && dragId !== t.id) moveTo(data.tasks.findIndex((x) => x.id === dragId), i); setDragId(null); setOverId(null); }}
                onDragEnd={() => { setDragId(null); setOverId(null); }}
              >
                {canDrag && <span className="drag-grip" title="拖曳調整順序" aria-hidden="true">⋮⋮</span>}
                <label className="check" title={short(t.description) || t.name}>
                  <input type="checkbox" checked={t.enabled} disabled={busy || data.running} onChange={() => toggle(i)} />
                  {t.label}{!t.known && <small className="card-meta">（MaaEnd 已沒有這個任務）</small>}
                </label>
                <span className="od-move">
                  {t.name === 'AutoEssence' && onPickWeapons && <button className="link es-pick" onClick={onPickWeapons}>從圖鑑選武器</button>}
                  {t.option.length > 0 && <GearButton open={isOpen} onClick={() => setOpen(isOpen ? null : t.id)} />}
                  <MoveButtons index={i} count={data.tasks.length} disabled={busy || data.running} onMove={move} onTop={(idx) => moveTo(idx, 0)} />
                </span>
              </div>
              {t.name === 'AutoEssence' && !isOpen && <MaaEndEssenceSummary ess={ess} disabled={busy || data.running} />}
              {isOpen && (
                <div className="od-task-detail me-detail">
                  {t.description && <div className="card-meta">{short(t.description)}</div>}
                  {t.option.map((k) => <OptionField key={k} k={k} ctx={ctx} />)}
                  <div className="row">
                    <button className="link danger" disabled={busy || data.running} onClick={() => act(() => api.meRemoveTask(instanceId, t.id), () => setOpen(null))}>從這個實例移除</button>
                  </div>
                </div>
              )}
            </React.Fragment>
          );
        })}
        {shown.length === 0 && <div className="card-meta">沒有符合的任務</div>}
      </div>
      <div className="row">
        <select className="sel" value={adding} disabled={busy || data.running} onChange={(e) => setAdding(e.target.value)}>
          <option value="">新增任務…</option>
          {[...byGroup].map(([g, list]) => (
            <optgroup key={g} label={g}>
              {list.map((a) => <option key={a.name} value={a.name}>{a.label}</option>)}
            </optgroup>
          ))}
        </select>
        <button className="btn small" disabled={!adding || busy || data.running} onClick={() => act(() => api.meAddTask(instanceId, adding), () => setAdding(''))}>新增</button>
      </div>
      {err && <div className="error-text">{err}</div>}
      <span className="card-meta">
        勾選、順序與 ⚙ 裡的選項直接寫回 MaaEnd 的設定（config\mxu-MaaEnd.json，第一次會先備份成 .modhub-bak）；沒改過的選項沿用 MaaEnd 的預設值。
        啟動遊戲的前置任務與切換帳號不在這裡顯示。
      </span>
    </div>
  );
}

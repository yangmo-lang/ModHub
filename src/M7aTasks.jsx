import React, { useEffect, useState } from 'react';
import useSaveQueue from './lib/useSaveQueue.js';
import { loadWithRunning } from './lib/loadWithRunning.js';
import { api, errText, GearButton, MoveButtons } from './common.jsx';

/**
 * 崩壞：星穹鐵道（March7thAssistant）任務清單與細項設定：
 * 讀寫 userdata\config.yaml，介面風格與絕區零一條龍／終末地 MaaEnd 一致。
 */
export default function M7aTasks({ gameExe = '' }) {
  const [data, setData] = useState(null);
  const [err, setErr] = useState('');
  const { busy, run, saving } = useSaveQueue();
  const [open, setOpen] = useState(null); // 展開 ⚙ 設定的任務 id
  const [q, setQ] = useState('');
  const [onlyOn, setOnlyOn] = useState(false);

  const load = (keepErr = false) =>
    loadWithRunning(api.m7aTasks(), api.m7aRunning, setData)
      .then(() => { if (!keepErr) setErr(''); })
      .catch((e) => setErr(errText(e)));

  useEffect(() => {
    load();
    const onFocus = () => load(true);
    window.addEventListener('focus', onFocus);
    return () => window.removeEventListener('focus', onFocus);
  }, []);

  if (!data) return err ? <div className="error-text">{err}</div> : <div className="card-meta">讀取三月七小助手設定…</div>;
  if (data.error) return <div className="error-text">{data.error}</div>;
  if (!data.exists) {
    return (
      <span className="card-meta">
        還沒看到 <code>config.yaml</code>：請先點上方「開啟啟動器」完成初次設定並儲存一次，再切回這裡即可編輯全部任務。
      </span>
    );
  }

  const save = (patch, soft = false) => {
    // 先反映在畫面上：緊接著的下一筆（例如改完次數馬上按另一個計畫的＋）才會以新的內容為準
    setData((d) => ({ ...d, values: { ...d.values, ...patch }, tasks: d.tasks.map((t) => (t.enableKey in patch ? { ...t, enabled: patch[t.enableKey] } : t)) }));
    if (!saving.current) setErr(''); // 排在後面的那筆存成功，不能把前一筆的錯誤清掉
    return run(async () => {
      try {
        const r = await api.m7aSetSettings(patch);
        if (saving.current === 1) setData(r); // 後面還有沒存的，等最後一筆的回應
      } catch (e) {
        setErr(errText(e));
        load(true);
      }
    }, soft);
  };

  const onCount = data.tasks.filter((t) => t.enabled).length;
  const v = data.values || {};
  const qq = q.trim().toLowerCase();
  const shown = data.tasks.filter((t) => (!onlyOn || t.enabled) && (!qq || `${t.name} ${t.id}`.toLowerCase().includes(qq)));
  const setAllEnabled = (on) => {
    const patch = {};
    for (const t of data.tasks) if (Boolean(t.enabled) !== on) patch[t.enableKey] = on;
    if (Object.keys(patch).length) save(patch);
  };

  return (
    <div className="od-tasks">
      <div className="od-tasks-head">
        <span>完整運行任務（{onCount}/{data.tasks.length}）</span>
        <span className="spacer" />
        <button className="link" disabled={busy} onClick={() => load()}>重新讀取</button>
        <button className="btn small" onClick={() => api.m7aOpenConfigDir()}>開啟設定檔位置</button>
      </div>

      {data.running && (
        <span className="card-meta">⚠ 三月七小助手正在執行任務中：需等任務結束或關閉視窗才能寫入設定。</span>
      )}

      {/* 全域執行選項 */}
      <div className="od-subhead">執行設定</div>
      <div className="od-detail od-form m7a-global">
        {data.globalFields.map((f) => (
          <Field
            key={f.key}
            f={f}
            value={v[f.key]}
            data={data}
            busy={busy || data.running}
            onChange={(val, soft) => save({ [f.key]: val }, soft)}
          />
        ))}
      </div>

      {/* 任務清單 + ⚙ 展開細項 */}
      <div className="od-subhead">要執行的任務<small>勾選要跑的項目；按「⚙ 設定」調整細項</small></div>
      <div className="od-task-tools">
        <input className="search od-task-search" placeholder="搜尋任務…" value={q} onChange={(e) => setQ(e.target.value)} aria-label="搜尋任務" />
        <label className="check"><input type="checkbox" checked={onlyOn} onChange={(e) => setOnlyOn(e.target.checked)} />只看已啟用</label>
        <button type="button" className="link" disabled={busy || data.running || onCount === data.tasks.length} onClick={() => setAllEnabled(true)}>全選</button>
        <button type="button" className="link" disabled={busy || data.running || onCount === 0} onClick={() => setAllEnabled(false)}>全不選</button>
      </div>
      <div className="od-task-list">
        {shown.map((t) => {
          const isOpen = open === t.id;
          const visibleFields = t.fields.filter((f) => !f.showIf || v[f.showIf.key] === f.showIf.eq);
          return (
            <React.Fragment key={t.id}>
              <div className={`od-task ${t.enabled ? 'on' : ''} ${isOpen ? 'open' : ''}`}>
                <label className="check" title={t.enableKey}>
                  <input
                    type="checkbox"
                    checked={Boolean(t.enabled)}
                    disabled={busy || data.running}
                    onChange={(e) => save({ [t.enableKey]: e.target.checked })}
                  />
                  {t.name}
                </label>
                <span className="od-move">
                  {t.fields.length > 0 && <GearButton open={isOpen} onClick={() => setOpen(isOpen ? null : t.id)} title="這個任務的詳細設定" />}
                </span>
              </div>
              {isOpen && (
                <div className="od-task-detail">
                  <div className="od-detail od-form">
                    {visibleFields.map((f) => (
                      <Field
                        key={f.key}
                        f={f}
                        value={v[f.key]}
                        data={data}
                        busy={busy || data.running}
                        onChange={(val, soft) => save({ [f.key]: val }, soft)}
                      />
                    ))}
                  </div>
                </div>
              )}
            </React.Fragment>
          );
        })}
        {shown.length === 0 && <div className="card-meta">沒有符合的任務</div>}
      </div>

      {err && <div className="error-text">{err}</div>}
      <span className="card-meta">
        勾選與細項直接寫回 <code>{data.file}</code>（首次修改前自動備份 <code>.modhub-bak</code>；圖形啟動器開著時也會自動重載）。
        遊戲路徑：{data.gamePath || (gameExe ? `尚未填寫（執行時自動帶入 ${gameExe}）` : '尚未填寫')}。
        深淵配隊成員、多帳號切換與通知推送等進階項目請點上方「開啟啟動器」設定。
      </span>
    </div>
  );
}

function Field({ f, value, data, busy, onChange }) {
  const [draft, setDraft] = useState(null);
  const title = f.desc || '';

  if (f.type === 'bool') {
    return (
      <label className="check" title={title}>
        <input type="checkbox" checked={Boolean(value)} disabled={busy} onChange={(e) => onChange(e.target.checked)} />
        {f.label}
        {f.desc && <small className="card-meta od-desc">{f.desc}</small>}
      </label>
    );
  }

  if (f.type === 'select' || f.type === 'instanceName') {
    const opts = f.options || [];
    const cur = value == null ? '' : String(value);
    const known = opts.some((o) => String(o.value) === cur);
    return (
      <label className="inline" title={title}>
        {f.label}
        <select
          className="sel"
          value={cur}
          disabled={busy || !opts.length}
          onChange={(e) => {
            const hit = opts.find((o) => String(o.value) === e.target.value);
            if (hit) onChange(hit.value);
          }}
        >
          {!known && <option value={cur}>{cur || '（未設定）'}</option>}
          {opts.map((o) => (
            <option key={String(o.value)} value={String(o.value)}>{o.label}</option>
          ))}
        </select>
        {f.desc && <small className="card-meta od-desc">{f.desc}</small>}
      </label>
    );
  }

  if (f.type === 'int') {
    const shown = draft ?? String(value ?? '');
    const commit = () => {
      if (draft?.trim() && draft !== String(value ?? '')) onChange(Number(draft), true); // 清空後離開：維持原本的數字，不能存成 0
      setDraft(null);
    };
    return (
      <label className="inline" title={title}>
        {f.label}
        <input
          type="number"
          className="od-times"
          min={f.min}
          max={f.max}
          value={shown}
          disabled={busy}
          onChange={(e) => setDraft(e.target.value)}
          onBlur={commit}
          onKeyDown={(e) => { if (e.key === 'Enter') e.currentTarget.blur(); }}
        />
        {f.desc && <small className="card-meta od-desc">{f.desc}</small>}
      </label>
    );
  }

  if (f.type === 'range') {
    const pair = Array.isArray(value) && value.length === 2 ? value : [f.min, f.max];
    const [a, b] = pair;
    return (
      <div className="row" title={title}>
        <label className="inline">
          {f.label}：從
          <DraftNumber min={f.min} max={f.max} value={a} disabled={busy} onCommit={(n) => onChange([n, b], true)} />
          到
          <DraftNumber min={f.min} max={f.max} value={b} disabled={busy} onCommit={(n) => onChange([a, n], true)} />
        </label>
      </div>
    );
  }

  if (f.type === 'powerPlan') {
    return <PowerPlanEditor f={f} value={Array.isArray(value) ? value : []} data={data} busy={busy} onChange={onChange} />;
  }

  return null;
}

/** 數字欄位：打完（離開欄位或按 Enter）才存；每打一個字就存的話，第二位數會打不進去 */
export function DraftNumber({ value, min, max, disabled, onCommit }) {
  const [draft, setDraft] = useState(null);
  const commit = () => {
    const n = Number(draft);
    if (draft != null && draft !== '' && Number.isFinite(n)) {
      const next = Math.max(min, Math.min(max, Math.round(n)));
      if (next !== value) onCommit(next);
    }
    setDraft(null);
  };
  return (
    <input type="number" className="od-times" min={min} max={max} value={draft ?? value} disabled={disabled}
      onChange={(e) => setDraft(e.target.value)} onBlur={commit} onKeyDown={(e) => { if (e.key === 'Enter') e.currentTarget.blur(); }} />
  );
}

/** 體力計畫清單（power_plan：[[副本類型, 副本名稱, 剩餘次數], ...]） */
function PowerPlanEditor({ f, value, data, busy, onChange }) {
  const types = data.instanceTypes || [];
  const [type, setType] = useState(types[0]?.value || '拟造花萼（金）');
  const names = (data.catalog?.[type] || []).filter((x) => x.value !== '无');
  const [name, setName] = useState(names[0]?.value || '');
  const [times, setTimes] = useState(6);

  useEffect(() => {
    const list = (data.catalog?.[type] || []).filter((x) => x.value !== '无');
    if (list.length && !list.some((x) => x.value === name)) setName(list[0].value);
  }, [type, data.catalog]); // eslint-disable-line react-hooks/exhaustive-deps

  const typeLabel = (t) => types.find((x) => x.value === t)?.label || t;
  const nameLabel = (t, n) => (data.catalog?.[t] || []).find((x) => x.value === n)?.label || n;

  const add = () => {
    if (!type || !name) return;
    onChange([...value, [type, name, Math.max(1, Math.min(999, Number(times) || 1))]]);
  };
  const remove = (idx) => onChange(value.filter((_, i) => i !== idx));
  const duplicate = (idx) => {
    const next = [...value];
    next.splice(idx + 1, 0, [...value[idx]]);
    onChange(next);
  };
  const setCount = (idx, n, soft = false) => onChange(value.map((r, i) => (i === idx ? [r[0], r[1], Math.max(1, Math.min(999, Number(n) || 1))] : r)), soft);
  const move = (idx, d) => {
    const j = idx + d;
    if (j < 0 || j >= value.length) return;
    const next = [...value];
    [next[idx], next[j]] = [next[j], next[idx]];
    onChange(next);
  };
  const costOf = (t) => (/花萼/.test(t) ? 10 : /凝滞|凝滯|历战|歷戰/.test(t) ? 30 : /侵蚀|侵蝕|饰品|飾品|遗器|遺器/.test(t) ? 40 : 0);
  const totalRuns = value.reduce((s, r) => s + (Number(r[2]) || 0), 0);
  const totalPower = value.reduce((s, r) => s + costOf(r[0]) * (Number(r[2]) || 0), 0);

  return (
    <div className="od-shiyu">
      <div className="row plan-head-row">
        <span>{f.label}</span>
        {value.length > 0 && <span className="card-meta">共 {totalRuns} 次{totalPower > 0 ? ` · 約需 ${totalPower} 開拓力` : ''}</span>}
      </div>
      {value.length === 0 && <span className="card-meta">目前沒有體力計畫（將直接刷下方的預設副本）。</span>}
      {value.map((row, i) => {
        const cur = Number(row[2]) || 1;
        return (
        <div key={`${row[0]}-${row[1]}-${i}`} className="od-plan">
          <b className="od-plan-name">{typeLabel(row[0])} · {nameLabel(row[0], row[1])}</b>
          <span className="step-btns">
            <button type="button" className="icon-btn" disabled={busy || cur <= 1} onClick={() => setCount(i, cur - 1)} title="減少 1 次" aria-label="減少 1 次">−</button>
            <label className="inline">
              次數
              <DraftNumber min={1} max={999} value={row[2]} disabled={busy} onCommit={(n) => setCount(i, n, true)} />
            </label>
            <button type="button" className="icon-btn" disabled={busy || cur >= 999} onClick={() => setCount(i, cur + 1)} title="增加 1 次" aria-label="增加 1 次">＋</button>
            <button type="button" className="time-chip" disabled={busy || cur >= 999} onClick={() => setCount(i, cur + 6)} title="增加 6 次">+6</button>
          </span>
          <span className="od-move">
            <button type="button" className="icon-btn" disabled={busy} onClick={() => duplicate(i)} title="複製這個計畫" aria-label="複製這個計畫">⧉</button>
            <MoveButtons index={i} count={value.length} disabled={busy} onMove={move} />
            <button type="button" className="icon-btn danger" disabled={busy} onClick={() => remove(i)} title="刪除" aria-label="刪除">✕</button>
          </span>
        </div>
        );
      })}
      <div className="row">
        <select className="sel" value={type} disabled={busy} onChange={(e) => setType(e.target.value)}>
          {types.map((t) => <option key={t.value} value={t.value}>{t.label}</option>)}
        </select>
        <select className="sel" value={name} disabled={busy || !names.length} onChange={(e) => setName(e.target.value)}>
          {names.map((n) => <option key={n.value} value={n.value}>{n.label}</option>)}
        </select>
        <input type="number" className="od-times" min={1} max={999} value={times} disabled={busy} onChange={(e) => setTimes(e.target.value)} title="刷取次數" />
        <button className="btn small" disabled={busy || !name} onClick={add}>＋ 加入計畫</button>
      </div>
    </div>
  );
}

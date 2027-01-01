import React, { useEffect, useRef, useState } from 'react';
import useOdReload from './useOdReload.js';
import useSaveQueue from './lib/useSaveQueue.js';
import { api, errText, MoveButtons } from './common.jsx';

/** 一條龍任務的細項設定：依主程序 onedragon-settings 的定義表產生表單，改了就直接寫回 OneDragon */
export default function OneDragonSettingsForm({ idx, appId }) {
  const [cfg, setCfg] = useState(null);
  const [err, setErr] = useState('');
  const { busy, run, saving } = useSaveQueue();
  const seq = useRef(0); // 較早送出的讀取比較晚回來時不能蓋掉新的
  const load = () => {
    const n = ++seq.current;
    api.odSettings(idx, appId).then((c) => { if (n === seq.current) setCfg(c); }).catch((e) => { if (n === seq.current) setErr(errText(e)); });
  };
  useEffect(() => { setCfg(null); load(); }, [idx, appId]); // eslint-disable-line react-hooks/exhaustive-deps
  const root = useOdReload(load, saving);
  if (err && !cfg) return <div className="error-text">{err}</div>;
  if (!cfg) return <div className="card-meta">讀取中…</div>;
  const save = (patch, soft = false) => {
    seq.current += 1;
    if (!saving.current) setErr(''); // 排在後面的那筆存成功，不能把前一筆的錯誤清掉
    return run(async () => {
      try {
        const r = await api.odSetSettings(idx, appId, patch);
        if (saving.current === 1) setCfg(r); // 後面還有沒存的，等最後一筆的回應
        return true;
      } catch (e) { setErr(errText(e)); return false; }
    }, soft);
  };
  if (appId === 'redemption_code') return <RedemptionCodes root={root} cfg={cfg} save={save} busy={busy} err={err} />;
  const v = cfg.values;
  const visible = (f) => !f.showIf || v[f.showIf.key] === f.showIf.eq;
  return (
    <div ref={root} className="od-detail od-form">
      {cfg.fields.filter(visible).map((f) => (
        <Field key={f.key} f={f} value={v[f.key]} cfg={cfg} busy={busy} onChange={(val, soft) => { setCfg((c) => ({ ...c, values: { ...c.values, [f.key]: val } })); save({ [f.key]: val }, soft); }} />
      ))}
      {err && <div className="error-text">{err}</div>}
    </div>
  );
}

function Field({ f, value, cfg, busy, onChange }) {
  const [draft, setDraft] = useState(null);
  const title = f.desc || '';
  if (f.type === 'bool') {
    return (
      <label className="check" title={title}>
        <input type="checkbox" checked={Boolean(value)} disabled={busy} onChange={(e) => onChange(e.target.checked)} />
        {f.label}{f.desc && <small className="card-meta od-desc">{f.desc}</small>}
      </label>
    );
  }
  if (f.type === 'select') {
    const known = f.options.some((o) => String(o.value) === String(value));
    return (
      <label className="inline" title={title}>{f.label}
        <select className="sel" value={String(value ?? '')} disabled={busy || !f.options.length} onChange={(e) => onChange(f.options.find((o) => String(o.value) === e.target.value)?.value)}>
          {!known && <option value={String(value ?? '')}>{String(value ?? '') || '（未設定）'}</option>}
          {f.options.map((o) => <option key={String(o.value)} value={String(o.value)}>{o.label}</option>)}
        </select>
        {f.desc && <small className="card-meta od-desc">{f.desc}</small>}
      </label>
    );
  }
  if (f.type === 'int') {
    const shown = draft ?? String(value ?? '');
    // 清空後離開：維持原本的數字，不能存成 0
    const commit = () => { if (draft?.trim() && draft !== String(value)) onChange(Number(draft), true); setDraft(null); };
    return (
      <label className="inline" title={title}>{f.label}
        <input type="number" className="od-times" min={f.min} max={f.max} value={shown} disabled={busy}
          onChange={(e) => setDraft(e.target.value)} onBlur={commit} onKeyDown={(e) => { if (e.key === 'Enter') e.currentTarget.blur(); }} />
        {f.desc && <small className="card-meta od-desc">{f.desc}</small>}
      </label>
    );
  }
  if (f.type === 'order') {
    const list = Array.isArray(value) ? value : [];
    const label = (x) => f.options.find((o) => o.value === x)?.label || x;
    const move = (i, d) => { const j = i + d; if (j < 0 || j >= list.length) return; const n = [...list]; [n[i], n[j]] = [n[j], n[i]]; onChange(n); };
    return (
      <div className="od-order">
        <span>{f.label}</span>
        <ol>
          {list.map((x, i) => (
            <li key={x}>{label(x)}
              <span className="od-move">
                <MoveButtons index={i} count={list.length} disabled={busy} onMove={move} />
              </span>
            </li>
          ))}
        </ol>
      </div>
    );
  }
  if (f.type === 'agents') {
    const list = [0, 1, 2].map((i) => (Array.isArray(value) ? value[i] ?? null : null));
    return (
      <div className="od-agents" title={title}>
        <span>{f.label}</span>
        <div className="row">
          {list.map((x, i) => (
            <select key={i} className="sel" value={x ?? ''} disabled={busy} onChange={(e) => onChange(list.map((y, k) => (k === i ? (e.target.value || null) : y)))}>
              <option value="">{`位置 ${i + 1}：不指定`}</option>
              {cfg.agentChoices.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
            </select>
          ))}
        </div>
        {f.desc && <small className="card-meta">{f.desc}</small>}
      </div>
    );
  }
  if (f.type === 'teamList') return <ShiyuTeams f={f} value={Array.isArray(value) ? value : []} cfg={cfg} busy={busy} onChange={onChange} />;
  return null;
}

/** 式輿防衛戰：每個預備編隊應付的弱點屬性、是否參與劇變節點 */
function ShiyuTeams({ f, value, cfg, busy, onChange }) {
  const [pick, setPick] = useState('');
  const teamLabel = (i) => cfg.teams.find((t) => t.value === i)?.label || `編隊 ${i + 1}`;
  const update = (i, patch) => onChange(value.map((t, k) => (k === i ? { ...t, ...patch } : t)));
  const unused = cfg.teams.filter((t) => !value.some((x) => x.team_idx === t.value));
  return (
    <div className="od-shiyu">
      <span>{f.label}</span>
      {f.desc && <small className="card-meta">{f.desc}</small>}
      {value.length === 0 && <span className="card-meta">還沒有配隊：在下面選預備編隊後按「新增」（預備編隊的成員請在 OneDragon 的「預備編隊」設定）。</span>}
      {value.map((t, i) => (
        <div key={`${t.team_idx}-${i}`} className="od-plan">
          <b className="od-plan-name">{teamLabel(t.team_idx)}</b>
          <span className="od-dmg">
            {cfg.dmgTypes.map((d) => (
              <label key={d.value} className="check">
                <input type="checkbox" checked={t.weakness_list.includes(d.value)} disabled={busy}
                  onChange={(e) => update(i, { weakness_list: e.target.checked ? [...t.weakness_list, d.value] : t.weakness_list.filter((x) => x !== d.value) })} />
                {d.label}
              </label>
            ))}
          </span>
          <label className="check"><input type="checkbox" checked={t.for_critical} disabled={busy} onChange={(e) => update(i, { for_critical: e.target.checked })} />參與劇變節點</label>
          <button className="link danger" disabled={busy} onClick={() => onChange(value.filter((_, k) => k !== i))}>刪除</button>
        </div>
      ))}
      <div className="row">
        <select className="sel" value={pick} onChange={(e) => setPick(e.target.value)}>
          <option value="">選預備編隊…</option>
          {unused.map((t) => <option key={t.value} value={t.value}>{t.label}</option>)}
        </select>
        <button className="btn small" disabled={busy || pick === ''} onClick={() => { onChange([...value, { team_idx: Number(pick), weakness_list: [], for_critical: false }]); setPick(''); }}>新增</button>
      </div>
    </div>
  );
}

/** 兌換碼：OneDragon 內建的（唯讀）與自己加的（config\redemption_codes.yml，所有帳號實例共用） */
function RedemptionCodes({ root, cfg, save, busy, err }) {
  const [code, setCode] = useState('');
  const [date, setDate] = useState('');
  const fmt = (d) => (String(d).length === 8 ? `${String(d).slice(0, 4)}-${String(d).slice(4, 6)}-${String(d).slice(6)}` : String(d));
  const d0 = new Date(); // 用電腦的日期：toISOString 是 UTC，台灣早上 8 點前會算成昨天
  const today = d0.getFullYear() * 10000 + (d0.getMonth() + 1) * 100 + d0.getDate();
  const sample = Object.entries(cfg.sample).filter(([c]) => !(c in cfg.user));
  const add = () => {
    const d = date ? Number(date.replace(/-/g, '')) : 20991231;
    save({ user: { ...cfg.user, [code.trim().toUpperCase()]: d } }).then((ok) => { if (ok) { setCode(''); setDate(''); } }); // 沒存成就留著，不用重打
  };
  return (
    <div ref={root} className="od-detail od-form">
      <span className="card-meta">所有帳號實例共用；已過期的兌換碼 OneDragon 會跳過。</span>
      <b>自己加的兌換碼</b>
      {Object.keys(cfg.user).length === 0 && <span className="card-meta">還沒有。</span>}
      {Object.entries(cfg.user).map(([c, d]) => (
        <div key={c} className="od-plan">
          <code className="od-plan-name">{c}</code>
          <span className={`card-meta ${d < today ? 'od-expired' : ''}`}>到期 {fmt(d)}{d < today ? '（已過期）' : ''}</span>
          <button className="link danger" disabled={busy} onClick={() => { const u = { ...cfg.user }; delete u[c]; save({ user: u }); }}>刪除</button>
        </div>
      ))}
      <div className="row">
        <input className="me-text" placeholder="兌換碼" value={code} onChange={(e) => setCode(e.target.value)} />
        <label className="inline">到期日 <input type="date" value={date} onChange={(e) => setDate(e.target.value)} /></label>
        <button className="btn small" disabled={busy || !/^[A-Za-z0-9]{4,32}$/.test(code.trim())} onClick={add}>新增</button>
      </div>
      {sample.length > 0 && (
        <>
          <b>OneDragon 內建</b>
          <div className="od-codes">
            {sample.map(([c, d]) => <span key={c} className={`card-meta ${d < today ? 'od-expired' : ''}`}><code>{c}</code> {fmt(d)}</span>)}
          </div>
        </>
      )}
      {err && <div className="error-text">{err}</div>}
    </div>
  );
}

import React, { useEffect, useRef, useState } from 'react';
import { useDialog } from './lib/useDialog.js';
import { errText } from './lib/errText.js';
import { ts } from './i18n/index.js';

const api = window.modhub;
const fmt = (n) => Number(n || 0).toLocaleString();
const CHANGED = 'modhub-farm'; // 套用或復原之後，畫面上的狀態要重問
const STAMINA_NOTE = { EFMI: '會用理智', SRMI: '會用開拓力', ZZMI: '會用電量' };
const FEW = 6; // 「要自己刷」超過這麼多就先收起來

const changed = () => window.dispatchEvent(new CustomEvent(CHANGED));

/** 自動每日頁上帶回養成計算的小連結 */
export function FromPlanner({ onClick }) {
  return onClick ? <button className="link fl-from" onClick={onClick}>從養成計算帶入要刷的材料</button> : null;
}

/**
 * 資源彙總上方的一行：把缺的材料帶到自動每日
 * scope 是彙總目前看的範圍（'all' 或目標 key）；targets 是可以單獨帶的目標，selected 是左邊選取的那個
 * payloadFor(範圍) → 主程序要的內容
 */
export default function FarmLink({ gameId, scope, targets, selected, payloadFor, noInventory, showToast, onOpenDaily }) {
  const [state, setState] = useState(null);
  const [open, setOpen] = useState(null); // 打開對話框時的預設範圍
  const [bump, setBump] = useState(0);
  const [prev, setPrev] = useState(''); // 上次套用的範圍（主程序記著）：狀態要跟那時的範圍比
  const usableScope = (s) => Boolean(s) && (s === 'all' || targets.some((t) => t.key === s));
  const mine = usableScope(prev) ? prev : scope;
  const payload = payloadFor(mine);
  const key = JSON.stringify(payload);
  const latest = useRef(null);
  latest.current = { payload, mine, usableScope };
  const seq = useRef(0);
  const asked = useRef(false);

  useEffect(() => {
    const order = seq; // 晚到的舊答案不要蓋掉新的
    const run = () => {
      const n = ++order.current;
      return Promise.resolve(api.farmPreview?.(gameId, latest.current.payload))
        .then((s) => {
          if (n !== order.current) return;
          setPrev(s?.scope || '');
          // 問的範圍不是上次套用的那個：換成那個再問一次，不要先閃一下「計畫改過了」
          if (latest.current.usableScope(s?.scope) && s.scope !== latest.current.mine) asked.current = false;
          else setState(s || null);
        })
        .catch(() => { if (n === order.current) setState(null); });
    };
    const t = setTimeout(run, asked.current ? 600 : 0);
    asked.current = true;
    window.addEventListener('focus', run);
    window.addEventListener(CHANGED, run);
    return () => {
      order.current++;
      clearTimeout(t);
      window.removeEventListener('focus', run);
      window.removeEventListener(CHANGED, run);
    };
  }, [gameId, key, bump]);

  const undo = async (essence, essenceOnly) => {
    try {
      if (!essenceOnly) await api.farmUndo(gameId);
      // 之後又自己改過基質目標的，只拿掉這次加的
      if (essence.length && !(await api.meUndoEssence?.(essence))?.undone) await api.meChangeEssence({ remove: essence });
      showToast('已復原自動每日的設定');
    } catch (e) {
      showToast(`復原失敗：${errText(e)}`, 'error');
    }
    changed();
  };
  const done = (next, essence, failed, essenceOnly) => {
    setOpen(null);
    const okMsg = essenceOnly ? '已加入基質目標' : '自動每日會先刷這些材料';
    const canUndo = essenceOnly ? essence.length > 0 : Boolean(next?.canUndo);
    showToast(failed ? `材料已經帶過去，但基質目標沒有加入：${failed}` : okMsg, failed ? 'error' : 'info', canUndo ? { label: '復原', plain: true, run: () => undo(essence, essenceOnly) } : null);
    setBump((b) => b + 1);
    changed();
  };

  if (!state || state.missing) return null; // 沒裝工具：整個不顯示（沒有實例、版本太舊等其他原因要讓人看到）
  return (
    <div className="fl-line">
      {!state.ok && <small className="card-meta">{state.reason}</small>}
      {state.ok && state.status === 'off' && <button className="btn small fl-btn" onClick={() => setOpen(scope)}>🎯 帶到自動每日</button>}
      {state.ok && state.status === 'same' && <span className="fl-ok">✓ 自動每日正在刷這份計畫</span>}
      {state.ok && state.status === 'same' && onOpenDaily && <button className="link" onClick={onOpenDaily}>查看</button>}
      {state.ok && state.status === 'done' && <span className="fl-ok">✓ 上次帶過去的都刷完了，先同步再看還缺什麼</span>}
      {state.ok && state.status === 'done' && <button className="btn small fl-btn" onClick={() => setOpen(mine)}>再帶一次</button>}
      {state.ok && state.status === 'changed' && <span className="fl-changed">計畫改過了</span>}
      {state.ok && state.status === 'changed' && <button className="btn small fl-btn" onClick={() => setOpen(mine)}>更新</button>}
      {open && <FarmDialog gameId={gameId} initial={open} targets={targets} selected={selected} payloadFor={payloadFor} noInventory={noInventory} onDone={done} onClose={() => setOpen(null)} />}
    </div>
  );
}

function Materials({ list }) {
  return <span className="fl-mats">{(list || []).map((m) => <span key={m.id}>{m.name} ×{fmt(m.amount)}</span>)}</span>;
}

function FarmDialog({ gameId, initial, targets, selected, payloadFor, noInventory, onDone, onClose }) {
  const [scope, setScope] = useState(initial);
  const [got, setGot] = useState(null); // { key, state }：畫面上的清單和要送出的內容要一致
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  const [all, setAll] = useState(false);
  const [me, setMe] = useState(null); // 終末地：MaaEnd 的基質目標
  const [withEssence, setWithEssence] = useState(null); // null：還沒動過，用預設
  useEffect(() => {
    if (gameId !== 'EFMI') return undefined;
    let alive = true;
    Promise.resolve(api.meEssence?.()).then((s) => alive && setMe(s || null)).catch(() => {});
    return () => { alive = false; };
  }, [gameId]);
  const usable = scope === 'all' || targets.some((s) => s.key === scope) ? scope : 'all';
  // 單一目標的選項：打開時帶的那個，不然是左邊選取的那個
  const one = targets.find((s) => s.key === (initial === 'all' ? selected : initial));
  const payload = payloadFor(usable);
  const key = JSON.stringify(payload);
  const dlg = useDialog({ onClose: busy ? null : onClose, label: '帶到自動每日' });

  useEffect(() => {
    let alive = true;
    setErr('');
    Promise.resolve(api.farmPreview(gameId, payload))
      .then((state) => { if (alive) setGot({ key, state }); })
      .catch((e) => { if (alive) setErr(errText(e)); });
    return () => { alive = false; };
  }, [gameId, key]); // eslint-disable-line react-hooks/exhaustive-deps

  const state = got?.key === key ? got.state : null;
  const rows = state?.rows || [];
  const manual = state?.manual || [];
  const shown = all || manual.length <= FEW + 1 ? manual : manual.slice(0, FEW);

  // 清單裡的武器，MaaEnd 刷得到基質、還不是目標的
  const essence = me?.found && me.supported ? (payload?.entries || []).filter((e) => e.kind === 'weapon' && me.available?.includes(e.id) && !me.selected?.includes(e.id)) : [];
  // 正在用別的方式刷基質時不預選，免得把原本的刷法換掉
  const addEssence = essence.length > 0 && (withEssence ?? !(me.enabled && me.mode !== 'Target'));

  const apply = async () => {
    setBusy(true);
    setErr('');
    try {
      const ids = addEssence ? essence.map((e) => e.id) : [];
      if (!rows.length && ids.length) {
        await api.meChangeEssence({ add: ids });
        onDone(null, ids, '', true);
        return;
      }
      const next = await api.farmApply(gameId, payload);
      let failed = '';
      if (ids.length) await api.meChangeEssence({ add: ids }).catch((e) => { failed = errText(e); });
      onDone(next, failed ? [] : ids, failed, false);
    } catch (e) {
      setErr(errText(e));
      setBusy(false);
    }
  };

  return (
    <div className="modal-bg" onClick={busy ? undefined : onClose}>
      <div className="modal fl-modal" onClick={(e) => e.stopPropagation()} {...dlg}>
        <h3>帶到自動每日</h3>
        {state && <div className="card-meta">{[state.tool, state.instance].filter(Boolean).join(' · ')}</div>}
        {one && (
          <div className="seg small fl-scope">
            <button className={usable === 'all' ? 'active' : ''} disabled={busy} onClick={() => setScope('all')}>全部目標</button>
            <button className={usable === one.key ? 'active' : ''} disabled={busy} onClick={() => setScope(one.key)}>{`只刷 ${one.name}`}</button>
          </div>
        )}
        {!state && !err && <div className="card-meta">讀取中…</div>}
        {state && !state.ok && <div className="error-text">{state.reason}</div>}
        {state?.ok && !rows.length && <div className="card-meta">沒有可以自動刷的材料。</div>}
        {rows.length > 0 && gameId === 'EFMI' && (
          <ul className="fl-stock">
            {rows.map((r) => <li key={r.key}><span>{r.label}</span><b>{fmt(r.limit ?? r.materials.reduce((n, x) => n + x.amount, 0))}</b></li>)}
          </ul>
        )}
        {rows.length > 0 && gameId !== 'EFMI' && (
          <ul className="fl-rows">
            {rows.map((r) => (
              <li key={r.key}>
                <div className="fl-row-head">
                  <b>{r.label}</b>
                  {r.sub && <small>{r.sub}</small>}
                  {r.times > 0 && <span className="fl-times">{ts('約 {0} 次', r.times)}</span>}
                </div>
                <Materials list={r.materials} />
              </li>
            ))}
          </ul>
        )}
        {manual.length > 0 && (
          <div className="fl-manual">
            <b>要自己刷</b>
            <ul>
              {shown.map((m) => <li key={m.id}><span>{m.name} ×{fmt(m.amount)}</span><small>{m.why}</small></li>)}
            </ul>
            {shown.length < manual.length && <button className="link" onClick={() => setAll(true)}>{ts('還有 {0} 種', manual.length - shown.length)}</button>}
          </div>
        )}
        {state?.ok && essence.length > 0 && (
          <label className="check fl-essence">
            <input type="checkbox" checked={addEssence} disabled={busy} onChange={(e) => setWithEssence(e.target.checked)} />
            {ts('武器的基質也一起刷：{0}', essence.map((e) => e.name).join('、'))}
          </label>
        )}
        {state?.ok && (
          <div className="fl-notes">
            {gameId === 'EFMI'
              ? <><span>MaaEnd 會自己看遊戲裡的庫存，刷到上面的數量為止</span><span>會取代「協議空間」原本的刷法</span></>
              : noInventory && <span>還沒有背包資料，次數會偏多，先按同步比較準</span>}
            {state.kept > 0 && <span>{ts('你原本的 {0} 項體力計畫會保留，排在後面', state.kept)}</span>}
            <span>{STAMINA_NOTE[gameId]}</span>
          </div>
        )}
        {err && <div className="error-text" role="alert">{err}</div>}
        <div className="row end">
          <button className="btn ghost" disabled={busy} onClick={onClose}>取消</button>
          <button className="btn primary" disabled={busy || !state?.ok || (!rows.length && !addEssence)} onClick={apply}>{busy ? '套用中…' : '套用'}</button>
        </div>
      </div>
    </div>
  );
}

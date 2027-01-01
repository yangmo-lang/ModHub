import React, { useEffect, useMemo, useState } from 'react';
import { MODELS, modelKeyFor, plan } from './lib/gachaOdds.js';
import { bannerGoneDays } from './lib/gachaStale.js';
import { RES_FIELDS, loadRes, resPulls, saveRes } from './lib/gachaRes.js';

const PLAN_KEY = (g) => `modhub.gachaPlan.${g}`;
const pct = (x) => `${(x * 100).toFixed(x > 0.995 && x < 1 ? 1 : 0)}%`;
const CURRENCY = { GIMI: '原石', SRMI: '星瓊', ZZMI: '菲林' };

/** 「🎯 抽卡規劃」可以選的卡池；key 要能被 modelKeyFor 對應到模型 */
export const PLAN_POOLS = {
  GIMI: [{ key: 'gi:301', label: '角色活動祈願' }, { key: 'gi:302', label: '武器活動祈願' }],
  SRMI: [{ key: 'hsr:11', label: '角色活動躍遷' }, { key: 'hsr:12', label: '光錐活動躍遷' }],
  // 復刻頻段的 key 和抽卡紀錄的分組相同（visual.cjs ZZZ_GROUP_KEY）
  ZZMI: [{ key: 'zzz:2', label: '獨家頻段' }, { key: 'zzz:3', label: '音擎頻段' }, { key: 'GACHA_TYPE_CHARACTER_RETURN', label: '獨家重映' }, { key: 'GACHA_TYPE_WEAPON_RETURN', label: '音擎回響' }],
  EFMI: [{ key: 'Special', label: '限定角色' }, { key: 'weapon', label: '武器' }],
};

/** 從抽卡紀錄找出對應這個卡池的分組（同 key 優先，其次同一種模型）；沒有就給一個空分組 */
export function groupForPool(gameId, pool, groups = []) {
  const mk = modelKeyFor(gameId, pool.key);
  const list = groups || [];
  // 星鐵聯動池（21 / 22）、絕區零復刻頻段的機率模型相同，但保底和一般限定池分開算，不能互相代替
  const apart = (key) => /^hsr:2[12]$|_RETURN$/.test(key);
  const own = list.find((g) => g.key === pool.key);
  // 終末地武器每池各自保底：最近抽的是常駐申領時，要用最近一個限定池的狀態來算
  if (own?.key === 'weapon' && own.banners?.[0]?.special === false) {
    const banners = own.banners.filter((b) => b.special !== false);
    const b = banners[0];
    return b ? { ...own, banners, pityNow: b.pad || 0, bigPity: b.paid == null ? null : { paid: b.paid, gotUp: b.gotUp } } : { key: pool.key };
  }
  return own || (!apart(pool.key) && list.find((g) => modelKeyFor(gameId, g.key) === mk && !apart(g.key))) || { key: pool.key };
}

/** 終末地：紀錄裡最後抽的那期限定卡池多半已經結束時，回傳距今天數；否則 0（判斷見 gachaStale.js） */
export function endedBannerDays(group, now = Date.now()) {
  return group?.bigPity ? bannerGoneDays(group.key, group.banners?.[0]?.end, now) : 0;
}

/** 最近一隻最高星是不是 UP；沒抽到過、或判斷不了時回 null（startFromGroup 在這種情況是當成沒有大保底，畫面上不能照著寫） */
export function lastTopUp(group) {
  // upGuess：「是 UP」只是照名單猜的（見 visual.cjs markUpGuess），歪的才確定
  const sure = (up) => (up === true && group.upGuess ? null : up);
  if (group?.lastUp != null) return sure(Boolean(group.lastUp));
  let last = null;
  for (const b of group?.banners || []) {
    for (const e of b.entries || []) {
      if (e.type === 'top' && !e.free && (!last || (e.time || 0) > (last.time || 0))) last = e;
    }
  }
  return sure(last?.isUp ?? null);
}

/** 這個卡池目前的狀態：已墊、是否大保底（最近一次出最高星是歪的）、終末地本期已付費 */
export function startFromGroup(group, now = Date.now()) {
  let last = null;
  let from = null;
  for (const b of group?.banners || []) {
    for (const e of b.entries || []) {
      if (e.type === 'top' && !e.free && (!last || (e.time || 0) > (last.time || 0))) { last = e; from = b; }
    }
  }
  // 原神武器：定軌只在同一期有效，上一期歪的只保證下一把是 UP（兩把之一）
  const carried = group?.key === 'gi:302' && last?.isUp === false && (!from.current || now - last.time > 21 * 86400000);
  const ended = endedBannerDays(group, now) > 0;
  return {
    // 終末地武器每池各自保底：那池結束了，墊的抽數也不會帶到新的
    pity: ended && group.key === 'weapon' ? 0 : group?.pityNow || 0,
    // lastUp：最近一隻不在出貨清單裡時（官方統計比逐抽紀錄舊）由主程序直接告知
    guaranteed: !carried && (group?.lastUp != null ? !group.lastUp : last ? last.isUp === false : false),
    ...(carried && { carried }),
    // 上一期的付費抽數不會帶到新卡池：照舊帶入會把機率算得太高
    bannerPaid: ended ? 0 : group?.bigPity?.paid || 0,
    gotUp: ended ? false : Boolean(group?.bigPity?.gotUp),
  };
}

/** 抽卡規劃：存的抽數拿到下一個 UP 的機率、50% / 90% 要幾抽、最壞情況 */
export default function GachaPlanner({ gameId, group, T, alwaysOpen = false }) {
  const modelKey = modelKeyFor(gameId, group?.key);
  const m = MODELS[modelKey];
  const auto = useMemo(() => startFromGroup(group), [group]);
  const [saved, setSaved] = useState(() => {
    try { return JSON.parse(localStorage.getItem(PLAN_KEY(gameId))) || {}; } catch { return {}; }
  });
  const [openSaved, setOpen] = useState(Boolean(saved.open));
  const open = alwaysOpen || openSaved;
  const [start, setStart] = useState(auto);
  const [extra, setExtra] = useState(''); // 試算用：預計再存幾抽（不改動實際資源存檔）
  // 看內容不看物件：背景補到卡池資料時 group 會換新，紀錄沒變就不要洗掉自己填的
  const { pity, guaranteed, carried, bannerPaid, gotUp } = auto;
  useEffect(() => { setStart({ pity, guaranteed, carried, bannerPaid, gotUp }); }, [pity, guaranteed, carried, bannerPaid, gotUp]);
  // 手上的抽卡資源和戰績的角色圖共用，填一次就好；終末地武器池看武庫配額
  const weapon = gameId === 'EFMI' && modelKey === 'efWeapon';
  const [res0, setRes] = useState(() => loadRes(gameId));
  const fields = (RES_FIELDS[gameId] || []).filter(([k]) => (k === 'quota') === weapon);
  const copies = saved.copies ?? 1;
  const save = (patch) => {
    const v = { ...saved, ...patch };
    setSaved(v);
    localStorage.setItem(PLAN_KEY(gameId), JSON.stringify(v));
  };
  const cur = CURRENCY[gameId];
  const basePulls = resPulls(gameId, res0, weapon);
  const addPulls = Math.max(0, Math.floor(Number(extra) || 0));
  const total = basePulls + addPulls;
  const startEdited = start.pity !== auto.pity || start.guaranteed !== auto.guaranteed || Boolean(start.carried) !== Boolean(auto.carried) || start.bannerPaid !== auto.bannerPaid || start.gotUp !== auto.gotUp;
  const res = useMemo(() => (m && open ? plan(modelKey, start, { pulls: total, copies }) : null), [m, open, modelKey, start, total, copies]);
  if (!m) return null;

  const num = (v, max) => Math.max(0, Math.min(max, Math.floor(Number(v) || 0)));
  const toggleOpen = () => { setOpen(!open); save({ open: !open }); };
  const upWord = `UP ${m.label}`;
  const ended = m.spark ? endedBannerDays(group) : 0;
  return (
    <div className={`gplan ${open ? 'open' : ''}`}>
      {alwaysOpen ? (
        <div className="gplan-head"><b>{upWord}</b><small className="muted">存的抽數抽到下一個 {upWord} 的機率</small></div>
      ) : (
        <button type="button" className="gplan-head" onClick={toggleOpen} aria-expanded={open}>
          <b>🎯 抽卡規劃</b>
          <small className="muted">存的抽數抽到下一個 {upWord} 的機率</small>
          <span className="gplan-caret">{open ? '▾' : '▸'}</span>
        </button>
      )}
      {open && res && (
        <div className="gplan-body">
          <div className="gplan-form">
            {fields.map(([k, label]) => (
              <label key={k}>{label} <input type="number" min="0" value={res0[k]} placeholder="0" onChange={(e) => setRes(saveRes(gameId, { ...res0, [k]: e.target.value }))} /></label>
            ))}
            <label title="只用來試算，不會寫入角色圖的資源數">預計再存 <input type="number" min="0" max="9999" value={extra} placeholder="0" onChange={(e) => setExtra(e.target.value)} aria-label="預計再存抽數" /> 抽</label>
            <span className="gplan-quick">
              {[10, 50, 80].map((d) => (
                <button key={d} type="button" className="btn small ghost" onClick={() => setExtra(String(Math.min(9999, addPulls + d)))}>+{d}</button>
              ))}
              {addPulls > 0 && <button type="button" className="btn small ghost" onClick={() => setExtra('')}>歸零</button>}
            </span>
            <label>想要 <select value={copies} onChange={(e) => save({ copies: Number(e.target.value) })} aria-label="想要幾個">
              {[1, 2, 3, 4, 5, 6, 7].map((n) => <option key={n} value={n}>{n}</option>)}
            </select> 個 {upWord}</label>
            <label>目前已墊 <input type="number" min="0" max={m.hard - 1} value={start.pity} onChange={(e) => setStart({ ...start, pity: num(e.target.value, m.hard - 1) })} aria-label="目前已墊" /> 抽</label>
            {m.guarantee && (
              <label className="check"><input type="checkbox" checked={start.guaranteed} onChange={(e) => setStart({ ...start, guaranteed: e.target.checked, carried: false })} /> 大保底（上一個歪了）</label>
            )}
            {m.carryWin && (
              <label className="check" title="換期時定軌會清零：下一把必為 UP，但有兩把，想要的那把是一半機會"><input type="checkbox" checked={Boolean(start.carried)} onChange={(e) => setStart({ ...start, carried: e.target.checked, guaranteed: false })} /> 上一期歪的</label>
            )}
            {m.spark && (
              <label>本期已付費 <input type="number" min="0" max={m.spark} value={start.bannerPaid} onChange={(e) => setStart({ ...start, bannerPaid: num(e.target.value, m.spark) })} aria-label="本期已付費" /> 抽
                <span className="check"><input type="checkbox" checked={start.gotUp} onChange={(e) => setStart({ ...start, gotUp: e.target.checked })} /> 本期已拿到 UP</span>
              </label>
            )}
            {startEdited && <button type="button" className="btn small ghost" onClick={() => setStart(auto)}>還原紀錄值</button>}
          </div>
          <div className="gplan-out">
            <div className="gplan-big">
              <small>用 {total} 抽拿到 {copies} 個 {upWord}</small>
              <b className={res.chance >= 0.9 ? 'good' : res.chance >= 0.5 ? 'mid' : 'bad'}>{pct(res.chance)}</b>
            </div>
            <ul className="gplan-facts">
              <li>一半機會：<b>{res.p50 ?? '—'}</b> 抽內</li>
              <li>九成機會：<b>{res.p90 ?? '—'}</b> 抽內</li>
              <li>最壞情況：{res.worst != null ? <><b>{res.worst}</b> 抽保證拿到</> : <span className="muted">沒有上限（{T?.top || ''}只有 {Math.round(m.win * 100)}% 是 UP，也不會累積大保底）</span>}</li>
              {res.worst != null && total < res.worst && <li>距離保證還差 <b>{res.worst - total}</b> 抽{cur ? `（${(res.worst - total) * 160} ${cur}）` : ''}</li>}
            </ul>
            <Curve curve={res.curve} mark={total} p90={res.p90} />
          </div>
          {ended > 0 && <small className="muted gplan-note">紀錄裡最後一次抽限定卡池是 {ended} 天前，卡池應該換過了：「本期已付費」從 0 開始。如果還是同一期，請自己填。</small>}
          <small className="muted gplan-note">
            {m.note ? `${m.note}。` : ''}以官方公告的基礎機率和社群統計的軟保底估算；已墊{m.guarantee ? '、大保底' : ''}{m.spark ? '、本期已付費' : ''}{group?.banners ? '從抽卡紀錄帶入' : '沒有紀錄時從 0 開始'}，可以自己改。
          </small>
        </div>
      )}
    </div>
  );
}

/** 拿到目標的累積機率曲線，標出目前存的抽數；滑鼠移上去即時顯示任意抽數機率 */
function Curve({ curve, mark, p90 }) {
  const [hover, setHover] = useState(null);
  const n = Math.min(curve.length - 1, Math.max(mark + 20, Math.ceil((p90 || 100) * 1.25)));
  const W = 320;
  const H = 74;
  const x = (i) => (i / n) * W;
  const y = (v) => H - v * H;
  const pts = [];
  const step = Math.max(1, Math.floor(n / 160));
  for (let i = 0; i <= n; i += step) pts.push(`${x(i).toFixed(1)},${y(curve[i]).toFixed(1)}`);
  const mx = Math.min(mark, n);
  const onMove = (e) => {
    const rect = e.currentTarget.getBoundingClientRect();
    if (!rect.width) return;
    const ratio = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
    setHover(Math.round(ratio * n));
  };
  const hv = hover != null ? curve[Math.min(curve.length - 1, hover)] : 0;
  const hx = hover != null ? x(hover) : 0;
  const hy = hover != null ? y(hv) : 0;
  return (
    <svg className="gplan-curve" viewBox={`0 0 ${W} ${H + 16}`} role="img" aria-label="抽數與機率曲線"
      onPointerMove={onMove} onPointerLeave={() => setHover(null)}>
      <line x1="0" y1={y(0.5)} x2={W} y2={y(0.5)} className="grid" />
      <line x1="0" y1={y(0.9)} x2={W} y2={y(0.9)} className="grid" />
      <text x="2" y={y(0.5) - 2} className="glbl">50%</text>
      <text x="2" y={y(0.9) - 2} className="glbl">90%</text>
      <polyline points={pts.join(' ')} className="line" />
      <line x1={x(mx)} y1="0" x2={x(mx)} y2={H} className="mark" />
      {hover != null && (
        <>
          <line x1={hx} y1="0" x2={hx} y2={H} className="hover-line" />
          <circle cx={hx} cy={hy} r="3.5" className="hover-dot" />
          <text x={hx > W * 0.58 ? hx - 6 : hx + 6} y={Math.max(12, hy - 6)} textAnchor={hx > W * 0.58 ? 'end' : 'start'} className="hover-tip">
            {hover} 抽 · {(hv * 100).toFixed(1)}%
          </text>
        </>
      )}
      <text x="0" y={H + 13}>0</text>
      <text x={W} y={H + 13} textAnchor="end">{n} 抽</text>
    </svg>
  );
}

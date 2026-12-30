import React, { useEffect, useMemo, useState } from 'react';
import { CURRENCY, KIND_LABEL, spendByMonth } from './lib/gachaSpend.js';

const PRICE_KEY = (g) => `modhub.gachaTwd.${g}`;
const num = (n) => Math.round(n).toLocaleString();

const RANGES = [['all', '全部'], ['12m', '近 12 月'], ['year', '今年']];

/** 抽卡紀錄的「花費」分頁：每月抽數長條圖、最兇的月份、換算貨幣與台幣。version 變了就重讀紀錄 */
export default function GachaSpend({ gameId, accountId, version, T }) {
  const cur = CURRENCY[gameId] || { name: '貨幣', perPull: 160, twd: 0 };
  const [records, setRecords] = useState(null);
  const [range, setRange] = useState('all');
  const [twd, setTwd] = useState(() => {
    const v = localStorage.getItem(PRICE_KEY(gameId));
    return v != null ? Number(v) : cur.twd;
  });
  useEffect(() => {
    let alive = true;
    setRecords(null);
    window.modhub.gachaGet(gameId, accountId).then((d) => alive && setRecords(d?.records || [])).catch(() => alive && setRecords([]));
    return () => { alive = false; };
  }, [gameId, accountId, version]);
  const scoped = useMemo(() => {
    const list = records || [];
    if (range === 'all') return list;
    const now = new Date();
    const cutoff = range === 'year'
      ? new Date(now.getFullYear(), 0, 1).getTime()
      : new Date(now.getFullYear(), now.getMonth() - 11, 1).getTime();
    return list.filter((r) => (r.time || 0) >= cutoff);
  }, [records, range]);
  const allStats = useMemo(() => spendByMonth(records || [], gameId), [records, gameId]);
  const s = useMemo(() => spendByMonth(scoped, gameId), [scoped, gameId]);
  const setPrice = (v) => { const n = Math.max(0, Number(v) || 0); setTwd(n); localStorage.setItem(PRICE_KEY(gameId), String(n)); };
  if (!records) return <div className="g-spend"><div className="card-meta">讀取中…</div></div>;
  if (!allStats.totals.paid) return <div className="g-spend"><div className="card-meta">還沒有逐抽紀錄（只有官方統計或離愁軒摘要時算不出每月花費）</div></div>;
  const max = Math.max(1, ...s.months.map((m) => m.total));
  const kinds = ['char', 'weapon', 'standard', 'other'].filter((k) => s.totals[k] > 0);
  const avgMonth = s.months.length ? Math.round(s.totals.paid / s.months.length) : 0;
  return (
    <div className="g-spend">
      {allStats.months.length > 1 && (
        <div className="row" style={{ marginBottom: 8 }}>
          <div className="seg small" role="group" aria-label="時間範圍">
            {RANGES.map(([k, label]) => <button key={k} type="button" className={range === k ? 'active' : ''} onClick={() => setRange(k)}>{label}</button>)}
          </div>
          {s.months.length > 0 && <span className="card-meta">共 {s.months.length} 個月 · 月均 {num(avgMonth)} 抽</span>}
        </div>
      )}
      <div className="g-stats">
        <div className="g-stat"><b>{num(s.totals.paid)}</b><span>付費抽數</span></div>
        <div className="g-stat"><b>{num(s.totals.moneyPulls * cur.perPull)}</b><span>約 {cur.name}（{cur.perPull} / 抽）</span></div>
        <div className="g-stat" title="以每抽的台幣估算；預設用最大包換算，不含首儲雙倍、月卡與活動贈送">
          <b>{twd ? `NT$ ${num(s.totals.moneyPulls * twd)}` : '—'}</b>
          <span>等值台幣 <label>每抽 NT$ <input type="number" min="0" value={twd} onChange={(e) => setPrice(e.target.value)} aria-label="每抽台幣" /></label></span>
        </div>
      </div>
      {!s.totals.paid ? <div className="card-meta">這段期間沒有付費抽卡紀錄</div> : (
        <>
          <div className="g-spend-kinds">
            {kinds.map((k) => <span key={k} className={`k-${k}`}><i />{KIND_LABEL[k]} {num(s.totals[k])}</span>)}
            <span className="muted">{T?.top || ''} 共 {s.totals.tops} 個</span>
          </div>
          {s.top.length > 0 && (
            <p className="g-avg">抽最兇的月份：{s.top.map((m, i) => <span key={m.ym}>{i ? '、' : ''}<b>{m.ym}</b>（{m.total} 抽）</span>)}</p>
          )}
          <div className="g-spend-chart" role="img" aria-label="每月抽數">
            {s.months.map((m) => (
              <div key={m.ym} className="g-spend-col" title={`${m.ym}：${m.total} 抽（${kinds.map((k) => `${KIND_LABEL[k]} ${m[k]}`).join('、')}），${T?.top || ''} ${m.tops} 個`}>
                {m.total > 0 && <em>{m.total}</em>}
                <div className="g-spend-bar" style={{ height: `${(m.total / max) * 100}%` }}>
                  {kinds.map((k) => m[k] > 0 && <span key={k} className={`k-${k}`} style={{ flexGrow: m[k] }} />)}
                </div>
                <small>{m.ym.slice(2).replace('-', '/')}</small>
              </div>
            ))}
          </div>
        </>
      )}
      <p className="card-meta">
        只算付費抽（{gameId === 'EFMI' ? '加急尋訪不算；武器池用武庫配額，不換算台幣' : `用免費取得的抽卡券抽的也算在裡面，紀錄分不出來${gameId === 'ZZMI' ? '；邦布頻段用邦布券，據了解不能用菲林換，不列入菲林與台幣' : ''}`}）；台幣是估算，可以改每抽的價格。
      </p>
    </div>
  );
}

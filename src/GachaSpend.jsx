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
  const [pickedKind, setPickedKind] = useState(''); // '' = 全部卡池，否則只看單一卡池類型
  const [pickedYm, setPickedYm] = useState('');
  const [copied, setCopied] = useState(false);
  const [twd, setTwd] = useState(() => {
    const v = localStorage.getItem(PRICE_KEY(gameId));
    return v != null ? Number(v) : cur.twd;
  });
  useEffect(() => {
    let alive = true;
    setRecords(null);
    setPickedYm('');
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
  const baseStats = useMemo(() => spendByMonth(scoped, gameId), [scoped, gameId]);
  // 若選了單一卡池類型，僅針對該類型重算顯示用的月抽數與總抽數
  const s = useMemo(() => {
    if (!pickedKind) return baseStats;
    const months = baseStats.months.map((m) => ({
      ...m,
      char: pickedKind === 'char' ? m.char : 0,
      weapon: pickedKind === 'weapon' ? m.weapon : 0,
      standard: pickedKind === 'standard' ? m.standard : 0,
      other: pickedKind === 'other' ? m.other : 0,
      total: m[pickedKind] || 0,
    })).filter((m) => m.total > 0);
    const paid = baseStats.totals[pickedKind] || 0;
    const moneyPulls = gameId === 'EFMI' && pickedKind === 'weapon' ? 0 : paid;
    const top = [...months].sort((a, b) => b.total - a.total).slice(0, 3);
    return {
      ...baseStats,
      months,
      top,
      totals: { ...baseStats.totals, paid, moneyPulls },
    };
  }, [baseStats, pickedKind, gameId]);
  const setPrice = (v) => { const n = Math.max(0, Number(v) || 0); setTwd(n); localStorage.setItem(PRICE_KEY(gameId), String(n)); };
  const copySummary = () => {
    const lines = [
      `抽卡花費摘要（${RANGES.find(([k]) => k === range)?.[1] || '全部'}${pickedKind ? ` · ${KIND_LABEL[pickedKind]}` : ''}）`,
      `付費抽數：${num(s.totals.paid)} 抽`,
      `約 ${cur.name}：${num(s.totals.moneyPulls * cur.perPull)}`,
      ...(twd ? [`等值台幣：NT$ ${num(s.totals.moneyPulls * twd)}`] : []),
      ...(s.top.length ? [`抽最兇月份：${s.top.map((m) => `${m.ym}（${m.total} 抽）`).join('、')}`] : []),
    ];
    navigator.clipboard?.writeText(lines.join('\n')).then(() => {
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    }).catch(() => {});
  };
  if (!records) return <div className="g-spend"><div className="card-meta">讀取中…</div></div>;
  if (!allStats.totals.paid) return <div className="g-spend"><div className="card-meta">還沒有逐抽紀錄（只有官方統計或離愁軒摘要時算不出每月花費）</div></div>;
  const max = Math.max(1, ...s.months.map((m) => m.total));
  const allKinds = ['char', 'weapon', 'standard', 'other'].filter((k) => baseStats.totals[k] > 0);
  const kinds = pickedKind ? [pickedKind] : allKinds;
  const avgMonth = s.months.length ? Math.round(s.totals.paid / s.months.length) : 0;
  const pickedMonth = s.months.find((m) => m.ym === pickedYm) || null;
  return (
    <div className="g-spend">
      <div className="row" style={{ marginBottom: 8, alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
        {allStats.months.length > 1 && (
          <div className="seg small" role="group" aria-label="時間範圍">
            {RANGES.map(([k, label]) => <button key={k} type="button" className={range === k ? 'active' : ''} onClick={() => setRange(k)}>{label}</button>)}
          </div>
        )}
        {s.months.length > 0 && <span className="card-meta">共 {s.months.length} 個月 · 月均 {num(avgMonth)} 抽</span>}
        <span className="spacer" />
        <button type="button" className="btn small ghost" onClick={copySummary}>{copied ? '✓ 已複製摘要' : '📋 複製花費摘要'}</button>
      </div>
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
            {allKinds.map((k) => (
              <button
                key={k}
                type="button"
                className={`link k-${k}`}
                style={{ opacity: pickedKind && pickedKind !== k ? 0.45 : 1, fontWeight: pickedKind === k ? 700 : 400 }}
                onClick={() => setPickedKind((curK) => (curK === k ? '' : k))}
                title="點擊切換只看這個卡池類型"
              >
                <i />{KIND_LABEL[k]} {num(baseStats.totals[k])}
              </button>
            ))}
            <span className="muted">{T?.top || ''} 共 {s.totals.tops} 個</span>
          </div>
          {s.top.length > 0 && (
            <p className="g-avg">抽最兇的月份：{s.top.map((m, i) => <span key={m.ym}>{i ? '、' : ''}<button type="button" className="link" onClick={() => setPickedYm(m.ym)}><b>{m.ym}</b></button>（{m.total} 抽）</span>)}</p>
          )}
          <div className="g-spend-chart" role="img" aria-label="每月抽數">
            {s.months.map((m) => (
              <div
                key={m.ym}
                role="button"
                tabIndex={0}
                className={`g-spend-col ${pickedYm === m.ym ? 'active' : ''}`}
                style={{ cursor: 'pointer' }}
                onClick={() => setPickedYm((curM) => (curM === m.ym ? '' : m.ym))}
                onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); setPickedYm((curM) => (curM === m.ym ? '' : m.ym)); } }}
                title={`${m.ym}：${m.total} 抽（${kinds.map((k) => `${KIND_LABEL[k]} ${m[k]}`).join('、')}），${T?.top || ''} ${m.tops} 個（點擊看明細）`}
              >
                {m.total > 0 && <em>{m.total}</em>}
                <div className="g-spend-bar" style={{ height: `${(m.total / max) * 100}%` }}>
                  {kinds.map((k) => m[k] > 0 && <span key={k} className={`k-${k}`} style={{ flexGrow: m[k] }} />)}
                </div>
                <small>{m.ym.slice(2).replace('-', '/')}</small>
              </div>
            ))}
          </div>
          {pickedMonth && (
            <div className="card-meta" style={{ padding: '8px 10px', borderRadius: 8, background: 'rgba(124,140,255,0.08)', marginTop: 8 }}>
              <b>{pickedMonth.ym} 明細</b>：共 {pickedMonth.total} 抽（{kinds.filter((k) => pickedMonth[k] > 0).map((k) => `${KIND_LABEL[k]} ${pickedMonth[k]}`).join('、')}）
              · 約 {num(pickedMonth.total * cur.perPull)} {cur.name}
              {twd ? ` · 約 NT$ ${num(pickedMonth.total * twd)}` : ''}
              {pickedMonth.tops > 0 ? ` · ${T?.top || ''} ${pickedMonth.tops} 個` : ''}
            </div>
          )}
        </>
      )}
      <p className="card-meta">
        只算付費抽（{gameId === 'EFMI' ? '加急尋訪不算；武器池用武庫配額，不換算台幣' : `用免費取得的抽卡券抽的也算在裡面，紀錄分不出來${gameId === 'ZZMI' ? '；邦布頻段用邦布券，據了解不能用菲林換，不列入菲林與台幣' : ''}`}）；台幣是估算，可以改每抽的價格。
      </p>
    </div>
  );
}

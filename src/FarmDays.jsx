import React, { useMemo } from 'react';
import { STAMINA, SOURCES, estimate } from './lib/farm.js';
import { BookDay } from './GiToday.jsx';

const fmt = (n) => Number(n || 0).toLocaleString();

/** 養成計算右側「天數」：缺的材料要刷多少體力、照每天回復要幾天 */
export default function FarmDays({ gameId, materials, farm = {}, onChange }) {
  const st = STAMINA[gameId] || { name: '體力', perDay: 0 };
  const table = SOURCES[gameId] || {};
  const res = useMemo(() => estimate(gameId, materials, farm), [gameId, materials, farm]);
  const setFarm = (patch) => onChange({ ...farm, ...patch });
  const setSource = (id, v) => setFarm({ sources: { ...(farm.sources || {}), [id]: v } });
  const days = res.days;
  const noTable = !STAMINA[gameId]; // 鳴潮、終末地沒有內建掉落資料：顯示 0 會讓人以為不用刷
  const counted = res.rows.filter((r) => r.stamina > 0).length;
  const skipped = res.rows.length - counted;
  const blank = noTable && !counted && res.rows.length > 0;
  return (
    <div className="farm">
      <div className="farm-total">
        <div>
          <small>還要刷</small>
          <b>{blank ? '—' : fmt(res.stamina)}</b>
          <small>{st.name}</small>
        </div>
        <div>
          <small>大約</small>
          <b>{blank || days == null ? '—' : days < 1 && days > 0 ? '<1' : Math.ceil(days)}</b>
          <small>天</small>
        </div>
      </div>
      {noTable && res.rows.length > 0 && <div className="card-meta">這個遊戲沒有內建掉落資料：在要刷的材料選「自訂」填每次體力和掉落數，才會算天數。</div>}
      {skipped > 0 && <div className="card-meta">{skipped} 種缺的材料沒有算進上面的數字（不用體力，或還沒設定來源）。</div>}
      <label className="farm-day">每天可用
        <input className="num small" type="number" min="0" value={res.perDay || ''} placeholder="0"
          onChange={(e) => setFarm({ perDay: Math.max(0, Number(e.target.value) || 0) })} aria-label="每天可用體力" />
        {st.name}
        {STAMINA[gameId] && <small className="muted">（自然回復 {STAMINA[gameId].perDay}；有喝藥或用存量可以加上去）</small>}
      </label>
      {res.rows.length === 0 && <div className="card-meta pad">沒有缺的材料 🎉</div>}
      <div className="farm-rows">
        {res.rows.map((r) => {
          const custom = r.source && typeof r.source === 'object';
          return (
            <div key={r.id} className={`farm-row ${r.stamina ? '' : 'skip'}`}>
              <div className="farm-name">
                <b>{r.name}{gameId === 'GIMI' && <BookDay name={r.name} />}</b>
                <small>缺 {fmt(r.short)}{r.stamina ? ` · 約 ${Math.ceil(r.runs)} 次 · ${fmt(r.stamina)} ${st.name}` : ''}</small>
              </div>
              <select value={custom ? 'custom' : r.source} aria-label={`${r.name} 的來源`}
                onChange={(e) => setSource(r.id, e.target.value === 'custom' ? { cost: 20, drop: 1 } : e.target.value)}>
                {Object.entries(table).map(([k, s]) => <option key={k} value={k}>{s.label}（{s.cost}）</option>)}
                <option value="none">不用體力</option>
                <option value="custom">自訂…</option>
              </select>
              {custom && (
                <span className="farm-custom">
                  每次 <input className="num small" type="number" min="1" value={r.source.cost} aria-label="每次體力"
                    onChange={(e) => setSource(r.id, { ...r.source, cost: Number(e.target.value) || 0 })} />
                  掉 <input className="num small" type="number" min="0" step="0.1" value={r.source.drop} aria-label="每次掉幾個"
                    onChange={(e) => setSource(r.id, { ...r.source, drop: Number(e.target.value) || 0 })} /> 個
                </span>
              )}
            </div>
          );
        })}
      </div>
      <small className="muted farm-note">
        估算：用社群統計的平均掉落，低星材料 3 個合成 1 個高星；來源是依材料用途和星級猜的，不對可以改（會記住）。
        怪物掉落、採集、商店買的材料選「不用體力」，不算在天數裡。
        升級用的經驗道具也不算在內。
      </small>
    </div>
  );
}

import React, { useEffect, useState } from 'react';
import { bookDays, dayText, todayBooks, gameWeekday, DAY_NAMES } from './lib/giDomains.js';

/** 材料名稱旁的小標籤：天賦書今天能不能刷 */
export function BookDay({ name, week }) {
  const info = bookDays(name, week);
  if (!info) return null;
  const today = info.days.includes(gameWeekday());
  return <span className={`day-chip ${today ? 'on' : ''}`} title={`天賦秘境開放：${info.days.filter((d) => d).map((d) => `週${DAY_NAMES[d]}`).join('、')}、週日`}>{dayText(info)}</span>;
}

/**
 * 首頁原神卡片：今天開放的天賦書，以及養成計算裡缺、今天剛好能刷的書
 * 養成計算沒設定目標或讀不到資料時，只顯示今天開放哪些
 */
export default function GiToday({ onOpenPlanner }) {
  const [short, setShort] = useState(null);
  useEffect(() => {
    let alive = true;
    (async () => {
      try {
        const plan = await window.modhub.plannerGet('GIMI');
        if (!plan?.entries?.length) { if (alive) setShort([]); return; }
        const r = await window.modhub.plannerCalc('GIMI', plan);
        if (alive) setShort((r?.materials || []).filter((m) => m.short > 0 && bookDays(m.name, m.week)));
      } catch { if (alive) setShort([]); }
    })();
    return () => { alive = false; };
  }, []);
  const wd = gameWeekday();
  const books = todayBooks();
  const canToday = (short || []).filter((m) => bookDays(m.name, m.week).days.includes(wd));
  const later = (short || []).filter((m) => !bookDays(m.name, m.week).days.includes(wd));
  return (
    <div className="ov-section gi-today">
      <div className="ov-label">今天能刷（週{DAY_NAMES[wd]}）<button className="link" onClick={onOpenPlanner}>養成計算</button></div>
      <span className="card-meta">天賦書：{wd === 0 ? '週日全部開放' : books.map((b) => `「${b}」`).join('、')}</span>
      {canToday.length > 0 && (
        <span className="gi-need">你缺的今天能刷：{canToday.slice(0, 4).map((m) => `${m.name} ×${m.short}`).join('、')}{canToday.length > 4 ? ` 等 ${canToday.length} 種` : ''}</span>
      )}
      {canToday.length === 0 && later.length > 0 && (
        <span className="card-meta">缺的天賦書今天不開：{[...new Set(later.map((m) => bookDays(m.name, m.week)).map((b) => `「${b.series}」${dayText(b)}`))].slice(0, 3).join('、')}</span>
      )}
    </div>
  );
}

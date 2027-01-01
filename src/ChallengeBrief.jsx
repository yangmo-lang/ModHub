import React from 'react';
import { ago } from './hooks.js';

const WEEK = 7 * 86400000;

/** 總覽卡片的「挑戰」：本期深淵類剩多久、上次查詢時打了沒（只是快取，不代表現在） */
export default function ChallengeBrief({ brief, onOpen }) {
  const { items, fetchedAt } = brief;
  const old = (fetchedAt && Date.now() - fetchedAt > WEEK) || items.some((c) => c.state === 'ended');
  return (
    <div className="ov-section">
      <div className="ov-label">挑戰<button className="link" onClick={onOpen}>看戰績</button></div>
      {items.map((c) => (c.state === 'ended' ? (
        <div key={c.key} className="ov-pool ov-challenge">
          <span className="ov-pool-name">{c.title}</span>
          <span className="ov-ch-state">已換期，還沒查新的一期</span>
        </div>
      ) : (
        <div key={c.key} className="ov-pool ov-challenge">
          <span className="ov-pool-name">{c.title}</span>
          <span className={`ov-ch-state ${c.state}`} title={c.highlight}>
            {c.state === 'done' ? `已打${c.highlight ? ` · ${c.highlight}` : ''}` : '查詢時還沒打'}
          </span>
          <span className={`ov-pool-time ${c.state !== 'done' && c.daysLeft <= 3 ? 'soon' : ''}`}>{c.hoursLeft ? `剩 ${c.hoursLeft} 小時` : `剩 ${c.daysLeft} 天`}</span>
        </div>
      )))}
      {fetchedAt && <span className="card-meta">{ago(fetchedAt)}查的</span>}
      {old && <span className="card-meta warn-text">到「看戰績」按「重新查詢」</span>}
    </div>
  );
}

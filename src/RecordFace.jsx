import React, { useState } from 'react';
import { lang } from './i18n/index.js';

// 戰績和配隊共用的小元件
export const rarityClass = (r) => `r-${String(r || '').toLowerCase()}`;

/** 格子窄：英文用玩家習慣的縮寫（S5、R5） */
export const shortRefine = (s) => (lang() === 'en' ? String(s || '').replace(/^疊影 ?/, 'S').replace(/^精煉 ?/, 'R') : s);

export function Face({ m, size = 44, badge, level = true, title }) {
  const [bad, setBad] = useState(false);
  return (
    <div className={`rec-face ${rarityClass(m.rarity)}`} style={size ? { width: size, height: size } : undefined} title={title ?? `${m.name || ''} Lv.${m.level}${m.rank ? ` · ${m.rank}` : ''}`}>
      {m.icon && !bad ? <img src={m.icon} alt="" loading="lazy" referrerPolicy="no-referrer" onError={() => setBad(true)} /> : <span>{(m.name || '?').slice(0, 1)}</span>}
      {level && <small>{m.level}</small>}
      {badge != null && badge !== '' && <em className={`rec-badge ${badge.includes('+') ? 'sig' : ''}`} title={badge.includes('+') ? '命座／星魂／影畫／潛能 + 專武的精煉／疊影' : '命座／星魂／影畫／潛能'}>{badge}</em>}
    </div>
  );
}

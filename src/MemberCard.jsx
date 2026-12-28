import React, { useEffect, useState } from 'react';
import { api } from './common.jsx';
import { rarityClass, shortRefine } from './RecordFace.jsx';
import { charId } from './lib/teams.js';

// 配隊和展示櫃共用的角色立繪卡

// 立繪裁掉兩側與上方的留白（和 electron/records-banner.cjs 的 ART 一樣）
const ART = { SRMI: '19% 17% 0 17%', ZZMI: '0 12% 0 12%', EFMI: '4% 20% 0 20%', GIMI: '4% 36% 0 36%' };
const ART_OF = { ZZMI: { 1211: '0 0 0 24%' } }; // 麗娜在右側
/** HoYoLAB 的星鐵立繪一張超過 1 MB，請圖床轉成 webp */
const artUrl = (u) => (/^https:\/\/act-webstatic\.hoyoverse\.com\/game_record\/hkrpg\/.+\.png$/.test(u || '') ? `${u}?x-oss-process=image/format,webp` : u || '');
export const hideBroken = (e) => { e.currentTarget.style.display = 'none'; };

/** 只有原神（沒有立繪）和絕區零（邦布清單）要讀圖鑑；讀不到就用頭像 */
export function useCodex(gameId) {
  const [codex, setCodex] = useState({ portraits: new Map(), bangboos: [] });
  useEffect(() => {
    if (gameId !== 'GIMI' && gameId !== 'ZZMI') return undefined;
    let alive = true;
    Promise.resolve().then(() => api.codexGet(gameId, false)).then((d) => {
      if (!alive) return;
      const items = (d?.sections || []).flatMap((s) => s.items || []);
      setCodex({
        portraits: new Map(items.filter((x) => x.kind === 'character' && x.portrait).map((x) => [String(x.id).split('-')[0], x.portrait])),
        bangboos: items.filter((x) => x.kind === 'bangboo').map((x) => ({ id: String(x.id), name: x.name, icon: x.icon || x.portrait || '' })),
      });
    }).catch(() => {});
    return () => { alive = false; };
  }, [gameId]);
  return codex;
}

/** 立繪 → 頭像 → 名字的第一個字 */
function Portrait({ c, gameId, codex }) {
  const [failed, setFailed] = useState([]);
  const art = gameId === 'GIMI' ? codex.portraits.get(charId(c)) || c.image : artUrl(c.image);
  const src = [art, c.icon].find((u) => u && !failed.includes(u));
  if (!src) return <span className="team-initial">{(c.name || '?').slice(0, 1)}</span>;
  const crop = src === art ? { objectViewBox: `inset(${ART_OF[gameId]?.[c.id] || ART[gameId]})` } : undefined;
  return <img className={src === art ? 'team-pic' : 'team-pic icon'} style={crop} src={src} alt="" loading="lazy" referrerPolicy="no-referrer" onError={() => setFailed((f) => [...f, src])} />;
}

export function MemberCard({ c, gameId, codex }) {
  if (!c) return <div className="team-member missing">這個帳號沒有</div>;
  const badge = c.badge && String(c.badge) !== '0' ? String(c.badge) : '';
  const w = c.weapon;
  return (
    <div className="team-member">
      <div className={`team-art ${rarityClass(c.rarity)}`}>
        <Portrait c={c} gameId={gameId} codex={codex} />
        {badge && <em className={`rec-badge ${badge.includes('+') ? 'sig' : ''}`} title={badge.includes('+') ? '命座／星魂／影畫／潛能 + 專武的精煉／疊影' : '命座／星魂／影畫／潛能'}>{badge}</em>}
      </div>
      <div className="team-who"><b title={c.name}>{c.name}</b><small>Lv.{c.level}</small></div>
      {w && (
        <div className="team-weapon">
          {w.icon && <img className={rarityClass(w.rarity)} src={w.icon} alt="" loading="lazy" referrerPolicy="no-referrer" onError={hideBroken} />}
          <div>
            <span className="team-clamp" title={w.name}>{w.name}</span>
            <small>Lv.{w.level}{w.refine ? <> · {shortRefine(w.refine)}</> : null}</small>
          </div>
        </div>
      )}
      {c.sets?.length > 0 && (
        <ul className="team-sets">
          {c.sets.map((s) => (
            <li key={s.name}>
              {s.icon && <img src={s.icon} alt="" loading="lazy" referrerPolicy="no-referrer" onError={hideBroken} />}
              <span className="team-clamp" title={s.name}>{s.name}</span>
              <small>×{s.n}</small>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

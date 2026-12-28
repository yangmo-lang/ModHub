import React, { useEffect, useMemo, useState } from 'react';
import { api } from './common.jsx';
import { searchable, t, ts } from './i18n/index.js';
import { useDialog } from './lib/useDialog.js';
import { Face, rarityClass, shortRefine } from './RecordFace.jsx';
import { MAX_TEAMS, TEAM_SIZE, challengeTeams, charId, loadTeams, nextTeamName, saveTeams, toggleMember } from './lib/teams.js';

// 配隊展示：自己挑角色組隊，只看立繪、武器和套裝

// 立繪裁掉兩側與上方的留白（和 electron/records-banner.cjs 的 ART 一樣）
const ART = { SRMI: '19% 17% 0 17%', ZZMI: '0 12% 0 12%', EFMI: '4% 20% 0 20%', GIMI: '4% 36% 0 36%' };
const ART_OF = { ZZMI: { 1211: '0 0 0 24%' } }; // 麗娜在右側
/** HoYoLAB 的星鐵立繪一張超過 1 MB，請圖床轉成 webp */
const artUrl = (u) => (/^https:\/\/act-webstatic\.hoyoverse\.com\/game_record\/hkrpg\/.+\.png$/.test(u || '') ? `${u}?x-oss-process=image/format,webp` : u || '');
const newId = () => `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 7)}`;
const teamName = (n) => ts('配隊 {0}', n);
const hideBroken = (e) => { e.currentTarget.style.display = 'none'; };

/** 只有原神（沒有立繪）和絕區零（邦布清單）要讀圖鑑；讀不到就用頭像 */
function useCodex(gameId) {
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
  const art = gameId === 'GIMI' ? codex.portraits.get(charId(c)) : artUrl(c.image);
  const src = [art, c.icon].find((u) => u && !failed.includes(u));
  if (!src) return <span className="team-initial">{(c.name || '?').slice(0, 1)}</span>;
  const crop = src === art ? { objectViewBox: `inset(${ART_OF[gameId]?.[c.id] || ART[gameId]})` } : undefined;
  return <img className={src === art ? 'team-pic' : 'team-pic icon'} style={crop} src={src} alt="" loading="lazy" referrerPolicy="no-referrer" onError={() => setFailed((f) => [...f, src])} />;
}

function MemberCard({ c, gameId, codex }) {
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

/** 新增／編輯配隊。team 是 null 表示新增 */
function Editor({ gameId, data, codex, teams, team, onSave, onClose }) {
  const title = team ? '編輯配隊' : '新增配隊';
  const dlg = useDialog({ onClose, label: title });
  const size = TEAM_SIZE[gameId] || 4;
  const [name, setName] = useState(team?.name || '');
  const [members, setMembers] = useState(team?.members || []);
  const [buddy, setBuddy] = useState(team?.buddy || null);
  const [q, setQ] = useState('');
  const chars = data.characters || [];
  const charMap = new Map(chars.map((c) => [charId(c), c]));
  const used = useMemo(() => (team ? [] : challengeTeams(data.challenges, data.characters, size)), [team, data, size]);
  const s = q.trim().toLowerCase();
  const found = s ? chars.filter((c) => searchable(c.name, c.element, c.profession, c.weapon?.name).includes(s)) : chars;
  // 原本選的邦布不在圖鑑清單裡也要留著
  const had = team?.buddy;
  const bangboos = had && !codex.bangboos.some((b) => b.id === had.id) ? [had, ...codex.bangboos] : codex.bangboos;
  const submit = (e) => {
    e.preventDefault();
    if (!members.length) return;
    const others = teams.filter((x) => x.id !== team?.id);
    onSave({ id: team?.id || newId(), name: name.trim() || nextTeamName(others, teamName), members, buddy });
  };
  return (
    <div className="modal-bg" onClick={onClose}>
      <form className="modal team-editor" onClick={(e) => e.stopPropagation()} onSubmit={submit} {...dlg}>
        <h3>{title}</h3>
        <label>隊伍名稱<input maxLength={20} value={name} placeholder={nextTeamName(teams.filter((x) => x.id !== team?.id), teamName)} onChange={(e) => setName(e.target.value)} /></label>
        <div className="team-slots">
          {Array.from({ length: size }, (_, i) => {
            const id = members[i];
            if (!id) return <span key={`empty-${i}`} className="team-slot team-slot-empty">{i + 1}</span>;
            const c = charMap.get(id);
            const who = c?.name || '這個帳號沒有';
            return (
              <button key={id} type="button" className="team-slot" title="移出隊伍" aria-label={`移出隊伍：${t(who)}`} onClick={() => setMembers(toggleMember(members, id, size))}>
                {c ? <Face m={c} size={56} /> : <span className="team-slot-unknown">?</span>}
              </button>
            );
          })}
          {gameId === 'ZZMI' && bangboos.length > 0 && (
            <label className="team-buddy-pick">邦布
              <select value={buddy?.id || ''} onChange={(e) => setBuddy(bangboos.find((b) => b.id === e.target.value) || null)}>
                <option value="">不放</option>
                {bangboos.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
              </select>
            </label>
          )}
        </div>
        {used.length > 0 && (
          <div className="team-used">
            <span className="card-meta">帶入挑戰用過的隊伍</span>
            <div>
              {used.map((u) => (
                <button key={u.label + u.members.join()} type="button" onClick={() => { setMembers(u.members); setBuddy(codex.bangboos.find((b) => b.name === u.buddy) || null); }}>
                  <small>{u.label.split(' · ').map(t).join(' · ')}</small>
                  <span>{u.members.map((id) => <Face key={id} m={charMap.get(id)} size={32} level={false} />)}</span>
                </button>
              ))}
            </div>
          </div>
        )}
        <input className="search team-search" aria-label="搜尋角色" placeholder="搜尋名字、屬性、武器…" value={q} onChange={(e) => setQ(e.target.value)} onKeyDown={(e) => {
          if (e.key === 'Enter') e.preventDefault();
          else if (e.key === 'Escape' && q && !e.nativeEvent.isComposing) { e.preventDefault(); setQ(''); } // 先清掉搜尋，不要整個視窗關掉
        }} />
        <div className="team-pick">
          {found.map((c) => {
            const id = charId(c);
            const at = members.indexOf(id);
            return (
              <button key={id} type="button" aria-pressed={at >= 0} disabled={at < 0 && members.length >= size} onClick={() => setMembers(toggleMember(members, id, size))}>
                <Face m={c} size={52} />
                <span>{c.name}</span>
                {at >= 0 && <i>{at + 1}</i>}
              </button>
            );
          })}
        </div>
        <div className="row end">
          <button type="button" className="btn" onClick={onClose}>取消</button>
          <button type="submit" className="btn primary" disabled={!members.length}>儲存</button>
        </div>
      </form>
    </div>
  );
}

export default function Teams({ gameId, data, showToast, onExport }) {
  const [teams, setTeams] = useState(() => loadTeams(gameId));
  const [editing, setEditing] = useState(null); // null = 關閉；{ team: null } = 新增
  const [removed, setRemoved] = useState(null); // { team, index }：下一次變更前可以復原
  const codex = useCodex(gameId);
  const chars = data.characters || [];
  const charMap = useMemo(() => new Map((data.characters || []).map((c) => [charId(c), c])), [data]);

  const commit = (next) => {
    setTeams(next);
    setRemoved(null);
    if (!saveTeams(gameId, next)) showToast('配隊存不起來，關掉 ModHub 後會不見', 'error');
  };
  const save = (team) => {
    commit(teams.some((x) => x.id === team.id) ? teams.map((x) => (x.id === team.id ? team : x)) : [...teams, team]);
    setEditing(null);
  };
  const remove = (index) => {
    commit(teams.filter((_, i) => i !== index));
    setRemoved({ team: teams[index], index });
  };
  const undo = () => commit([...teams.slice(0, removed.index), removed.team, ...teams.slice(removed.index)]);
  const exportTeams = (list) => onExport(list.map(({ name, members, buddy }) => ({
    name, members, buddy: gameId === 'ZZMI' && buddy ? { name: buddy.name, icon: buddy.icon } : null,
  })));
  const full = teams.length >= MAX_TEAMS;
  const addButton = <button type="button" className="btn primary" disabled={full || !chars.length} title={full ? `最多 ${MAX_TEAMS} 隊` : undefined} onClick={() => setEditing({ team: null })}>＋ 新增配隊</button>;

  const cards = teams.map((team, index) => (
    <section key={team.id} className="team" aria-label={team.name} translate="no">
      <div className="team-head">
        <h3 title={team.name} translate="no">{team.name}</h3>
        <button type="button" className="btn small" onClick={() => setEditing({ team })}>編輯</button>
        <button type="button" className="btn small" onClick={() => exportTeams([team])}>🖼 圖片</button>
        <button type="button" className="btn small" onClick={() => remove(index)}>刪除</button>
      </div>
      <div className={`team-members size-${TEAM_SIZE[gameId] || 4} ${gameId === 'ZZMI' && team.buddy ? 'with-buddy' : ''}`}>
        {team.members.map((id) => <MemberCard key={id} c={charMap.get(id)} gameId={gameId} codex={codex} />)}
        {/* 沒排滿的位置留空，每一隊的卡片才會一樣大 */}
        {Array.from({ length: Math.max(0, (TEAM_SIZE[gameId] || 4) - team.members.length) }, (_, i) => <span key={`empty-${i}`} />)}
        {gameId === 'ZZMI' && team.buddy && (
          <div className="team-buddy">
            {team.buddy.icon && <img src={team.buddy.icon} alt="" loading="lazy" referrerPolicy="no-referrer" onError={hideBroken} />}
            <span>{team.buddy.name}</span>
          </div>
        )}
      </div>
    </section>
  ));
  if (removed) {
    cards.splice(removed.index, 0, (
      <div key="removed" className="team-removed" role="status">
        <span>已刪除「<span translate="no">{removed.team.name}</span>」</span>
        <button type="button" className="link" onClick={undo}>復原</button>
      </div>
    ));
  }

  return (
    <div className="teams">
      {teams.length > 0 && (
        <div className="teams-bar">
          {addButton}
          <button type="button" className="btn" onClick={() => exportTeams(teams)}>🖼 配隊圖</button>
        </div>
      )}
      {chars.length > 0 && chars.every((c) => c.sets === undefined) && <p className="card-meta teams-hint">{data.setsError ? `套裝沒讀到：${data.setsError}` : '重新查詢戰績後會顯示套裝'}</p>}
      {cards.length > 0 && <div className="team-list">{cards}</div>}
      {!teams.length && (
        <div className="teams-empty">
          <p>還沒有配隊，挑幾個角色組一隊。</p>
          {addButton}
        </div>
      )}
      {editing && <Editor gameId={gameId} data={data} codex={codex} teams={teams} team={editing.team} onSave={save} onClose={() => setEditing(null)} />}
    </div>
  );
}

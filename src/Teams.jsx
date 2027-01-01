import React, { useMemo, useState } from 'react';
import { searchable, t, ts } from './i18n/index.js';
import { useDialog } from './lib/useDialog.js';
import { Face } from './RecordFace.jsx';
import { MemberCard, hideBroken, useCodex } from './MemberCard.jsx';
import { MAX_TEAMS, TEAM_SIZE, challengeTeams, charId, loadTeams, nextTeamName, saveTeams, toggleMember } from './lib/teams.js';
import usePlanButtons from './usePlanButtons.jsx';

// 配隊展示：自己挑角色組隊，只看立繪、武器和套裝

const newId = () => `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 7)}`;
const teamName = (n) => ts('配隊 {0}', n);

/** 新增／編輯配隊。team 是 null 表示新增 */
function Editor({ gameId, data, codex, teams, team, onSave, onClose }) {
  const title = team ? '編輯配隊' : '新增配隊';
  const dlg = useDialog({ onClose, label: title, dirty: () => name !== (team?.name || '') || members.join() !== (team?.members || []).join() || (buddy?.id || '') !== (team?.buddy?.id || '') });
  const size = TEAM_SIZE[gameId] || 4;
  const [name, setName] = useState(team?.name || '');
  const [members, setMembers] = useState(team?.members || []);
  const [buddy, setBuddy] = useState(team?.buddy || null);
  const [q, setQ] = useState('');
  const [dragIdx, setDragIdx] = useState(-1);
  const chars = data.characters || [];
  const charMap = new Map(chars.map((c) => [charId(c), c]));
  const usedByOther = useMemo(() => {
    const map = new Map();
    for (const x of teams) {
      if (x.id === team?.id) continue;
      for (const id of x.members || []) {
        const list = map.get(id) || [];
        list.push(x.name);
        map.set(id, list);
      }
    }
    return map;
  }, [teams, team]);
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
  const moveMember = (from, to) => {
    if (to < 0 || to >= members.length) return;
    const next = [...members];
    [next[from], next[to]] = [next[to], next[from]];
    setMembers(next);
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
              <div key={id} draggable={members.length > 1} onDragStart={() => setDragIdx(i)} onDragEnd={() => setDragIdx(-1)}
                onDragOver={(e) => { if (dragIdx >= 0 && dragIdx !== i) e.preventDefault(); }}
                onDrop={(e) => { e.preventDefault(); if (dragIdx >= 0 && dragIdx !== i) moveMember(dragIdx, i); setDragIdx(-1); }}
                style={{ display: 'inline-flex', flexDirection: 'column', alignItems: 'center', gap: 2, opacity: dragIdx === i ? 0.5 : 1 }}>
                <button type="button" className="team-slot" title="點擊移出（可拖曳排序）" aria-label={`移出隊伍：${t(who)}`} onClick={() => setMembers(toggleMember(members, id, size))}>
                  {c ? <Face m={c} size={56} /> : <span className="team-slot-unknown">?</span>}
                </button>
                {members.length > 1 && (
                  <span className="row" style={{ gap: 2 }}>
                    <button type="button" className="link" disabled={i === 0} title="往前移一位" aria-label={`左移：${t(who)}`} onClick={() => moveMember(i, i - 1)}>←</button>
                    <button type="button" className="link" disabled={i === members.length - 1} title="往後移一位" aria-label={`右移：${t(who)}`} onClick={() => moveMember(i, i + 1)}>→</button>
                  </span>
                )}
              </div>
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
                <button key={u.label + u.members.join()} type="button" onClick={() => { setMembers(u.members); setBuddy(codex.bangboos.find((b) => u.buddy && (b.name === u.buddy || b.en === u.buddy)) || null); }}>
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
            const otherTeams = usedByOther.get(id);
            return (
              <button key={id} type="button" aria-pressed={at >= 0} disabled={at < 0 && members.length >= size}
                title={otherTeams ? `已在其他配隊：${otherTeams.join('、')}` : undefined}
                onClick={() => setMembers(toggleMember(members, id, size))}>
                <Face m={c} size={52} />
                <span>{c.name}</span>
                {at >= 0 && <i>{at + 1}</i>}
                {otherTeams && <small className="team-used-tag">他隊</small>}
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

export default function Teams({ gameId, data, showToast, onExport, onRelics, onOpenPlanner }) {
  const [teams, setTeams] = useState(() => loadTeams(gameId));
  const [editing, setEditing] = useState(null); // null = 關閉；{ team: null } = 新增
  const [removed, setRemoved] = useState(null); // { team, index }：下一次變更前可以復原
  const [picking, setPicking] = useState(false); // 自選多隊匯出模式
  const [pickedIds, setPickedIds] = useState(() => new Set());
  const [dragIndex, setDragIndex] = useState(-1);
  const [overIndex, setOverIndex] = useState(-1);
  const codex = useCodex(gameId);
  const chars = data.characters || [];
  const charMap = useMemo(() => new Map((data.characters || []).map((c) => [charId(c), c])), [data]);
  const planFor = usePlanButtons(gameId, Boolean(onOpenPlanner && teams.length), onOpenPlanner, showToast);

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
  const moveTeam = (from, to) => {
    if (to < 0 || to >= teams.length || from === to) return;
    const next = [...teams];
    const [item] = next.splice(from, 1);
    next.splice(to, 0, item);
    commit(next);
  };
  const duplicate = (team, index) => {
    if (teams.length >= MAX_TEAMS) return;
    const copy = { ...team, id: newId(), name: `${team.name.slice(0, 16)} 副本` };
    commit([...teams.slice(0, index + 1), copy, ...teams.slice(index + 1)]);
  };
  const undo = () => commit([...teams.slice(0, removed.index), removed.team, ...teams.slice(removed.index)]);
  const exportTeams = (list) => onExport(list.map(({ name, members, buddy }) => ({
    name, members, buddy: gameId === 'ZZMI' && buddy ? { name: buddy.name, icon: buddy.icon } : null,
  })));
  const togglePickTeam = (id) => setPickedIds((prev) => {
    const next = new Set(prev);
    if (next.has(id)) next.delete(id); else next.add(id);
    return next;
  });
  const copyTeamText = (team) => {
    const lines = [team.name];
    for (const id of team.members) {
      const c = charMap.get(id);
      if (!c) continue;
      const head = [c.name, c.level ? `Lv.${c.level}` : '', c.badge && String(c.badge) !== '0' ? `(${c.badge})` : ''].filter(Boolean).join(' ');
      const wp = c.weapon ? `｜${c.weapon.name} Lv.${c.weapon.level}${c.weapon.refine ? ` ${c.weapon.refine}` : ''}` : '';
      const sets = c.sets?.length ? `｜${c.sets.map((s) => `${s.name}×${s.n}`).join(' / ')}` : '';
      lines.push(`- ${head}${wp}${sets}`);
    }
    if (gameId === 'ZZMI' && team.buddy) lines.push(`- 邦布：${team.buddy.name}`);
    navigator.clipboard?.writeText(lines.join('\n')).then(() => showToast?.(`已複製「${team.name}」配隊文字`)).catch(() => showToast?.('無法存取剪貼簿', 'error'));
  };
  const full = teams.length >= MAX_TEAMS;
  const addButton = <button type="button" className="btn primary" disabled={full || !chars.length} title={full ? `最多 ${MAX_TEAMS} 隊` : undefined} onClick={() => setEditing({ team: null })}>＋ 新增配隊</button>;
  const pickedTeams = teams.filter((t) => pickedIds.has(t.id));

  const cards = teams.map((team, index) => {
    const teamAddable = planFor.addMany
      ? team.members.map((id) => charMap.get(id)).filter((c) => {
        if (!c) return false;
        const p = planFor(c);
        return p && !p.key && !p.disabled;
      })
      : [];
    return (
      <section key={team.id} className={`team ${dragIndex === index ? 'dragging' : ''} ${overIndex === index && dragIndex !== index ? 'drag-over' : ''}`.trim()}
        aria-label={team.name} translate="no"
        draggable={teams.length > 1 && !picking}
        onDragStart={() => setDragIndex(index)}
        onDragEnd={() => { setDragIndex(-1); setOverIndex(-1); }}
        onDragOver={(e) => { if (dragIndex >= 0 && dragIndex !== index) { e.preventDefault(); setOverIndex(index); } }}
        onDrop={(e) => { e.preventDefault(); if (dragIndex >= 0 && dragIndex !== index) moveTeam(dragIndex, index); setDragIndex(-1); setOverIndex(-1); }}>
        <div className="team-head">
          {picking && <input type="checkbox" className="team-pick-chk" aria-label={`勾選匯出：${team.name}`} checked={pickedIds.has(team.id)} onChange={() => togglePickTeam(team.id)} />}
          <h3 title={team.name} translate="no">{team.name}</h3>
          {teams.length > 1 && <button type="button" className="btn small ghost" disabled={index === 0} title="上移" aria-label="上移配隊" onClick={() => moveTeam(index, index - 1)}>↑</button>}
          {teams.length > 1 && <button type="button" className="btn small ghost" disabled={index === teams.length - 1} title="下移" aria-label="下移配隊" onClick={() => moveTeam(index, index + 1)}>↓</button>}
          {teamAddable.length > 0 && <button type="button" className="btn small" disabled={planFor.adding} title="將這隊尚未在養成清單的角色一次加入養成" onClick={() => planFor.addMany(teamAddable)}>＋ 養成</button>}
          <button type="button" className="btn small" onClick={() => setEditing({ team })}>編輯</button>
          {!full && <button type="button" className="btn small" onClick={() => duplicate(team, index)}>複製</button>}
          <button type="button" className="btn small" title="複製純文字陣容" onClick={() => copyTeamText(team)}>📋 文字</button>
          <button type="button" className="btn small" onClick={() => exportTeams([team])}>🖼 圖片</button>
          <button type="button" className="btn small" onClick={() => remove(index)}>刪除</button>
        </div>
        <div className={`team-members size-${TEAM_SIZE[gameId] || 4} ${gameId === 'ZZMI' && team.buddy ? 'with-buddy' : ''}`}>
          {team.members.map((id) => <MemberCard key={id} c={charMap.get(id)} gameId={gameId} codex={codex} onRelics={onRelics} />)}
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
    );
  });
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
      {teams.length > 0 && (() => {
        const dupNames = [];
        if (picking && pickedTeams.length > 1) {
          const seen = new Set();
          for (const t of pickedTeams) {
            for (const id of t.members) {
              if (seen.has(id)) {
                const name = charMap.get(id)?.name || id;
                if (!dupNames.includes(name)) dupNames.push(name);
              }
              seen.add(id);
            }
          }
        }
        const copyPickedText = () => {
          const text = pickedTeams.map((team) => {
            const members = team.members.map((id) => {
              const c = charMap.get(id);
              return c ? `${c.name}${c.weapon?.name ? `(${c.weapon.name})` : ''}` : id;
            }).join(' / ');
            return `${team.name}：${members}${gameId === 'ZZMI' && team.buddy?.name ? ` + ${team.buddy.name}` : ''}`;
          }).join('\n');
          navigator.clipboard?.writeText(text).then(() => showToast?.(`已複製 ${pickedTeams.length} 隊純文字陣容`)).catch(() => showToast?.('無法存取剪貼簿', 'error'));
        };
        const removePicked = () => {
          if (!pickedTeams.length) return;
          const gone = teams.map((team, index) => ({ team, index })).filter((x) => pickedIds.has(x.team.id));
          const next = teams.filter((t) => !pickedIds.has(t.id));
          saveTeams(gameId, next);
          setTeams(next);
          setPicking(false);
          setPickedIds(new Set());
          showToast?.(`已刪除 ${pickedTeams.length} 隊`, 'info', {
            label: '復原',
            plain: true,
            // 刪除後可能又新增、複製或改過：只把刪掉的放回去
            run: () => {
              const back = loadTeams(gameId);
              for (const { team, index } of gone) if (!back.some((x) => x.id === team.id)) back.splice(Math.min(index, back.length), 0, team);
              if (back.length > MAX_TEAMS) { showToast?.(`配隊已達上限（${MAX_TEAMS} 隊），放不回去`, 'error'); return; }
              commit(back);
            },
          });
        };
        return (
          <div className="teams-bar">
            {addButton}
            <button type="button" className="btn" onClick={() => exportTeams(teams)}>🖼 配隊圖</button>
            {teams.length > 1 && !picking && (
              <button type="button" className="btn" onClick={() => { setPicking(true); setPickedIds(new Set()); }}>☑ 選擇多隊</button>
            )}
            {picking && (
              <>
                <button type="button" className="btn primary" disabled={!pickedTeams.length} onClick={() => { exportTeams(pickedTeams); setPicking(false); }}>🖼 匯出圖片（{pickedTeams.length}）</button>
                <button type="button" className="btn" disabled={!pickedTeams.length} onClick={copyPickedText}>📋 複製文字</button>
                <button type="button" className="btn danger" disabled={!pickedTeams.length} onClick={removePicked}>刪除所選</button>
                <button type="button" className="btn" onClick={() => setPicking(false)}>取消</button>
                {dupNames.length > 0 && <span className="error-text">重複角色：{dupNames.join('、')}</span>}
              </>
            )}
          </div>
        );
      })()}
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

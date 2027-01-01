import { searchable } from './i18n/index.js';
import React, { Suspense, useEffect, useMemo, useRef, useState } from 'react';
import { api, errText } from './common.jsx';
import { lazyRetry } from './PageBoundary.jsx';
import { useFindKey } from './lib/useFindKey.js';
import { getRecordsTab, setRecordsTab } from './lib/recordsTab.js';
import { LEVEL_CAP, undertrained } from './lib/undertrained.js';
import { Face, rarityClass, shortRefine } from './RecordFace.jsx';
import usePlanButtons from './usePlanButtons.jsx';
import { loadBangboos } from './MemberCard.jsx';
import { MAX_TEAMS, TEAM_SIZE, buddyOf, loadTeams, nextTeamName, saveTeams } from './lib/teams.js';

const Teams = lazyRetry(() => import('./Teams.jsx'));
const Showcase = lazyRetry(() => import('./Showcase.jsx'));
const BannerPreview = lazyRetry(() => import('./BannerPreview.jsx'));
const ArtDialog = lazyRetry(() => import('./ArtDialog.jsx'));

// 戰績：角色狀況與深淵類挑戰（星鐵、絕區零、終末地）
const TEXT = {
  SRMI: { source: 'HoYoLAB 戰績', chars: '角色', challenges: '忘卻之庭、虛構敘事、末日幻影、異相仲裁', setting: 'HoYoLAB（國服：米游社）「戰績 → 設定」打開「在戰績上展示」與「角色詳情」' },
  ZZMI: { source: 'HoYoLAB 戰績', chars: '代理人', challenges: '式輿防衛戰、危局強襲戰', setting: 'HoYoLAB（國服：米游社）「戰績 → 設定」打開「在戰績上展示」與「角色詳情」' },
  GIMI: { source: 'HoYoLAB 戰績', chars: '角色', challenges: '深境螺旋、幻想真境劇詩、幽境危戰', setting: 'HoYoLAB（國服：米游社）「戰績 → 設定」打開「在戰績上展示」與「角色詳情」' },
  EFMI: { source: 'SKPORT（國服：森空島）', chars: '幹員', challenges: '', setting: '' },
};
const pad2 = (n) => String(n).padStart(2, '0');
const fmtAt = (t) => { if (!t) return ''; const d = new Date(t); return `${d.getMonth() + 1}/${d.getDate()} ${pad2(d.getHours())}:${pad2(d.getMinutes())}`; };
// 越小越好的欄位：變小才是進步
const LOWER_BETTER = /排名|時間|最快/;
const ELEMENT = { physical: '物理', fire: '火', ice: '冰', lightning: '雷', wind: '風', quantum: '量子', imaginary: '虛數' }; // 舊的星鐵紀錄存的是英文
const refreshing = new Map(); // 遊戲 → 進行中的查詢：切走再回來時接上，結果不會不見
const SORT_KEY = 'modhub.recordsSort';
const savedSort = () => {
  try {
    const v = localStorage.getItem(SORT_KEY);
    return v === 'level' || v === 'levelDesc' || v === 'consDesc' ? v : 'rarity';
  } catch { return 'rarity'; }
};
const consOf = (c) => {
  const b = String(c.badge || '').split('+')[0];
  if (b !== '' && Number.isFinite(Number(b))) return Number(b);
  const m = /\d+/.exec(String(c.rank || ''));
  return m ? Number(m[0]) : 0;
};
const rarityTag = (r) => {
  const s = String(r ?? '').toUpperCase();
  if (!s) return '';
  return /\d/.test(s) ? `${s}★` : `${s} 級`;
};

/** plan：null 表示這款不顯示「加入養成」；否則是按鈕的狀態 */
function CharCard({ c, plan, onRelics, onArt }) {
  return (
    <div className="rec-char">
      <div className="rec-char-side">
        <button type="button" className="art-face" aria-label={`換 ${c.name} 的角色圖`} onClick={() => onArt(c)}>
          <Face m={c} size={56} badge={c.badge} title="換角色圖" />
        </button>
      </div>
      <div className="rec-char-text">
        <b title={c.name}>{c.name}</b>
        {(c.element || c.profession || c.stage) && <span className="card-meta" title={[ELEMENT[c.element] || c.element, c.profession, c.stage].filter(Boolean).join(' · ')}>{[ELEMENT[c.element] || c.element, c.profession, c.stage].filter(Boolean).join(' · ')}</span>}
        {c.weapon && (
          <span className={`rec-weapon ${String(c.badge || '').includes('+') ? 'sig' : ''}`} title={c.weapon.name}>
            {c.weapon.icon && <img src={c.weapon.icon} alt="" loading="lazy" referrerPolicy="no-referrer" onError={(e) => { e.currentTarget.style.display = 'none'; }} />}
            <span><b>{c.weapon.name}</b><small>Lv.{c.weapon.level} · {c.weapon.refine}</small></span>
          </span>
        )}
        {c.skills && <span className="card-meta">技能 {c.skills}</span>}
        {(plan || (c.hasRelics && onRelics)) && (
          <div className="rec-char-acts">
            {plan && (
              <button type="button" className={`rec-plan ${plan.key ? 'had' : ''}`} disabled={plan.disabled} title={plan.title}
                aria-label={`${plan.label}：${c.name}`} onClick={plan.onClick}>{plan.label}</button>
            )}
            {c.hasRelics && onRelics && (
              <button type="button" className="rec-plan" title="到展示櫃看聖遺物／遺器詞條" aria-label={`看詞條：${c.name}`} onClick={() => onRelics(c)}>看詞條</button>
            )}
          </div>
        )}
      </div>
    </div>
  );
}

/** "2026/12/29 03:59" 之類的字串 → Date；看不懂回 null */
function parseWhen(s) {
  const m = String(s || '').match(/(\d{4})[/-](\d{1,2})[/-](\d{1,2})(?:\s+(\d{1,2}):(\d{2}))?/);
  return m ? new Date(+m[1], +m[2] - 1, +m[3], +(m[4] || 0), +(m[5] || 0)) : null;
}

/** 這一期還剩多久、已經過了幾成 */
function periodProgress(begin, end, now = Date.now()) {
  const b = parseWhen(begin), e = parseWhen(end);
  if (!b || !e || e <= b) return null;
  const pct = Math.max(0, Math.min(1, (now - b) / (e - b)));
  const left = e - now;
  const text = left <= 0 ? '已結束' : left >= 86400000 ? `剩 ${Math.ceil(left / 86400000)} 天` : `剩 ${Math.max(1, Math.ceil(left / 3600000))} 小時`;
  return { pct, text, ended: left <= 0 };
}

/** 結果：★☆ 星數畫成星星，S/A/B 之類畫成評級字 */
function Result({ value }) {
  const v = String(value || '');
  if (!v) return null;
  if (/^[★☆]+$/.test(v)) {
    const got = [...v].filter((c) => c === '★').length;
    const full = got === v.length;
    return (
      <span className={`rec-stars ${full ? 'full' : ''}`} aria-label={`${got}/${v.length} 星`} title={`${got}/${v.length} 星`}>
        {[...v].map((c, i) => <i key={i} className={c === '★' ? 'on' : ''}>★</i>)}
      </span>
    );
  }
  return <span className={`rec-rating rk-${v.replace(/[^a-z]/gi, '').toLowerCase() || 'x'}`}>{v}</span>;
}

const shortWhen = (t) => String(t || '').replace(/^\d{4}\//, ''); // 挑戰時間都在這一期內，不用寫年份

/** 隊伍裡的等級比自己的高：是借來的，命座和武器都不是自己這一隻的 */
const ownOf = (m, char) => (char && Number(m.level) <= Number(char.level) ? char : null);
/** 官方的挑戰紀錄沒有武器：用角色目前裝備的 */
const weaponOf = (m, char) => ownOf(m, char)?.weapon || null;

function TeamMember({ m: raw, char, cap, onRelics }) {
  const m = raw.name ? raw : { ...raw, name: char?.name || '' }; // 絕區零的挑戰紀錄只給代號，沒有名字
  const w = weaponOf(m, char);
  const own = ownOf(m, char);
  const badge = own?.badge;
  const clickable = Boolean(own?.hasRelics && onRelics);
  return (
    <div className="rec-member">
      {clickable ? (
        <button type="button" className="rec-member-link" title={`${m.name || ''} Lv.${m.level}${m.rank ? ` · ${m.rank}` : ''}（點擊看詞條）`} onClick={() => onRelics(own)}>
          <Face m={m} size={null} badge={badge === '0' ? '' : badge} level={m.level < cap} />
        </button>
      ) : (
        <div title={`${m.name || ''} Lv.${m.level}${m.rank ? ` · ${m.rank}` : ''}`}><Face m={m} size={null} badge={badge === '0' ? '' : badge} level={m.level < cap} /></div>
      )}
      <span className="rec-member-name">{m.name}</span>
      {w && (
        <span className={`rec-member-weapon ${String(badge || '').includes('+') ? 'sig' : ''}`} title={`目前裝備：${w.name} · Lv.${w.level} · ${w.refine}`}>
          {w.icon && <img className={rarityClass(w.rarity)} src={w.icon} alt={w.name} loading="lazy" referrerPolicy="no-referrer" onError={(e) => { e.currentTarget.style.display = 'none'; }} />}
          <span>{shortRefine(w.refine)}{w.level < cap && <small>Lv.{w.level}</small>}</span>
        </span>
      )}
    </div>
  );
}

/** 一關：左邊是關卡和結果，右邊是隊伍 */
function Floor({ f, charMap, cap, onRelics, onSaveTeam, chTitle }) {
  return (
    <div className={`rec-floor ${f.teams.length > 1 ? 'duo' : ''}`}>
      <div className="rec-floor-info">
        {f.icon && <img className="rec-boss" src={f.icon} alt="" referrerPolicy="no-referrer" onError={(e) => { e.currentTarget.style.display = 'none'; }} />}
        <div className="rec-floor-title">
          <b>{f.name}</b>
          <Result value={f.result} />
          {f.detail && <span className="rec-floor-detail">{f.detail}</span>}
          {f.time && <time>{shortWhen(f.time)}</time>}
        </div>
      </div>
      <div className="rec-teams">
        {f.teams.map((t, j) => {
          const label = String(t.label || '').replace(/^ · /, ''); // 舊紀錄的「 · 邦布 ○○」開頭多了分隔點
          const ownIds = [...new Set((t.members || []).filter((m) => ownOf(m, charMap.get(String(m.id)))).map((m) => String(m.id)))];
          return (
            <div key={j} className="rec-team">
              {(label || (onSaveTeam && ownIds.length > 0)) && (
                <div className="rec-team-head">
                  {label && <span className="rec-team-label">{label}</span>}
                  {onSaveTeam && ownIds.length > 0 && (
                    <button type="button" className="link rec-save-team" title="把這支通關隊伍存到配隊頁"
                      onClick={() => onSaveTeam(ownIds, [chTitle, f.name].filter(Boolean).join(' '), label)}>＋ 存為配隊</button>
                  )}
                </div>
              )}
              <div className="rec-team-faces">
                {t.members.map((m, k) => <TeamMember key={k} m={m} char={charMap.get(String(m.id))} cap={cap} onRelics={onRelics} />)}
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}

/** 沒有隊伍資料的關卡（多半是快速通關）：收成一排小格，不佔一整張卡 */
function LiteFloors({ list }) {
  if (!list.length) return null;
  return (
    <div className="rec-lite">
      {list.map((f, i) => (
        <div key={i} title={shortWhen(f.time)}>
          <span><b>{f.name}</b>{f.detail && <small>{f.detail}</small>}</span>
          <Result value={f.result} />
        </div>
      ))}
    </div>
  );
}

/** bare：只要關卡（歷史列表的那一列已經寫了日期和數字） */
function Challenge({ ch, gameId, charMap, bare, onRelics, onSaveTeam }) {
  const prog = periodProgress(ch.begin, ch.end);
  const cap = LEVEL_CAP[gameId] || 80;
  const main = ch.floors.filter((f) => f.teams.length);
  return (
    <div className="rec-challenge">
      {!bare && (
        <div className={`rec-hero game-${String(gameId || '').toLowerCase()}`}>
          <div className="rec-hero-main">
            <h3>{ch.title}{ch.name && <small>{ch.name}</small>}</h3>
            {(ch.begin || ch.end) && (
              <div className="rec-hero-dates" title={`${ch.begin} – ${ch.end}`}>
                <span>{ch.begin.slice(0, 10)} – {ch.end.slice(0, 10)}</span>
                {prog && !prog.ended && <><span className="bar"><i style={{ width: `${prog.pct * 100}%` }} /></span><b>{prog.text}</b></>}
              </div>
            )}
          </div>
          <div className="rec-hero-stats">
            {ch.summary.map((s) => <div key={s.label}><span>{s.label}</span><b>{s.value}</b></div>)}
          </div>
        </div>
      )}
      {!ch.hasData ? <div className="rec-nodata">這一期沒有挑戰紀錄</div> : (
        <>
          <div className={`rec-floors ${main.some((f) => f.teams.length > 1) ? 'wide' : ''}`}>
            {main.map((f, i) => <Floor key={i} f={f} charMap={charMap} cap={cap} onRelics={onRelics} onSaveTeam={onSaveTeam} chTitle={ch.title} />)}
          </div>
          <LiteFloors list={ch.floors.filter((f) => !f.teams.length)} />
          {main.some((f) => f.teams.some((t) => t.members.some((m) => weaponOf(m, charMap.get(String(m.id)))))) && <p className="card-meta rec-weapon-note">武器是角色目前裝備的，不一定是挑戰當時用的</p>}
        </>
      )}
    </div>
  );
}

const PERIODS = ['本期', '上期'];
/** 左邊選挑戰，右邊切本期／上期 */
function ChallengePicker({ challenges, current, onPick, chId }) {
  const find = (key, period) => challenges.find((c) => c.key === key && c.period === period);
  const kinds = [...new Map(challenges.map((c) => [c.key, c])).values()];
  return (
    <div className="rec-ch-bar">
      <div className="rec-ch-tabs">
        {kinds.map((k) => {
          const c = find(k.key, current?.period) || k;
          const head = c.hasData ? c.summary[0] : null;
          return (
            <button key={k.key} className={`rec-ch-tab ${k.key === current?.key ? 'active' : ''} ${c.hasData ? '' : 'dim'}`} aria-pressed={k.key === current?.key} onClick={() => onPick(chId(c))}>
              <span className="t">{c.title}</span>
              <span className="v">{head ? `${head.label} ${head.value}` : c.hasData ? '有紀錄' : '未挑戰'}</span>
            </button>
          );
        })}
      </div>
      {PERIODS.every((p) => challenges.some((c) => c.period === p)) && (
        <div className="seg">
          {PERIODS.map((p) => { const c = find(current?.key, p); return <button key={p} className={p === current?.period ? 'active' : ''} aria-pressed={p === current?.period} disabled={!c} onClick={() => onPick(chId(c))}>{p}</button>; })}
        </div>
      )}
    </div>
  );
}

const UNDER_FOLD = 6;
/** 近兩期上場過、等級或武器還沒滿的角色；沒有就不顯示 */
function Undertrained({ list, planFor }) {
  const [all, setAll] = useState(false);
  if (!list.length) return null;
  const shown = all ? list : list.slice(0, UNDER_FOLD);
  const addable = list.map((x) => x.c).filter((c) => {
    const p = planFor(c);
    return p && !p.key && !p.disabled;
  });
  return (
    <section className="rec-under" aria-label="上場過但沒練滿">
      <div className="rec-under-head">
        <b>上場過但沒練滿（{list.length}）</b>
        <span className="card-meta">本期和上期用過的角色，只看等級和武器等級</span>
        {planFor.addMany && addable.length > 1 && (
          <button type="button" className="btn small" disabled={planFor.adding} onClick={() => planFor.addMany(addable)}>
            {planFor.adding ? '加入中…' : `全部加入養成（${addable.length}）`}
          </button>
        )}
      </div>
      <div className="rec-under-list">
        {shown.map(({ c, times, level, weapon }) => {
          const plan = planFor(c);
          return (
            <div key={c.id} className="rec-under-row">
              <Face m={c} size={40} />
              <div className="rec-under-text">
                <b>{c.name}</b>
                <span className="card-meta">{[level && `等級 ${c.level}，差 ${level} 級`, weapon && `武器 ${c.weapon.level}，差 ${weapon} 級`].filter(Boolean).join('；')}</span>
                <span className="card-meta">上場 {times} 次</span>
              </div>
              {plan && (
                <button type="button" className={`rec-plan ${plan.key ? 'had' : ''}`} disabled={plan.disabled} title={plan.title}
                  aria-label={`${plan.label}：${c.name}`} onClick={plan.onClick}>{plan.label}</button>
              )}
            </div>
          );
        })}
      </div>
      {list.length > UNDER_FOLD && <button type="button" className="link" onClick={() => setAll(!all)}>{all ? '收合' : `再看 ${list.length - UNDER_FOLD} 個`}</button>}
    </section>
  );
}

/** 挑戰紀錄歷史：每一期一列，和前一期比較重點數字；點一列展開那一期的樓層和隊伍 */
export function History({ gameId, uid, charMap, reloadKey, onRelics, onSaveTeam }) {
  const [groups, setGroups] = useState(null);
  const [key, setKey] = useState('');
  const [open, setOpen] = useState('');
  useEffect(() => {
    let alive = true;
    api.recordsHistory(gameId, uid).then((g) => { if (alive) setGroups(g || []); }).catch(() => alive && setGroups([]));
    return () => { alive = false; };
  }, [gameId, uid, reloadKey]);
  if (!groups) return <div className="card-meta">讀取中…</div>;
  if (!groups.length) return <div className="card-meta">還沒有歷史紀錄。之後每次查詢戰績，有挑戰紀錄的那一期都會自動存下來。</div>;
  const g = groups.find((x) => x.key === key) || groups[0];
  return (
    <div className="rec-history">
      <div className="rec-ch-tabs">
        {groups.map((x) => (
          <button key={x.key} className={`rec-ch-tab ${x.key === g.key ? 'active' : ''}`} onClick={() => { setKey(x.key); setOpen(''); }}>
            <span className="t">{x.title}</span>
            <span className="v">{x.entries.length} 期</span>
          </button>
        ))}
      </div>
      <div className="rec-hist-list">
        {g.entries.map((e) => (
          <div key={e.id} className={`rec-hist-row ${open === e.id ? 'open' : ''}`}>
            <button className="rec-hist-head" onClick={() => setOpen(open === e.id ? '' : e.id)}>
              <span className="when">{e.begin ? `${e.begin.slice(0, 10)} – ${(e.end || '').slice(0, 10)}` : e.name}</span>
              {e.name && e.begin && <span className="name" title={e.name}>{e.name}</span>}
              <span className="stats">
                {(e.summary || []).map((st) => {
                  const d = e.diff?.[st.label];
                  return (
                    <span key={st.label} className="st">
                      {st.label} <b>{st.value}</b>
                      {d ? <i className={(d > 0) !== LOWER_BETTER.test(st.label) ? 'up' : 'down'} title="和前一期比較">{d > 0 ? '▲' : '▼'}{Math.abs(d)}{/秒$/.test(st.value) ? ' 秒' : ''}</i> : null}
                    </span>
                  );
                })}
              </span>
              <span className="chev">{open === e.id ? '▾' : '▸'}</span>
            </button>
            {open === e.id && <Challenge ch={e} gameId={gameId} charMap={charMap} bare onRelics={onRelics} onSaveTeam={onSaveTeam} />}
          </div>
        ))}
      </div>
    </div>
  );
}

export default function Records({ gameId, gameName, showToast, onOpenPlanner, categories, onShowLocal, onFindMods }) {
  const T = TEXT[gameId];
  const [data, setData] = useState(null);
  const [busy, setBusy] = useState(false);
  const [stage, setStage] = useState('');
  const [error, setError] = useState('');
  const [logins, setLogins] = useState(null);
  const [loginBusy, setLoginBusy] = useState('');
  const [wantTab, setWantTab] = useState(getRecordsTab);
  const [focus, setFocus] = useState(null); // 「看詞條」要展示櫃打開哪一位
  const setTab = (t) => { setRecordsTab(t); setWantTab(t); setFocus(null); }; // 自己換分頁後不要又跳回那一位
  const [chKey, setChKey] = useState('');
  const [q, setQ] = useState('');
  const [rarityFilter, setRarityFilter] = useState('');
  const [elFilter, setElFilter] = useState('');
  const [onlyUnmax, setOnlyUnmax] = useState(false);
  const [bannerFor, setBannerFor] = useState(null); // null = 關閉；[] = 全部；[id…] = 搜尋結果
  const [bannerTeams, setBannerTeams] = useState(null); // 要產配隊圖的隊伍
  const [artFor, setArtFor] = useState(null); // 要換圖的角色
  const [sort, setSortState] = useState(savedSort);
  const setSort = (v) => { setSortState(v); try { localStorage.setItem(SORT_KEY, v); } catch { /* 存不了就只記這一次 */ } };

  const refreshLogins = async () => { try { setLogins(await api.gachaLoginStatus(gameId)); } catch { setLogins([]); } };
  useEffect(() => {
    let ok = true;
    setData(null); setError(''); setLogins(null); setChKey(''); setQ(''); setRarityFilter(''); setElFilter(''); setOnlyUnmax(false); setBannerFor(null); setBannerTeams(null); setFocus(null); setArtFor(null);
    api.recordsGet(gameId).then((d) => ok && setData(d)).catch(() => {});
    refreshLogins();
    if (refreshing.has(gameId)) follow(refreshing.get(gameId));
    const off = api.onRecordsProgress?.((p) => { if (p.gameId === gameId) setStage(p.stage); });
    return () => { ok = false; off?.(); alive.current = false; };
  }, [gameId]); // eslint-disable-line react-hooks/exhaustive-deps

  // 連不上而無法確認時也讓查詢可以按：按了會說明是連線問題
  const loggedIn = (logins || []).some((l) => l.loggedIn || l.error);
  const alive = useRef(true);
  const query = (uid) => {
    const job = Promise.resolve(api.recordsRefresh(gameId, uid ? { uid } : {})).finally(() => refreshing.delete(gameId));
    refreshing.set(gameId, job);
    return follow(job);
  };
  async function follow(job) {
    alive.current = true;
    setBusy(true); setError(''); setStage('');
    try {
      const r = await job;
      if (!alive.current) return; // 已經切走：回來時會讀到存好的結果
      setData(r);
      if (r.warnings?.length) showToast(`部分資料讀不到：${r.warnings[0]}`, 'error');
    } catch (e) {
      setError(errText(e));
      if (/登入/.test(errText(e))) refreshLogins(); // 登入過期時讓上方換成「登入」按鈕
    } finally { setBusy(false); setStage(''); }
  }
  const doLogin = async (provider) => {
    setLoginBusy(provider);
    try {
      const s = await api.gachaLogin(gameId, provider);
      showToast(s.loggedIn ? `已登入 ${s.label}` : '登入視窗已關閉，尚未登入', s.loggedIn ? 'info' : 'error');
      await refreshLogins();
    } catch (e) { showToast(errText(e), 'error'); } finally { setLoginBusy(''); }
  };
  const doLogout = async (provider) => {
    setLoginBusy(provider);
    try { await api.gachaLogout(gameId, provider); showToast('已登出'); await refreshLogins(); } catch (e) { showToast(errText(e), 'error'); } finally { setLoginBusy(''); }
  };

  const ownUid = data?.role?.uid;
  const openRelics = ownUid ? (c) => { setTab('showcase'); setFocus({ uid: String(ownUid), id: String(c.id), name: c.name }); } : undefined;
  const saveChallengeTeam = async (memberIds, hintName, label = '') => {
    const size = TEAM_SIZE[gameId] || 4;
    const members = memberIds.slice(0, size);
    if (!members.length) return;
    // 絕區零的邦布寫在標籤裡：存成配隊的邦布，不放進隊名
    const buddyName = gameId === 'ZZMI' ? buddyOf(label) : '';
    const buddy = buddyName ? (await loadBangboos(gameId)).find((b) => b.name === buddyName) || null : null;
    const existing = loadTeams(gameId);
    const sig = [...members].sort().join(',');
    if (existing.some((x) => [...x.members].sort().join(',') === sig)) {
      showToast?.('配隊裡已經有相同成員的隊伍了');
      return;
    }
    if (existing.length >= MAX_TEAMS) {
      showToast?.(`配隊已達上限（${MAX_TEAMS} 隊），請先刪除舊的再新增`, 'error');
      return;
    }
    const cleanName = String([hintName, buddy ? '' : label].filter(Boolean).join(' ')).replace(/\s+/g, ' ').trim().slice(0, 20) || nextTeamName(existing);
    const next = [...existing, { id: `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 7)}`, name: cleanName, members, buddy }];
    if (saveTeams(gameId, next)) {
      showToast?.(`已存為配隊「${cleanName}」`, 'info', { label: '前往配隊', plain: true, run: () => setTab('teams') });
    } else {
      showToast?.('配隊存不起來，請檢查本機空間', 'error');
    }
  };
  // 展示櫃查到自己的、或換了角色圖：重讀戰績，套裝、「看詞條」和新的圖馬上出現
  const reloadOwn = () => Promise.resolve(api.recordsGet(gameId))
    .then((d) => { if (d) setData((cur) => (cur?.fetchedAt > d.fetchedAt ? cur : d)); })
    .catch(() => {});

  const filterMeta = useMemo(() => {
    const list = data?.characters || [];
    const rarities = [...new Set(list.map((c) => rarityTag(c.rarity)).filter(Boolean))];
    const elements = [...new Set(list.map((c) => ELEMENT[c.element] || c.element).filter(Boolean))];
    return { rarities, elements };
  }, [data]);
  const hasFilter = Boolean(q.trim() || onlyUnmax || rarityFilter || elFilter);
  const chars = useMemo(() => {
    const list = data?.characters || [];
    const s = q.trim().toLowerCase();
    const maxLv = gameId === 'ZZMI' ? 60 : gameId === 'SRMI' ? 80 : 90;
    let found = s ? list.filter((c) => searchable(c.name, c.element, c.profession, c.weapon?.name).includes(s)) : list;
    if (rarityFilter) found = found.filter((c) => rarityTag(c.rarity) === rarityFilter);
    if (elFilter) found = found.filter((c) => (ELEMENT[c.element] || c.element) === elFilter);
    if (onlyUnmax) found = found.filter((c) => (c.level || 0) < maxLv);
    // 原本的順序就是稀有度；同等級的照原順序（sort 是穩定的）
    if (sort === 'level') return [...found].sort((a, b) => (a.level || 0) - (b.level || 0));
    if (sort === 'levelDesc') return [...found].sort((a, b) => (b.level || 0) - (a.level || 0));
    if (sort === 'consDesc') return [...found].sort((a, b) => consOf(b) - consOf(a));
    return found;
  }, [data, q, sort, onlyUnmax, rarityFilter, elFilter, gameId]);
  const challenges = data?.challenges || [];
  const chId = (c) => `${c.key}:${c.period}`;
  const current = challenges.find((c) => chId(c) === chKey) || challenges[0];
  const charMap = useMemo(() => new Map((data?.characters || []).map((c) => [String(c.id), c])), [data]);
  const hasDomains = (data?.domains || []).length > 0;
  // 這款沒有那個子分頁就先看角色（不改記住的值）
  const tab = (wantTab === 'domains' && !hasDomains) || (['challenges', 'history'].includes(wantTab) && !challenges.length && gameId === 'EFMI') ? 'chars' : wantTab;

  // 只有角色頁有搜尋框：在其他子分頁按 Ctrl+F 就切過去；還沒查過資料時沒有東西可搜
  const searchRef = useRef(null);
  useFindKey(searchRef, () => {
    if (!T || !data || tab === 'chars') return false;
    setTab('chars');
    return true;
  });

  const under = useMemo(() => undertrained(gameId, data), [gameId, data]);
  const planFor = usePlanButtons(gameId, Boolean(T && data) && (tab === 'chars' || (tab === 'challenges' && under.length > 0)), onOpenPlanner, showToast);

  if (!T) return <div className="gacha"><div className="empty">{gameName}還沒有戰績查詢</div></div>;

  return (
    <div className="gacha records">
      <header className="toolbar">
        {data?.roles?.length > 1 && (
          <select className="sel" value={data.role?.uid || ''} disabled={busy} onChange={(e) => query(e.target.value)}>
            {data.roles.map((r) => <option key={r.uid} value={r.uid}>{r.name || r.uid}{r.server ? ` · ${r.server}` : ''}</option>)}
          </select>
        )}
        <button className="btn primary" onClick={() => query(data?.role?.uid)} disabled={busy || logins === null || !loggedIn} title={logins && !loggedIn ? '先登入官方帳號' : undefined}>{busy ? '查詢中…' : data ? '↻ 重新查詢' : '查詢戰績'}</button>
        {busy && stage && <span className="codex-src">{stage}</span>}
        <div className="rec-accts" title="官方帳號：和抽卡紀錄共用同一個登入；帳號密碼只輸入在官方網頁上">
        {logins === null && <span className="card-meta">檢查登入狀態…</span>}
        {(logins || []).map((l) => (!l.loggedIn && logins.some((x) => x.loggedIn) ? (
          // 已經登入一服：另一服只留一顆小按鈕
          <button key={l.provider} className="btn small rec-other" disabled={!!loginBusy} title={l.error ? '無法確認登入狀態（連線失敗？）' : undefined} onClick={() => doLogin(l.provider)}>{loginBusy === l.provider ? '登入視窗已開啟…' : `登入 ${l.label}`}</button>
        ) : (
          <div key={l.provider} className={`acct ${l.loggedIn ? 'on' : ''}`}>
            <span className="acct-name">{l.label}</span>
            {l.loggedIn
              ? <span className="card-meta" title={l.roles?.map((r) => [r.name || r.uid, r.server].filter(Boolean).join(' · ')).join('\n')}>已登入{!data && l.roles?.length ? `：${l.roles.map((r) => `${r.name || r.uid}${r.server ? `（${r.server}）` : ''}`).join('、')}` : ''}</span>
              : <span className="card-meta" title={l.error || ''}>{l.error ? '無法確認登入狀態（連線失敗？）' : '未登入'}</span>}
            {l.loggedIn
              ? <button className="link" disabled={!!loginBusy} onClick={() => doLogout(l.provider)}>登出</button>
              : <button className="btn small" disabled={!!loginBusy} onClick={() => doLogin(l.provider)}>{loginBusy === l.provider ? '登入視窗已開啟…' : '登入'}</button>}
          </div>
        )))}
        </div>
      </header>

      <div className="rec-nav">
        {data ? (
          <div className="seg rec-tabs">
            <button className={tab === 'chars' ? 'active' : ''} onClick={() => setTab('chars')}>{T.chars}（{data.characters?.length || 0}）</button>
            <button className={tab === 'teams' ? 'active' : ''} onClick={() => setTab('teams')}>配隊</button>
            {(challenges.length > 0 || gameId !== 'EFMI') && <button className={tab === 'challenges' ? 'active' : ''} onClick={() => setTab('challenges')}>挑戰紀錄</button>}
            {(challenges.length > 0 || gameId !== 'EFMI') && <button className={tab === 'history' ? 'active' : ''} onClick={() => setTab('history')}>歷史</button>}
            {hasDomains && <button className={tab === 'domains' ? 'active' : ''} onClick={() => setTab('domains')}>地區發展</button>}
            <button className={tab === 'showcase' ? 'active' : ''} onClick={() => setTab('showcase')}>展示櫃</button>
          </div>
        ) : (
          <div className="seg rec-tabs">
            <button className={tab !== 'showcase' ? 'active' : ''} onClick={() => setTab('chars')}>戰績</button>
            <button className={tab === 'showcase' ? 'active' : ''} onClick={() => setTab('showcase')}>展示櫃</button>
          </div>
        )}
        {data && !(data.roles?.length > 1) && !['chars', 'showcase'].includes(tab) && <span className="codex-src rec-who" translate="no">{data.role?.name}</span>}
        {data?.fetchedAt && !busy && tab !== 'showcase' && <span className="codex-src">資料時間 {fmtAt(data.fetchedAt)} · 來源 {data.cn ? '米游社戰績' : T.source}</span>}
      </div>

      <div className="gacha-body">
        {error && (
          <div className="warn-box big">
            {error}
            {T.setting && /10102|公開/.test(error) && <div className="steps">改好後再按上方的「{data ? '重新查詢' : '查詢戰績'}」。</div>}
            {data?.fetchedAt && <div className="steps">下面顯示的是 {fmtAt(data.fetchedAt)} 查到的資料。</div>}
          </div>
        )}

        {!data && !error && tab !== 'showcase' && (
          <div className="gacha-intro">
            <h3>{gameName}戰績</h3>
            <p>查看{T.chars}的等級、{{ EFMI: '潛能、突破', SRMI: '星魂', ZZMI: '影畫', GIMI: '命座' }[gameId]}與裝備{T.challenges ? `，以及${T.challenges}每一層的星數和隊伍` : '，以及理智、通行證、地區發展等帳號概況'}。</p>
            <ol>
              <li>先在上方登入{gameId === 'EFMI' ? '鷹角通行證' : '官方帳號：國際服選 HoYoLAB，國服選米游社'}（和抽卡紀錄是同一個登入）。</li>
              {T.setting && <li>確認 {T.setting}。</li>}
              <li>按「查詢戰績」。資料會留在本機，下次打開直接看得到。</li>
            </ol>
          </div>
        )}

        {data && (
          <>
            {data.warnings?.length > 0 && <div className="warn-box">部分資料讀不到：{data.warnings.join('；')}</div>}

            {tab === 'chars' && (
              <>
                <div className="rec-role">
                  <div>
                    <b className="rec-role-name" translate="no">{data.role?.name || '—'}</b>
                    <span className="card-meta">
                      {data.role?.uid ? (
                        <button type="button" className="link" title="點擊複製 UID" onClick={() => navigator.clipboard?.writeText(String(data.role.uid)).then(() => showToast?.('已複製 UID')).catch(() => {})}>
                          UID {data.role.uid}
                        </button>
                      ) : 'UID —'}
                      {data.role?.server ? ` · ${data.role.server}` : ''}{data.role?.level ? ` · Lv.${data.role.level}` : ''}
                    </span>
                  </div>
                  <div className="rec-stats">
                    {(data.stats || []).map((s) => <div key={s.label} className="rec-stat"><span>{s.label}</span><b>{s.value}</b></div>)}
                  </div>
                </div>
                <div className="rec-chars-bar">
                  <input ref={searchRef} className="search rec-search" title="Ctrl+F" placeholder={`搜尋${T.chars}、屬性、武器…`} value={q} onChange={(e) => setQ(e.target.value)}
                    onKeyDown={(e) => { if (e.key === 'Escape' && q) { e.stopPropagation(); setQ(''); } }} />
                  <select className="sel" aria-label="排序" title="排序" value={sort} onChange={(e) => setSort(e.target.value)}>
                    <option value="rarity">稀有度</option>
                    <option value="levelDesc">等級高 → 低</option>
                    <option value="level">等級低 → 高</option>
                    <option value="consDesc">命座／星魂高 → 低</option>
                  </select>
                  <label className="check"><input type="checkbox" checked={onlyUnmax} onChange={(e) => setOnlyUnmax(e.target.checked)} />只看未滿級</label>
                  {hasFilter && (
                    <>
                      <span className="card-meta">{chars.length} / {(data.characters || []).length}</span>
                      <button type="button" className="link" onClick={() => { setQ(''); setOnlyUnmax(false); setRarityFilter(''); setElFilter(''); }}>清除篩選</button>
                    </>
                  )}
                  <button className="btn" disabled={!chars.length} title={hasFilter ? `只用篩選後的 ${chars.length} 位` : `全部 ${chars.length} 位`}
                    onClick={() => setBannerFor(hasFilter ? chars.map((c) => c.id || c.name) : [])}>🖼 角色圖{hasFilter ? '（篩選結果）' : ''}</button>
                </div>
                {(filterMeta.rarities.length > 1 || filterMeta.elements.length > 1) && (
                  <div className="rec-filters">
                    {filterMeta.rarities.length > 1 && filterMeta.rarities.map((r) => (
                      <button key={r} type="button" className={`rec-fchip ${rarityFilter === r ? 'on' : ''}`} aria-pressed={rarityFilter === r}
                        onClick={() => setRarityFilter(rarityFilter === r ? '' : r)}>{r}</button>
                    ))}
                    {filterMeta.rarities.length > 1 && filterMeta.elements.length > 1 && <span className="rec-fsep" aria-hidden="true" />}
                    {filterMeta.elements.length > 1 && filterMeta.elements.map((el) => (
                      <button key={el} type="button" className={`rec-fchip ${elFilter === el ? 'on' : ''}`} aria-pressed={elFilter === el}
                        onClick={() => setElFilter(elFilter === el ? '' : el)}>{el}</button>
                    ))}
                  </div>
                )}
                {chars.length ? <div className="rec-chars">{chars.map((c) => <CharCard key={c.id || c.name} c={c} plan={planFor(c)} onRelics={openRelics} onArt={setArtFor} />)}</div> : <div className="card-meta">沒有符合的{T.chars}</div>}
              </>
            )}

            {tab === 'teams' && <Suspense fallback={<div className="lazy-loading">載入中…</div>}><Teams key={gameId} gameId={gameId} data={data} showToast={showToast} onExport={setBannerTeams} onRelics={openRelics} onOpenPlanner={onOpenPlanner} /></Suspense>}

            {tab === 'challenges' && (
              challenges.length ? (
                <>
                  <ChallengePicker challenges={challenges} current={current} onPick={setChKey} chId={chId} />
                  {current && <Challenge ch={current} gameId={gameId} charMap={charMap} onRelics={openRelics} onSaveTeam={saveChallengeTeam} />}
                  <Undertrained key={data.role?.uid || ''} list={under} planFor={planFor} />
                </>
              ) : <div className="card-meta">沒有讀到挑戰紀錄</div>
            )}

            {tab === 'history' && <History gameId={gameId} uid={data.role?.uid} charMap={charMap} reloadKey={data.fetchedAt} onRelics={openRelics} onSaveTeam={saveChallengeTeam} />}

            {tab === 'domains' && (
              <div className="rec-domains">
                {data.domains.map((d) => (
                  <div key={d.name} className="rec-domain">
                    <b>{d.name}{d.level != null ? ` · Lv.${d.level}` : ''}</b>
                    {d.settlements.length > 0 && <span className="card-meta">{d.settlements.join('、')}</span>}
                    {Object.keys(d.collections).length > 0 && <span className="card-meta">{Object.entries(d.collections).map(([k, v]) => `${k} ${v}`).join(' · ')}</span>}
                  </div>
                ))}
              </div>
            )}

            {data.note && tab !== 'showcase' && <div className="card-meta">{data.note}</div>}
            <Suspense fallback={null}>
              {bannerFor && <BannerPreview gameId={gameId} chars={data.characters} ids={bannerFor} onArtChange={reloadOwn} onClose={() => setBannerFor(null)} showToast={showToast} />}
              {bannerTeams && <BannerPreview gameId={gameId} chars={data.characters} teams={bannerTeams} onArtChange={reloadOwn} onClose={() => setBannerTeams(null)} showToast={showToast} />}
              {artFor && <ArtDialog gameId={gameId} c={artFor} showToast={showToast} onClose={() => setArtFor(null)} onSaved={reloadOwn} />}
            </Suspense>
          </>
        )}

        {/* 不需要登入；放在外面，戰績讀進來時才不會重新掛載、把查到的結果清掉 */}
        {tab === 'showcase' && (
          <Suspense fallback={<div className="lazy-loading">載入中…</div>}>
            <Showcase key={gameId} gameId={gameId} ownUid={ownUid} own={data?.characters} showToast={showToast} focus={focus} onOwnFresh={reloadOwn} onArtChange={reloadOwn}
              onOpenPlanner={onOpenPlanner} categories={categories} onShowLocal={onShowLocal} onFindMods={onFindMods} />
          </Suspense>
        )}
      </div>
    </div>
  );
}

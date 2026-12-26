import { searchable } from './i18n/index.js';
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { api, errText } from './common.jsx';
import { useDialog } from './lib/useDialog.js';
import { useFindKey } from './lib/useFindKey.js';
import { pressable } from './lib/a11y.js';
import { getRecordsTab, setRecordsTab } from './lib/recordsTab.js';
import { undertrained } from './lib/undertrained.js';
import { RES_FIELDS, loadRes, resItems, saveRes } from './lib/gachaRes.js';
import { addCharacterToPlan, findTarget, matchCharacter } from './lib/plannerAdd.js';

// 戰績：角色狀況與深淵類挑戰（星鐵、絕區零、終末地）
const TEXT = {
  SRMI: { source: 'HoYoLAB 戰績', chars: '角色', challenges: '忘卻之庭、虛構敘事、末日幻影、異相仲裁', setting: 'HoYoLAB（國服：米游社）「戰績 → 設定」打開「在戰績上展示」與「角色詳情」' },
  ZZMI: { source: 'HoYoLAB 戰績', chars: '代理人', challenges: '式輿防衛戰、危局強襲戰', setting: 'HoYoLAB（國服：米游社）「戰績 → 設定」打開「在戰績上展示」與「角色詳情」' },
  GIMI: { source: 'HoYoLAB 戰績', chars: '角色', challenges: '深境螺旋、幻想真境劇詩、幽境危戰', setting: 'HoYoLAB（國服：米游社）「戰績 → 設定」打開「在戰績上展示」與「角色詳情」' },
  EFMI: { source: 'SKPORT（國服：森空島）', chars: '幹員', challenges: '', setting: '' },
};
const pad2 = (n) => String(n).padStart(2, '0');
const fmtAt = (t) => { if (!t) return ''; const d = new Date(t); return `${d.getMonth() + 1}/${d.getDate()} ${pad2(d.getHours())}:${pad2(d.getMinutes())}`; };
const rarityClass = (r) => `r-${String(r || '').toLowerCase()}`;
// 越小越好的欄位：變小才是進步
const LOWER_BETTER = /排名|時間|最快/;
const ELEMENT = { physical: '物理', fire: '火', ice: '冰', lightning: '雷', wind: '風', quantum: '量子', imaginary: '虛數' }; // 舊的星鐵紀錄存的是英文
const refreshing = new Map(); // 遊戲 → 進行中的查詢：切走再回來時接上，結果不會不見
const SORT_KEY = 'modhub.recordsSort';
const savedSort = () => { try { return localStorage.getItem(SORT_KEY) === 'level' ? 'level' : 'rarity'; } catch { return 'rarity'; } };

function Face({ m, size = 44, badge }) {
  const [bad, setBad] = useState(false);
  return (
    <div className={`rec-face ${rarityClass(m.rarity)}`} style={{ width: size, height: size }} title={`${m.name || ''} Lv.${m.level}${m.rank ? ` · ${m.rank}` : ''}`}>
      {m.icon && !bad ? <img src={m.icon} alt="" loading="lazy" referrerPolicy="no-referrer" onError={() => setBad(true)} /> : <span>{(m.name || '?').slice(0, 1)}</span>}
      <small>{m.level}</small>
      {badge != null && badge !== '' && <em className={`rec-badge ${badge.includes('+') ? 'sig' : ''}`} title={badge.includes('+') ? '命座／星魂／影畫／潛能 + 專武的精煉／疊影' : '命座／星魂／影畫／潛能'}>{badge}</em>}
    </div>
  );
}

/** plan：null 表示這款不顯示「加入養成」；否則是按鈕的狀態 */
function CharCard({ c, plan }) {
  return (
    <div className="rec-char">
      <div className="rec-char-side">
        <Face m={c} size={56} badge={c.badge} />
        {plan && (
          <button type="button" className={`rec-plan ${plan.key ? 'had' : ''}`} disabled={plan.disabled} title={plan.title}
            aria-label={`${plan.label}：${c.name}`} onClick={plan.onClick}>{plan.label}</button>
        )}
      </div>
      <div className="rec-char-text">
        <b>{c.name}</b>
        {(c.element || c.profession || c.stage) && <span className="card-meta">{[ELEMENT[c.element] || c.element, c.profession, c.stage].filter(Boolean).join(' · ')}</span>}
        {c.weapon && (
          <span className={`rec-weapon ${String(c.badge || '').includes('+') ? 'sig' : ''}`} title={c.weapon.name}>
            {c.weapon.icon && <img src={c.weapon.icon} alt="" loading="lazy" referrerPolicy="no-referrer" onError={(e) => { e.currentTarget.style.display = 'none'; }} />}
            <span><b>{c.weapon.name}</b><small>Lv.{c.weapon.level} · {c.weapon.refine}</small></span>
          </span>
        )}
        {c.skills && <span className="card-meta">技能 {c.skills}</span>}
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

/** 樓層是不是拿滿（用來決定卡片左邊的色條） */
function floorTier(f) {
  const v = String(f.result || '');
  if (/^[★☆]+$/.test(v)) return v.includes('☆') ? ([...v].some((c) => c === '★') ? 'part' : 'none') : 'full';
  if (/^s/i.test(v)) return 'full';
  if (v) return 'part';
  return '';
}

function TeamMember({ m, char }) {
  return (
    <div className="rec-member" title={`${m.name || ''} Lv.${m.level}${m.rank ? ` · ${m.rank}` : ''}${char?.weapon ? `\n${char.weapon.name} · ${char.weapon.refine}` : ''}`}>
      <Face m={m} size={54} badge={char?.badge} />
      <span>{m.name}</span>
    </div>
  );
}

function Floor({ f, charMap }) {
  const tier = floorTier(f);
  const split = f.teams.length > 1;
  return (
    <div className={`rec-floor ${tier ? `t-${tier}` : ''}`}>
      <div className="rec-floor-head">
        {f.icon && <img className="rec-boss" src={f.icon} alt="" referrerPolicy="no-referrer" onError={(e) => { e.currentTarget.style.display = 'none'; }} />}
        <div className="rec-floor-title">
          <b>{f.name}</b>
          {(f.detail || f.time) && (
            <span className="rec-floor-meta">
              {f.detail && f.detail.split(' · ').map((d) => <em key={d}>{d}</em>)}
              {f.time && <time>{f.time}</time>}
            </span>
          )}
        </div>
        <Result value={f.result} />
      </div>
      {f.teams.length > 0 && (
        <div className={`rec-teams ${split ? 'split' : ''}`}>
          {f.teams.map((t, j) => (
            <div key={j} className="rec-team">
              {t.label && <span className="rec-team-label">{t.label}</span>}
              <div className="rec-team-faces">
                {t.members.map((m, k) => <TeamMember key={k} m={m} char={charMap.get(String(m.id))} />)}
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

function Challenge({ ch, gameId, charMap }) {
  const prog = periodProgress(ch.begin, ch.end);
  const [head, ...rest] = ch.summary;
  return (
    <div className="rec-challenge">
      <div className={`rec-hero game-${String(gameId || '').toLowerCase()}`}>
        <div className="rec-hero-main">
          <div className="rec-hero-title">
            <h3>{ch.title}</h3>
            <span className="rec-period">{ch.period}</span>
          </div>
          {ch.name && <div className="rec-ch-name">{ch.name}</div>}
          {(ch.begin || ch.end) && <div className="rec-hero-dates">{ch.begin} – {ch.end}</div>}
          {prog && (
            <div className="rec-hero-prog" title={prog.ended ? '這一期已結束' : `這一期已過 ${Math.round(prog.pct * 100)}%`}>
              <div className="bar"><i style={{ width: `${prog.pct * 100}%` }} /></div>
              <span>{prog.text}</span>
            </div>
          )}
        </div>
        {head && (
          <div className="rec-hero-stats">
            <div className="rec-hero-big"><span>{head.label}</span><b>{head.value}</b></div>
            {rest.length > 0 && (
              <div className="rec-hero-rest">
                {rest.map((s) => <div key={s.label}><span>{s.label}</span><b>{s.value}</b></div>)}
              </div>
            )}
          </div>
        )}
      </div>
      {!ch.hasData ? (
        <div className="rec-nodata"><div>🏳</div>這一期沒有挑戰紀錄</div>
      ) : (
        <div className="rec-floors">
          {ch.floors.map((f, i) => <Floor key={i} f={f} charMap={charMap} />)}
        </div>
      )}
    </div>
  );
}

/** 挑戰切換：每一項顯示期別和第一個重點數字 */
function ChallengePicker({ challenges, current, onPick, chId }) {
  return (
    <div className="rec-ch-tabs">
      {challenges.map((c) => {
        const on = current && chId(current) === chId(c);
        const head = c.hasData ? c.summary[0] : null;
        return (
          <button key={chId(c)} className={`rec-ch-tab ${on ? 'active' : ''} ${c.hasData ? '' : 'dim'}`} onClick={() => onPick(chId(c))}>
            <span className="t">{c.title}<small>{c.period}</small></span>
            <span className="v">{head ? `${head.label} ${head.value}` : c.hasData ? '有紀錄' : '未挑戰'}</span>
          </button>
        );
      })}
    </div>
  );
}

const UNDER_FOLD = 6;
/** 近兩期上場過、等級或武器還沒滿的角色；沒有就不顯示 */
function Undertrained({ list, planFor }) {
  const [all, setAll] = useState(false);
  if (!list.length) return null;
  const shown = all ? list : list.slice(0, UNDER_FOLD);
  return (
    <section className="rec-under" aria-label="上場過但沒練滿">
      <div className="rec-under-head">
        <b>上場過但沒練滿（{list.length}）</b>
        <span className="card-meta">本期和上期用過的角色，只看等級和武器等級</span>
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

/** 角色圖預覽：主程序產生 PNG，這裡顯示，再決定儲存或複製 */
function BannerPreview({ gameId, ids, chars, onClose, showToast }) {
  const dlg = useDialog({ onClose, label: '角色圖預覽' });
  const [img, setImg] = useState(null);
  const [busy, setBusy] = useState(true);
  const [error, setError] = useState('');
  // 顯示選項記在本機，下次產生沿用
  const [opts, setOpts] = useState(() => {
    try { return { group: true, showName: true, showUid: true, ...JSON.parse(localStorage.getItem('modhub.recordsBanner') || '{}') }; } catch { return { group: true, showName: true, showUid: true }; }
  });
  const setOpt = (k, v) => setOpts((o) => { const n = { ...o, [k]: v }; try { localStorage.setItem('modhub.recordsBanner', JSON.stringify(n)); } catch {} return n; });
  const hero = opts.hero?.[gameId] || '';
  // 抽卡資源：draft 是正在填的，按「套用」才重新產圖
  const [res, setRes] = useState(() => loadRes(gameId));
  const [draft, setDraft] = useState(res);
  const applyRes = (e) => { e.preventDefault(); const v = saveRes(gameId, draft); setDraft(v); setRes(v); };
  const heroes = ids.length ? chars.filter((c) => ids.includes(c.id || c.name)) : chars;
  const [zoom, setZoom] = useState(false);
  useEffect(() => {
    let alive = true;
    setBusy(true); setError('');
    const items = resItems(gameId, res);
    api.recordsRenderBanner(gameId, ids.length ? ids : null, items.length ? { ...opts, res: items } : opts)
      .then((r) => { if (alive) setImg(r); })
      .catch((e) => { if (alive) setError(errText(e)); })
      .finally(() => { if (alive) setBusy(false); });
    return () => { alive = false; };
  }, [gameId, ids, opts, res]);
  const save = async () => { try { const p = await api.recordsSaveBanner(); if (p) showToast(`已儲存角色圖：${p}`); } catch (e) { showToast(errText(e), 'error'); } };
  // 先用瀏覽器的剪貼簿 API（不經主程序），不行再請主程序複製
  const copy = async () => {
    try {
      if (navigator.clipboard?.write && typeof window.ClipboardItem === 'function') {
        try {
          const blob = await (await fetch(img.dataUrl)).blob();
          await navigator.clipboard.write([new window.ClipboardItem({ 'image/png': blob })]);
          showToast('已複製到剪貼簿，可以直接貼到聊天軟體');
          return;
        } catch { /* 改用主程序 */ }
      }
      await api.recordsCopyBanner();
      showToast('已複製到剪貼簿，可以直接貼到聊天軟體');
    } catch (e) { showToast(`複製失敗：${errText(e)}`, 'error'); }
  };
  const viewRef = useRef(null);
  useEffect(() => { if (viewRef.current) { viewRef.current.scrollLeft = 0; viewRef.current.scrollTop = 0; } }, [zoom, img]);
  return (
    <div className="modal-bg" onClick={onClose}>
      <div className="modal rec-banner-modal" onClick={(e) => e.stopPropagation()} {...dlg}>
        <div className="row rec-banner-head">
          <h3>角色圖預覽</h3>
          {img && <span className="card-meta">{img.count} 位 · {img.width}×{img.height}</span>}
          {img?.missing > 0 && !busy && <span className="error-text">有 {img.missing} 張圖沒載到，檢查網路後關掉再開一次</span>}
          <div className="spacer" />
          {heroes.length > 3 && (
            <label className="rec-hero-pick">封面角色
              <select value={heroes.some((c) => (c.id || c.name) === hero) ? hero : ''} disabled={busy} onChange={(e) => setOpt('hero', { ...opts.hero, [gameId]: e.target.value })}>
                <option value="">自動（練度最高）</option>
                {heroes.map((c) => <option key={c.id || c.name} value={c.id || c.name}>{c.name}</option>)}
              </select>
            </label>
          )}
          <label className="check"><input type="checkbox" checked={opts.showName} disabled={busy} onChange={(e) => setOpt('showName', e.target.checked)} /> 顯示名字</label>
          <label className="check"><input type="checkbox" checked={opts.showUid} disabled={busy} onChange={(e) => setOpt('showUid', e.target.checked)} /> 顯示 UID</label>
          <label className="check"><input type="checkbox" checked={opts.group} disabled={busy} onChange={(e) => setOpt('group', e.target.checked)} /> 依稀有度分段</label>
          <button className="btn" onClick={() => setZoom((z) => !z)} disabled={!img || busy}>{zoom ? '符合寬度' : '原始大小'}</button>
        </div>
        <form className="row rec-res" onSubmit={applyRes}>
          <span title="官方戰績沒有提供目前的數量，要自己填">抽卡資源</span>
          {(RES_FIELDS[gameId] || []).map(([k, label]) => (
            <label key={k}>{label} <input type="number" min="0" inputMode="numeric" value={draft[k]} onChange={(e) => setDraft({ ...draft, [k]: e.target.value })} /></label>
          ))}
          <button className="btn" disabled={busy || RES_FIELDS[gameId].every(([k]) => String(draft[k]) === String(res[k]))}>套用</button>
          <small className="muted">官方查不到，要自己填；留空就不顯示</small>
        </form>
        <div ref={viewRef} className={`rec-banner-view ${zoom ? 'zoom' : ''}`}>
          {busy && <div className="rec-banner-busy">產生中…（等立繪下載完）</div>}
          {error && <div className="warn-box big">{error}</div>}
          {img && <img src={img.dataUrl} alt="角色圖" style={{ opacity: busy ? 0.35 : 1, ...(zoom ? { width: Math.round(img.width / 2) } : {}) }} onClick={() => setZoom((z) => !z)} {...pressable(() => setZoom((z) => !z), zoom ? '縮小' : '放大')} />}
        </div>
        <div className="row end">
          <button className="btn" onClick={onClose}>關閉</button>
          <button className="btn" onClick={copy} disabled={!img || busy}>📋 複製圖片</button>
          <button className="btn primary" onClick={save} disabled={!img || busy}>💾 儲存圖片</button>
        </div>
      </div>
    </div>
  );
}

/** 挑戰紀錄歷史：每一期一列，和前一期比較重點數字；點一列展開那一期的樓層和隊伍 */
export function History({ gameId, uid, charMap, reloadKey }) {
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
            {open === e.id && <Challenge ch={{ ...e, period: e.begin ? e.begin.slice(0, 10) : '' }} gameId={gameId} charMap={charMap} />}
          </div>
        ))}
      </div>
    </div>
  );
}

/**
 * 角色卡「加入養成」要用的資料。切到養成分頁會卸載戰績，回來時重新讀，不用自己同步。
 * 回傳 (角色) => 按鈕狀態
 */
function usePlanButtons(gameId, active, onOpenPlanner, showToast) {
  const on = Boolean(onOpenPlanner && window.modhub?.plannerGet);
  const [plan, setPlan] = useState(null); // { gameId, value } | { gameId, error }
  const [list, setList] = useState(null); // { gameId, value } | { gameId, error }
  const [adding, setAdding] = useState(false);
  const lock = useRef(false); // 一次只加一個：同時兩筆讀寫會互相蓋掉，連按兩下也不會變兩份
  const mounted = useRef(true);
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);
  useEffect(() => {
    if (!on || !active) return undefined;
    let alive = true;
    const load = (fn, set) => fn(gameId).then((value) => alive && set({ gameId, value })).catch((e) => alive && set({ gameId, error: errText(e) }));
    load(api.plannerGet, setPlan);
    load(api.plannerEntities, setList);
    return () => { alive = false; };
  }, [gameId, active, on]);

  if (!on) return () => null;
  const p = plan?.gameId === gameId ? plan : null;
  const l = list?.gameId === gameId ? list : null;
  return (c) => {
    const off = (title) => ({ label: '加入養成', disabled: true, title });
    if (p?.error) return off(`養成清單讀取失敗：${p.error}`);
    if (l?.error) return off(`讀不到養成資料：${l.error}`);
    if (!p || !l) return off('讀取養成資料中…');
    const ent = matchCharacter(gameId, c, l.value);
    if (!ent) return off('養成資料裡對不到這個角色，請到「養成計算」手動加入');
    const had = findTarget(p.value, ent.id);
    if (had) return { key: had.key, label: '已在養成', title: '到養成計算看這個角色', onClick: () => onOpenPlanner(had.key) };
    return {
      label: '加入養成', disabled: adding, title: '加進養成計算（帶入目前等級，目標預設全滿）',
      onClick: async () => {
        if (lock.current) return;
        lock.current = true;
        setAdding(true);
        try {
          const key = await addCharacterToPlan(api, gameId, ent.id, c);
          // 下載資料時可能已經切走了：不要把使用者拉回來
          if (mounted.current) onOpenPlanner(key);
          else showToast(`已把「${c.name}」加進養成計算`);
        } catch (e) {
          showToast(`無法加入養成：${errText(e)}`, 'error');
        } finally {
          lock.current = false;
          if (mounted.current) setAdding(false);
        }
      },
    };
  };
}

export default function Records({ gameId, gameName, showToast, onOpenPlanner }) {
  const T = TEXT[gameId];
  const [data, setData] = useState(null);
  const [busy, setBusy] = useState(false);
  const [stage, setStage] = useState('');
  const [error, setError] = useState('');
  const [logins, setLogins] = useState(null);
  const [loginBusy, setLoginBusy] = useState('');
  const [wantTab, setWantTab] = useState(getRecordsTab);
  const setTab = (t) => { setRecordsTab(t); setWantTab(t); };
  const [chKey, setChKey] = useState('');
  const [q, setQ] = useState('');
  const [bannerFor, setBannerFor] = useState(null); // null = 關閉；[] = 全部；[id…] = 搜尋結果
  const [sort, setSortState] = useState(savedSort);
  const setSort = (v) => { setSortState(v); try { localStorage.setItem(SORT_KEY, v); } catch { /* 存不了就只記這一次 */ } };

  const refreshLogins = async () => { try { setLogins(await api.gachaLoginStatus(gameId)); } catch { setLogins([]); } };
  useEffect(() => {
    setData(null); setError(''); setLogins(null); setChKey(''); setQ('');
    api.recordsGet(gameId).then(setData).catch(() => {});
    refreshLogins();
    if (refreshing.has(gameId)) follow(refreshing.get(gameId));
    const off = api.onRecordsProgress?.((p) => { if (p.gameId === gameId) setStage(p.stage); });
    return () => { off?.(); alive.current = false; };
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
    try { await api.gachaLogout(gameId, provider); showToast('已登出'); await refreshLogins(); } finally { setLoginBusy(''); }
  };

  const chars = useMemo(() => {
    const list = data?.characters || [];
    const s = q.trim().toLowerCase();
    const found = s ? list.filter((c) => searchable(c.name, c.element, c.profession, c.weapon?.name).includes(s)) : list;
    // 原本的順序就是稀有度；同等級的照原順序（sort 是穩定的）
    return sort === 'level' ? [...found].sort((a, b) => (a.level || 0) - (b.level || 0)) : found;
  }, [data, q, sort]);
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
        <div className="spacer" />
        {data?.fetchedAt && !busy && <span className="codex-src">資料時間 {fmtAt(data.fetchedAt)} · 來源 {data.cn ? '米游社戰績' : T.source}</span>}
      </header>

      <div className="account-bar">
        <b>官方帳號</b>
        {logins === null && <span className="card-meta">檢查登入狀態…</span>}
        {(logins || []).map((l) => (
          <div key={l.provider} className={`acct ${l.loggedIn ? 'on' : ''}`}>
            <span className="acct-name">{l.label}</span>
            {l.loggedIn
              ? <span className="card-meta">已登入{l.roles?.length ? `：${l.roles.map((r) => `${r.name || r.uid}${r.server ? `（${r.server}）` : ''}`).join('、')}` : ''}</span>
              : <span className="card-meta" title={l.error || ''}>{l.error ? '無法確認登入狀態（連線失敗？）' : '未登入'}</span>}
            {l.loggedIn
              ? <button className="link" disabled={!!loginBusy} onClick={() => doLogout(l.provider)}>登出</button>
              : <button className="btn small" disabled={!!loginBusy} onClick={() => doLogin(l.provider)}>{loginBusy === l.provider ? '登入視窗已開啟…' : '登入'}</button>}
          </div>
        ))}
        <span className="card-meta acct-note" title="和抽卡紀錄共用同一個登入；帳號密碼只輸入在官方網頁上">🔒 和抽卡紀錄共用登入</span>
      </div>

      <div className="gacha-body">
        {error && (
          <div className="warn-box big">
            {error}
            {T.setting && /10102|公開/.test(error) && <div className="steps">改好後再按上方的「{data ? '重新查詢' : '查詢戰績'}」。</div>}
            {data?.fetchedAt && <div className="steps">下面顯示的是 {fmtAt(data.fetchedAt)} 查到的資料。</div>}
          </div>
        )}

        {!data && !error && (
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
            <div className="rec-role">
              <div>
                <b className="rec-role-name" translate="no">{data.role?.name || '—'}</b>
                <span className="card-meta">UID {data.role?.uid}{data.role?.server ? ` · ${data.role.server}` : ''}{data.role?.level ? ` · Lv.${data.role.level}` : ''}</span>
              </div>
              <div className="rec-stats">
                {(data.stats || []).map((s) => <div key={s.label} className="rec-stat"><span>{s.label}</span><b>{s.value}</b></div>)}
              </div>
            </div>
            {data.warnings?.length > 0 && <div className="warn-box">部分資料讀不到：{data.warnings.join('；')}</div>}

            <div className="seg rec-tabs">
              <button className={tab === 'chars' ? 'active' : ''} onClick={() => setTab('chars')}>{T.chars}（{data.characters?.length || 0}）</button>
              {(challenges.length > 0 || gameId !== 'EFMI') && <button className={tab === 'challenges' ? 'active' : ''} onClick={() => setTab('challenges')}>挑戰紀錄</button>}
              {(challenges.length > 0 || gameId !== 'EFMI') && <button className={tab === 'history' ? 'active' : ''} onClick={() => setTab('history')}>歷史</button>}
              {hasDomains && <button className={tab === 'domains' ? 'active' : ''} onClick={() => setTab('domains')}>地區發展</button>}
            </div>

            {tab === 'chars' && (
              <>
                <div className="rec-chars-bar">
                  <input ref={searchRef} className="search rec-search" title="Ctrl+F" placeholder={`搜尋${T.chars}、屬性、武器…`} value={q} onChange={(e) => setQ(e.target.value)} />
                  <select className="sel" aria-label="排序" title="排序" value={sort} onChange={(e) => setSort(e.target.value)}>
                    <option value="rarity">稀有度</option>
                    <option value="level">等級低 → 高</option>
                  </select>
                  <button className="btn" disabled={!chars.length} title={q ? `只用搜尋到的 ${chars.length} 位` : `全部 ${chars.length} 位`}
                    onClick={() => setBannerFor(q ? chars.map((c) => c.id || c.name) : [])}>🖼 角色圖{q ? '（搜尋結果）' : ''}</button>
                </div>
                {chars.length ? <div className="rec-chars">{chars.map((c) => <CharCard key={c.id || c.name} c={c} plan={planFor(c)} />)}</div> : <div className="card-meta">沒有符合的{T.chars}</div>}
              </>
            )}

            {tab === 'challenges' && (
              challenges.length ? (
                <>
                  <Undertrained key={data.role?.uid || ''} list={under} planFor={planFor} />
                  <ChallengePicker challenges={challenges} current={current} onPick={setChKey} chId={chId} />
                  {current && <Challenge ch={current} gameId={gameId} charMap={charMap} />}
                </>
              ) : <div className="card-meta">沒有讀到挑戰紀錄</div>
            )}

            {tab === 'history' && <History gameId={gameId} uid={data.role?.uid} charMap={charMap} reloadKey={data.fetchedAt} />}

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

            {data.note && <div className="card-meta">{data.note}</div>}
            {bannerFor && <BannerPreview gameId={gameId} chars={data.characters} ids={bannerFor} onClose={() => setBannerFor(null)} showToast={showToast} />}
          </>
        )}
      </div>
    </div>
  );
}

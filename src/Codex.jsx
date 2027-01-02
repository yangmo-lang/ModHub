import { locale, searchable, ts } from './i18n/index.js';
import React, { useDeferredValue, useEffect, useMemo, useRef, useState } from 'react';
import { useFindKey } from './lib/useFindKey.js';
import { useDialog } from './lib/useDialog.js';
import { errText } from './lib/errText.js';
import { matchCharacter, matchCodexItem, withProgress } from './lib/plannerAdd.js';
import { hasPlace, hasTerm, planWeapons, termsOf, weaponFor, weaponOwners } from './lib/essence.js';
import { onCodexSection, takeCodexSection } from './lib/codexSection.js';
import { useEssence, EssenceBar, EssenceDetail, EssenceLine, TermSelect, PlaceSelect, CharEssenceCard } from './Essence.jsx';

const api = window.modhub;
const fmtDate = (t) => (t ? new Date(t).toLocaleDateString(locale()) : '');
// 卡池 / 活動：月/日 時:分（本機時區）
const fmtTime = (t) => (t ? new Date(t).toLocaleString(locale(), { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false }) : '');
function poolStatus(p, now = Date.now()) {
  if (p.unannounced) return { cls: 'soon', text: '時間未公布' };
  if (p.start && p.start > now) return { cls: 'soon', text: '即將開始' };
  if (p.end && p.end <= now) return { cls: 'ended', text: '已結束' };
  return { cls: 'live', text: '進行中' };
}
const PREVIEW = '__preview__';
const BLANK_VIEW = { tab: PREVIEW, q: '', facet: { rarity: '', element: '', role: '', term: '', place: '', scope: '' } };
// 各遊戲看到哪一頁、搜了什麼：跳去「找 MOD」再回來時不用重找（只記到關掉程式）
const lastView = new Map();

function initialView(gameId) {
  const kind = takeCodexSection();
  if (kind) lastView.set(gameId, { ...BLANK_VIEW, tab: kind });
  return lastView.get(gameId) || BLANK_VIEW;
}

function rarityText(it) {
  if (it.rarityLabel) return `${it.rarityLabel} 級`;
  return it.rarity ? '★'.repeat(Math.min(it.rarity, 6)) : '';
}
function metaText(it) {
  return [it.element, it.role, ...(it.extraTags || [])].filter(Boolean).join(' · ');
}
function timeLeft(start, end) {
  const now = Date.now();
  if (start && start > now) return `${Math.ceil((start - now) / 86400000)} 天後開始`;
  if (end && end > now) {
    const d = Math.floor((end - now) / 86400000);
    const h = Math.floor(((end - now) % 86400000) / 3600000);
    return d > 0 ? `剩 ${d} 天 ${h} 小時` : `剩 ${h} 小時`;
  }
  return end ? '已結束' : '';
}

export default function Codex({ gameId, gameName, categories, onShowLocal, onFindMods, onOpenPlanner, onOpenDaily }) {
  const [codex, setCodex] = useState(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [view, setViewState] = useState(() => initialView(gameId));
  const { tab, q, facet } = view;
  const setView = (patch) => setViewState((v) => {
    const next = { ...v, ...patch };
    lastView.set(gameRef.current, next);
    return next;
  });
  const setTab = (t) => setView({ tab: t });
  const [selected, setSelected] = useState(null);
  const gameRef = React.useRef(gameId);
  gameRef.current = gameId;
  const mounted = useRef(true);
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);
  const loadSeq = useRef(0);

  const load = async (force = false) => {
    const g = gameId;
    const seq = ++loadSeq.current;
    const live = () => mounted.current && g === gameRef.current && seq === loadSeq.current;
    setLoading(true);
    setError('');
    try {
      let d = await api.codexGet(g, force);
      if (!live()) return;
      setCodex(d);
      // 先顯示手上的舊資料，背景更新完再換上
      if (d.revalidating) {
        d = await api.codexGet(g, true);
        if (live()) setCodex(d);
      }
    } catch (e) {
      if (live()) setError(errText(e));
    } finally {
      if (live()) setLoading(false);
    }
  };

  useEffect(() => {
    setCodex(null);
    setSelected(null);
    setViewState(initialView(gameId));
    load(false);
  }, [gameId]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => onCodexSection((kind) => {
    if (!kind) return;
    takeCodexSection();
    const next = { ...BLANK_VIEW, tab: kind };
    lastView.set(gameRef.current, next);
    setSelected(null);
    setViewState(next);
  }), []);

  const modCount = useMemo(() => {
    const m = new Map();
    for (const c of categories || []) if (c.character) m.set(c.character.id, { total: c.total, name: c.name });
    return m;
  }, [categories]);

  const section = codex?.sections.find((s) => s.kind === tab);
  const options = useMemo(() => {
    const items = section?.items || [];
    const uniq = (f) => [...new Set(items.map(f).filter(Boolean))];
    return { rarity: uniq((i) => (i.rarityLabel ? i.rarityLabel : i.rarity ? String(i.rarity) : null)).sort().reverse(), element: uniq((i) => i.element), role: uniq((i) => i.role) };
  }, [section]);

  const essWanted = gameId === 'EFMI' && codex !== null && (tab === PREVIEW || tab === 'weapon' || selected?.kind === 'weapon' || selected?.kind === 'character');
  const ess = useEssence(gameId, essWanted);
  const weaponItems = useMemo(() => codex?.sections.find((s) => s.kind === 'weapon')?.items || [], [codex]);
  const essSection = gameId === 'EFMI' && tab === 'weapon';
  const essOf = (it) => (ess.data && it.kind === 'weapon' ? weaponFor(ess.index, it) : null);
  const select = (it) => { ess.clearMsg(); setSelected(it); };
  const termFilter = essSection && ess.data ? facet.term : '';
  const placeFilter = essSection && ess.data ? facet.place : '';
  // 角色分頁只有「只看有本機 MOD」這一種狀態篩選，不靠基質資料
  const charHasMods = tab === 'character' && modCount.size > 0;
  const scopeFilter = essSection && ess.data ? facet.scope : charHasMods && facet.scope === 'hasMod' ? 'hasMod' : '';
  const ownersMap = useMemo(() => (ess.data ? weaponOwners(ess.data, ess.records?.characters, weaponItems) : new Map()), [ess.data, ess.records, weaponItems]);
  const planWeaponIds = useMemo(() => new Set(planWeapons(ess.data, ess.planEntries, weaponItems).map((w) => w.id)), [ess.data, ess.planEntries, weaponItems]);
  const toggleTarget = (w) => {
    if (!w || ess.busy) return;
    if (ess.selected.includes(w.id)) ess.remove(w.id);
    else ess.add(w.id);
  };
  const cardEssProps = (it) => {
    if (gameId !== 'EFMI' || it.kind !== 'weapon') return {};
    const w = essOf(it);
    if (!w) return {};
    const can = Boolean(ess.me?.available?.includes(w.id));
    return {
      terms: termsOf(ess.names, w),
      target: ess.selected.includes(w.id),
      owners: ownersMap.get(w.id),
      busy: ess.busy,
      onToggleTarget: can ? () => toggleTarget(w) : null,
    };
  };

  const deferredQ = useDeferredValue(q);
  const sort = view.sort || 'default';
  const visible = useMemo(() => {
    if (!section) return [];
    const qq = deferredQ.trim().toLowerCase();
    const list = section.items.filter((i) => {
      const w = essSection ? weaponFor(ess.index, i) : null;
      return (!qq || `${i.name} ${i.zh} ${i.en}`.toLowerCase().includes(qq)
        || (essSection && searchable(...termsOf(ess.names, w).map((t) => t.name)).includes(qq)))
      && (!termFilter || hasTerm(w, termFilter))
      && (!placeFilter || hasPlace(ess.data, w, placeFilter))
      && (!scopeFilter || (scopeFilter === 'hasMod' ? Boolean(modCount.get(i.id)?.total > 0)
        : scopeFilter === 'target' ? Boolean(w && ess.selected.includes(w.id))
          : scopeFilter === 'owned' ? Boolean(w && ownersMap.has(w.id))
            : Boolean(w && planWeaponIds.has(w.id))))
      && (!facet.rarity || (i.rarityLabel || String(i.rarity)) === facet.rarity)
      && (!facet.element || i.element === facet.element)
      && (!facet.role || i.role === facet.role);
    });
    if (sort === 'release') return [...list].sort((a, b) => (b.release || 0) - (a.release || 0) || (b.order || 0) - (a.order || 0));
    if (sort === 'rarity') return [...list].sort((a, b) => (b.rarity || 0) - (a.rarity || 0) || (b.release || 0) - (a.release || 0));
    if (sort === 'mods' && charHasMods) return [...list].sort((a, b) => (modCount.get(b.id)?.total || 0) - (modCount.get(a.id)?.total || 0));
    return list;
  }, [section, deferredQ, facet, sort, charHasMods, essSection, termFilter, placeFilter, scopeFilter, ess.data, ess.index, ess.names, ess.selected, ownersMap, planWeaponIds, modCount]);
  const hasFilter = Boolean(q.trim() || facet.rarity || facet.element || facet.role || facet.term || facet.place || facet.scope);

  // 「前瞻」沒有搜尋框：Ctrl+F 先切到角色
  const searchRef = useRef(null);
  useFindKey(searchRef, () => {
    const chars = codex?.sections.find((s) => s.kind === 'character');
    if (chars) setView({ tab: chars.kind, facet: BLANK_VIEW.facet });
    return Boolean(chars);
  });

  const previewCount = codex ? codex.preview.groups.reduce((n, g) => n + g.items.length, 0) : 0;

  return (
    <div className="codex">
      <header className="toolbar codex-bar">
        <div className="seg scroll">
          <button className={tab === PREVIEW ? 'active' : ''} onClick={() => setTab(PREVIEW)}>
            前瞻{previewCount ? `（${previewCount}）` : ''}
          </button>
          {codex?.sections.map((s) => (
            <button key={s.kind} className={tab === s.kind ? 'active' : ''} onClick={() => setView({ tab: s.kind, facet: BLANK_VIEW.facet })}>
              {s.label}（{s.items.length}）
            </button>
          ))}
        </div>
        {tab !== PREVIEW && (
          <>
            <input ref={searchRef} className="search" title="Ctrl+F" placeholder={essSection && ess.data ? '搜尋名稱 / 詞條' : '搜尋名稱（中 / 英）'} value={q} onChange={(e) => setView({ q: e.target.value })} />
            <select className="sel" aria-label="排序方式" value={sort} onChange={(e) => setView({ sort: e.target.value })}>
              <option value="default">預設排序</option>
              <option value="release">最新實裝</option>
              <option value="rarity">稀有度（高→低）</option>
              {charHasMods && <option value="mods">本機 MOD 數</option>}
            </select>
            {options.rarity.length > 1 && (
              <select className="sel" value={facet.rarity} onChange={(e) => setView({ facet: { ...facet, rarity: e.target.value } })}>
                <option value="">全部稀有度</option>
                {options.rarity.map((r) => <option key={r} value={r}>{/^\d$/.test(r) ? `${r}★` : `${r} 級`}</option>)}
              </select>
            )}
            {options.element.length > 1 && (
              <select className="sel" value={facet.element} onChange={(e) => setView({ facet: { ...facet, element: e.target.value } })}>
                <option value="">全部屬性</option>
                {options.element.map((x) => <option key={x} value={x}>{x}</option>)}
              </select>
            )}
            {options.role.length > 1 && (
              <select className="sel" value={facet.role} onChange={(e) => setView({ facet: { ...facet, role: e.target.value } })}>
                <option value="">全部類型</option>
                {options.role.map((x) => <option key={x} value={x}>{x}</option>)}
              </select>
            )}
            {charHasMods && (
              <label className="check">
                <input type="checkbox" checked={facet.scope === 'hasMod'} onChange={(e) => setView({ facet: { ...facet, scope: e.target.checked ? 'hasMod' : '' } })} />
                只看有本機 MOD
              </label>
            )}
            {essSection && ess.data && (
              <>
                <TermSelect data={ess.data} names={ess.names} value={facet.term || ''} onChange={(term) => setView({ facet: { ...facet, term } })} />
                <PlaceSelect data={ess.data} value={facet.place || ''} onChange={(place) => setView({ facet: { ...facet, place } })} />
                {(ess.selected.length > 0 || ownersMap.size > 0 || planWeaponIds.size > 0 || facet.scope) && (
                  <select className="sel" aria-label="篩選狀態" value={facet.scope || ''} onChange={(e) => setView({ facet: { ...facet, scope: e.target.value } })}>
                    <option value="">全部武器</option>
                    {(ess.selected.length > 0 || facet.scope === 'target') && <option value="target">只看基質目標</option>}
                    {(ownersMap.size > 0 || facet.scope === 'owned') && <option value="owned">只看已裝備</option>}
                    {(planWeaponIds.size > 0 || facet.scope === 'plan') && <option value="plan">只看養成中</option>}
                  </select>
                )}
              </>
            )}
            {hasFilter && (
              <>
                <span className="card-meta">{visible.length}/{section?.items.length || 0}</span>
                <button className="btn small ghost" onClick={() => setView({ q: '', facet: BLANK_VIEW.facet })}>✕ 清除篩選</button>
              </>
            )}
          </>
        )}
        <div className="spacer" />
        {codex && (
          <span className="codex-src" title={`更新於 ${new Date(codex.fetchedAt).toLocaleString(locale())}`}>
            {codex.source === 'nanoka.cc' ? 'nanoka.cc' : codex.source === 'wiki.skport.com' ? 'SKPORT wiki' : '森空島 wiki'}
            {codex.versions ? ` · 正式服 ${codex.versions.live}${codex.versions.hasBeta ? ` / 前瞻 ${codex.versions.latest}` : ''}` : ''}
          </span>
        )}
        <button className="btn" onClick={() => load(true)} disabled={loading}>{loading ? '更新中…' : '↻ 更新'}</button>
        {codex && <button className="btn" onClick={() => api.openExternal(codex.siteUrl)}>網站</button>}
      </header>

      <div className="codex-body">
        {error && <div className="empty">讀取圖鑑失敗：{error}</div>}
        {!codex && !error && <div className="empty">{loading ? `正在讀取${gameName}圖鑑…（要下載資料時可能需要一點時間）` : ''}</div>}
        {codex?.stale && <div className="warn-box">讀不到最新資料（{codex.error}），先顯示 {new Date(codex.fetchedAt).toLocaleString(locale())} 的內容。連上網路後按「↻ 更新」。</div>}

        {codex && tab === PREVIEW && (
          <PreviewPage codex={codex} modCount={modCount} onSelect={select} cardEssProps={cardEssProps} />
        )}

        {codex && tab !== PREVIEW && (
          <>
            {essSection && ess.error && <div className="es-fail">詞條資料讀不到 <button className="link" onClick={ess.retry}>重試</button></div>}
            {essSection && <EssenceBar ess={ess} items={weaponItems} onOpenDaily={onOpenDaily} />}
            <div className={`codex-grid ${essSection && ess.data ? 'es-grid' : ''}`}>
              {visible.map((it) => (
                <ItemCard key={it.id} it={it} mods={modCount.get(it.id)} onClick={() => select(it)} {...cardEssProps(it)} />
              ))}
              {!visible.length && <div className="empty">沒有符合條件的項目</div>}
            </div>
          </>
        )}
      </div>

      {selected && (() => {
        const navList = tab !== PREVIEW ? visible : (codex?.sections.find((s) => s.kind === selected.kind)?.items || []);
        const navIdx = navList.findIndex((x) => x.kind === selected.kind && x.id === selected.id);
        return (
        <ItemDetail
          key={`${selected.kind}:${selected.id}`}
          gameId={gameId}
          it={selected}
          navIndex={navIdx}
          navTotal={navList.length}
          onPrev={navIdx > 0 ? () => select(navList[navIdx - 1]) : null}
          onNext={navIdx >= 0 && navIdx < navList.length - 1 ? () => select(navList[navIdx + 1]) : null}
          essence={essOf(selected) ? (
            <EssenceDetail
              ess={ess}
              weapon={essOf(selected)}
              items={weaponItems}
              owners={ownersMap.get(essOf(selected).id)}
              onOpen={select}
              onTerm={(term) => { setSelected(null); setView({ tab: 'weapon', q: '', facet: { ...BLANK_VIEW.facet, term } }); }}
              onPlace={(place) => { setSelected(null); setView({ tab: 'weapon', q: '', facet: { ...BLANK_VIEW.facet, place } }); }}
            />
          ) : gameId === 'EFMI' && selected.kind === 'character' && ess.data ? (
            <CharEssenceCard ess={ess} charItem={selected} weaponItems={weaponItems} onOpenWeapon={select} />
          ) : null}
          mods={modCount.get(selected.id)}
          onClose={() => setSelected(null)}
          onShowLocal={(name) => { setSelected(null); onShowLocal(name); }}
          onFindMods={(term) => { setSelected(null); onFindMods(term); }}
          onOpenPlanner={onOpenPlanner && ((key) => { setSelected(null); onOpenPlanner(key); })}
          onPlanSaved={ess.reloadPlan}
        />
        );
      })()}
    </div>
  );
}

const ItemCard = React.memo(function ItemCard({ it, mods, onClick, terms, target, owners, busy, onToggleTarget }) {
  const card = (
    <button className={`codex-card r${it.rarity || 0}`} onClick={onClick}>
      <div className="codex-icon">
        {it.icon ? <img src={it.icon} alt="" loading="lazy" decoding="async" referrerPolicy="no-referrer" /> : <span>{it.name.slice(0, 1)}</span>}
        {it.preview && <span className="badge preview abs">前瞻</span>}
        {it.up && <span className="badge up abs">UP</span>}
        {mods?.total > 0 && <span className="badge mods" title="本機 MOD 數">{mods.total}</span>}
        {target && !onToggleTarget && <span className="badge es-badge" title="基質目標">🎯</span>}
      </div>
      <div className="codex-name" title={it.name}>{it.name}</div>
      <div className="codex-rarity">{rarityText(it)}</div>
      <div className="codex-meta">{metaText(it)}</div>
      {owners?.length > 0 && <div className="codex-owner" title={ts('目前裝備：{0}', owners.join('、'))}>{owners.join('、')}</div>}
      {terms?.length > 0 && <EssenceLine terms={terms} />}
    </button>
  );
  if (!onToggleTarget) return card;
  return (
    <div className="codex-card-wrap">
      {card}
      <button
        type="button"
        className={`es-quick ${target ? 'es-badge on' : ''} ${it.up ? 'shift' : ''}`}
        aria-pressed={target}
        aria-label={target ? ts('從基質目標移除 {0}', it.name.trim()) : ts('加入基質目標 {0}', it.name.trim())}
        title={target ? '基質目標（按一下移除）' : '加入基質目標'}
        disabled={busy}
        onClick={onToggleTarget}
      >🎯</button>
    </div>
  );
});

function PreviewPage({ codex, modCount, onSelect, cardEssProps }) {
  const p = codex.preview;
  const nothing = !p.groups.length && !p.pools.length && !p.activities.length && !p.news.length;
  const itemById = useMemo(() => {
    const m = new Map();
    for (const s of codex.sections) for (const it of s.items) m.set(`${it.kind}:${it.id}`, it);
    return m;
  }, [codex]);
  // 已結束的排最後：打開這頁是要看現在和接下來的卡池
  const ended = (x) => poolStatus(x).cls === 'ended';
  const pools = [...p.pools].sort((a, b) => ended(a) - ended(b));
  return (
    <div className="preview-page">
      <p className="preview-note">{p.note}</p>
      {nothing && <div className="empty">目前沒有前瞻內容</div>}

      {p.groups.map((g) => (
        <section key={g.kind} className="pv-section">
          <h3>{g.label}<span>{g.items.length}</span></h3>
          <div className={`codex-grid ${codex.gameId === 'EFMI' && g.kind === 'weapon' ? 'es-grid' : ''}`}>
            {g.items.map((it) => <ItemCard key={it.id} it={it} mods={modCount.get(it.id)} onClick={() => onSelect(it)} {...(cardEssProps ? cardEssProps(it) : {})} />)}
          </div>
        </section>
      ))}

      {p.pools.length > 0 && (
        <section className="pv-section">
          <h3>{codex.gameId === 'EFMI' ? '目前卡池' : '近期與未來卡池'}<span>{p.pools.length}</span></h3>
          <div className="pool-list">
            {pools.map((pool, i) => {
              const st = poolStatus(pool);
              return (
                <div key={i} className={`pool ${st.cls}`}>
                  <div className="pool-head">
                    <b>{pool.name}</b>
                    <span className={`pool-status ${st.cls}`}>{st.text}</span>
                    <small>
                      {pool.type}
                      {!pool.unannounced && <> · {fmtTime(pool.start)} – {fmtTime(pool.end)}{pool.projected ? '（預估）' : ''} · {timeLeft(pool.start, pool.end)}</>}
                    </small>
                  </div>
                  <div className="pool-items">
                    {pool.items.map((x, j) => {
                      const ref = x.id && (itemById.get(`${x.kind}:${x.id}`) || (!x.kind && (itemById.get(`character:${x.id}`) || itemById.get(`weapon:${x.id}`))));
                      return (
                        <button key={j} className="pool-item" onClick={() => (ref ? onSelect(ref) : x.url && api.openExternal(x.url))} title={x.name}>
                          {x.icon && <img src={x.icon} alt="" referrerPolicy="no-referrer" onError={(e) => { e.currentTarget.style.display = 'none'; }} />}
                          <span>{x.name}{x.up ? ' · UP' : ''}</span>
                        </button>
                      );
                    })}
                  </div>
                </div>
              );
            })}
          </div>
        </section>
      )}

      {p.activities.length > 0 && (
        <section className="pv-section">
          <h3>活動<span>{p.activities.length}</span></h3>
          <div className="activity-list">
            {p.activities.map((a, i) => (
              <button key={i} className="activity" onClick={() => a.url && api.openExternal(a.url)}>
                {a.pic && <img src={a.pic} alt="" referrerPolicy="no-referrer" />}
                <div>
                  <b>{a.name}</b>
                  <small>{a.type} · {fmtTime(a.start)} – {fmtTime(a.end)} · {timeLeft(a.start, a.end)}</small>
                </div>
              </button>
            ))}
          </div>
        </section>
      )}

      {p.news.length > 0 && (
        <section className="pv-section">
          <h3>官方情報<span>{p.news.length}</span></h3>
          <div className="news-list">
            {p.news.map((n, i) => (
              <button key={i} className="news" onClick={() => api.openExternal(n.url)}>
                {n.pic && <img src={n.pic} alt="" referrerPolicy="no-referrer" />}
                <div><b>{n.name}</b><small>{fmtDate(n.date)}</small></div>
              </button>
            ))}
          </div>
        </section>
      )}

      {(p.scheduleSources?.length > 0 || p.scheduleErrors?.length > 0) && (
        <p className="preview-sources">
          {p.scheduleSources?.length > 0 && <>卡池與活動時間來源：{p.scheduleSources.map((s, i) => (
            <React.Fragment key={s.url}>{i > 0 && '、'}<button className="link" onClick={() => api.openExternal(s.url)}>{s.name}</button></React.Fragment>
          ))}（社群整理，時間以遊戲內公告為準）</>}
          {p.scheduleErrors?.map((e) => <span key={e} className="error-text"> 讀取失敗：{e}</span>)}
        </p>
      )}
    </div>
  );
}

function ItemDetail({ gameId, it, essence, mods, onClose, onShowLocal, onFindMods, onOpenPlanner, onPlanSaved, navIndex = -1, navTotal = 0, onPrev, onNext }) {
  const dlg = useDialog({ onClose, label: it?.name || '圖鑑詳細資料' });
  const [detail, setDetail] = useState(null);
  const [err, setErr] = useState('');
  useEffect(() => {
    if (!onPrev && !onNext) return undefined;
    const onKey = (e) => {
      if (e.altKey || e.ctrlKey || e.metaKey || ['INPUT', 'TEXTAREA', 'SELECT'].includes(document.activeElement?.tagName)) return;
      if (e.key === 'ArrowLeft' && onPrev) { e.preventDefault(); onPrev(); }
      else if (e.key === 'ArrowRight' && onNext) { e.preventDefault(); onNext(); }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onPrev, onNext]);
  useEffect(() => {
    let alive = true;
    api.codexDetail(gameId, it.kind, it.id).then((d) => alive && setDetail(d || {})).catch((e) => alive && setErr(errText(e)));
    return () => { alive = false; };
  }, [gameId, it]);
  const desc = detail?.desc || it.desc || (detail ? it.descEn : '');
  const isChar = it.kind === 'character';
  const planKind = isChar ? 'character' : ['lightcone', 'weapon'].includes(it.kind) ? 'weapon' : null;
  const [planMsg, setPlanMsg] = useState('');
  const [planKey, setPlanKey] = useState(''); // 加進去的（或本來就有的）目標，按「去調整」直接選它
  const [adding, setAdding] = useState(false);
  // 開啟詳情時背景檢查是否已在養成清單，讓按鈕直接顯示「已在養成」
  useEffect(() => {
    if (!planKind || !api.plannerGet) return undefined;
    let alive = true;
    (async () => {
      try {
        const entities = gameId === 'EFMI' ? await api.plannerEntities?.(gameId) : null;
        const id = entities ? matchCodexItem(it, entities)?.id : it.id;
        if (!id || !alive) return;
        const plan = await api.plannerGet(gameId);
        const had = plan?.entries?.find((e) => e.kind === planKind && String(e.id) === String(id));
        if (alive && had) setPlanKey(had.key);
      } catch {}
    })();
    return () => { alive = false; };
  }, [gameId, it, planKind]);
  const addToPlan = async () => {
    setAdding(true);
    try {
      // 終末地圖鑑（森空島）和養成資料表的 id 不同，用名字對
      const entities = gameId === 'EFMI' ? await api.plannerEntities(gameId) : null;
      const id = entities ? matchCodexItem(it, entities)?.id : it.id;
      if (!id) { setPlanMsg('養成資料裡還沒有這一個'); return; }
      const isIt = (e) => e.kind === planKind && String(e.id) === String(id);
      const had = (await api.plannerGet(gameId)).entries.find(isIt);
      if (had) { setPlanMsg('已經在養成清單裡了'); setPlanKey(had.key); return; }
      let cfg = await api.plannerDefault(gameId, planKind, id);
      const now = entities?.find((e) => e.kind === planKind && e.id === id)?.now;
      if (now) cfg = withProgress(cfg, now);
      else if (isChar) { // 有這個角色就從戰績查到的等級開始
        const known = (await Promise.resolve(api.recordsGet?.(gameId)).catch(() => null))?.characters || [];
        cfg = withProgress(cfg, known.find((c) => (entities ? matchCharacter(gameId, c, entities)?.id === id : String(c.id) === String(id))));
      }
      const plan = await api.plannerGet(gameId); // 下載資料可能很久，存之前重讀一次
      const again = plan.entries.find(isIt);
      if (again) { setPlanMsg('已經在養成清單裡了'); setPlanKey(again.key); return; }
      await api.plannerSave(gameId, { ...plan, entries: [...plan.entries, cfg] });
      onPlanSaved?.(); // 不重讀的話，「養成中」要等視窗重新取得焦點才更新
      setPlanMsg('已加入養成計算（預設算到全滿）');
      setPlanKey(cfg.key);
    } catch (e) {
      setPlanMsg(`加入失敗：${errText(e)}`);
    } finally {
      setAdding(false);
    }
  };
  return (
    <div className="modal-bg" onClick={onClose}>
      <div className="modal codex-detail" onClick={(e) => e.stopPropagation()} {...dlg}>
        <div className="cd-portrait">
          {it.portrait ? <img src={it.portrait} alt="" referrerPolicy="no-referrer" /> : <div className="noimg">無圖片</div>}
        </div>
        <div className="cd-info">
          <div className="cd-head">
            <div>
              <h3>{it.name}{it.preview && <span className="badge preview">前瞻</span>}{it.up && <span className="badge up">UP</span>}</h3>
              <div className="card-meta">{[it.en, it.zh !== it.name ? it.zh : ''].filter(Boolean).join(' · ')}</div>
            </div>
            <div className="row" style={{ gap: 4 }}>
              {(onPrev || onNext) && (
                <>
                  <button className="btn small ghost" disabled={!onPrev} onClick={onPrev} title="上一個（←）" aria-label="上一個">←</button>
                  {navIndex >= 0 && navTotal > 1 && <small className="card-meta">{navIndex + 1}/{navTotal}</small>}
                  <button className="btn small ghost" disabled={!onNext} onClick={onNext} title="下一個（→）" aria-label="下一個">→</button>
                </>
              )}
              <button className="btn ghost" onClick={onClose}>關閉</button>
            </div>
          </div>
          <div className="cd-chips">
            {rarityText(it) && <span className="chip-s">{rarityText(it)}</span>}
            {it.element && <span className="chip-s">{it.element}</span>}
            {it.role && <span className="chip-s">{it.role}</span>}
            {(it.extraTags || []).map((t) => <span key={t} className="chip-s">{t}</span>)}
            {it.release && <span className="chip-s">實裝 {fmtDate(it.release)}</span>}
          </div>
          {detail?.facts?.length > 0 && (
            <dl className="facts">
              {detail.facts.map(([k, v]) => <React.Fragment key={k}><dt>{k}</dt><dd>{v}</dd></React.Fragment>)}
            </dl>
          )}
          {essence}
          {it.preview && <div className="card-meta">未實裝的前瞻資料，上線前可能變動。</div>}
          {!detail && !err && <div className="card-meta">讀取中文資料…</div>}
          {err && <div className="error-text">{err}</div>}
          {detail?.effect && (
            <div className="effect">
              <b>{detail.effect.name}</b>
              <p>{detail.effect.desc}</p>
            </div>
          )}
          {desc && <div className="desc">{desc}</div>}
          {it.skins?.length > 0 && (
            <>
              <h4>外觀</h4>
              <div className="skins">
                {it.skins.map((s) => (
                  <div key={s.id} className="skin" title={s.desc}>
                    {s.image && <img src={s.image} alt="" referrerPolicy="no-referrer" />}
                    <span>{s.name}</span>
                  </div>
                ))}
              </div>
            </>
          )}
          <div className="row cd-actions">
            {isChar && mods && <button className="btn" onClick={() => onShowLocal(mods.name)}>本機 MOD（{mods.total}）</button>}
            {isChar && <button className="btn primary" onClick={() => onFindMods(it.en || it.zh || it.name)}>找 MOD</button>}
            {planKind && (planKey && onOpenPlanner
              ? <button className="btn" onClick={() => onOpenPlanner(planKey)}>✓ 已在養成 · 去調整</button>
              : <button className="btn" onClick={addToPlan} disabled={adding}>{adding ? '加入中…' : '＋ 加入養成'}</button>)}
            {it.url && <button className="btn" onClick={() => api.openExternal(it.url)}>在網站查看</button>}
          </div>
          {planMsg && <div className="card-meta" role="status">{planMsg}{planKey && onOpenPlanner && <> · <button className="link" onClick={() => onOpenPlanner(planKey)}>去調整</button></>}</div>}
        </div>
      </div>
    </div>
  );
}

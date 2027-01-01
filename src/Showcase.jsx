import React, { useEffect, useMemo, useRef, useState } from 'react';
import { api, errText } from './common.jsx';
import { ts } from './i18n/index.js';
import { Face, rarityClass } from './RecordFace.jsx';
import { MemberCard, hideBroken, useCodex } from './MemberCard.jsx';
import BannerPreview from './BannerPreview.jsx';
import usePlanButtons from './usePlanButtons.jsx';
import ArtDialog from './ArtDialog.jsx';
import { critKind, formatBuildSummary, summarizeRelics } from './lib/relicSummary.js';

// 展示櫃：輸入任何玩家的 UID，看他公開展示的角色和裝備；不需要登入
const SOURCE_URL = 'https://enka.network/';
const onlyDigits = (s) => String(s || '').replace(/\D/g, '').slice(0, 12);
const pad2 = (n) => String(n).padStart(2, '0');
const clock = (t) => { const d = new Date(t); return t && !Number.isNaN(d.getTime()) ? `${pad2(d.getHours())}:${pad2(d.getMinutes())}` : ''; };
/** 對比用的一行：等級、命座與精煉、武器、雙暴 */
const compareText = (c, s) => [
  `Lv.${c.level || '?'}`, badgeOf(c) || c.rank, c.weapon?.name,
  s?.showCv && `${s.subCv.toFixed(1)} CV`, s?.showCv && ts('暴率 +{0}%', s.totalCr.toFixed(1)), s?.showCv && ts('暴傷 +{0}%', s.totalCd.toFixed(1)),
].filter(Boolean).join(' · ');
const badgeOf = (c) => (c.badge && String(c.badge) !== '0' ? String(c.badge) : '');
const MAX_CHIPS = 8;
const dayOf = (t) => { const d = new Date(t); return `${d.getMonth() + 1}/${d.getDate()}`; };
/** 今天查的只寫時間，其他天連日期 */
const when = (t) => (clock(t) && new Date(t).toDateString() !== new Date().toDateString() ? `${dayOf(t)} ${clock(t)}` : clock(t));

const baseId = (id) => String(id ?? '').split('-')[0]; // 原神旅行者等是「id-元素」
const norm = (s) => String(s || '').toLowerCase().replace(/[\s·・\-_'’"「」()（）]/g, '');
const namesOf = (c) => [c.name, ...(c.names || [])].map(norm).filter(Boolean);
/** 兩邊資料裡的同一位：終末地各家的 id 不一樣，用名字對 */
const sameChar = (gameId, a, b) => (gameId === 'EFMI'
  ? String(a.id) === String(b.id) || namesOf(a).some((n) => namesOf(b).includes(n))
  : baseId(a.id) === baseId(b.id));
/** 本機 MOD 裡這個角色的分類 */
const categoryOf = (gameId, c, categories) => (categories || []).find((x) => x.character && (gameId === 'EFMI'
  ? [x.character.name, x.character.nameTw, x.character.en, x.name].some((n) => n && namesOf(c).includes(norm(n)))
  : baseId(x.character.id) === baseId(c.id)));

function Relic({ r, cv }) {
  return (
    <section className="sc-relic">
      <div className="sc-relic-head">
        {r.icon && <img className={rarityClass(r.rarity)} src={r.icon} alt="" loading="lazy" referrerPolicy="no-referrer" onError={hideBroken} />}
        <span className="sc-slot">{r.slot}</span>
        {cv > 0 && <span className="sc-cv" title="副詞條雙暴分（暴擊率×2 + 暴擊傷害）">{cv.toFixed(1)} CV</span>}
        {r.level != null && <b>+{r.level}</b>}
      </div>
      {r.main && <div className="sc-main"><span>{r.main.label}</span><b>{r.main.value}</b></div>}
      {r.subs?.length > 0 && (
        <ul className="sc-subs">
          {r.subs.map((s, i) => {
            const high = s.rolls >= 4;
            const crit = Boolean(critKind(s.label));
            return (
              <li key={i} className={`${high ? 'high-roll' : ''} ${crit ? 'crit' : ''}`.trim() || undefined}>
                <span>{s.label}</span>
                {s.rolls > 1 && <small title={`強化 ${s.rolls - 1} 次`}>×{s.rolls - 1}</small>}
                <b>{s.value}</b>
              </li>
            );
          })}
        </ul>
      )}
      {r.setName && <div className="sc-set">{r.setName}</div>}
    </section>
  );
}

/**
 * own：自己戰績裡的角色。終末地查不到別人的立繪，自己也有這位就借用同一張
 * focus：{ uid, id } 打開存好的那位玩家並選那個角色；onOwnFresh：查到自己的資料後通知戰績重讀
 */
export default function Showcase({ gameId, ownUid, own, showToast, focus, onOwnFresh, onArtChange, onOpenPlanner, categories, onShowLocal, onFindMods }) {
  const [input, setInput] = useState('');
  const [result, setResult] = useState(null);
  const [pending, setPending] = useState(''); // 查詢中的 UID
  const [error, setError] = useState('');
  const [recent, setRecent] = useState([]);
  const [picked, setPicked] = useState(null); // { uid, id }：換了玩家就回到第一位
  const [allChips, setAllChips] = useState(false);
  const [keeping, setKeeping] = useState(false);
  const [shot, setShot] = useState(null); // 要做配裝圖的 { uid, id }
  const [artFor, setArtFor] = useState(null); // 要換圖的角色
  const codex = useCodex(gameId);
  const seq = useRef(0); // 只認最後一次查詢：舊的晚回來不能蓋掉新的
  const mounted = useRef(true);

  const loadRecent = () => Promise.resolve()
    .then(() => api.showcaseRecent(gameId))
    .then((list) => { if (mounted.current) setRecent(list || []); })
    .catch(() => {});
  useEffect(() => {
    mounted.current = true;
    loadRecent();
    return () => { mounted.current = false; };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const query = async (uid) => {
    if (!uid) return;
    const n = ++seq.current;
    setInput(uid); setPending(uid); setError('');
    try {
      const r = await api.showcaseQuery(gameId, uid);
      if (ownUid && String(uid) === String(ownUid)) onOwnFresh?.();
      if (mounted.current && n === seq.current) setResult(r);
    } catch (e) {
      if (mounted.current && n === seq.current) setError(errText(e));
    } finally {
      if (mounted.current && n === seq.current) { setPending(''); loadRecent(); }
    }
  };
  /** 先顯示存好的（不連網路），沒有存過才查 */
  const open = async (uid) => {
    const n = ++seq.current;
    setInput(uid); setPending(''); setError('');
    const r = await Promise.resolve().then(() => api.showcaseSaved(gameId, uid)).catch(() => null);
    if (!mounted.current || n !== seq.current) return;
    if (r) setResult(r); else query(uid);
  };
  useEffect(() => {
    if (!focus?.uid) return;
    setPicked({ uid: String(focus.uid), id: String(focus.id), name: focus.name });
    open(String(focus.uid));
  }, [focus]); // eslint-disable-line react-hooks/exhaustive-deps
  const keep = async () => {
    const { uid, kept } = result;
    setKeeping(true);
    try {
      const list = await api.showcaseKeep(gameId, uid, !kept);
      if (!mounted.current) return;
      setRecent(list || []);
      setResult((r) => (r?.uid === uid ? { ...r, kept: !kept } : r));
    } catch (e) {
      showToast(errText(e), 'error');
    } finally {
      if (mounted.current) setKeeping(false);
    }
  };
  /** 換了角色圖：只更新畫面上的圖，選中的角色和其他資料不動 */
  const artChanged = async (c, url) => {
    onArtChange?.();
    const uid = result?.uid;
    const r = await Promise.resolve().then(() => api.showcaseSaved(gameId, uid)).catch(() => null);
    if (!mounted.current) return;
    setResult((cur) => (cur?.uid !== uid ? cur : {
      ...cur,
      characters: cur.characters.map((x) => {
        const fresh = r?.characters?.find((y) => String(y.id) === String(x.id));
        if (fresh) return { ...x, art: fresh.art };
        return sameChar(gameId, x, c) ? { ...x, art: url } : x;
      }),
    }));
  };
  const submit = (e) => { e.preventDefault(); query(input); };
  const paste = (e) => { e.preventDefault(); const text = e.clipboardData.getData('text'); setInput(/\d{6,12}/.exec(text)?.[0] || onlyDigits(text)); };
  const forget = async (uid) => {
    try {
      await api.showcaseForget(gameId, uid);
      if (mounted.current) setResult((r) => (r?.uid === uid ? { ...r, kept: false } : r));
    } catch (e) { showToast(errText(e), 'error'); }
    if (mounted.current) loadRecent();
  };
  const openSource = async () => { try { await api.openExternal(SOURCE_URL); } catch (e) { showToast(errText(e), 'error'); } };
  const copyUid = (uid) => {
    navigator.clipboard?.writeText(String(uid)).then(() => showToast?.(`已複製 UID ${uid}`)).catch(() => {});
  };

  const characters = useMemo(() => result?.characters || [], [result]);
  const want = picked && String(result?.uid) === picked.uid ? picked : null;
  const selected = (want && (characters.find((c) => String(c.id) === want.id) || characters.find((c) => sameChar(gameId, c, want)))) || characters[0];
  const relics = useMemo(() => selected?.relics || [], [selected]);
  const summary = useMemo(() => summarizeRelics(relics, gameId), [relics, gameId]);
  const [sortByCv, setSortByCv] = useState(false);
  const [comparing, setComparing] = useState(false);
  const cvById = useMemo(() => {
    const map = new Map();
    for (const c of characters) {
      if (!c.relics?.length) continue;
      const s = summarizeRelics(c.relics, gameId);
      if (s.showCv && s.subCv > 0) map.set(c.id, s.subCv);
    }
    return map;
  }, [characters, gameId]);
  const shownChars = useMemo(() => (sortByCv && cvById.size > 1
    ? [...characters].sort((a, b) => (cvById.get(b.id) || 0) - (cvById.get(a.id) || 0))
    : characters), [characters, sortByCv, cvById]);
  // 左右鍵照畫面上的順序走（可能依雙暴分排過）
  useEffect(() => {
    if (shownChars.length < 2 || shot || artFor) return undefined;
    const onKey = (e) => {
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
      if (e.target.closest?.('input, textarea, select, .modal')) return;
      const idx = shownChars.indexOf(selected);
      if (idx < 0) return;
      e.preventDefault();
      const next = shownChars[(idx + (e.key === 'ArrowRight' ? 1 : -1) + shownChars.length) % shownChars.length];
      setPicked({ uid: String(result.uid), id: String(next.id) });
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [shownChars, selected, result?.uid, shot, artFor]);
  const copyBuild = () => {
    const text = formatBuildSummary(selected, gameId, summary);
    if (!text) return;
    navigator.clipboard?.writeText(text).then(() => showToast?.('已複製配裝文字摘要')).catch(() => showToast?.('無法存取剪貼簿', 'error'));
  };
  const borrowed = selected && !selected.image ? own?.find((c) => c.name === selected.name || selected.names?.includes(c.name))?.image : '';
  const card = borrowed ? { ...selected, image: borrowed } : selected;

  const staleText = (c) => (c.seenAt < result.fetchedAt ? ts('{0} 的資料，現在沒有展示', dayOf(c.seenAt)) : '');

  // 加入養成只給自己的角色；戰績裡有同一位就帶戰績的資料（對得到養成、有突破階段）
  const mine = Boolean(result && ownUid && String(result.uid) === String(ownUid));
  const planFor = usePlanButtons(gameId, mine && Boolean(selected), onOpenPlanner, showToast);
  const myMatch = !mine && selected ? own?.find((c) => sameChar(gameId, selected, c)) : null;
  // 我自己展示櫃存著的同一位：有裝備可以比雙暴分
  const [mySaved, setMySaved] = useState(null);
  useEffect(() => {
    if (!comparing || !ownUid || mine) return undefined;
    let on = true;
    setMySaved(null);
    Promise.resolve().then(() => api.showcaseSaved(gameId, String(ownUid))).then((r) => { if (on) setMySaved(r || null); }).catch(() => {});
    return () => { on = false; };
  }, [comparing, gameId, ownUid, mine]);
  const myShown = myMatch ? mySaved?.characters?.find((c) => sameChar(gameId, c, selected)) : null;
  const owned = mine && selected ? own?.find((c) => sameChar(gameId, selected, c)) : null;
  const plan = mine && selected ? planFor(owned ? { ...owned, level: Math.max(owned.level || 0, selected.level || 0) } : selected) : null;
  const local = selected ? categoryOf(gameId, selected, categories) : null;
  const findTerm = () => (gameId !== 'EFMI' && codex.en.get(baseId(selected.id))) || local?.character.en || local?.character.name || selected.name;

  return (
    <div className="sc">
      <form className="sc-bar" onSubmit={submit}>
        <input className="search" inputMode="numeric" maxLength={12} aria-label="UID" placeholder="輸入 UID" value={input} onChange={(e) => setInput(onlyDigits(e.target.value))} onPaste={paste} />
        <button type="submit" className="btn primary" disabled={!input || pending === input}>{pending ? '查詢中…' : '查詢'}</button>
        {ownUid && String(ownUid) !== input && <button type="button" className="btn" title={`UID ${ownUid}`} onClick={() => query(String(ownUid))}>我的</button>}
        {recent.length > 0 && (
          <div className="sc-recent">
            {(allChips ? recent : recent.slice(0, MAX_CHIPS)).map((r) => (
              <span key={r.uid} className={`sc-chip ${r.kept ? 'sc-kept' : ''}`}>
                <button type="button" title={String(r.uid)} translate="no" onClick={() => open(String(r.uid))}>{r.kept ? '★ ' : ''}{r.name || r.uid}</button>
                {!r.kept && <button type="button" title="移除紀錄" aria-label={ts('移除 {0}', r.name || r.uid)} onClick={() => forget(r.uid)}>✕</button>}
              </span>
            ))}
            {recent.length > MAX_CHIPS && <button type="button" className="link" onClick={() => setAllChips(!allChips)}>{allChips ? '收合' : `再看 ${recent.length - MAX_CHIPS} 位`}</button>}
          </div>
        )}
      </form>
      {!result && (
        <p className="card-meta sc-note">
          UID 會送到 <button type="button" className="link" onClick={openSource}>Enka.Network</button> 查詢；只看得到對方放上展示櫃並公開的角色
        </p>
      )}
      {error && <div className="warn-box big" role="alert">{error}</div>}
      {pending && !result && <div className="card-meta">查詢中…</div>}

      {result && (
        <div className={`sc-result ${pending ? 'sc-stale' : ''}`} aria-busy={Boolean(pending)}>
          <div className="sc-head">
            <h3 translate="no">{result.name || '—'}</h3>
            <button type="button" className="link card-meta" title="點擊複製 UID" onClick={() => copyUid(result.uid)}>UID {result.uid}</button>
            {result.level > 0 && <span className="card-meta">Lv.{result.level}</span>}
            {result.region && <span className="card-meta">{result.region}</span>}
            {when(result.fetchedAt) && <span className="card-meta">更新於 {when(result.fetchedAt)}</span>}
            <span className="card-meta sc-note">來源 <button type="button" className="link" onClick={openSource}>Enka.Network</button></span>
            <span className="sc-head-acts">
              <button type="button" className="btn small" disabled={Boolean(pending)} onClick={() => query(String(result.uid))}>↻ 更新</button>
              <button type="button" className={`btn small sc-keep ${result.kept ? 'on' : ''}`} aria-pressed={Boolean(result.kept)} disabled={keeping} onClick={keep}>{result.kept ? '★ 已保存' : '☆ 保存'}</button>
            </span>
          </div>
          {!selected ? (
            <div className="sc-none">
              <p>這位玩家沒有公開展示的角色</p>
              <p className="card-meta">在遊戲裡把角色放上展示櫃，並打開顯示角色詳情</p>
            </div>
          ) : (
            <>
              <div className="sc-faces">
                {shownChars.map((c) => {
                  const cv = cvById.get(c.id);
                  return (
                    <button key={c.id} type="button" className={staleText(c) ? 'sc-old' : undefined} title={staleText(c) || (cv ? `副詞條雙暴分：${cv.toFixed(1)} CV` : undefined)} aria-pressed={c === selected} onClick={() => setPicked({ uid: String(result.uid), id: String(c.id) })}>
                      <Face m={c} size={56} badge={badgeOf(c)} title={staleText(c) || undefined} />
                      <span>{c.name}</span>
                      {cv > 0 && <small className="card-meta">{cv.toFixed(0)} CV</small>}
                    </button>
                  );
                })}
                {cvById.size > 1 && (
                  <button type="button" className={`btn small ${sortByCv ? 'primary' : 'ghost'}`} style={{ alignSelf: 'center' }} onClick={() => setSortByCv((v) => !v)} title="依副詞條雙暴分高低排序">
                    {sortByCv ? '✓ 依 CV 排序' : '依 CV 排序'}
                  </button>
                )}
              </div>
              <div className="sc-wrap">
                <div className="sc-panel">
                  <div className="sc-card">
                    <MemberCard key={`${result.uid}:${selected.id}`} c={card} gameId={gameId} codex={codex} />
                    {staleText(selected) && <p className="card-meta sc-old-note">{staleText(selected)}</p>}
                    <div className="sc-acts">
                      <button type="button" className="btn small" onClick={() => setShot({ uid: String(result.uid), id: selected.id })}>🖼 配裝圖</button>
                      <button type="button" className="btn small" onClick={copyBuild}>📋 複製配裝</button>
                      {myMatch && (
                        <button type="button" className={`btn small ${comparing ? 'primary' : ''}`} onClick={() => setComparing((v) => !v)}>
                          ⚖ 與我的對比
                        </button>
                      )}
                      <button type="button" className="btn small" onClick={() => setArtFor(card)}>換角色圖</button>
                      {plan && <button type="button" className="btn small" disabled={plan.disabled} title={plan.title} onClick={plan.onClick}>{plan.label}</button>}
                      {local?.total > 0 && onShowLocal && <button type="button" className="btn small" onClick={() => onShowLocal(local.name)}>本機 MOD（{local.total}）</button>}
                      {onFindMods && <button type="button" className="btn small" onClick={() => onFindMods(findTerm())}>找 MOD</button>}
                    </div>
                  </div>
                  <div className="sc-gear">
                    {comparing && myMatch && (
                      <div className="sc-summary" style={{ marginBottom: 8 }}>
                        <b>⚖ 與我的對比</b>
                        <span>對方：{compareText(selected, summary)}</span>
                        <span>我的：{compareText(myShown || myMatch, myShown?.relics?.length ? summarizeRelics(myShown.relics, gameId) : null)}</span>
                        {!myShown && summary.showCv && <span className="card-meta">先查一次自己的 UID，才有我的雙暴分可以比</span>}
                      </div>
                    )}
                    {relics.length > 0 ? (
                      <>
                        {summary.showCv && (
                          <div className="sc-summary">
                            <span className="sc-sum-cv" title={`含主詞條總雙暴分：${summary.totalCv.toFixed(1)} CV`}>雙暴分 <b>{summary.subCv.toFixed(1)} CV</b></span>
                            <span>裝備暴率 <b>+{summary.totalCr.toFixed(1)}%</b></span>
                            <span>裝備暴傷 <b>+{summary.totalCd.toFixed(1)}%</b></span>
                            {summary.totalSpd > 0 && <span>速度 <b>+{summary.totalSpd.toFixed(1)}</b></span>}
                            {summary.totalEm > 0 && <span>精通/擊破 <b>+{summary.totalEm.toFixed(1)}</b></span>}
                            {summary.highRollCount > 0 && <span className="sc-sum-hi">✦ 高強化 <b>{summary.highRollCount}</b> 條</span>}
                          </div>
                        )}
                        <div className={`sc-relics ${relics.length <= 4 ? 'sc-four' : ''}`}>{relics.map((r, i) => <Relic key={`${selected.id}:${i}`} r={r} cv={summary.showCv ? summary.perRelicCv[i] : 0} />)}</div>
                      </>
                    ) : <div className="sc-none">沒有裝備</div>}
                  </div>
                </div>
              </div>
            </>
          )}
        </div>
      )}
      {shot && <BannerPreview gameId={gameId} build={shot} chars={card ? [card] : undefined} onArtChange={artChanged} onClose={() => setShot(null)} showToast={showToast} />}
      {artFor && <ArtDialog gameId={gameId} c={artFor} showToast={showToast} onClose={() => setArtFor(null)} onSaved={artChanged} />}
    </div>
  );
}

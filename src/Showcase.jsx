import React, { useEffect, useRef, useState } from 'react';
import { api, errText } from './common.jsx';
import { ts } from './i18n/index.js';
import { Face, rarityClass } from './RecordFace.jsx';
import { MemberCard, hideBroken, useCodex } from './MemberCard.jsx';

// 展示櫃：輸入任何玩家的 UID，看他公開展示的角色和裝備；不需要登入
const SOURCE_URL = 'https://enka.network/';
const onlyDigits = (s) => String(s || '').replace(/\D/g, '').slice(0, 12);
const pad2 = (n) => String(n).padStart(2, '0');
const clock = (t) => { const d = new Date(t); return t && !Number.isNaN(d.getTime()) ? `${pad2(d.getHours())}:${pad2(d.getMinutes())}` : ''; };
const badgeOf = (c) => (c.badge && String(c.badge) !== '0' ? String(c.badge) : '');

function Relic({ r }) {
  return (
    <section className="sc-relic">
      <div className="sc-relic-head">
        {r.icon && <img className={rarityClass(r.rarity)} src={r.icon} alt="" loading="lazy" referrerPolicy="no-referrer" onError={hideBroken} />}
        <span className="sc-slot">{r.slot}</span>
        {r.level != null && <b>+{r.level}</b>}
      </div>
      {r.main && <div className="sc-main"><span>{r.main.label}</span><b>{r.main.value}</b></div>}
      {r.subs?.length > 0 && (
        <ul className="sc-subs">
          {r.subs.map((s, i) => (
            <li key={i}>
              <span>{s.label}</span>
              {s.rolls > 1 && <small title={`強化 ${s.rolls - 1} 次`}>×{s.rolls - 1}</small>}
              <b>{s.value}</b>
            </li>
          ))}
        </ul>
      )}
      {r.setName && <div className="sc-set">{r.setName}</div>}
    </section>
  );
}

/** own：自己戰績裡的角色。終末地查不到別人的立繪，自己也有這位就借用同一張 */
export default function Showcase({ gameId, ownUid, own, showToast }) {
  const [input, setInput] = useState('');
  const [result, setResult] = useState(null);
  const [pending, setPending] = useState(''); // 查詢中的 UID
  const [error, setError] = useState('');
  const [recent, setRecent] = useState([]);
  const [picked, setPicked] = useState(null); // { uid, id }：換了玩家就回到第一位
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
      if (n === seq.current) setResult(r);
    } catch (e) {
      if (n === seq.current) setError(errText(e));
    } finally {
      if (n === seq.current) { setPending(''); loadRecent(); }
    }
  };
  const submit = (e) => { e.preventDefault(); query(input); };
  const paste = (e) => { e.preventDefault(); const text = e.clipboardData.getData('text'); setInput(/\d{6,12}/.exec(text)?.[0] || onlyDigits(text)); };
  const forget = async (uid) => {
    try { await api.showcaseForget(gameId, uid); } catch (e) { showToast(errText(e), 'error'); }
    loadRecent();
  };
  const openSource = async () => { try { await api.openExternal(SOURCE_URL); } catch (e) { showToast(errText(e), 'error'); } };

  const characters = result?.characters || [];
  const selected = characters.find((c) => picked?.uid === result.uid && String(c.id) === picked.id) || characters[0];
  const relics = selected?.relics || [];
  const art = selected && !selected.image ? own?.find((c) => c.name === selected.name || selected.names?.includes(c.name))?.image : '';

  return (
    <div className="sc">
      <form className="sc-bar" onSubmit={submit}>
        <input className="search" inputMode="numeric" maxLength={12} aria-label="UID" placeholder="輸入 UID" value={input} onChange={(e) => setInput(onlyDigits(e.target.value))} onPaste={paste} />
        <button type="submit" className="btn primary" disabled={!input || pending === input}>{pending ? '查詢中…' : '查詢'}</button>
        {ownUid && String(ownUid) !== input && <button type="button" className="btn" title={`UID ${ownUid}`} onClick={() => query(String(ownUid))}>我的</button>}
        {recent.length > 0 && (
          <div className="sc-recent">
            {recent.map((r) => (
              <span key={r.uid} className="sc-chip">
                <button type="button" title={String(r.uid)} translate="no" onClick={() => query(String(r.uid))}>{r.name || r.uid}</button>
                <button type="button" title="移除紀錄" aria-label={ts('移除 {0}', r.name || r.uid)} onClick={() => forget(r.uid)}>✕</button>
              </span>
            ))}
          </div>
        )}
      </form>
      <p className="card-meta sc-note">
        UID 會送到 <button type="button" className="link" onClick={openSource}>Enka.Network</button> 查詢；只看得到對方放上展示櫃並公開的角色
      </p>
      {error && <div className="warn-box big" role="alert">{error}</div>}
      {pending && !result && <div className="card-meta">查詢中…</div>}

      {result && (
        <div className={`sc-result ${pending ? 'sc-stale' : ''}`} aria-busy={Boolean(pending)}>
          <div className="sc-head">
            <h3 translate="no">{result.name || '—'}</h3>
            <span className="card-meta">UID {result.uid}</span>
            {result.level > 0 && <span className="card-meta">Lv.{result.level}</span>}
            {result.region && <span className="card-meta">{result.region}</span>}
            {clock(result.fetchedAt) && <span className="card-meta">更新於 {clock(result.fetchedAt)}</span>}
          </div>
          {!selected ? (
            <div className="sc-none">
              <p>這位玩家沒有公開展示的角色</p>
              <p className="card-meta">在遊戲裡把角色放上展示櫃，並打開顯示角色詳情</p>
            </div>
          ) : (
            <>
              <div className="sc-faces">
                {characters.map((c) => (
                  <button key={c.id} type="button" aria-pressed={c === selected} onClick={() => setPicked({ uid: result.uid, id: String(c.id) })}>
                    <Face m={c} size={56} badge={badgeOf(c)} />
                    <span>{c.name}</span>
                  </button>
                ))}
              </div>
              <div className="sc-wrap">
                <div className="sc-panel">
                  <div className="sc-card">
                    <MemberCard key={`${result.uid}:${selected.id}`} c={art ? { ...selected, image: art } : selected} gameId={gameId} codex={codex} />
                  </div>
                  <div className="sc-gear">
                    {relics.length > 0
                      ? <div className={`sc-relics ${relics.length <= 4 ? 'sc-four' : ''}`}>{relics.map((r, i) => <Relic key={`${selected.id}:${i}`} r={r} />)}</div>
                      : <div className="sc-none">沒有裝備</div>}
                  </div>
                </div>
              </div>
            </>
          )}
        </div>
      )}
    </div>
  );
}

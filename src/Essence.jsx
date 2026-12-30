import React, { useEffect, useMemo, useRef, useState } from 'react';
import { errText } from './lib/errText.js';
import { useDialog } from './lib/useDialog.js';
import { lang, ts } from './i18n/index.js';
import { indexWeapons, ownWeapons, placesOf, sameTerms, slotOf, termNames, termsOf, weaponFor, weaponsByPlace } from './lib/essence.js';

const api = window.modhub;

/**
 * 基質詞條資料＋MaaEnd 的基質目標。active 第一次成立才讀（只有終末地的武器區／武器詳細資料用得到）
 */
export function useEssence(gameId, active) {
  const [data, setData] = useState(null);
  const [error, setError] = useState(false);
  const [me, setMe] = useState(null);
  const [records, setRecords] = useState(null);
  const [msg, setMsg] = useState('');
  const [busy, setBusy] = useState(false);
  const [started, setStarted] = useState(false);
  if (active && !started) setStarted(true);
  const alive = useRef(true);
  useEffect(() => { alive.current = true; return () => { alive.current = false; }; }, []);

  const loadData = () => {
    setError(false);
    Promise.resolve().then(() => api.essenceGet())
      .then((d) => { if (alive.current) setData(d); })
      .catch(() => { if (alive.current) setError(true); });
  };
  const loadMe = () => Promise.resolve().then(() => api.meEssence())
    .then((s) => { if (alive.current) setMe(s); })
    .catch(() => {});
  useEffect(() => {
    if (!started) return undefined;
    loadData();
    loadMe();
    Promise.resolve().then(() => api.recordsGet('EFMI')).then((r) => { if (alive.current) setRecords(r); }).catch(() => {});
    const onFocus = () => loadMe(); // 使用者可能剛在 MaaEnd 裡改過，或剛關掉 MaaEnd
    window.addEventListener('focus', onFocus);
    return () => window.removeEventListener('focus', onFocus);
  }, [started]);

  const efmi = gameId === 'EFMI';
  const index = useMemo(() => indexWeapons(data), [data]);
  const names = useMemo(() => termNames(data, lang()), [data]);
  const ready = efmi && Boolean(me?.found && me.supported);
  const selected = (ready && me.selected) || [];

  const write = async (fn, done) => {
    setBusy(true);
    setMsg('');
    try {
      const next = await fn();
      if (!alive.current) return;
      setMe(next);
      setMsg(done?.(next) || '');
    } catch (e) {
      if (!alive.current) return;
      setMsg(errText(e));
      loadMe();
    } finally {
      if (alive.current) setBusy(false);
    }
  };
  // 原本是別的刷法、又還沒選過武器：加第一把會改成只刷選的武器，要講一聲
  const switched = (next) => (!selected.length && next.mode !== me.mode ? ts('基質刷取改成只刷選的武器') : '');

  return {
    data: efmi ? data : null,
    error: efmi && error,
    retry: loadData,
    me: ready ? me : null,
    selected,
    records,
    msg,
    clearMsg: () => setMsg(''),
    busy,
    index,
    names,
    add: (id) => write(() => api.meChangeEssence({ add: [id] }), switched),
    addMany: (ids) => write(() => api.meChangeEssence({ add: ids }), (next) => [ts('已加入 {0} 把', ids.length), switched(next)].filter(Boolean).join('；')),
    remove: (...ids) => write(() => api.meChangeEssence({ remove: ids })),
    setPlaces: (ids) => write(() => api.meEssencePlaces(ids)),
    setEnabled: (on) => write(() => api.meEssenceEnabled(on)),
    say: setMsg,
  };
}

/** 卡片上的一行詞條 */
export function EssenceLine({ terms }) {
  return (
    <div className="es-line">
      {terms.map((t, i) => <span key={t.id}>{t.name}{i < terms.length - 1 ? '・' : ''}</span>)}
    </div>
  );
}

/** 工具列的詞條篩選 */
export function TermSelect({ data, names, value, onChange }) {
  return (
    <select className="sel" aria-label="詞條" value={value} onChange={(e) => onChange(e.target.value)}>
      <option value="">全部詞條</option>
      {data.slots.map((slot, i) => (
        <optgroup key={i} label={ts('詞條{0}', i + 1)}>
          {slot.map((t) => <option key={t.id} value={String(t.id)}>{names.get(String(t.id))}</option>)}
        </optgroup>
      ))}
    </select>
  );
}

const FEW = 12; // MaaEnd 預設是全部 6★，全列出來會把武器擠到下面

/** 武器格子上方：基質目標 */
export function EssenceBar({ ess, items, onOpenDaily }) {
  const { data, me, selected, records, busy, msg } = ess;
  const [all, setAll] = useState(false);
  const [picking, setPicking] = useState(false);
  if (!data || !me) return null;
  const shown = all || selected.length <= FEW + 2 ? selected : selected.slice(0, FEW);
  const nameOf = (id) => {
    const w = data.weapons.find((x) => x.id === id);
    if (!w) return id;
    const it = items.find((i) => weaponFor(ess.index, i)?.id === id);
    return (it?.name || w.tc || w.cn).trim();
  };
  // 自選地點：只算目標的，選的地點刷不到的要提醒
  const targets = data.weapons.filter((w) => selected.includes(w.id));
  const byPlace = weaponsByPlace(data, targets);
  const placeName = (id) => data.places.find((p) => p.id === id)?.tc;
  const chosen = (me.places || []).filter(placeName);
  const missed = chosen.length ? targets.filter((w) => !chosen.some((id) => byPlace.get(id).includes(w))) : [];
  const addOwn = () => {
    const ids = ownWeapons(data, records.characters, items)
      .filter((w) => me.available?.includes(w.id) && !selected.includes(w.id))
      .map((w) => w.id);
    if (ids.length) ess.addMany(ids);
    else ess.say('沒有新的可加入');
  };
  return (
    <div className="es-bar">
      <div className="es-row">
        <b>🎯 基質目標</b>
        {shown.map((id) => (
          <span key={id} className="chip-s es-target">
            {nameOf(id)}
            <button title="移除" aria-label={ts('移除 {0}', nameOf(id))} disabled={busy} onClick={() => ess.remove(id)}>✕</button>
          </span>
        ))}
        {shown.length < selected.length && <button className="link" onClick={() => setAll(true)}>{ts('還有 {0} 把', selected.length - shown.length)}</button>}
        {selected.length > 2 && <button className="link" disabled={busy} onClick={() => ess.remove(...selected)}>全部移除</button>}
        {!selected.length && <span className="card-meta">點武器加入目標，自動每日就會去刷它的基質</span>}
      </div>
      <div className="es-row">
        <label className="check"><input type="checkbox" checked={Boolean(me.enabled)} disabled={busy || (!me.enabled && !selected.length)} onChange={(e) => ess.setEnabled(e.target.checked)} />每日刷取</label>
        {records?.characters?.length > 0 && <button className="btn small" disabled={busy} onClick={addOwn}>＋ 我角色的武器</button>}
        {selected.length > 0 && data.places[0]?.id && (
          <button className="btn small" disabled={busy} onClick={() => setPicking(true)}>
            📍 {!chosen.length ? '地點：自動' : chosen.length > 2 ? ts('{0} 個地點', chosen.length) : chosen.map(placeName).join('、')}
          </button>
        )}
        {onOpenDaily && <button className="link" onClick={onOpenDaily}>到自動每日</button>}
        {me.enabled && me.before?.length > 0 && <span className="es-note">「{me.before.join('、')}」也會用理智，而且排在前面</span>}
      </div>
      {missed.length > 0 && <span className="es-note">{ts('選的地點刷不到：{0}', missed.map((w) => nameOf(w.id)).join('、'))}</span>}
      {picking && <PlacePicker data={data} byPlace={byPlace} nameOf={nameOf} value={chosen} onSave={(ids) => { setPicking(false); ess.setPlaces(ids); }} onClose={() => setPicking(false)} />}
      {selected.length > 0 && me.discardOthers && <span className="es-note">MaaEnd 會把用不到的基質標成棄置，不要的話到自動每日的「基質刷取」設定關掉</span>}
      {msg && <div className="card-meta" role="status">{msg}</div>}
    </div>
  );
}

/** 選刷取地點；都不勾就是讓 MaaEnd 自己選 */
function PlacePicker({ data, byPlace, nameOf, value, onSave, onClose }) {
  const dlg = useDialog({ onClose, label: '刷取地點' });
  const [picked, setPicked] = useState(value);
  const list = [...data.places].sort((a, b) => byPlace.get(b.id).length - byPlace.get(a.id).length);
  const toggle = (id) => setPicked((v) => (v.includes(id) ? v.filter((x) => x !== id) : [...v, id]));
  return (
    <div className="modal-bg" onClick={onClose}>
      <div className="modal es-places" onClick={(e) => e.stopPropagation()} {...dlg}>
        <h3>刷取地點</h3>
        <div className="card-meta">不勾就是自動：MaaEnd 每次挑能刷到最多目標的地點。勾了就只從勾的裡面挑。</div>
        <div className="es-place-list">
          {list.map((p) => {
            const can = byPlace.get(p.id);
            return (
              <label key={p.id} className={`check ${can.length ? '' : 'none'}`}>
                <input type="checkbox" checked={picked.includes(p.id)} onChange={() => toggle(p.id)} />
                <b>{p.tc}</b>
                <small>{can.length ? can.map((w) => nameOf(w.id)).join('、') : '沒有目標'}</small>
              </label>
            );
          })}
        </div>
        <div className="row end">
          {picked.length > 0 && <button className="link" onClick={() => setPicked([])}>改回自動</button>}
          <button className="btn ghost" onClick={onClose}>取消</button>
          <button className="btn primary" onClick={() => onSave(picked)}>套用</button>
        </div>
      </div>
    </div>
  );
}

/** 武器詳細資料裡的「基質詞條」 */
export function EssenceDetail({ ess, weapon, items, onTerm, onOpen }) {
  const { data, me, selected, busy, msg } = ess;
  const terms = termsOf(ess.names, weapon);
  const places = placesOf(data, weapon);
  const same = sameTerms(data, weapon);
  const target = selected.includes(weapon.id);
  return (
    <div className="es-detail">
      <h4>基質詞條</h4>
      <div className="cd-chips">
        {terms.map((t, i) => (t.hidden ? <span key={t.id} className="chip-s"><small>詞條{i + 1}</small> {t.name}</span> : (
          <button key={t.id} className="chip-s es-term" title="看有這個詞條的武器" onClick={() => onTerm(t.id)}>
            <small>詞條{slotOf(data, t.id) + 1}</small>{t.name}
          </button>
        )))}
      </div>
      {places.length > 0 && (
        <>
          <h4>刷得到的地方</h4>
          <div className="cd-chips">{places.map((p) => <span key={p} className="chip-s">{p}</span>)}</div>
        </>
      )}
      {same.length > 0 && (
        <>
          <h4>同一組詞條的武器</h4>
          <div className="es-same">
            {same.map((w) => {
              const it = items.find((i) => weaponFor(ess.index, i)?.id === w.id);
              return it
                ? <button key={w.id} className="link" onClick={() => onOpen(it)}>{it.name.trim()}</button>
                : <span key={w.id}>{w.tc || w.cn}</span>;
            })}
          </div>
        </>
      )}
      {me && !me.available?.includes(weapon.id) && weapon.rarity >= 4 && <div className="card-meta">{weapon.terms.includes(null) ? '詞條還沒全部公布，公布後才能加入基質目標' : '你的 MaaEnd 還不能選這把武器，MaaEnd 更新後就可以'}</div>}
      {me?.extra?.four.includes(weapon.id) && <div className="card-meta">MaaEnd 原本只刷五星以上：加入時 ModHub 會讓它把這把當成五星，才會幫你鎖定基質</div>}
      {me?.extra?.early.includes(weapon.id) && <div className="card-meta">你的 MaaEnd 還沒收錄這把：加入時 ModHub 會先補上資料，可以提早囤基質</div>}
      {me?.available?.includes(weapon.id) && (
        <div>
          <button className={`btn ${target ? '' : 'primary'}`} aria-pressed={target} disabled={busy} title={target ? '按一下移除' : undefined}
            onClick={() => (target ? ess.remove(weapon.id) : ess.add(weapon.id))}>
            {target ? '✓ 已是基質目標' : '🎯 加入基質目標'}
          </button>
        </div>
      )}
      {msg && <div className="card-meta" role="status">{msg}</div>}
    </div>
  );
}

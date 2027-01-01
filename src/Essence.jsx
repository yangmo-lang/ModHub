import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { errText } from './lib/errText.js';
import { useDialog } from './lib/useDialog.js';
import { lang, ts } from './i18n/index.js';
import {
  bonusAtPlaces, charEquippedWeapon, indexWeapons, minimalPlaces, ownWeapons,
  planWeapons, sameTerms, slotOf, termNames, termsOf, weaponFor, weaponOwners, weaponsByPlace,
} from './lib/essence.js';

const api = window.modhub;

/**
 * 基質詞條資料＋MaaEnd 的基質目標。active 第一次成立才讀（終末地武器／前瞻／幹員詳情／自動每日）
 */
export function useEssence(gameId, active) {
  const [data, setData] = useState(null);
  const [error, setError] = useState(false);
  const [me, setMe] = useState(null);
  const [records, setRecords] = useState(null);
  const [planEntries, setPlanEntries] = useState([]);
  const [msg, setMsg] = useState('');
  const [busy, setBusy] = useState(false);
  const [started, setStarted] = useState(false);
  if (active && !started) setStarted(true);
  const alive = useRef(true);
  useEffect(() => { alive.current = true; return () => { alive.current = false; }; }, []);

  const loadData = useCallback(() => {
    setError(false);
    Promise.resolve().then(() => api.essenceGet?.())
      .then((d) => { if (alive.current) setData(d || null); })
      .catch(() => { if (alive.current) setError(true); });
  }, []);
  const loadMe = useCallback(() => Promise.resolve().then(() => api.meEssence?.())
    .then((s) => { if (alive.current) setMe(s || null); })
    .catch(() => {}), []);
  const loadPlan = useCallback(() => Promise.resolve().then(() => api.plannerGet?.('EFMI'))
    .then((p) => { if (alive.current) setPlanEntries(Array.isArray(p?.entries) ? p.entries : []); })
    .catch(() => {}), []);

  useEffect(() => {
    if (!started) return undefined;
    loadData();
    loadMe();
    loadPlan();
    Promise.resolve().then(() => api.recordsGet?.('EFMI')).then((r) => { if (alive.current) setRecords(r || null); }).catch(() => {});
    const onFocus = () => { loadMe(); loadPlan(); }; // 使用者可能剛在 MaaEnd 或養成計算裡改過
    window.addEventListener('focus', onFocus);
    return () => window.removeEventListener('focus', onFocus);
  }, [started, loadData, loadMe, loadPlan]);

  const efmi = gameId === 'EFMI';
  const index = useMemo(() => indexWeapons(data), [data]);
  const names = useMemo(() => termNames(data, lang()), [data]);
  const ready = efmi && Boolean(me?.found && me.supported);
  const selected = useMemo(() => (ready && me.selected) || [], [ready, me]);

  // MaaEnd 開著時不能改：按鈕鎖住，關掉後自己恢復
  const running = ready && Boolean(me.running);
  useEffect(() => {
    if (!running) return undefined;
    const t = setInterval(() => { if (!document.hidden) loadMe(); }, 10000);
    return () => clearInterval(t);
  }, [running]); // eslint-disable-line react-hooks/exhaustive-deps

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
    reload: loadMe,
    reloadPlan: loadPlan,
    me: ready ? me : null,
    selected,
    records,
    planEntries,
    msg,
    clearMsg: () => setMsg(''),
    busy: busy || running,
    running,
    index,
    names,
    add: (id) => write(() => api.meChangeEssence({ add: [id] }), switched),
    // keepOff：清單從空的加回來時會順便勾選每日刷取；原本就關著的要再關回去，不然會開始花理智
    addMany: (ids, { keepOff = false } = {}) => write(async () => {
      const next = await api.meChangeEssence({ add: ids });
      return keepOff && next.enabled ? api.meEssenceEnabled(false) : next;
    }, (next) => [ts('已加入 {0} 把', ids.length), switched(next)].filter(Boolean).join('；')),
    remove: (...ids) => write(() => api.meChangeEssence({ remove: ids })),
    setPlaces: (ids) => write(() => api.meEssencePlaces(ids)),
    setEnabled: (on) => write(() => api.meEssenceEnabled(on)),
    prioritize: () => write(() => api.meEssencePrioritize(), () => ts('已將基質刷取移到理智任務最前面')),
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

/** 工具列的刷取地點篩選 */
export function PlaceSelect({ data, value, onChange }) {
  if (!data?.places?.[0]?.id) return null;
  return (
    <select className="sel" aria-label="刷取地點" value={value} onChange={(e) => onChange(e.target.value)}>
      <option value="">全部地點</option>
      {data.places.map((p) => <option key={p.id} value={p.id}>{p.tc}</option>)}
    </select>
  );
}

const RUNNING = 'MaaEnd 正在執行，關閉後才能改基質目標';
const FEW = 12; // MaaEnd 預設是全部 6★，全列出來會把武器擠到下面

/** 計算候選武器（戰績裝備中＋養成清單裡可刷的） */
function candidateWeapons(data, me, records, planEntries, items) {
  if (!data || !me) return { own: [], plan: [], all: [] };
  const avail = new Set(me.available || []);
  const own = ownWeapons(data, records?.characters, items).filter((w) => avail.has(w.id));
  const plan = planWeapons(data, planEntries, items).filter((w) => avail.has(w.id));
  const merged = new Map();
  for (const w of [...own, ...plan]) merged.set(w.id, w);
  return { own, plan, all: [...merged.values()] };
}

/** 武器格子上方：基質目標 */
export function EssenceBar({ ess, items, onOpenDaily }) {
  const { data, me, selected, records, planEntries, busy, msg } = ess;
  const [all, setAll] = useState(false);
  const [picking, setPicking] = useState(false);
  const [clearedIds, setClearedIds] = useState(null);
  const [clearedOff, setClearedOff] = useState(false); // 移除前每日刷取就是關的
  const cands = useMemo(() => candidateWeapons(data, me, records, planEntries, items), [data, me, records, planEntries, items]);
  const weaponNameMap = useMemo(() => {
    const map = new Map();
    if (!data) return map;
    const itemById = new Map();
    for (const i of items || []) {
      const w = weaponFor(ess.index, i);
      if (w) itemById.set(w.id, i.name);
    }
    for (const w of data.weapons) map.set(w.id, (itemById.get(w.id) || w.tc || w.cn).trim());
    return map;
  }, [data, items, ess.index]);
  const placeNameMap = useMemo(() => new Map((data?.places || []).map((p) => [p.id, p.tc])), [data]);
  const selectedSet = useMemo(() => new Set(selected), [selected]);
  const targets = useMemo(() => (data ? data.weapons.filter((w) => selectedSet.has(w.id)) : []), [data, selectedSet]);
  const byPlace = useMemo(() => (data ? weaponsByPlace(data, targets) : new Map()), [data, targets]);
  const chosen = useMemo(() => (me?.places || []).filter((id) => placeNameMap.has(id)), [me?.places, placeNameMap]);
  const missed = useMemo(() => (chosen.length ? targets.filter((w) => !chosen.some((id) => byPlace.get(id)?.includes(w))) : []), [chosen, targets, byPlace]);
  const bonus = useMemo(() => (data ? bonusAtPlaces(data, selected, cands.all, chosen) : { weapons: [] }), [data, selected, cands.all, chosen]);
  const bonusByPlace = useMemo(() => (data ? weaponsByPlace(data, cands.all.filter((w) => !selectedSet.has(w.id))) : new Map()), [data, cands.all, selectedSet]);
  const hasPlan = useMemo(() => (data ? planWeapons(data, planEntries, items).length > 0 : false), [data, planEntries, items]);
  if (!data || !me) return null;
  const shown = all || selected.length <= FEW + 2 ? selected : selected.slice(0, FEW);
  const nameOf = (id) => weaponNameMap.get(id) || id;
  const placeName = (id) => placeNameMap.get(id);

  const ownNew = cands.own.filter((w) => !selectedSet.has(w.id));
  const planNew = cands.plan.filter((w) => !selectedSet.has(w.id));
  const addList = (list) => {
    const ids = list.filter((w) => !selectedSet.has(w.id)).map((w) => w.id);
    if (ids.length) ess.addMany(ids);
    else ess.say('沒有新的可加入');
  };
  const clearAll = () => {
    setClearedIds([...selected]);
    setClearedOff(!me.enabled);
    ess.remove(...selected);
  };
  const restoreAll = () => {
    if (!clearedIds?.length) return;
    const ids = clearedIds;
    setClearedIds(null);
    ess.addMany(ids, { keepOff: clearedOff });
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
        {selected.length > FEW + 2 && (
          <button className="link" onClick={() => setAll((v) => !v)}>{all ? '收起' : ts('還有 {0} 把', selected.length - shown.length)}</button>
        )}
        {selected.length > 2 && <button className="link" disabled={busy} onClick={clearAll}>全部移除</button>}
        {!selected.length && clearedIds?.length > 0 && <button className="link" disabled={busy} onClick={restoreAll}>復原已移除（{clearedIds.length}）</button>}
        {!selected.length && <span className="card-meta">點武器加入目標，自動每日就會去刷它的基質</span>}
      </div>
      <div className="es-row">
        <label className="check"><input type="checkbox" checked={Boolean(me.enabled)} disabled={busy || (!me.enabled && !selected.length)} onChange={(e) => ess.setEnabled(e.target.checked)} />每日刷取</label>
        {records?.characters?.length > 0 && (
          <button className="btn small" disabled={busy} title={ownNew.length ? `可加入 ${ownNew.length} 把新武器` : '角色的武器都已在目標裡'} onClick={() => addList(cands.own)}>＋ 我角色的武器</button>
        )}
        {hasPlan && (
          <button className="btn small" disabled={busy} title={planNew.length ? `可加入 ${planNew.length} 把新武器` : '養成中的武器都已在目標裡'} onClick={() => addList(cands.plan)}>＋ 養成中的武器</button>
        )}
        {selected.length > 0 && data.places[0]?.id && (
          <button className="btn small" disabled={busy} onClick={() => setPicking(true)}>
            📍 {!chosen.length ? '地點：自動' : chosen.length > 2 ? ts('{0} 個地點', chosen.length) : chosen.map(placeName).join('、')}
          </button>
        )}
        {onOpenDaily && <button className="link" onClick={onOpenDaily}>到自動每日</button>}
        {me.enabled && me.before?.length > 0 && (
          <>
            <span className="es-note">「{me.before.join('、')}」也會用理智，而且排在前面</span>
            {api.meEssencePrioritize && <button className="link" disabled={busy} onClick={() => ess.prioritize()}>移到最前</button>}
          </>
        )}
      </div>
      {ess.running && <span className="es-note">{RUNNING}</span>}
      {bonus.weapons.length > 0 && (
        <div className="es-row es-bonus-row">
          <span className="es-note">{ts('同地點還可順刷：{0}', bonus.weapons.map((w) => nameOf(w.id)).join('、'))}</span>
          <button className="link" disabled={busy} onClick={() => ess.addMany(bonus.weapons.map((w) => w.id))}>＋ 順便鎖定</button>
        </div>
      )}
      {missed.length > 0 && <span className="es-note">{ts('選的地點刷不到：{0}', missed.map((w) => nameOf(w.id)).join('、'))}</span>}
      {picking && <PlacePicker data={data} targets={targets} byPlace={byPlace} bonusByPlace={bonusByPlace} nameOf={nameOf} value={chosen} onSave={(ids) => { setPicking(false); ess.setPlaces(ids); }} onClose={() => setPicking(false)} />}
      {selected.length > 0 && me.discardOthers && <span className="es-note">MaaEnd 會把用不到的基質標成棄置，不要的話到自動每日的「基質刷取」設定關掉</span>}
      {msg && <div className="card-meta" role="status">{msg}</div>}
    </div>
  );
}

/** 選刷取地點；都不勾就是讓 MaaEnd 自己選 */
function PlacePicker({ data, targets = [], byPlace, bonusByPlace, nameOf, value, onSave, onClose }) {
  const dlg = useDialog({ onClose, label: '刷取地點' });
  const [picked, setPicked] = useState(value);
  const list = useMemo(() => [...data.places].sort((a, b) => (byPlace.get(b.id)?.length || 0) - (byPlace.get(a.id)?.length || 0)), [data.places, byPlace]);
  const toggle = (id) => setPicked((v) => (v.includes(id) ? v.filter((x) => x !== id) : [...v, id]));
  // 即時計算目前勾選地點的目標覆蓋率
  const covered = useMemo(() => {
    const set = new Set();
    for (const pid of picked) for (const w of byPlace.get(pid) || []) set.add(w.id);
    return set;
  }, [picked, byPlace]);
  const uncovered = useMemo(() => (picked.length ? targets.filter((w) => !covered.has(w.id)) : []), [picked.length, targets, covered]);
  const pickMinimal = () => setPicked(minimalPlaces(list.map((p) => p.id), byPlace));
  return (
    <div className="modal-bg" onClick={onClose}>
      <div className="modal es-places" onClick={(e) => e.stopPropagation()} {...dlg}>
        <h3>刷取地點</h3>
        <div className="card-meta">不勾就是自動：MaaEnd 每次挑能刷到最多目標的地點。勾了就只從勾的裡面挑。</div>
        {picked.length > 0 && targets.length > 0 && (
          <div className="card-meta" role="status">
            已覆蓋 <b>{targets.length - uncovered.length}/{targets.length}</b> 把目標武器
            {uncovered.length > 0 ? `；尚未覆蓋：${uncovered.map((w) => nameOf(w.id)).join('、')}` : ' ✓ 全部覆蓋'}
          </div>
        )}
        <div className="es-place-list">
          {list.map((p) => {
            const can = byPlace.get(p.id) || [];
            const extra = bonusByPlace?.get(p.id) || [];
            return (
              <label key={p.id} className={`check ${can.length ? '' : 'none'}`}>
                <input type="checkbox" checked={picked.includes(p.id)} onChange={() => toggle(p.id)} />
                <b>{p.tc}</b>
                <small>
                  {can.length ? can.map((w) => nameOf(w.id)).join('、') : '沒有目標'}
                  {extra.length > 0 && <span className="es-place-bonus">{ts('（可順刷：{0}）', extra.map((w) => nameOf(w.id)).join('、'))}</span>}
                </small>
              </label>
            );
          })}
        </div>
        <div className="row end">
          {targets.length > 0 && <button type="button" className="link" onClick={pickMinimal} title="自動勾選能覆蓋所有目標的最少地點">一鍵選最少覆蓋</button>}
          {picked.length > 0 && <button className="link" onClick={() => setPicked([])}>改回自動</button>}
          <button className="btn ghost" onClick={onClose}>取消</button>
          <button className="btn primary" onClick={() => onSave(picked)}>套用</button>
        </div>
      </div>
    </div>
  );
}

/** 自動每日（MaaEndTasks）裡 AutoEssence 任務列下方的精簡摘要：直接看目標、移除與選地點 */
export function MaaEndEssenceSummary({ ess, disabled }) {
  const { data, me, selected, records, planEntries, busy, msg } = ess;
  const [all, setAll] = useState(false);
  const [picking, setPicking] = useState(false);
  const nameMap = useMemo(() => new Map((data?.weapons || []).map((w) => [w.id, (w.tc || w.cn).trim()])), [data]);
  const placeMap = useMemo(() => new Map((data?.places || []).map((p) => [p.id, p.tc])), [data]);
  const selectedSet = useMemo(() => new Set(selected), [selected]);
  const targets = useMemo(() => (data ? data.weapons.filter((w) => selectedSet.has(w.id)) : []), [data, selectedSet]);
  const byPlace = useMemo(() => (data ? weaponsByPlace(data, targets) : new Map()), [data, targets]);
  const cands = useMemo(() => candidateWeapons(data, me, records, planEntries, []), [data, me, records, planEntries]);
  const bonusByPlace = useMemo(() => (data ? weaponsByPlace(data, cands.all.filter((w) => !selectedSet.has(w.id))) : new Map()), [data, cands.all, selectedSet]);
  if (!data || !me) return null;
  const nameOf = (id) => nameMap.get(id) || id;
  const placeName = (id) => placeMap.get(id);
  const chosen = (me.places || []).filter((id) => placeMap.has(id));
  const missed = chosen.length ? targets.filter((w) => !chosen.some((id) => byPlace.get(id)?.includes(w))) : [];
  const limit = 8;
  const shown = all || selected.length <= limit + 2 ? selected : selected.slice(0, limit);
  const locked = disabled || busy;
  return (
    <div className="me-es-summary">
      <div className="es-row">
        {selected.length > 0 ? (
          <>
            {shown.map((id) => (
              <span key={id} className="chip-s es-target">
                {nameOf(id)}
                <button title="移除" aria-label={ts('移除 {0}', nameOf(id))} disabled={locked} onClick={() => ess.remove(id)}>✕</button>
              </span>
            ))}
            {selected.length > limit + 2 && (
              <button className="link" onClick={() => setAll((v) => !v)}>{all ? '收起' : ts('還有 {0} 把', selected.length - shown.length)}</button>
            )}
          </>
        ) : (
          <span className="card-meta">{me.mode === 'Target' ? '尚未指定目標武器' : '目前不是指定武器模式（從圖鑑加入武器就會切換）'}</span>
        )}
        {selected.length > 0 && data.places[0]?.id && (
          <button className="btn small" disabled={locked} onClick={() => setPicking(true)}>
            📍 {!chosen.length ? '地點：自動' : chosen.length > 2 ? ts('{0} 個地點', chosen.length) : chosen.map(placeName).join('、')}
          </button>
        )}
      </div>
      {missed.length > 0 && <span className="es-note">{ts('選的地點刷不到：{0}', missed.map((w) => nameOf(w.id)).join('、'))}</span>}
      {msg && <div className="card-meta" role="status">{msg}</div>}
      {picking && <PlacePicker data={data} targets={targets} byPlace={byPlace} bonusByPlace={bonusByPlace} nameOf={nameOf} value={chosen} onSave={(ids) => { setPicking(false); ess.setPlaces(ids); }} onClose={() => setPicking(false)} />}
    </div>
  );
}

/** 幹員詳細資料裡的「目前裝備武器」基質連動卡片 */
export function CharEssenceCard({ ess, charItem, weaponItems, onOpenWeapon }) {
  const { data, me, selected, records, busy, msg } = ess;
  const hit = useMemo(() => charEquippedWeapon(data, charItem, records?.characters, weaponItems), [data, charItem, records, weaponItems]);
  if (!hit) return null;
  const { weapon, item, equipped } = hit;
  const terms = termsOf(ess.names, weapon);
  const canTarget = Boolean(me?.available?.includes(weapon.id));
  const target = selected.includes(weapon.id);
  const label = (item?.name || weapon.tc || weapon.cn).trim();
  return (
    <div className="es-detail es-char-card">
      <h4>目前裝備武器</h4>
      <div className="es-char-row">
        <div className="es-char-main">
          {item && onOpenWeapon
            ? <button className="link es-char-name" onClick={() => onOpenWeapon(item)}>{label}</button>
            : <b>{label}</b>}
          {(equipped.level || equipped.refine) && <span className="card-meta">{[equipped.level ? `Lv.${equipped.level}` : '', equipped.refine].filter(Boolean).join(' · ')}</span>}
        </div>
        {canTarget && (
          <button className={`btn small ${target ? '' : 'primary'}`} aria-pressed={target} disabled={busy} title={target ? '按一下移除' : undefined}
            onClick={() => (target ? ess.remove(weapon.id) : ess.add(weapon.id))}>
            {target ? '✓ 已是基質目標' : '🎯 加入基質目標'}
          </button>
        )}
      </div>
      {terms.length > 0 && <EssenceLine terms={terms} />}
      {msg && <div className="card-meta" role="status">{msg}</div>}
    </div>
  );
}

/** 武器詳細資料裡的「基質詞條」 */
export function EssenceDetail({ ess, weapon, items, owners, onTerm, onPlace, onOpen }) {
  const { data, me, selected, busy, msg } = ess;
  const terms = termsOf(ess.names, weapon);
  const placeObjs = (weapon?.places || []).map((i) => data?.places?.[i]).filter((p) => p?.tc);
  const same = sameTerms(data, weapon);
  const target = selected.includes(weapon.id);
  return (
    <div className="es-detail">
      {owners?.length > 0 && <div className="card-meta">{ts('目前裝備：{0}', owners.join('、'))}</div>}
      <h4>基質詞條</h4>
      <div className="cd-chips">
        {terms.map((t, i) => (t.hidden ? <span key={t.id} className="chip-s"><small>詞條{i + 1}</small> {t.name}</span> : (
          <button key={t.id} className="chip-s es-term" title="看有這個詞條的武器" onClick={() => onTerm(t.id)}>
            <small>詞條{slotOf(data, t.id) + 1}</small>{t.name}
          </button>
        )))}
      </div>
      {placeObjs.length > 0 && (
        <>
          <h4>刷得到的地方</h4>
          <div className="cd-chips">
            {placeObjs.map((p) => (p.id && onPlace
              ? <button key={p.id} className="chip-s es-term" title="篩選這個地點刷得到的武器" onClick={() => onPlace(p.id)}>{p.tc}</button>
              : <span key={p.tc} className="chip-s">{p.tc}</span>))}
          </div>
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
          {ess.running && <span className="es-note"> {RUNNING}</span>}
        </div>
      )}
      {msg && <div className="card-meta" role="status">{msg}</div>}
    </div>
  );
}

export { weaponOwners };

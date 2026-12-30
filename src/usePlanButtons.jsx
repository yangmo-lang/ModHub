import { useEffect, useRef, useState } from 'react';
import { api, errText } from './common.jsx';
import { addCharacterToPlan, findTarget, matchCharacter } from './lib/plannerAdd.js';

/**
 * 角色卡「加入養成」要用的資料。切到養成分頁會卸載戰績，回來時重新讀，不用自己同步。
 * 回傳 (角色) => 按鈕狀態
 */
export default function usePlanButtons(gameId, active, onOpenPlanner, showToast) {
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
  const planFor = (c) => {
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
  planFor.addMany = async (chars) => {
    if (!p?.value || !l?.value || lock.current) return 0;
    lock.current = true;
    setAdding(true);
    let added = 0;
    try {
      for (const c of chars) {
        const ent = matchCharacter(gameId, c, l.value);
        if (!ent || findTarget(p.value, ent.id)) continue;
        await addCharacterToPlan(api, gameId, ent.id, c);
        added++;
      }
      const fresh = await api.plannerGet(gameId);
      if (mounted.current) setPlan({ gameId, value: fresh });
      if (added) showToast(`已將 ${added} 位角色加入養成計算`);
    } catch (e) {
      showToast(`部分角色無法加入養成：${errText(e)}`, 'error');
    } finally {
      lock.current = false;
      if (mounted.current) setAdding(false);
    }
    return added;
  };
  planFor.adding = adding;
  return planFor;
}

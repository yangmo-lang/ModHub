import { nameHit } from './i18n/index.js';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import FarmDays from './FarmDays.jsx';
import FarmLink from './FarmLink.jsx';
import { FARM_GAMES, farmPayload } from './lib/farmPayload.js';
import { BookDay } from './GiToday.jsx';
import { bookDays, gameWeekday } from './lib/giDomains.js';
import { useDialog } from './lib/useDialog.js';
import { readPlan, savePlan } from './lib/plannerSave.js';
import { applySync, completeEntry, entryMaterials, otherAccount, restoreEntry, unsureAccount, sameSide, singleView, targetCosts } from './lib/plannerOps.js';
import { pressable } from './lib/a11y.js';
import { matchCharacter, ownedIds, withProgress } from './lib/plannerAdd.js';
import { errText } from './lib/errText.js';

const api = window.modhub;
const fmt = (n) => Number(n || 0).toLocaleString();
const KIND = { character: '角色', weapon: '武器' };
const WEAPON_LABEL = { SRMI: '光錐', WWMI: '武器', ZZMI: '音擎', EFMI: '武器', GIMI: '武器' };
const STAGE_LABEL = { SRMI: '晉階', WWMI: '突破', ZZMI: '突破', EFMI: '精英化 / 突破', GIMI: '突破' };

function Icon({ src, name, size = 40, className = '' }) {
  return src
    ? <img className={`pl-icon ${className}`} src={src} alt="" style={{ width: size, height: size }} loading="lazy" referrerPolicy="no-referrer" />
    : <div className={`pl-icon ph ${className}`} style={{ width: size, height: size }}>{(name || '?').slice(0, 1)}</div>;
}

/** 某個等級可以是第幾階突破：低於下限要補上，高於上限要降下來（剛好在突破等級時兩種都可以） */
export function stageForLevel(stages, level, stage) {
  const min = stages.filter((s) => s.level < level).length;
  const max = stages.filter((s) => s.level <= level).length;
  return Math.min(max, Math.max(min, stage || 0));
}

/** 某個突破階段下，等級要落在哪裡：下限是突破時的等級，上限是下一次突破的等級 */
export function levelForStage({ stages, maxLevel }, stage, level) {
  const min = stages.find((s) => s.stage === stage)?.level ?? 1;
  const max = stages.find((s) => s.stage === stage + 1)?.level ?? maxLevel;
  return Math.min(max, Math.max(min, level));
}

function NumberBox({ value, min, max, onChange }) {
  const [v, setV] = useState(String(value));
  useEffect(() => setV(String(value)), [value]);
  const commit = () => {
    let n = v.trim() ? Number(v) : value; // 清空後離開：維持原本的數字，不能變成最小值
    if (!Number.isFinite(n)) n = value;
    n = Math.min(max, Math.max(min, Math.round(n)));
    setV(String(n));
    if (n !== value) onChange(n);
  };
  return (
    <input className="num" type="number" value={v} min={min} max={max}
      onChange={(e) => setV(e.target.value)} onBlur={commit} onKeyDown={(e) => e.key === 'Enter' && e.currentTarget.blur()} />
  );
}

// 從別處貼來的「1,234」或全形「１２」要認得，不然會被當成 0
const plainNum = (s) => String(s).normalize('NFKC').replace(/[,\s]/g, '');

/** 背包持有數量輸入框：支援絕對數值與 +12 / -5 相對加減；失焦或按 Enter 才提交，避免在「缺口」分頁打到一半因缺口歸零而整列消失 */
function InventoryBox({ value, onCommit, onFocus, onBlur, onClick }) {
  const [v, setV] = useState(value == null ? '' : String(value));
  useEffect(() => setV(value == null ? '' : String(value)), [value]);
  const commit = () => {
    const typed = plainNum(v);
    const prev = value == null ? '' : String(value);
    if (typed === prev) { setV(prev); return; }
    if (/^[+-]\d+$/.test(typed)) {
      const next = Math.max(0, (Number(value) || 0) + Number(typed));
      setV(String(next));
      onCommit(String(next));
      return;
    }
    if (!Number.isFinite(Number(typed))) { setV(prev); return; } // 看不懂的不要蓋掉原本的數量
    setV(typed);
    onCommit(typed);
  };
  return (
    <input className="num small" type="text" inputMode="numeric" value={v} placeholder="持有" title="輸入持有數，或輸入 +12 / -5 相對加減"
      onClick={onClick}
      onFocus={onFocus}
      onChange={(e) => setV(e.target.value)}
      onBlur={() => { commit(); onBlur?.(); }}
      onKeyDown={(e) => { if (e.key === 'Enter') { commit(); e.currentTarget.blur(); } }} />
  );
}

// 目前開著的養成頁：同步很久，途中離開再回來時，結果要套用到新的這一頁，不能只寫檔（會被它的舊資料蓋回去）
const live = { current: null };

let lastTab = 'short'; // 右側彙總上次看的是缺口、全部還是天數（切分頁會卸載這一頁）
const lastPick = new Map(); // 遊戲 → { key, only }：切去戰績對照再回來，要停在同一個目標

export default function Planner({ gameId, gameName, showToast, focusKey, onOpenDaily }) {
  const [plan, setPlan] = useState({ entries: [], inventory: {} });
  const [loadedFor, setLoadedFor] = useState(null); // 目前的 plan 是哪個遊戲的；換遊戲的那一輪 render 還拿著舊資料，不能拿來存
  const loaded = loadedFor === gameId;
  const [reload, setReload] = useState(0); // 讀取失敗時按「重試」
  const [entities, setEntities] = useState(null);
  const [entErr, setEntErr] = useState('');
  const [progress, setProgress] = useState(null);
  const [models, setModels] = useState({});
  const [selected, setSelected] = useState(null);
  const [result, setResult] = useState(null);
  const [picker, setPicker] = useState(null); // 'character' | 'weapon'
  const [summaryTab, setSummaryTabState] = useState(lastTab);
  const setSummaryTab = (t) => { lastTab = t; setSummaryTabState(t); };
  const [openMat, setOpenMat] = useState(null);
  const [onlyOne, setOnlyOne] = useState(false); // 右側彙總只看選取的目標
  const [matQ, setMatQ] = useState('');
  const [onlyToday, setOnlyToday] = useState(false);
  const [focusedMat, setFocusedMat] = useState(null); // 正在輸入背包數量的材料：失焦前即使缺口歸 0 也先留在畫面
  const gameRef = useRef(gameId);
  gameRef.current = gameId;
  const planRef = useRef(plan);
  planRef.current = plan;
  const pendingSave = useRef(null); // 還沒寫進檔案的修改
  const calcedFor = useRef(null); // 算過材料的遊戲：剛打開時馬上算，之後的修改才延遲合併
  const mounted = useRef(true);
  const flushSave = useCallback(() => {
    const p = pendingSave.current;
    pendingSave.current = null;
    if (!p) return;
    savePlan(api, p.g, p.plan).catch((e) => {
      // 還在同一款、也沒有更新的修改：放回去，下次修改或離開這一頁時再存
      if (mounted.current && !pendingSave.current && p.g === gameRef.current) pendingSave.current = p;
      showToast(`養成計畫沒有存到：${errText(e)}。修改還留著，下次修改或切換分頁時會再存一次，先不要關掉 ModHub`, 'error');
    });
  }, [showToast]);
  // 存檔有延遲合併：馬上切分頁或切遊戲時，離開前要先寫掉，否則最後一次修改會不見
  useEffect(() => () => flushSave(), [gameId, flushSave]);
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);

  // 換遊戲：讀存檔與清單
  useEffect(() => {
    let alive = true;
    setLoadedFor(null); setPlan({ entries: [], inventory: {} }); setEntities(null); setEntErr(''); setModels({}); setSelected(null); setResult(null); setProgress(null); setOnlyOne(false); setPicker(null); setOpenMat(null); setMatQ(''); setOnlyToday(false);
    readPlan(api, gameId).then((p) => { if (alive) { setPlan(p); 
      // 從圖鑑「去調整」過來：選剛加的那個；用過就清掉，下次進來照舊選第一個
      const want = focusKey?.current;
      if (focusKey) focusKey.current = null;
      const last = lastPick.get(gameId);
      const back = !want && p.entries.some((e) => e.key === last?.key); // 目標可能已經移除：照舊選第一個
      setSelected(back ? last.key : (p.entries.find((e) => e.key === want) || p.entries[0])?.key || null); setOnlyOne(Boolean(back && last.only)); setLoadedFor(gameId); } })
      // 存檔暫時讀不到：不能當成空的（馬上會自動存檔蓋掉），停在這裡讓使用者重試
      .catch((e) => alive && showToast(`養成目標讀取失敗：${errText(e)}。請切到別的分頁再回來`, 'error'));
    const off = api.onPlannerProgress((p) => p.gameId === gameRef.current && setProgress(p.done >= p.total ? null : p));
    return () => { alive = false; off(); };
  }, [gameId, focusKey, showToast]);

  useEffect(() => { if (loaded) lastPick.set(gameId, { key: selected, only: onlyOne }); }, [loaded, gameId, selected, onlyOne]);

  // 清單單獨讀：失敗時可以只重試清單
  useEffect(() => {
    let alive = true;
    setEntErr('');
    api.plannerEntities(gameId).then((e) => alive && setEntities(e)).catch((e) => alive && setEntErr(errText(e)));
    return () => { alive = false; };
  }, [gameId, reload]);

  // 讀取目標的模型
  useEffect(() => {
    if (!loaded) return;
    for (const e of plan.entries) {
      const k = `${e.kind}:${e.id}`;
      if (models[k]) continue;
      const put = (m) => { if (mounted.current && gameRef.current === gameId) setModels((s) => ({ ...s, [k]: m })); }; // 各款的 id 會重複，晚到的不能放進別款
      put('loading');
      api.plannerModel(gameId, e.kind, e.id).then(put).catch((err) => put({ error: errText(err) }));
    }
  }, [plan.entries, gameId, loaded, reload]); // eslint-disable-line react-hooks/exhaustive-deps

  const retry = () => {
    // 清掉失敗的模型，讓上面的 effect 再抓一次
    setModels((m) => Object.fromEntries(Object.entries(m).filter(([, v]) => !v?.error)));
    setReload((n) => n + 1);
  };

  // 存檔 + 重新計算（延遲合併，帶序號避免慢回來的舊計算蓋掉新結果）
  const calcSeq = useRef(0);
  useEffect(() => {
    if (!loaded) return;
    const g = gameId;
    pendingSave.current = { g, plan };
    const t = setTimeout(async () => {
      const seq = ++calcSeq.current;
      calcedFor.current = g;
      flushSave();
      try {
        const r = await api.plannerCalc(g, plan);
        if (!mounted.current || g !== gameRef.current || seq !== calcSeq.current) return;
        setResult(r);
        // 把整理過的設定（等級 / 突破一致、目標不低於目前）寫回，只在結果對應目前的計畫時
        if (planRef.current === plan) {
          const norm = new Map(r.perEntry.map((x) => [x.key, x.cfg]));
          const strip = (c) => JSON.stringify({ cur: c.cur, tgt: c.tgt });
          if (plan.entries.some((e) => norm.has(e.key) && strip(norm.get(e.key)) !== strip(e))) {
            setPlan((p) => (p === plan ? { ...p, entries: p.entries.map((e) => (norm.has(e.key) ? { ...e, cur: norm.get(e.key).cur, tgt: norm.get(e.key).tgt } : e)) } : p));
          }
        }
      } catch (e) {
        if (mounted.current && g === gameRef.current && seq === calcSeq.current && plan.entries.length) showToast(`計算失敗：${errText(e)}`, 'error');
      }
    }, calcedFor.current === g ? 250 : 0);
    return () => clearTimeout(t);
  }, [plan, loaded, gameId, showToast, reload, flushSave]);

  useEffect(() => {
    if (!loaded) return undefined;
    const me = { gameId, apply: setPlan };
    live.current = me;
    return () => { if (live.current === me) live.current = null; };
  }, [loaded, gameId]);

  const updateEntry = useCallback((key, fn) => {
    setPlan((p) => ({ ...p, entries: p.entries.map((e) => (e.key === key ? fn(e) : e)) }));
  }, []);

  const adding = useRef(new Set()); // 連點兩下不要加成兩份
  const addEntity = async (ent) => {
    const g = gameId;
    const k = `${ent.kind}:${ent.id}`;
    if (adding.current.has(k)) return;
    adding.current.add(k);
    try {
      let cfg = await api.plannerDefault(g, ent.kind, ent.id);
      if (ent.now) cfg = withProgress(cfg, ent.now); // 終末地：官方養成計算機的等級，武器也有
      else if (ent.kind === 'character') {
        // 戰績查過的話，直接從現在的等級開始
        const known = (await Promise.resolve(api.recordsGet?.(g)).catch(() => null))?.characters || [];
        cfg = withProgress(cfg, known.find((c) => String(matchCharacter(g, c, entities)?.id) === String(ent.id)));
      }
      if (g !== gameRef.current) return;
      setPlan((p) => ({ ...p, entries: [...p.entries, cfg] }));
      setSelected(cfg.key); // 選角視窗不關：常常一次要加好幾個
      return true;
    } catch (e) {
      showToast(`無法加入：${errText(e)}`, 'error');
    } finally {
      adding.current.delete(k);
    }
  };
  const nameOf = (e) => entityMap.get(`${e.kind}:${e.id}`)?.name || models[`${e.kind}:${e.id}`]?.name || e.id;
  // 復原按鈕按下時可能已經切到別的遊戲或分頁：只能寫回原本那一款
  const undo = async (g, change) => {
    try {
      if (live.current?.gameId === g) live.current.apply((p) => restoreEntry(p, change));
      // 讀不到存檔就會丟錯，不會把空的計畫存回去
      else await savePlan(api, g, restoreEntry(await readPlan(api, g), change));
    } catch (e) {
      showToast(`復原失敗：${errText(e)}`, 'error');
    }
  };
  const offerUndo = (msg, change) => {
    const g = gameId;
    showToast(msg, 'info', { label: '復原', plain: true, run: () => undo(g, change) });
  };
  /** 會一次改掉很多東西的按鈕：改完給復原；什麼都沒變就不提示 */
  const bigChange = (key, what, mutate, restore) => {
    const entries = planRef.current.entries;
    const index = entries.findIndex((e) => e.key === key);
    const entry = entries[index];
    if (!entry) return;
    const next = mutate(entry);
    if (sameSide(next.cur, entry.cur) && sameSide(next.tgt, entry.tgt)) return;
    updateEntry(key, mutate);
    offerUndo(`「${nameOf(entry)}」${what}`, { entry, index, restore });
  };
  const removeEntry = (key) => {
    const index = planRef.current.entries.findIndex((e) => e.key === key);
    const entry = planRef.current.entries[index];
    if (!entry) return;
    setPlan((p) => ({ ...p, entries: p.entries.filter((e) => e.key !== key) }));
    if (selected === key) setSelected(null);
    offerUndo(`已移除「${nameOf(entry)}」`, { entry, index });
  };
  const finishing = useRef(false); // 連點兩下不要扣兩次
  const finishEntry = async (key, currencyId) => {
    if (finishing.current) return;
    finishing.current = true;
    const g = gameId;
    try {
      const before = planRef.current;
      const clicked = before.entries.find((e) => e.key === key);
      if (!clicked) return;
      // 畫面上的結果可能還是改之前的，扣材料一定要用現在的設定重算；暫不計入的也要算得到經驗道具的花費
      const r = await api.plannerCalc(g, { ...before, entries: before.entries.map((e) => (e.key === key ? { ...e, off: false } : e)) });
      const pe = r.perEntry.find((x) => x.key === key);
      if (!pe) throw new Error(r.failed?.find((f) => f.key === key)?.error || '讀不到這個目標的資料');
      if (!mounted.current || g !== gameRef.current) { showToast('畫面已經切走，「養好了」沒有記錄', 'error'); return; }
      const now = planRef.current;
      const index = now.entries.findIndex((e) => e.key === key);
      const entry = now.entries[index];
      const unchanged = entry && [clicked, pe.cfg].some((c) => sameSide(c.cur, entry.cur) && sameSide(c.tgt, entry.tgt));
      if (!unchanged) { showToast('目標剛剛有改動，請再按一次「養好了」', 'error'); return; }
      const costs = targetCosts(r, key, currencyId);
      const done = completeEntry(now, key, pe.cfg.tgt, costs);
      setPlan((p) => completeEntry(p, key, pe.cfg.tgt, costs).plan);
      offerUndo([
        `「${nameOf(entry)}」記為養好了`,
        Object.keys(done.refund).length ? '，背包已扣掉它的材料' : '，背包沒有填它的材料，所以沒有扣',
        Object.keys(pe.exp || {}).length ? '。經驗道具沒有扣，請自己改' : '',
      ].join(''), { entry, index, refund: done.refund, restore: (e, old) => ({ ...e, cur: old.cur }) });
    } catch (e) {
      showToast(`沒有記錄「養好了」：${errText(e)}`, 'error');
    } finally {
      finishing.current = false;
    }
  };
  // 清單順序就是背包分配的優先順序
  const moveEntry = (key, to) => setPlan((p) => {
    const from = p.entries.findIndex((e) => e.key === key);
    if (from < 0 || to < 0 || to >= p.entries.length || to === from) return p;
    const entries = [...p.entries];
    const [e] = entries.splice(from, 1);
    entries.splice(to, 0, e);
    return { ...p, entries };
  });
  const dragKey = useRef(null);
  // 清空欄位 = 沒填，不要變成 0 卡在欄位裡
  const setInventory = (id, n) => setPlan((p) => {
    const inventory = { ...p.inventory };
    if (n === '') delete inventory[id];
    else inventory[id] = Math.max(0, Number(n) || 0);
    return { ...p, inventory };
  });

  // 「✓ 補滿」要補到多少：缺口是上次計算時的，要加在當時的持有數上；剛改過數量、連按都不會多補
  const fullOf = (m) => Math.max(Number(plan.inventory[m.id]) || 0, (result?.materials?.find((x) => x.id === m.id)?.have || 0) + m.short);
  const fillShort = (m) => {
    const g = gameId;
    const prev = plan.inventory[m.id];
    const next = fullOf(m);
    if (next === Number(prev)) return;
    setInventory(m.id, String(next));
    showToast(`已補滿「${m.name}」（${fmt(next)}）`, 'info', {
      label: '復原',
      plain: true,
      run: () => undoInventory(g, (inv) => {
        const back = { ...inv };
        if (prev == null) delete back[m.id];
        else back[m.id] = prev;
        return back;
      }),
    });
  };
  // 背包的復原：按下時可能已經換遊戲，只能改原本那一款
  const undoInventory = async (g, change, extra, entries = null) => {
    const was = new Map((entries || []).map((e) => [e.key, e.cur])); // 連進度一起復原；目標不動
    const apply = (p) => ({ ...p, ...extra, entries: p.entries.map((e) => (was.has(e.key) ? { ...e, cur: was.get(e.key) } : e)), inventory: change(p.inventory || {}) });
    try {
      if (live.current?.gameId === g) live.current.apply(apply);
      else await savePlan(api, g, apply(await readPlan(api, g)));
    } catch (e) { showToast(`復原失敗：${errText(e)}`, 'error'); }
  };

  // 從 HoYoLAB 同步目前進度與背包（星鐵 / 絕區零 / 原神）
  const canHoyo = gameId === 'SRMI' || gameId === 'ZZMI' || gameId === 'GIMI' || gameId === 'EFMI';
  // 原神的登入也放在這裡（國際服 HoYoLAB、國服米游社）
  const ownLogin = gameId === 'GIMI';
  const [hoyoAccs, setHoyoAccs] = useState([]); // [{ provider, label, loggedIn, roles }]
  const hoyoAcc = hoyoAccs.find((a) => a.loggedIn) || null;
  const setAcc = (r) => setHoyoAccs((l) => l.map((a) => (a.provider === r.provider ? { ...a, ...r } : a)));
  const [loggingIn, setLoggingIn] = useState('');
  useEffect(() => {
    setHoyoAccs([]);
    if (!ownLogin) return;
    let alive = true;
    api.gachaLoginStatus(gameId).then((r) => alive && setHoyoAccs(r)).catch(() => {});
    return () => { alive = false; };
  }, [gameId, ownLogin]);
  const hoyoLogin = async (provider) => {
    setLoggingIn(provider);
    try {
      const r = await api.gachaLogin(gameId, provider);
      setAcc(r);
      if (r.loggedIn) showToast(`已登入 ${r.label}${r.roles?.[0] ? `：${r.roles[0].name}（${r.roles[0].uid}）` : ''}`);
    } catch (e) {
      showToast(`登入失敗：${errText(e)}`, 'error');
    } finally {
      setLoggingIn('');
    }
  };
  const hoyoLogout = async () => {
    try {
      await api.gachaLogout(gameId, hoyoAcc.provider);
      setAcc({ provider: hoyoAcc.provider, loggedIn: false, roles: [] });
    } catch (e) {
      showToast(`登出失敗：${errText(e)}`, 'error');
    }
  };
  const [syncingGame, setSyncingGame] = useState(null);
  const syncing = syncingGame === gameId;
  const hoyoSync = async () => {
    if (!plan.entries.length) { showToast('先加入要養成的角色或武器，再同步', 'error'); return; }
    const g = gameId;
    setSyncingGame(g);
    try {
      const r = await api.plannerHoyoSync(g, plan);
      const apply = (p) => applySync(p, r);
      let old = planRef.current; // 同步前的計畫：換了帳號時，背包可以復原
      // 同步很久，期間可能已經切到別的遊戲或分頁（或正切回還在讀檔）：只能寫回已載入完成的那個遊戲
      if (live.current?.gameId === g) live.current.apply(apply);
      else {
        const stored = await readPlan(api, g);
        if (live.current?.gameId === g) { old = planRef.current; live.current.apply(apply); }
        else { old = stored; await savePlan(api, g, apply(stored)); }
      }
      const switched = otherAccount(old, r);
      const unsure = unsureAccount(old, r);
      const synced = r.results.filter((x) => x.status === 'ok').length;
      const notOwned = r.results.filter((x) => x.status === 'not-owned').length;
      const unknown = r.results.filter((x) => x.status === 'unknown').length;
      const inv = Object.keys(r.inventory).length;
      showToast([
        `已同步 ${synced} 個目標的目前進度`,
        switched ? '這次是另一個帳號，進度與背包已換成它的' : '',
        unsure ? '背包裡其他材料沿用原本的數量；如果是別的帳號的，請按「只用這次的」' : '',
        inv ? `背包 ${inv} 種材料` : g === 'EFMI' ? r.inventoryError : r.inventoryError ? `背包抓取失敗：${r.inventoryError}` : '（未抓到背包材料，可能目標未實裝或已滿級）',
        inv && r.inventoryError ? `部分背包抓取失敗：${r.inventoryError}` : '',
        notOwned ? `${notOwned} 個尚未擁有` : '',
        unknown ? `${unknown} 個查不到（未裝備的武器）` : '',
        r.note || '',
      ].filter(Boolean).join('，'), 'info', switched ? { label: '復原', plain: true, run: () => undoInventory(g, () => ({ ...old.inventory }), { syncUid: old.syncUid }, old.entries) }
        : unsure ? { label: '只用這次的', plain: true, run: () => undoInventory(g, () => ({ ...r.inventory })) } : undefined);
    } catch (e) {
      showToast(`同步失敗：${errText(e)}`, 'error');
    } finally {
      setSyncingGame((cur) => (cur === g ? null : cur));
    }
  };

  const entityMap = useMemo(() => new Map((entities || []).map((e) => [`${e.kind}:${e.id}`, e])), [entities]);
  const sel = plan.entries.find((e) => e.key === selected) || null;
  const selModel = sel ? models[`${sel.kind}:${sel.id}`] : null;
  const perEntry = result?.perEntry.find((p) => p.key === selected);
  const resultByKey = useMemo(() => new Map((result?.perEntry || []).map((p) => [p.key, p])), [result]);
  const allOff = plan.entries.length > 0 && plan.entries.every((e) => e.off);
  const oneView = useMemo(() => singleView(result, selected, selModel?.currencyId), [result, selected, selModel]);
  const canOne = Boolean(sel && !sel.off && oneView);
  const showOne = onlyOne && canOne && plan.entries.length > 1;
  const view = showOne ? oneView : result;
  const shownMaterials = useMemo(() => (view ? view.materials.filter((m) => !result.expItemIds.includes(m.id)) : []), [view, result]);

  const active = plan.entries.filter((e) => !e.off);
  const payloadFor = (scope) => {
    const model = plan.entries.find((e) => e.key === scope);
    const part = scope === 'all' ? result : singleView(result, scope, models[`${model?.kind}:${model?.id}`]?.currencyId);
    return farmPayload({ gameId, scope, view: part, result, farm: plan.farm, nameOf });
  };
  // 單獨帶一個目標：清單只有一個時跟全部一樣，不用選
  const farmTargets = plan.entries.length > 1
    ? active.filter((e) => resultByKey.get(e.key)?.off === false).map((e) => ({ key: e.key, name: nameOf(e) }))
    : [];

  const copySummary = async () => {
    const lines = [];
    const title = showOne && sel ? `${gameName}養成清單（${nameOf(sel)}）` : `${gameName}養成清單`;
    lines.push(`${title} — ${summaryTab === 'short' ? '缺口' : '總需求'}`);
    for (const x of view.exp) {
      const val = summaryTab === 'short' ? x.shortExp : x.need;
      if (val > 0) lines.push(`・${x.label}：${fmt(val)} EXP`);
    }
    for (const m of shownMaterials) {
      const val = summaryTab === 'short' ? m.short : m.need;
      if (val > 0) lines.push(`・${m.name} ×${fmt(val)}`);
    }
    if (lines.length <= 1) { showToast('目前沒有需要複製的材料'); return; }
    try {
      await navigator.clipboard.writeText(lines.join('\n'));
      showToast('已複製材料清單');
    } catch (e) { showToast(`複製失敗：${errText(e)}`, 'error'); }
  };

  return (
    <div className="planner">
      {/* 左：養成目標 */}
      <aside className="pl-targets">
        <div className="pl-head">
          <b>養成目標</b>
          <div className="row">
            <button className="btn small" disabled={!entities} onClick={() => setPicker('character')}>＋ 角色</button>
            <button className="btn small" disabled={!entities} onClick={() => setPicker('weapon')}>＋ {WEAPON_LABEL[gameId]}</button>
          </div>
        </div>
        {canHoyo && (
          <div className="pl-sync">
            <button className="btn small" disabled={syncing || !plan.entries.length} onClick={hoyoSync}
              title={gameId === 'EFMI' ? '從 SKPORT（國服：森空島）的官方養成計算機讀取幹員與武器的進度，以及倉庫裡的材料數量（和戰績共用鷹角通行證登入）'
                : gameId === 'SRMI' ? '從 HoYoLAB（國服：米游社）讀取目前等級、技能、行跡，以及背包裡相關材料的數量'
                : gameId === 'GIMI' ? '從 HoYoLAB（國服：米游社）養成計算器讀取目前等級、天賦與武器等級，以及背包裡相關材料的數量（需先在養成計算器開啟同步）'
                  : '從 HoYoLAB（國服：米游社）戰績讀取目前等級、技能與音擎等級，並從養成計算器讀取背包裡相關材料的數量'}>
              {syncing ? '同步中…' : gameId === 'EFMI' ? '↻ 從 SKPORT 同步' : '↻ 從官方帳號同步'}
            </button>
            <small>{gameId === 'EFMI' ? '進度＋倉庫' : '進度＋背包'}</small>
          </div>
        )}
        {ownLogin && (
          <div className="pl-sync">
            <small title="和抽卡紀錄、戰績共用同一個登入">
              {hoyoAcc ? `${hoyoAcc.label}：${hoyoAcc.roles?.[0] ? `${hoyoAcc.roles[0].name}（${hoyoAcc.roles[0].uid}）` : '沒有綁定原神角色'}` : '官方帳號未登入：'}
            </small>
            {hoyoAcc
              ? <button className="link" onClick={hoyoLogout}>登出</button>
              : hoyoAccs.map((a) => <button key={a.provider} className="link" disabled={Boolean(loggingIn)} onClick={() => hoyoLogin(a.provider)}>{loggingIn === a.provider ? '登入中…' : a.label}</button>)}
          </div>
        )}
        {entErr && <div className="error-text pad">讀不到角色清單：{entErr} <button className="link" onClick={retry}>重試</button></div>}
        {!entities && !entErr && <div className="card-meta pad">{progress ? `下載遊戲資料 ${progress.done}/${progress.total}（${progress.table || ''}）…` : `讀取${gameName}資料中…`}</div>}
        {loaded && !plan.entries.length && <div className="card-meta pad">還沒有目標。按上面的按鈕加入角色或{WEAPON_LABEL[gameId]}，預設會算到全滿。</div>}
        {plan.entries.length > 1 && (
          <>
            <div className="row pl-bulk">
              {(() => {
                const allOn = plan.entries.every((e) => !e.off);
                const doneKeys = plan.entries.filter((e) => !e.off && sameSide(e.cur, e.tgt)).map((e) => e.key);
                return (
                  <>
                    <button type="button" className="link" onClick={() => setPlan((p) => ({ ...p, entries: p.entries.map((e) => ({ ...e, off: allOn })) }))}>{allOn ? '全不選' : '全選'}</button>
                    {doneKeys.length > 0 && (
                      <button type="button" className="link" onClick={() => {
                        const g = gameId;
                        const rm = new Set(doneKeys);
                        const removed = plan.entries.map((e, idx) => (rm.has(e.key) ? { entry: e, idx } : null)).filter(Boolean);
                        setPlan((p) => ({ ...p, entries: p.entries.filter((e) => !rm.has(e.key)) }));
                        const restoreAll = (p) => {
                          const next = [...(p.entries || [])];
                          for (const { entry, idx } of removed) {
                            if (!next.some((x) => x.key === entry.key)) next.splice(Math.min(idx, next.length), 0, entry);
                          }
                          return { ...p, entries: next };
                        };
                        showToast(`已清理 ${doneKeys.length} 個已達目標的項目`, 'info', {
                          label: '復原',
                          plain: true,
                          run: async () => {
                            try {
                              if (live.current?.gameId === g) live.current.apply(restoreAll);
                              else await savePlan(api, g, restoreAll(await readPlan(api, g)));
                            } catch (e) { showToast(`復原失敗：${errText(e)}`, 'error'); }
                          },
                        });
                      }}>清理已達標（{doneKeys.length}）</button>
                    )}
                  </>
                );
              })()}
            </div>
            <div className="card-meta pl-rule">背包依清單由上往下分配：排前面的先拿，不夠的算在後面。用 ▲▼ 或拖曳調整順序；取消勾選的目標不算進彙總，也不佔材料。</div>
          </>
        )}
        <div className="pl-list">
          {plan.entries.map((e, i) => {
            const pe = resultByKey.get(e.key);
            const shortCount = pe ? Object.keys(pe.short || {}).length : 0;
            const shortExp = pe && Object.keys(pe.shortExp || {}).length > 0;
            const ent = entityMap.get(`${e.kind}:${e.id}`);
            const m = models[`${e.kind}:${e.id}`];
            return (
              <div key={e.key} className={`pl-entry ${selected === e.key ? 'active' : ''} ${e.off ? 'off' : ''}`} onClick={() => setSelected(e.key)} {...pressable(() => setSelected(e.key))} aria-pressed={selected === e.key}
                draggable onDragStart={(ev) => { dragKey.current = e.key; ev.dataTransfer?.setData('text/plain', e.key); }}
                onDragOver={(ev) => dragKey.current && ev.preventDefault()}
                onDrop={(ev) => { ev.preventDefault(); if (dragKey.current) moveEntry(dragKey.current, i); dragKey.current = null; }}
                onDragEnd={() => { dragKey.current = null; }}>
                <input type="checkbox" checked={!e.off} title={e.off ? '目前暫不計入，打勾算進彙總' : '取消勾選＝暫不計入'} aria-label={`計入 ${ent?.name || m?.name || e.id}`}
                  onClick={(ev) => ev.stopPropagation()} onChange={() => updateEntry(e.key, (x) => ({ ...x, off: !x.off }))} />
                <Icon src={ent?.icon || m?.icon} name={ent?.name || m?.name} />
                <div className="pl-entry-text">
                  <b title={ent?.name || m?.name || e.id}>{ent?.name || m?.name || e.id}</b>
                  <small>{KIND[e.kind] === '武器' ? WEAPON_LABEL[gameId] : '角色'} · Lv.{e.cur.level}→{e.tgt.level}</small>
                  {e.off ? <small>暫不計入</small> : pe?.short && (
                    shortCount || shortExp
                      ? <small className="bad">缺 {[shortCount ? `${shortCount} 種材料` : '', shortExp ? '經驗' : ''].filter(Boolean).join('、')}</small>
                      : <small className="pl-ok">材料夠了 ✓</small>
                  )}
                </div>
                {plan.entries.length > 1 && (
                  <span className="pl-order">
                    <button title="往上（優先分配材料）" disabled={i === 0} onClick={(ev) => { ev.stopPropagation(); moveEntry(e.key, i - 1); }}>▲</button>
                    <button title="往下" disabled={i === plan.entries.length - 1} onClick={(ev) => { ev.stopPropagation(); moveEntry(e.key, i + 1); }}>▼</button>
                  </span>
                )}
                <button className="x" title="移除" onClick={(ev) => { ev.stopPropagation(); removeEntry(e.key); }}>×</button>
              </div>
            );
          })}
        </div>
      </aside>

      {/* 中：編輯 */}
      <section className="pl-editor">
        {!sel && <div className="empty">選一個養成目標來設定目前與目標進度</div>}
        {sel && selModel === 'loading' && <div className="empty">讀取養成資料…</div>}
        {sel && selModel?.error && <div className="empty">讀取失敗：{selModel.error} <button className="btn small" onClick={retry}>重試</button></div>}
        {sel && selModel && selModel !== 'loading' && !selModel.error && (
          <Editor key={sel.key} gameId={gameId} model={selModel} cfg={sel} onChange={(fn) => updateEntry(sel.key, fn)} perEntry={perEntry} needs={perEntry ? entryMaterials(result, selected, selModel.currencyId) : []}
            onBigChange={(what, mutate, restore) => bigChange(sel.key, what, mutate, restore)} onFinish={() => finishEntry(sel.key, selModel.currencyId)} />
        )}
      </section>

      {/* 右：資源彙總 */}
      <aside className="pl-summary">
        <div className="pl-head">
          <b>資源彙總</b>
          <div className="row">
            {result && summaryTab !== 'farm' && (shownMaterials.length > 0 || view.exp.length > 0) && (
              <button className="btn small ghost" title="複製材料清單到剪貼簿" onClick={copySummary}>📋 複製</button>
            )}
            <div className="seg small">
              <button className={summaryTab === 'short' ? 'active' : ''} onClick={() => setSummaryTab('short')}>缺口</button>
              <button className={summaryTab === 'all' ? 'active' : ''} onClick={() => setSummaryTab('all')}>全部</button>
              <button className={summaryTab === 'farm' ? 'active' : ''} onClick={() => setSummaryTab('farm')} title="缺的材料要刷多少體力、幾天">天數</button>
            </div>
          </div>
        </div>
        {plan.entries.length > 1 && result && (
          <div className="pl-scope">
            <div className="seg small">
              <button className={showOne ? '' : 'active'} onClick={() => setOnlyOne(false)}>全部目標</button>
              <button className={showOne ? 'active' : ''} disabled={!canOne} onClick={() => setOnlyOne(true)}
                title={canOne ? '只列左邊選取的這個目標' : sel?.off ? '這個目標暫不計入，打勾後才能單獨看' : '先在左邊選一個有算出結果的目標'}>
                {sel ? `只看 ${nameOf(sel)}` : '只看選取的目標'}
              </button>
            </div>
            {showOne && <small className="card-meta">缺口已扣掉排前面的目標用掉的。</small>}
          </div>
        )}
        {!result && <div className="card-meta pad">{plan.entries.length ? '計算中…' : '加入目標後會在這裡顯示所需材料'}</div>}
        {result?.failed?.length > 0 && (
          <div className="warn-box" role="alert">
            {result.failed.map((f) => entityMap.get(`${f.kind}:${f.id}`)?.name || f.id).join('、')} 的資料讀不到（{result.failed[0].error}），下面的數字沒有算進去。
            <button className="link" onClick={retry}>重試</button>
          </div>
        )}
        {FARM_GAMES.has(gameId) && loaded && result && active.length > 0 && (
          <FarmLink key={gameId} gameId={gameId} scope={showOne ? selected : 'all'} targets={farmTargets} selected={selected} payloadFor={payloadFor}
            noInventory={!Object.keys(plan.inventory).length} showToast={showToast} onOpenDaily={onOpenDaily} />
        )}
        {result && summaryTab === 'farm' && (
          <div className="pl-sum-body">
            <FarmDays gameId={gameId} materials={shownMaterials} exp={view.exp} farm={plan.farm || {}}
              onChange={(farm) => setPlan((p) => ({ ...p, farm }))} />
          </div>
        )}
        {result && summaryTab !== 'farm' && (
          <div className="pl-sum-body">
            {allOff && <div className="card-meta pad">所有目標都暫不計入。在左邊打勾就會算進來。</div>}
            {showOne && !view.materials.length && !view.exp.length && <div className="card-meta pad">這個目標不需要材料了。</div>}
            {view.exp.map((x) => (
              <div key={x.pool} className="exp-box">
                <div className="exp-title"><b>{x.label}</b><span>{fmt(x.need)} EXP</span></div>
                <div className="exp-items">
                  {x.items.map((it) => (
                    <label key={it.id} className="exp-item" title={`${it.name}：每個 ${fmt(it.exp)} EXP`}>
                      <Icon src={it.icon} name={it.name} size={28} />
                      <span className="exp-name">{it.name}</span>
                      <InventoryBox value={plan.inventory[it.id]} onCommit={(val) => setInventory(it.id, val)} />
                    </label>
                  ))}
                </div>
                <div className={`exp-short ${x.shortExp > 0 ? 'bad' : 'ok'}`}>
                  {x.shortExp > 0
                    ? <>還差 {fmt(x.shortExp)} EXP ≈ {x.buy.map((b) => `${b.name}×${fmt(b.count)}`).join(' + ')}</>
                    : '經驗道具足夠 ✓'}
                </div>
              </div>
            ))}
            {view.materials.length > 0 && (
              <div className="pl-mat-filter">
                <input className="search" placeholder="搜尋材料…" aria-label="搜尋材料" value={matQ} onChange={(e) => setMatQ(e.target.value)} />
                {gameId === 'GIMI' && (
                  <label className="check"><input type="checkbox" checked={onlyToday} onChange={(e) => setOnlyToday(e.target.checked)} />只看今日開放</label>
                )}
                {Object.keys(plan.inventory).length > 0 && (
                  <button type="button" className="btn small ghost" title="清空所有手動或同步的背包持有數量" onClick={() => {
                    const g = gameId;
                    const prevInv = { ...planRef.current.inventory };
                    setPlan((p) => ({ ...p, inventory: {} }));
                    showToast('已清空背包持有數量', 'info', { label: '復原', plain: true, run: () => undoInventory(g, () => prevInv) });
                  }}>清空背包</button>
                )}
              </div>
            )}
            <div className="mat-list">
              {(() => {
                const mq = matQ.trim().toLowerCase();
                const wd = onlyToday ? gameWeekday() : -1;
                const visibleMats = shownMaterials.filter((m) => {
                  if (summaryTab !== 'all' && m.short <= 0 && focusedMat !== m.id) return false;
                  if (mq && !nameHit(mq, m.name)) return false;
                  if (onlyToday && gameId === 'GIMI') {
                    const info = bookDays(m.name, m.week);
                    if (!info || !info.days.includes(wd)) return false;
                  }
                  return true;
                });
                return (
                  <>
                    {visibleMats.map((m) => (
                      <div key={m.id} className={`mat ${m.short > 0 ? 'short' : 'done'}`}>
                        <div className="mat-row" onClick={() => setOpenMat(openMat === m.id ? null : m.id)} {...pressable(() => setOpenMat(openMat === m.id ? null : m.id))} aria-expanded={openMat === m.id} title="點擊查看用途">
                          <Icon src={m.icon} name={m.name} size={34} className={`r${m.rarity || 0}`} />
                          <div className="mat-text">
                            <b>{m.name}{gameId === 'GIMI' && <BookDay name={m.name} week={m.week} />}</b>
                            <small>需要 {fmt(m.need)}{m.short > 0 ? <> · <span className="bad">缺 {fmt(m.short)}</span></> : ' · 足夠 ✓'}</small>
                          </div>
                          {m.short > 0 && (
                            <button
                              type="button"
                              className="btn small ghost"
                              title={`將持有數量補到 ${fmt(fullOf(m))}`}
                              onClick={(e) => {
                                e.stopPropagation();
                                fillShort(m);
                              }}
                            >
                              ✓ 補滿
                            </button>
                          )}
                          <InventoryBox value={plan.inventory[m.id]}
                            onClick={(e) => e.stopPropagation()}
                            onFocus={() => setFocusedMat(m.id)}
                            onBlur={() => setFocusedMat((cur) => (cur === m.id ? null : cur))}
                            onCommit={(val) => setInventory(m.id, val)} />
                        </div>
                        {openMat === m.id && (
                          <div className="mat-used">
                            {m.usedBy.map((u, i) => {
                              const short = resultByKey.get(u.key)?.short?.[m.id];
                              return (
                                <div key={i} className="used-row" {...(u.key && !u.key.startsWith('exp:') ? { onClick: () => setSelected(u.key), ...pressable(() => setSelected(u.key)) } : {})}>
                                  <span>{u.name}</span><span>{fmt(u.count)}{short ? <span className="bad">（缺 {fmt(short)}）</span> : null}</span>
                                </div>
                              );
                            })}
                          </div>
                        )}
                      </div>
                    ))}
                    {summaryTab === 'short' && !mq && !onlyToday && shownMaterials.every((m) => m.short === 0) && view.materials.length > 0 && (
                      <div className="card-meta pad">材料都夠了 🎉（切到「全部」可看總需求）</div>
                    )}
                    {(mq || onlyToday) && !visibleMats.length && view.materials.length > 0 && (
                      <div className="card-meta pad">沒有符合篩選條件的材料</div>
                    )}
                  </>
                );
              })()}
            </div>
            {result.notes.length > 0 && <div className="pl-notes">{result.notes.map((n) => <div key={n}>※ {n}</div>)}</div>}
          </div>
        )}
      </aside>

      {picker && (
        <EntityPicker
          kind={picker}
          gameId={gameId}
          entities={(entities || []).filter((e) => e.kind === picker)}
          taken={plan.entries.reduce((m, e) => m.set(`${e.kind}:${e.id}`, (m.get(`${e.kind}:${e.id}`) || 0) + 1), new Map())}
          onPick={addEntity}
          onClose={() => setPicker(null)}
        />
      )}
    </div>
  );
}

function Editor({ gameId, model, cfg, onChange, perEntry, needs, onBigChange, onFinish }) {
  const maxStage = model.stages.reduce((m, s) => Math.max(m, s.stage), 0);
  const capOf = (stage) => model.stages.find((s) => s.stage === stage + 1)?.level ?? model.maxLevel;
  // 改等級時突破階段跟著調到合理範圍；不調的話，原本的高階突破會把等級拉回去，等級就降不下來
  const setLevel = (side, level) => onChange((e) => ({ ...e, [side]: { ...e[side], level, stage: stageForLevel(model.stages, level, c[side].stage) } }));
  // 改突破階段時等級跟著調到這一階的範圍：不調的話，往下選會被原本的等級拉回去，看起來像沒反應
  const setStage = (side, stage) => onChange((e) => ({ ...e, [side]: { ...e[side], stage, level: levelForStage(model, stage, c[side].level) } }));
  const setSkill = (side, id, lvl) => onChange((e) => ({ ...e, [side]: { ...e[side], skills: { ...e[side].skills, [id]: lvl } } }));
  const toggleNode = (side, id) => onChange((e) => {
    const has = e[side].nodes.includes(id);
    return { ...e, [side]: { ...e[side], nodes: has ? e[side].nodes.filter((x) => x !== id) : [...e[side].nodes, id] } };
  });
  const restoreTgt = (e, old) => ({ ...e, tgt: old.tgt });
  const maxAll = () => onBigChange('的目標已設成全滿', (e) => ({ ...e, tgt: { level: model.maxLevel, stage: maxStage, skills: Object.fromEntries(model.skills.map((s) => [s.id, s.maxLevel])), nodes: model.nodes.map((n) => n.id) } }), restoreTgt);
  const maxLevelOnly = () => onBigChange('的目標已設成只升滿等級', (e) => ({ ...e, tgt: { ...JSON.parse(JSON.stringify(e.cur)), level: model.maxLevel, stage: maxStage } }), restoreTgt);
  const setSkillsPreset = (lv) => onBigChange(`的技能目標已設成全 ${lv}（已高於 ${lv} 者維持）`, (e) => ({
    ...e,
    tgt: {
      ...e.tgt,
      skills: Object.fromEntries(model.skills.map((s) => [s.id, Math.max(e.cur.skills[s.id] ?? s.minLevel, Math.min(lv, s.maxLevel))])),
    },
  }), restoreTgt);
  const tgtEqCur = () => onBigChange('的目標已改回目前進度', (e) => ({ ...e, tgt: JSON.parse(JSON.stringify(e.cur)) }), restoreTgt);
  const clearTargetNodes = (group, nodes) => {
    const ids = new Set(nodes.map((n) => n.id));
    onBigChange(`的「${group}」目標已全清`, (e) => ({
      ...e,
      tgt: { ...e.tgt, nodes: e.tgt.nodes.filter((x) => !ids.has(x) || e.cur.nodes.includes(x)) },
    }), restoreTgt);
  };
  const clearHave = (group, nodes) => {
    const ids = new Set(nodes.map((n) => n.id));
    const had = cfg.cur.nodes.filter((x) => ids.has(x));
    onBigChange(`的「${group}」已有項目已清掉`, (e) => ({ ...e, cur: { ...e.cur, nodes: e.cur.nodes.filter((x) => !ids.has(x)) } }),
      // 只把清掉的加回去：之後又勾的其他節點要保留
      (e) => ({ ...e, cur: { ...e.cur, nodes: [...new Set([...e.cur.nodes, ...had])] } }));
  };
  const groups = useMemo(() => {
    const g = new Map();
    for (const n of model.nodes) { if (!g.has(n.group)) g.set(n.group, []); g.get(n.group).push(n); }
    return [...g.entries()];
  }, [model]);
  // 畫面上顯示的是後端整理過的設定（perEntry.cfg），避免輸入不合法的組合
  const c = perEntry?.cfg || cfg;
  const reached = sameSide(c.cur, c.tgt);

  return (
    <div className="editor">
      <div className="ed-head">
        <Icon src={model.icon} name={model.name} size={56} />
        <div>
          <h3>{model.name}</h3>
          <div className="card-meta">{model.kind === 'character' ? '角色' : WEAPON_LABEL[gameId]}{model.rarity ? ` · ${model.rarity}★` : ''} · 最高 Lv.{model.maxLevel}</div>
        </div>
        <div className="spacer" />
        <button className="btn small" disabled={reached} onClick={onFinish}
          title={reached ? '目前進度已經等於目標' : '練完了按這裡：目前進度改成目標，並從背包扣掉這個目標的材料（可復原）'}>養好了</button>
        <button className="btn small" onClick={tgtEqCur} title="只把目標改成和目前一樣，不扣材料；練完了請按「養好了」">目標改回目前</button>
        {model.skills.length > 0 && <button className="btn small" onClick={maxLevelOnly} title="只拉滿等級與突破，技能與行跡維持目前進度">只升滿等級</button>}
        {model.skills.some((s) => s.maxLevel >= 9) && <button className="btn small" onClick={() => setSkillsPreset(8)} title="把各技能目標一次設為 8 級（不超過上限、不低於目前）">技能全 8</button>}
        {model.skills.some((s) => s.maxLevel >= 10) && <button className="btn small" onClick={() => setSkillsPreset(9)} title="把各技能目標一次設為 9 級（不超過上限、不低於目前）">技能全 9</button>}
        <button className="btn small primary" onClick={maxAll}>目標全滿</button>
      </div>

      <table className="ed-table">
        <thead><tr><th></th><th>目前</th><th></th><th>目標</th></tr></thead>
        <tbody>
          <tr>
            <td>等級</td>
            <td><NumberBox value={c.cur.level} min={1} max={model.maxLevel} onChange={(n) => setLevel('cur', n)} /></td>
            <td>→</td>
            <td><NumberBox value={c.tgt.level} min={1} max={model.maxLevel} onChange={(n) => setLevel('tgt', n)} /></td>
          </tr>
          {maxStage > 0 && (
            <tr>
              <td>{STAGE_LABEL[gameId]}</td>
              <td>
                <select className="sel" title={`${c.cur.stage} 階（上限 ${capOf(c.cur.stage)}）`} value={c.cur.stage} onChange={(e) => setStage('cur', Number(e.target.value))}>
                  {Array.from({ length: maxStage + 1 }, (_, s) => <option key={s} value={s}>{`${s} 階 ≤${capOf(s)}`}</option>)}
                </select>
              </td>
              <td>→</td>
              <td>
                <select className="sel" title={`${c.tgt.stage} 階（上限 ${capOf(c.tgt.stage)}）`} value={c.tgt.stage} onChange={(e) => setStage('tgt', Number(e.target.value))}>
                  {Array.from({ length: maxStage + 1 }, (_, s) => <option key={s} value={s}>{`${s} 階 ≤${capOf(s)}`}</option>)}
                </select>
              </td>
            </tr>
          )}
          {model.skills.map((s) => (
            <tr key={s.id}>
              <td title={s.typeName || ''}>{s.name}{s.typeName && s.typeName !== s.name ? <small className="muted"> · {s.typeName}</small> : null}</td>
              <td><NumberBox value={c.cur.skills[s.id] ?? s.minLevel} min={s.minLevel} max={s.maxLevel} onChange={(n) => setSkill('cur', s.id, n)} /></td>
              <td>→</td>
              <td><NumberBox value={c.tgt.skills[s.id] ?? s.maxLevel} min={s.minLevel} max={s.maxLevel} onChange={(n) => setSkill('tgt', s.id, n)} /></td>
            </tr>
          ))}
        </tbody>
      </table>

      {groups.map(([group, nodes]) => (
        <div key={group} className="ed-nodes">
          <div className="ed-group">
            <b>{group}</b>
            <button className="link" onClick={() => onChange((e) => ({ ...e, tgt: { ...e.tgt, nodes: [...new Set([...e.tgt.nodes, ...nodes.map((n) => n.id)])] } }))}>目標全選</button>
            <button className="link" onClick={() => clearTargetNodes(group, nodes)}>目標全清</button>
            <button className="link" onClick={() => onChange((e) => ({ ...e, cur: { ...e.cur, nodes: [...new Set([...e.cur.nodes, ...nodes.map((n) => n.id)])] }, tgt: { ...e.tgt, nodes: [...new Set([...e.tgt.nodes, ...nodes.map((n) => n.id)])] } }))}>已有全選</button>
            <button className="link" onClick={() => clearHave(group, nodes)}>已有全清</button>
          </div>
          <div className="node-grid">
            {nodes.map((n) => {
              // 用剛按的值，不等後端算完；不然勾了要等一下才變，看起來像沒按到
              const have = cfg.cur.nodes.includes(n.id);
              const want = cfg.tgt.nodes.includes(n.id);
              return (
                <div key={n.id} className={`node ${have ? 'have' : want ? 'want' : ''}`}>
                  <span className="node-name" title={n.stage ? `需要第 ${n.stage} 階` : ''}>{n.name}</span>
                  <label title="已經解鎖"><input type="checkbox" checked={have} onChange={() => toggleNode('cur', n.id)} />已有</label>
                  <label title="要算進目標"><input type="checkbox" checked={want || have} disabled={have} onChange={() => toggleNode('tgt', n.id)} />目標</label>
                </div>
              );
            })}
          </div>
        </div>
      ))}

      {perEntry && (
        <div className="ed-cost">
          <b>這個目標需要</b>
          {perEntry.off && <span className="card-meta">（暫不計入彙總）</span>}
          <div className="ed-cost-list">
            {Object.entries(perEntry.exp).map(([pool, n]) => (
              <span key={pool} className="chip-s">{fmt(n)} EXP{perEntry.shortExp?.[pool] ? <span className="bad">（缺 {fmt(perEntry.shortExp[pool])}）</span> : null}</span>
            ))}
            {needs.map((m) => (
              <span key={m.id} className="cost-chip" title={m.name}><Icon src={m.icon} name={m.name} size={22} />{m.name} ×{fmt(m.count)}{perEntry.short?.[m.id] ? <span className="bad">（缺 {fmt(perEntry.short[m.id])}）</span> : null}</span>
            ))}
            {!needs.length && !Object.keys(perEntry.exp).length && <span className="card-meta">已達成目標</span>}
          </div>
        </div>
      )}
    </div>
  );
}

function EntityPicker({ kind, gameId, entities, taken, onPick, onClose }) {
  const [owned, setOwned] = useState(null); // 戰績查過才知道有沒有；null 就不標
  useEffect(() => {
    if (kind !== 'character') return undefined;
    let alive = true;
    Promise.resolve(api.recordsGet?.(gameId)).then((r) => alive && setOwned(ownedIds(gameId, r, entities))).catch(() => {});
    return () => { alive = false; };
  }, [gameId, kind]); // eslint-disable-line react-hooks/exhaustive-deps
  const [own, setOwn] = useState(''); // '' | 'yes' | 'no'
  // 終末地的清單自己帶著有沒有（官方養成計算機，武器也有）；其他看戰績。不知道就是 undefined
  const hasIt = (e) => (typeof e.owned === 'boolean' ? e.owned : e.preview ? false : owned ? owned.has(String(e.id)) : undefined);
  const canTell = Boolean(owned) || entities.some((e) => typeof e.owned === 'boolean');
  const dlg = useDialog({ onClose, label: kind === 'weapon' ? '選擇武器' : '選擇角色' });
  const [q, setQ] = useState('');
  const [rarity, setRarity] = useState('');
  const [element, setElement] = useState('');
  const [added, setAdded] = useState(0); // 這次開窗加了幾個，讓人知道有按到
  const rarities = [...new Set(entities.map((e) => e.rarityLabel || (e.rarity ? String(e.rarity) : '')).filter(Boolean))].sort().reverse();
  const elements = [...new Set(entities.map((e) => e.element).filter(Boolean))];
  const list = entities.filter((e) => {
    const qq = q.trim().toLowerCase();
    return (!qq || nameHit(qq, e.name, e.en)) && (!rarity || (e.rarityLabel || String(e.rarity)) === rarity)
      && (!element || e.element === element)
      && (!own || hasIt(e) === undefined || hasIt(e) === (own === 'yes'));
  });
  return (
    <div className="modal-bg" onClick={onClose}>
      <div className="modal picker" onClick={(e) => e.stopPropagation()} {...dlg}>
        <h3>加入{kind === 'character' ? '角色' : WEAPON_LABEL[gameId]}</h3>
        <div className="row">
          <input className="search" autoFocus placeholder="搜尋名稱（中 / 英）" value={q} onChange={(e) => setQ(e.target.value)} />
          {rarities.length > 1 && (
            <select className="sel" value={rarity} onChange={(e) => setRarity(e.target.value)}>
              <option value="">全部稀有度</option>
              {rarities.map((r) => <option key={r} value={r}>{/^\d$/.test(r) ? `${r}★` : `${r} 級`}</option>)}
            </select>
          )}
          {elements.length > 1 && (
            <select className="sel" aria-label="屬性篩選" value={element} onChange={(e) => setElement(e.target.value)}>
              <option value="">全部屬性</option>
              {elements.map((el) => <option key={el} value={el}>{el}</option>)}
            </select>
          )}
          {canTell && (
            <select className="sel" aria-label="擁有狀態" title="依戰績或官方養成計算機查到的" value={own} onChange={(e) => setOwn(e.target.value)}>
              <option value="">全部</option>
              <option value="yes">已擁有</option>
              <option value="no">未擁有</option>
            </select>
          )}
        </div>
        <div className="pick-grid">
          {list.map((e) => {
            const count = taken.get(`${e.kind}:${e.id}`) || 0;
            return (
              <button key={e.id} className={`pick ${count ? 'current' : ''}`} onClick={async () => { if (await onPick(e)) setAdded((n) => n + 1); }} title={count ? '已在清單中（可再加一份不同目標）' : e.en || ''}>
                <Icon src={e.icon} name={e.name} size={56} className="pick-img" />
                <span>{e.name}</span>
                {count > 0 && <span className="badge pl-added">已加入{count > 1 ? ` ×${count}` : ''}</span>}
                {e.preview && <span className="badge preview">前瞻</span>}
                {!e.preview && hasIt(e) === false && <span className="pl-unowned">未擁有</span>}
              </button>
            );
          })}
          {!list.length && <div className="card-meta">沒有符合的項目</div>}
        </div>
        <div className="row end">
          <span className="card-meta" role="status">{added > 0 ? `已加入 ${added} 個，可以繼續選` : ''}</span>
          <button className="btn ghost" onClick={onClose}>完成</button>
        </div>
      </div>
    </div>
  );
}

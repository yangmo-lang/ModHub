import React, { Suspense, lazy, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { api, errText, img } from './common.jsx';
import KeysDialog, { KeyCards } from './KeysDialog.jsx';
import { useAppearance } from './theme.js';
import { GONE_WHERE, UNCAT, inGame, matchesQuery, soloPlan, skippedNote, presetDiff, tagIndex } from './lib/localMods.js';

const MapView = lazy(() => import('./MapView.jsx'));

const VIEW_KEY = 'modhub.overlayView';
const MODE_KEY = 'modhub.overlayMode';
const HAS_MAP = new Set(['EFMI']); // 有內嵌互動地圖的遊戲
const KEYS_FOLD = 8; // 一個 MOD 超過這麼多按鍵先收起來，不然一個大 MOD 就佔掉整頁

/** 終末地在主視窗選的是 XXMI 還是 EFF（App.jsx 存的）：面板換到終末地時照它打開 */
const mainEff = () => { try { return localStorage.getItem('modhub.efmiLoader') === 'eff'; } catch { return false; } };

/**
 * 遊戲內面板（快捷鍵叫出的置頂小面板）
 * 只做遊戲中最常用的事：搜尋、開關 MOD、切換預設組合；改完在遊戲內按 F10 重新載入
 */
export default function Overlay() {
  const [games, setGames] = useState([]);
  const [gameId, setGameId] = useState(null);
  const [effMode, setEffMode] = useState(false); // 終末地：在遊戲內面板切換 XXMI / EFF
  const scanId = gameId === 'EFMI' && effMode ? 'EFF' : gameId;
  const isEff = scanId === 'EFF';
  const scanRef = useRef(scanId);
  scanRef.current = scanId;
  const [running, setRunning] = useState(null); // 叫出時偵測到正在執行的遊戲
  const [data, setData] = useState(null);
  const [presetList, setPresetList] = useState([]);
  const [presetId, setPresetId] = useState('');
  const [query, setQuery] = useState('');
  const [onlyOn, setOnlyOn] = useState(false);
  const [view, setViewState] = useState(() => localStorage.getItem(VIEW_KEY) || 'grid'); // grid = 圖片、list = 清單
  const setView = (v) => { setViewState(v); localStorage.setItem(VIEW_KEY, v); };
  const [mode, setModeState] = useState(() => localStorage.getItem(MODE_KEY) || 'mods'); // mods | map
  const modeRef = useRef(mode);
  modeRef.current = mode;
  const setMode = (m) => { setModeState(m); localStorage.setItem(MODE_KEY, m); };
  const [busy, setBusy] = useState(false);
  const [sendingKey, setSendingKey] = useState(false);
  const [keysFor, setKeysFor] = useState(null); // 顯示按鍵設定的 MOD
  const [keyFeedback, setKeyFeedback] = useState(null); // 按鍵視窗內的送鍵回饋
  useEffect(() => { setKeyFeedback(null); }, [keysFor?.path]);
  const keysRef = useRef(null);
  keysRef.current = keysFor;
  const [keysView, setKeysView] = useState(false); // 「⌨ 按鍵」：啟用中 MOD 的按鍵一頁看完
  const keysViewRef = useRef(false);
  keysViewRef.current = keysView;
  const [msg, setMsg] = useState(null); // { text, kind, undo?, solo? }
  const [sel, setSel] = useState(-1); // 鍵盤選取的 MOD（清單裡第幾個）；-1 = 沒用鍵盤選
  const listRef = useRef(null);
  const [randomOpt, setRandomOpt] = useState({ tag: '', excludeTag: '', onlyActive: false }); // 主畫面「🎲 隨機」存的設定（每個遊戲分開）
  const [hotkey, setHotkey] = useState('');
  const searchRef = useRef(null);
  const [look, setLook] = useState({}); // 主題與字體大小跟主視窗一樣
  useAppearance(look);
  const gameRef = useRef(null);
  gameRef.current = gameId;
  const openedRef = useRef(null); // 叫出面板時主程序給的那一款
  const settingsRef = useRef({});
  useEffect(() => {
    const r = settingsRef.current.randomOnLaunch?.[gameId] || {};
    setRandomOpt({ tag: r.tag || '', excludeTag: r.excludeTag || '', onlyActive: Boolean(r.onlyActive) });
  }, [gameId, games]);

  const load = useCallback(async (g) => {
    if (!g) return;
    try {
      const [d, ps] = await Promise.all([api.scan(g), g === 'EFF' ? Promise.resolve([]) : api.presetList(g).catch(() => [])]);
      if (g !== scanRef.current) return;
      setData(d);
      setPresetList(ps);
    } catch (e) {
      setMsg({ text: errText(e), kind: 'error' });
    }
  }, []);

  useEffect(() => {
    // 面板視窗常駐：每次叫出都重讀，主視窗改過的主題、隨機標籤、XXMI 資料夾才會跟上
    const loadState = () => api.getState().then((s) => {
      setGames(s.games);
      settingsRef.current = s.settings || {};
      setLook({ theme: s.settings?.theme, fontSize: s.settings?.fontSize });
    }).catch(() => {});
    loadState();
    api.overlayGetHotkey().then((h) => setHotkey(h.hotkey || '')).catch(() => {});
    const off = api.onOverlayShow(({ gameId: g, detected: det, correction }) => {
      setRunning(det ? g : null);
      // 更正：同一款只要補上「遊戲中」，打到一半的搜尋不要清掉；這期間自己切到別款的也不要被切走
      if (correction && (g === gameRef.current || gameRef.current !== openedRef.current)) return;
      openedRef.current = g;
      setMsg(null);
      setQuery('');
      setSel(-1);
      setKeysFor(null);
      setKeysView(false);
      // 換了遊戲就先清掉上一款的清單，免得載入完之前點到別款的 MOD
      const eff = g === 'EFMI' && (g === gameRef.current ? scanRef.current === 'EFF' : mainEff());
      const nextScan = eff ? 'EFF' : g;
      if (g !== gameRef.current) { setData(null); setPresetList([]); setPresetId(''); setEffMode(eff); }
      setGameId(g);
      scanRef.current = nextScan;
      load(nextScan);
      loadState();
      api.overlaySetWide(HAS_MAP.has(g) && modeRef.current === 'map').catch(() => {});
      api.overlayGetHotkey().then((h) => setHotkey(h.hotkey || '')).catch(() => {});
      setTimeout(() => searchRef.current?.focus(), 50);
    });
    const offChanged = api.onModsChanged(({ gameId: g }) => {
      // 剛執行完本面板的操作會在 run() 裡重載一次，短時間內略過檔案監聽的重複全量掃描
      if (g === scanRef.current && Date.now() - lastRunAtRef.current > 450) load(g);
    });
    const offWarmed = api.onKeysWarmed?.(({ gameId: g, counts }) => {
      if (g !== scanRef.current || !counts) return;
      setData((cur) => {
        if (!cur?.mods) return cur;
        let changed = false;
        const mods = cur.mods.map((m) => {
          const c = counts[m.path];
          if (!c) return m;
          const nextKey = c.keyCount ?? m.keyCount;
          const nextCtrl = c.controlCount ?? m.controlCount;
          if (m.keyCount === nextKey && m.controlCount === nextCtrl) return m;
          changed = true;
          return { ...m, keyCount: nextKey, controlCount: nextCtrl };
        });
        return changed ? { ...cur, mods } : cur;
      });
    });
    // Esc：先關按鍵視窗或按鍵頁，其次清空搜尋框，再按一次才收起面板；Ctrl+Z 復原上一個操作（搜尋框為空時也可用，開著按鍵視窗或地圖時不誤觸）
    const onKey = (e) => {
      const inEditable = e.target.closest?.('input, textarea, [contenteditable]');
      const emptySearch = e.target === searchRef.current && !searchRef.current.value;
      if ((e.ctrlKey || e.metaKey) && !e.shiftKey && !e.altKey && e.key.toLowerCase() === 'z'
        && !keysRef.current && modeRef.current !== 'map' && (!inEditable || emptySearch)) {
        e.preventDefault();
        undoRef.current?.();
        return;
      }
      // 注音選字中的 Esc 是取消組字，不能把面板收掉
      if (e.key !== 'Escape' || e.isComposing || e.defaultPrevented) return; // 剛剛那一下已經關掉視窗了
      if (keysRef.current) { setKeysFor(null); setKeyFeedback(null); }
      else if (keysViewRef.current) setKeysView(false);
      else if (searchRef.current?.value) { setQuery(''); setSel(-1); searchRef.current?.focus(); }
      else api.overlayHide();
    };
    window.addEventListener('keydown', onKey);
    window.__ovReady = true; // 主程序第一次叫出面板時等這個旗標，太早送的 overlay:show 會收不到
    return () => { window.__ovReady = false; off(); offChanged(); offWarmed?.(); window.removeEventListener('keydown', onKey); };
  }, [load]);

  const switchGame = (g) => {
    api.overlaySetWide(HAS_MAP.has(g) && mode === 'map').catch(() => {});
    setGameId(g);
    const eff = g === 'EFMI' && (gameId === 'EFMI' ? effMode : mainEff());
    setEffMode(eff);
    const nextScan = eff ? 'EFF' : g;
    scanRef.current = nextScan;
    setData(null);
    setPresetId('');
    setSel(-1);
    setKeysView(false);
    setMsg(null); // 上一款的「只啟用這個」不能留到這一款
    load(nextScan);
  };
  const switchLoader = (toEff) => {
    setEffMode(toEff);
    const nextScan = toEff ? 'EFF' : 'EFMI';
    scanRef.current = nextScan;
    setData(null);
    setPresetList([]);
    setPresetId('');
    setSel(-1);
    setKeysView(false);
    setMsg(null);
    load(nextScan);
  };

  const triggerKey = async (raw, label, keyText = '') => {
    if (sendingKey || !scanRef.current) return;
    setSendingKey(true);
    setKeyFeedback(null);
    try {
      const r = await api.overlaySendKey?.(scanRef.current, raw);
      const who = keyText ? `「${label}」（${keyText}）` : `「${label}」`;
      const fb = r?.ok
        ? { text: `已送出 ${who}`, kind: 'info' }
        : { text: r?.message || `無法送出 ${who}`, kind: 'error' };
      setMsg(fb);
      if (keysRef.current) setKeyFeedback(fb);
    } catch (e) {
      const fb = { text: errText(e), kind: 'error' };
      setMsg(fb);
      if (keysRef.current) setKeyFeedback(fb);
    } finally {
      setSendingKey(false);
    }
  };

  const lastRunAtRef = useRef(0);
  const run = async (fn) => {
    setBusy(true);
    try { await fn(); } catch (e) { setMsg({ text: errText(e), kind: 'error' }); } finally {
      lastRunAtRef.current = Date.now();
      setBusy(false);
      load(scanRef.current);
    }
  };

  const toggle = (m) => {
    if (busy) return;
    searchRef.current?.focus(); // 用滑鼠點過卡片後，鍵盤操作還能接著用
    run(async () => {
      // 帶 group：接著按「只啟用這個」時併成同一筆，復原一次就回到原本的狀態
      const group = `solo-${Date.now()}`;
      const r = await api.setEnabledMany(scanId, [m.path], !m.enabled, { group, label: `${m.enabled ? '停用' : '啟用'}「${m.name}」` });
      if (r?.errors?.length) { setMsg({ text: r.errors[0], kind: 'error' }); return; }
      let text = `${m.enabled ? '已停用' : '已啟用'}「${m.name}」${m.parentDisabled && !m.enabled ? '。所在的分類停用中，遊戲還是不會載入' : `，${isEff ? '重新載入遊戲即可生效' : '回遊戲按 F10 重新載入才會生效'}`}`;
      // 同角色同時啟用兩個以上通常會衝突：講出來，並給一鍵「只啟用這個」
      const others = !m.enabled && m.category !== UNCAT ? soloPlan(data.mods, m).disable : [];
      if (others.length) {
        const names = data.mods.filter((x) => others.includes(x.path)).map((x) => x.name);
        text += `。「${m.categoryTw || m.category}」還有 ${others.length} 個啟用中（${names.slice(0, 2).join('、')}${names.length > 2 ? '…' : ''}）`;
      }
      setMsg({ text, kind: 'info', solo: others.length ? { paths: others, name: m.name, group } : null });
    });
  };
  const disableOthers = ({ paths, name, group }) => run(async () => {
    const r = await api.setEnabledMany(scanId, paths, false, { group, label: `只啟用「${name}」` });
    if (r?.errors?.length) setMsg({ text: `${r.errors.length} 個停用失敗：${r.errors[0]}`, kind: 'error' });
    else setMsg({ text: `現在只啟用「${name}」，${isEff ? '重新載入遊戲即可生效' : '回遊戲按 F10 重新載入才會生效'}`, kind: 'info', undo: true });
  });
  // Shift+Enter、Shift+點、卡片上的小按鈕：直接「只啟用這個」
  const solo = (m) => run(async () => {
    const plan = soloPlan(data.mods, m);
    const opts = { group: `solo-${Date.now()}`, label: `只啟用「${m.name}」` };
    const off = plan.disable.length ? await api.setEnabledMany(scanId, plan.disable, false, opts) : null;
    const on = plan.enable.length ? await api.setEnabledMany(scanId, plan.enable, true, opts) : null;
    const errors = [...(off?.errors || []), ...(on?.errors || [])];
    if (errors.length) setMsg({ text: `沒有完全切換成功，${errors.length} 個失敗：${errors[0]}`, kind: 'error' });
    // 本來就只啟用這個時沒有東西可復原：給「復原」會撤掉更早的另一個操作
    else setMsg({ text: `現在只啟用「${m.name}」，${isEff ? '重新載入遊戲即可生效' : '回遊戲按 F10 重新載入才會生效'}`, kind: 'info', undo: plan.disable.length + plan.enable.length > 0 });
  });
  const pick = (m, shift) => {
    if (busy) return;
    if (!shift || m.category === UNCAT) { toggle(m); return; }
    searchRef.current?.focus();
    solo(m);
  };

  const applyPreset = (target) => run(async () => {
    const p = target || presetList.find((x) => x.id === presetId);
    if (!p) return;
    const r = await api.presetApply(gameId, p.id);
    const changed = (r.enabled || 0) + (r.disabled || 0);
    if (r.errors?.length) setMsg({ text: `「${p.name}」沒有完全套用，${r.errors.length} 個失敗：${r.errors[0]}`, kind: 'error', undo: changed > 0 });
    else setMsg({
      text: changed ? `已套用「${p.name}」：啟用 ${r.enabled}、停用 ${r.disabled}，回遊戲按 F10 重新載入` : `「${p.name}」和目前狀態相同`,
      kind: 'info',
      undo: changed > 0,
    });
  });

  // 🎲 隨機換裝：整個遊戲，或只換某個角色（分組標題的 🎲）；換完可以「復原」
  const randomize = (category) => run(async () => {
    const r = await api.randomOutfit(gameId, {
      tag: randomOpt.tag,
      ...(randomOpt.excludeTag ? { excludeTag: randomOpt.excludeTag } : {}),
      ...(randomOpt.onlyActive ? { onlyActive: true } : {}),
      category,
    });
    if (r.errors?.length) setMsg({ text: `換了 ${r.categories} 個角色，${r.errors.length} 個失敗：${r.errors[0]}`, kind: 'error' });
    else if (!r.categories) setMsg({ text: randomOpt.tag ? `沒有標籤 #${randomOpt.tag} 的 MOD 可以換` : `沒有可以換的 MOD${skippedNote(r)}`, kind: 'info' });
    else {
      const what = category ? `換成「${r.picked?.[0] || ''}」` : `${r.categories} 個角色換好了`;
      setMsg({ text: `🎲 ${what}，回遊戲按 F10 重新載入${skippedNote(r)}`, kind: 'info', undo: true });
    }
  });
  const undoLast = () => run(async () => {
    const r = await api.undoMod(scanId);
    if (r?.gone) setMsg({ text: `${r.label}不能在這裡復原：${GONE_WHERE[r.gone]}。再按一次 Ctrl+Z 會復原更早的操作`, kind: 'error' });
    else if (r?.errors?.length) setMsg({ text: `${r.label}：${r.done ? `復原了 ${r.done} 個，` : '沒有復原：'}${r.errors.length} 個失敗：${r.errors[0]}`, kind: 'error' });
    else setMsg({ text: r ? `已復原：${r.label}，${isEff ? '重新載入遊戲即可生效' : '回遊戲按 F10 重新載入'}` : '沒有可以復原的操作', kind: 'info' });
  });
  const undoRef = useRef(null);
  undoRef.current = () => { if (!busy) undoLast(); };

  const groups = useMemo(() => {
    if (!data?.mods) return [];
    const q = query.trim().toLowerCase();
    const byCat = new Map();
    const known = tagIndex(data.mods);
    const catInfo = new Map((data.categories || []).map((c) => [c.name, c]));
    for (const m of data.mods) {
      if (onlyOn && !inGame(m)) continue;
      if (q && !matchesQuery(`${m.name} ${m.category} ${m.categoryTw} ${(m.tags || []).map((t) => `#${t}`).join(' ')} ${m.searchText || ''}`, q, { tags: m.tags, known })) continue;
      if (!byCat.has(m.category)) byCat.set(m.category, { key: m.category, name: m.categoryTw || m.category, cover: catInfo.get(m.category)?.cover || null, mods: [] });
      byCat.get(m.category).mods.push(m);
    }
    return [...byCat.values()].sort((a, b) => a.name.localeCompare(b.name, 'zh-Hant'));
  }, [data, query, onlyOn]);

  // 同角色另有啟用中的，停用的卡片上才需要「只啟用這個」；預先快取已符合目前狀態的組合 id
  const matchingPresetIds = useMemo(() => {
    const set = new Set();
    if (data?.mods) for (const p of presetList) if (presetDiff(p, data.mods)?.diff === 0) set.add(p.id);
    return set;
  }, [presetList, data?.mods]);
  const isNow = (p) => matchingPresetIds.has(p.id); // 「目前」和「選了要套用」分開標
  const busyCats = useMemo(() => new Set((data?.mods || []).filter((m) => m.enabled && m.category !== UNCAT).map((m) => m.category)), [data]);
  const canSolo = (m) => !m.enabled && busyCats.has(m.category);

  // 按鍵頁：啟用中而且有按鍵的 MOD，依角色分組；搜尋框照樣可以篩
  const keyGroups = useMemo(() => {
    if (!keysView || !data?.mods) return [];
    const q = query.trim().toLowerCase();
    const byCat = new Map();
    const known = tagIndex(data.mods);
    for (const m of data.mods) {
      if (!m.enabled || !((m.keyCount || 0) + (m.controlCount || 0) > 0)) continue;
      if (q && !matchesQuery(`${m.name} ${m.category} ${m.categoryTw} ${m.searchText || ''}`, q, { tags: m.tags, known })) continue;
      if (!byCat.has(m.category)) byCat.set(m.category, { key: m.category, name: m.categoryTw || m.category, mods: [] });
      byCat.get(m.category).mods.push(m);
    }
    return [...byCat.values()].sort((a, b) => a.name.localeCompare(b.name, 'zh-Hant'));
  }, [keysView, data, query]);

  // 鍵盤操作：有輸入搜尋字時直接預選第一個結果，Enter 就能切換
  const flat = useMemo(() => groups.flatMap((g) => g.mods), [groups]);
  const current = sel >= 0 ? flat[Math.min(sel, flat.length - 1)] : query.trim() ? flat[0] : undefined;
  useEffect(() => {
    listRef.current?.querySelector('.ov-sel')?.scrollIntoView?.({ block: 'nearest' });
  }, [current?.id]);
  /** 圖片模式的上下鍵：跳到畫面上正上 / 正下方那張 */
  const rowStep = (from, dir) => {
    const els = [...(listRef.current?.querySelectorAll('[data-nav]') || [])];
    const a = els[from]?.getBoundingClientRect();
    if (!a) return from + dir;
    const rest = els.map((el, i) => ({ i, r: el.getBoundingClientRect() })).filter((x) => (x.r.top - a.top) * dir > 1);
    if (!rest.length) return from + dir;
    rest.sort((x, y) => Math.abs(x.r.top - a.top) - Math.abs(y.r.top - a.top) || Math.abs(x.r.left - a.left) - Math.abs(y.r.left - a.left));
    return rest[0].i;
  };
  const onListKey = (e) => {
    // 按鍵頁看不到 MOD 清單，Enter 不能切換到看不見的東西
    if (keysRef.current || keysViewRef.current || e.nativeEvent.isComposing || e.keyCode === 229) return;
    const vertical = e.key === 'ArrowDown' ? 1 : e.key === 'ArrowUp' ? -1 : 0;
    // 左右鍵在搜尋框有字時留給游標
    const horizontal = view !== 'grid' || query ? 0 : e.key === 'ArrowRight' ? 1 : e.key === 'ArrowLeft' ? -1 : 0;
    if (vertical || horizontal) {
      if (!flat.length) return;
      e.preventDefault();
      const from = current ? flat.indexOf(current) : -1;
      const to = from < 0 ? 0 : horizontal ? from + horizontal : view === 'grid' ? rowStep(from, vertical) : from + vertical;
      setSel(Math.max(0, Math.min(flat.length - 1, to)));
    } else if (e.key === 'Enter' && e.target === searchRef.current && current) {
      e.preventDefault();
      if (busy) return;
      pick(current, e.shiftKey);
    }
  };

  // 遊戲沒開時 ModHub 會先透過 XXMI 開遊戲，要等一陣子；先收起面板，結果顯示在主視窗（看不到主視窗時走系統通知）。
  // 馬上就失敗的（找不到工具…）留著面板，不然訊息一閃就不見
  const runTool = (name, start) => {
    setMsg({ text: `${name}準備中（遊戲沒開會先透過 XXMI 開遊戲），面板即將收起`, kind: 'info' });
    const t = setTimeout(() => api.overlayHide(), 1500);
    start().catch((e) => { clearTimeout(t); setMsg({ text: `${name}沒有啟動：${errText(e)}`, kind: 'error' }); });
  };

  // 絕區零一條龍：啟動第三方工具 OneDragon（設定裡選資料夾與跑完動作）
  const runOneDragon = () => runTool('一條龍', api.odRun);

  // 終末地：啟動第三方工具 MaaEnd（主畫面「終末地 → 自動每日」設定實例）
  const runMaaEnd = () => runTool('MaaEnd', api.meRun);

  // 星鐵：啟動第三方工具 March7thAssistant（主畫面「星鐵 → 自動每日」設定任務）
  const runM7a = () => runTool('三月七小助手', api.m7aRun);

  const pickMode = (m) => { setMode(m); api.overlaySetWide(m === 'map').catch(() => {}); };
  const showMap = HAS_MAP.has(gameId) && mode === 'map';

  const game = games.find((g) => g.id === gameId);
  const total = data?.mods?.length || 0;
  const enabled = data?.mods?.filter(inGame).length || 0;

  return (
    <div className="ov" onKeyDown={onListKey}>
      <header className="ov-head">
        {/* 放不下時只有左邊這組換行，主視窗和關閉鈕固定在右上角 */}
        <div className="ov-head-main">
          {/* 不用原生下拉選單：它的彈出視窗會讓面板失去焦點而收起 */}
          <div className="ov-games">
            {games.map((g) => (
              <button key={g.id} className={g.id === gameId ? 'active' : ''} onClick={() => g.id !== gameId && switchGame(g.id)} title={g.name}>{g.short || g.name}</button>
            ))}
          </div>
          {running === gameId && <span className="ov-badge" title="依正在執行的遊戲程序判斷">遊戲中</span>}
          {HAS_MAP.has(gameId) && (
            <div className="ov-games">
              <button className={!showMap ? 'active' : ''} onClick={() => pickMode('mods')}>MOD</button>
              <button className={showMap ? 'active' : ''} onClick={() => pickMode('map')}>地圖</button>
            </div>
          )}
          {gameId === 'EFMI' && !showMap && (
            <div className="ov-games" title="切換終末地 XXMI / EFF 框架 MOD">
              <button className={!isEff ? 'active' : ''} onClick={() => isEff && switchLoader(false)}>XXMI</button>
              <button className={isEff ? 'active' : ''} onClick={() => !isEff && switchLoader(true)}>EFF</button>
            </div>
          )}
          {!showMap && <span className="ov-count">{enabled}/{total} 啟用</span>}
          {gameId === 'SRMI' && (
            <button className="ov-od" disabled={busy} onClick={runM7a} title="用三月七小助手（March7thAssistant）執行星鐵自動每日；設定在主畫面「星鐵 → 自動每日」">▶ 三月七</button>
          )}
          {gameId === 'ZZMI' && (
            <button className="ov-od" disabled={busy} onClick={runOneDragon} title="用 OneDragon 執行絕區零一條龍（自動每日）；任務與設定在主畫面「絕區零 → 自動每日」">▶ 一條龍</button>
          )}
          {gameId === 'EFMI' && (
            <button className="ov-od" disabled={busy} onClick={runMaaEnd} title="用 MaaEnd 執行終末地自動每日；實例與設定在主畫面「終末地 → 自動每日」">▶ MaaEnd</button>
          )}
        </div>
        <button className="link" disabled={!gameId} title="在遊戲上面開小視窗看攻略影片"
          onClick={() => api.videoOpen({ gameId }).then(() => api.overlayHide()).catch((e) => setMsg({ text: errText(e), kind: 'error' }))}>🎬 影片</button>
        <button className="link" onClick={() => api.overlayOpenMain()} title="開啟 ModHub 主視窗">主視窗</button>
        <button className="ov-close" onClick={() => api.overlayHide()} title="收起（Esc）">✕</button>
      </header>

      {showMap ? <>
        <Suspense fallback={<div className="empty">載入互動地圖…</div>}>
          <MapView gameId={gameId} compact />
        </Suspense>
        <footer className="ov-foot">地圖模式點回遊戲不會收起 · 按 {hotkey ? <kbd>{hotkey}</kbd> : null}{hotkey ? ' 或 ' : ''}右上角 ✕ 收起</footer>
      </> : <>
      <div className="ov-tools">
        <div className="search-wrap">
          <input ref={searchRef} className="search" placeholder="搜尋角色或 MOD…" value={query} onChange={(e) => { setQuery(e.target.value); setSel(-1); }} />
          {query && <button type="button" className="search-clear" onClick={() => { setQuery(''); setSel(-1); searchRef.current?.focus(); }} title="清除搜尋（Esc）" aria-label="清除搜尋">✕</button>}
        </div>
        <label className="check"><input type="checkbox" checked={onlyOn} onChange={(e) => { setOnlyOn(e.target.checked); setSel(-1); searchRef.current?.focus(); }} />只看啟用</label>
        <div className="ov-view">
          <button className={view === 'grid' ? 'active' : ''} onClick={() => { setView('grid'); searchRef.current?.focus(); }} title="圖片">▦</button>
          <button className={view === 'list' ? 'active' : ''} onClick={() => { setView('list'); searchRef.current?.focus(); }} title="清單">☰</button>
        </div>
      </div>

      <div className="ov-presets">
        {!isEff && (
          <button className="ov-chip ov-dice" disabled={busy} onClick={() => randomize('')}
            title={`每個角色隨機挑一個 MOD${randomOpt.tag ? `（只從 #${randomOpt.tag} 挑，主畫面「⋯ → 🎲 隨機換裝」可以改）` : ''}`}>🎲 隨機換裝{randomOpt.tag ? ` #${randomOpt.tag}` : ''}</button>
        )}
        <button className="ov-chip" disabled={busy} onClick={undoLast} title="復原上一個操作（啟用 / 停用、套用組合、隨機換裝…）">↶ 復原</button>
        <button className={`ov-chip ${keysView ? 'active' : ''}`} aria-pressed={keysView} onClick={() => { setKeysView(!keysView); searchRef.current?.focus(); }}
          title="啟用中 MOD 的按鍵一頁看完，可直接點擊觸發（再按一次或 Esc 回清單）">⌨ 按鍵</button>
        {!isEff && (
          <button className="ov-chip" disabled={busy || sendingKey} onClick={() => triggerKey('F10', '重新載入 MOD', 'F10')}
            title="直接送出 F10 給遊戲以重新載入 MOD">↻ F10 重載</button>
        )}
      </div>

      {presetList.length > 0 && (() => {
        const pickedPreset = presetList.find((x) => x.id === presetId);
        const already = pickedPreset && isNow(pickedPreset);
        return (
          <div className="ov-presets">
            <span>預設組合</span>
            {presetList.map((p) => (
              <button key={p.id} className={`ov-chip ${p.id === presetId ? 'active' : ''}`}
                onClick={() => setPresetId(p.id === presetId ? '' : p.id)}
                onDoubleClick={() => { if (!busy && !isNow(p)) applyPreset(p); }}
                title={`${p.count} 個啟用的 MOD${isNow(p) ? '（目前就是這一組）' : '（雙擊直接套用）'}`}>{isNow(p) ? '✓ ' : ''}{p.name}</button>
            ))}
            {presetId && <button className="btn small primary" disabled={busy || already} onClick={() => applyPreset()}>{already ? '已是此組合' : '套用'}</button>}
          </div>
        );
      })()}

      {msg && (
        <div className={`ov-msg ${msg.kind}`}>
          {msg.text}
          {msg.solo && <button className="link" disabled={busy} onClick={() => disableOthers(msg.solo)}>只啟用這個</button>}
          {msg.undo && <button className="link" disabled={busy} onClick={undoLast}>復原</button>}
        </div>
      )}

      <div className="ov-list" ref={listRef}>
        {!data && <div className="empty">讀取中…</div>}
        {data?.missing && <div className="empty">找不到 Mods 資料夾</div>}
        {keysView && data && !data.missing && keyGroups.length === 0 && (
          <div className="empty">{query.trim() ? '啟用中的 MOD 裡沒有符合搜尋、又有按鍵的' : '啟用中的 MOD 都沒有設定按鍵'}</div>
        )}
        {keyGroups.map((g) => (
          <section key={g.key} className="ov-group ov-keysheet">
            <h4><b>{g.name}</b></h4>
            {g.mods.map((m) => <ModKeys key={`${scanId}|${m.path}`} gameId={scanId} mod={m} onTrigger={triggerKey} triggerBusy={sendingKey} />)}
          </section>
        ))}
        {!keysView && data && !data.missing && groups.length === 0 && <div className="empty">沒有符合條件的 MOD</div>}
        {!keysView && groups.map((g) => {
          const onCount = g.mods.filter(inGame).length;
          return (
          <section key={g.name} className="ov-group">
            <h4>
              {g.cover ? <img className="ov-avatar" src={img(g.cover)} alt="" /> : <span className="ov-avatar">{g.name.slice(0, 1)}</span>}
              <b>{g.name}</b>
              <span>{onCount}/{g.mods.length}</span>
              {onCount > 1 && g.key !== UNCAT && <span className="ov-badge" title="同一角色啟用了多個 MOD，可能互相衝突">多開</span>}
              {!isEff && g.mods.length > 1 && (
                <button className="ov-group-dice" disabled={busy} onClick={() => randomize(g.key)} title={`「${g.name}」隨機換一個 MOD`} aria-label={`${g.name} 隨機換一個`}>🎲</button>
              )}
            </h4>
            {view === 'grid' ? (
              <div className="ov-grid">
                {g.mods.map((m) => (
                  <button key={m.id} data-nav className={`ov-card ${m.enabled ? 'on' : 'off'} ${m === current ? 'ov-sel' : ''}`} disabled={busy} onClick={(e) => pick(m, e.shiftKey)}
                    title={`${m.folderName}（點一下${m.enabled ? '停用' : '啟用'}${m.category !== UNCAT ? '，Shift+點只啟用這個' : ''}）`}>
                    {m.preview ? <img src={img(m.preview, { w: 320, v: m.mtime })} alt="" loading="lazy" /> : <div className="ov-noimg">無預覽圖</div>}
                    <span className="ov-state">{m.enabled && m.parentDisabled ? '分類停用中' : m.enabled ? '啟用中' : '停用中'}</span>
                    {(m.keyCount || 0) + (m.controlCount || 0) > 0 && <KeysBadge m={m} onOpen={setKeysFor} />}
                    {canSolo(m) && <SoloButton m={m} disabled={busy} onSolo={solo} />}
                    <span className="ov-card-name" translate="no">{m.name}</span>
                  </button>
                ))}
              </div>
            ) : g.mods.map((m) => (
              <label key={m.id} data-nav className={`ov-mod ${m.enabled ? 'on' : 'off'} ${m === current ? 'ov-sel' : ''}`} title={m.folderName}
              onClickCapture={(e) => { // Shift+點整列；列上自己的小按鈕不算
                if (!e.shiftKey || m.category === UNCAT || e.target.closest('[role="button"]')) return;
                e.preventDefault();
                pick(m, true);
              }}>
                {m.preview ? <img className="ov-thumb" src={img(m.preview, { w: 160, v: m.mtime })} alt="" loading="lazy" /> : <span className="ov-thumb" />}
                <span className="ov-name" translate="no">{m.name}</span>
                {canSolo(m) && <SoloButton m={m} disabled={busy} onSolo={solo} />}
                {(m.keyCount || 0) + (m.controlCount || 0) > 0 && <KeysBadge m={m} onOpen={setKeysFor} />}
                <span className="switch">
                  <input type="checkbox" checked={m.enabled} disabled={busy}
                    onChange={(e) => { if (!(e.nativeEvent.shiftKey && m.category !== UNCAT)) toggle(m); }} />
                  <span />
                </span>
              </label>
            ))}
          </section>
          );
        })}
      </div>

      {keysFor && (
        <KeysDialog
          gameId={scanId}
          mod={keysFor}
          compact
          onTrigger={triggerKey}
          triggerBusy={sendingKey}
          triggerMsg={keyFeedback}
          onClose={() => { setKeysFor(null); setKeyFeedback(null); }}
        />
      )}

      <footer className="ov-foot">
        <kbd>↑</kbd><kbd>↓</kbd> 選 · <kbd>Enter</kbd> 切換（<kbd>Shift</kbd>+<kbd>Enter</kbd> 或 <kbd>Shift</kbd>+點 只啟用這個） · {isEff ? '改完重新載入遊戲即可生效' : <>改完回遊戲按 <kbd>F10</kbd> 重新載入</>} · <kbd>Esc</kbd>{hotkey ? <> 或 <kbd>{hotkey}</kbd></> : null} 收起
        {game && !running && <span className="ov-hint">　沒偵測到執行中的遊戲，顯示 {game.short || game.name}</span>}
      </footer>
      </>}
    </div>
  );
}

/** 停用中的卡片上：同角色換成這一個（不觸發卡片本身的切換） */
function SoloButton({ m, disabled, onSolo }) {
  const go = (e) => { e.preventDefault(); e.stopPropagation(); if (!disabled) onSolo(m); };
  return (
    <span className="ov-solo" role="button" tabIndex={0} aria-disabled={disabled} title={`只啟用「${m.name}」，停用同角色其他的`} onClick={go}
      onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') go(e); }}>只啟用這個</span>
  );
}

/** 按鍵頁裡的一個 MOD：自己讀取，讀不到只影響這一塊 */
function ModKeys({ gameId, mod, onTrigger, triggerBusy }) {
  const [list, setList] = useState(null);
  const [err, setErr] = useState('');
  const [all, setAll] = useState(false);
  useEffect(() => {
    let alive = true;
    api.modKeys(gameId, mod.path)
      .then((l) => { if (alive) setList(l); })
      .catch((e) => { if (alive) { setErr(errText(e)); setList([]); } });
    return () => { alive = false; };
  }, [gameId, mod.path]);
  const binds = (list || []).filter((b) => b.kind !== 'control');
  const controls = (list || []).filter((b) => b.kind === 'control');
  return (
    <div className="ov-keymod">
      <div className="ov-keymod-name" translate="no">{mod.name}</div>
      {!list && <div className="card-meta">讀取按鍵中…</div>}
      {err && <div className="error-text">讀取按鍵失敗：{err}</div>}
      {list && !err && !binds.length && !controls.length && <div className="card-meta">沒有讀到按鍵設定</div>}
      {controls.length > 0 && (
        <div className="card-meta" style={{ marginBottom: 4 }}>
          Ins 面板滑桿：{controls.map((c) => `${c.label}${c.min != null && c.max != null ? ` (${c.min}–${c.max})` : ''}`).join('、')}
        </div>
      )}
      <KeyCards binds={all ? binds : binds.slice(0, KEYS_FOLD)} onTrigger={onTrigger} triggerBusy={triggerBusy} />
      {binds.length > KEYS_FOLD && (
        <button className="link" onClick={() => setAll(!all)}>{all ? '收合' : `再看 ${binds.length - KEYS_FOLD} 個按鍵`}</button>
      )}
    </div>
  );
}

/** 卡片 / 清單上的「⌨ 按鍵數」：點了看按鍵，不會切換 MOD */
function KeysBadge({ m, onOpen }) {
  const total = (m.keyCount || 0) + (m.controlCount || 0);
  const open = (e) => { e.preventDefault(); e.stopPropagation(); onOpen(m); };
  return (
    <span className="ov-keys" role="button" tabIndex={0} title="查看按鍵設定" onClick={open}
      onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') open(e); }}>⌨ {total}</span>
  );
}

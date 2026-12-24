import React, { Suspense, lazy, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { api, errText, img } from './common.jsx';
import KeysDialog from './KeysDialog.jsx';
import { useAppearance } from './theme.js';
import { UNCAT, soloPlan } from './lib/localMods.js';

const MapView = lazy(() => import('./MapView.jsx'));

const VIEW_KEY = 'modhub.overlayView';
const MODE_KEY = 'modhub.overlayMode';
const HAS_MAP = new Set(['EFMI']); // 有內嵌互動地圖的遊戲

/**
 * 遊戲內疊加介面（快捷鍵叫出的置頂小面板）
 * 只做遊戲中最常用的事：搜尋、開關 MOD、切換預設組合；改完在遊戲內按 F10 重新載入
 */
export default function Overlay() {
  const [games, setGames] = useState([]);
  const [gameId, setGameId] = useState(null);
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
  const [keysFor, setKeysFor] = useState(null); // 顯示按鍵設定的 MOD
  const keysRef = useRef(null);
  keysRef.current = keysFor;
  const [msg, setMsg] = useState(null); // { text, kind, undo?, solo? }
  const [sel, setSel] = useState(-1); // 鍵盤選取的 MOD（清單裡第幾個）；-1 = 沒用鍵盤選
  const listRef = useRef(null);
  const [randomTag, setRandomTag] = useState(''); // 主畫面「🎲 隨機」存的標籤（每個遊戲分開）
  const [hotkey, setHotkey] = useState('');
  const searchRef = useRef(null);
  const [look, setLook] = useState({}); // 主題與字體大小跟主視窗一樣
  useAppearance(look);
  const gameRef = useRef(null);
  gameRef.current = gameId;
  const settingsRef = useRef({});
  useEffect(() => { setRandomTag(settingsRef.current.randomOnLaunch?.[gameId]?.tag || ''); }, [gameId, games]);

  const load = useCallback(async (g) => {
    if (!g) return;
    try {
      const [d, ps] = await Promise.all([api.scan(g), api.presetList(g).catch(() => [])]);
      if (g !== gameRef.current) return;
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
    const off = api.onOverlayShow(({ gameId: g, detected: det }) => {
      setRunning(det ? g : null);
      setMsg(null);
      setQuery('');
      setSel(-1);
      setKeysFor(null);
      // 換了遊戲就先清掉上一款的清單，免得載入完之前點到別款的 MOD
      if (g !== gameRef.current) { setData(null); setPresetList([]); setPresetId(''); }
      setGameId(g);
      load(g);
      loadState();
      api.overlaySetWide(HAS_MAP.has(g) && modeRef.current === 'map').catch(() => {});
      api.overlayGetHotkey().then((h) => setHotkey(h.hotkey || '')).catch(() => {});
      setTimeout(() => searchRef.current?.focus(), 50);
    });
    const offChanged = api.onModsChanged(({ gameId: g }) => { if (g === gameRef.current) load(g); });
    // Esc：先關按鍵視窗，再按一次才收起面板
    const onKey = (e) => {
      // 注音選字中的 Esc 是取消組字，不能把面板收掉
      if (e.key !== 'Escape' || e.isComposing || e.defaultPrevented) return; // 剛剛那一下已經關掉視窗了
      if (keysRef.current) setKeysFor(null); else api.overlayHide();
    };
    window.addEventListener('keydown', onKey);
    window.__ovReady = true; // 主程序第一次叫出面板時等這個旗標，太早送的 overlay:show 會收不到
    return () => { window.__ovReady = false; off(); offChanged(); window.removeEventListener('keydown', onKey); };
  }, [load]);

  const switchGame = (g) => {
    api.overlaySetWide(HAS_MAP.has(g) && mode === 'map').catch(() => {});
    setGameId(g);
    setData(null);
    setPresetId('');
    setSel(-1);
    setMsg(null); // 上一款的「只啟用這個」不能留到這一款
    load(g);
  };

  const run = async (fn) => {
    setBusy(true);
    try { await fn(); } catch (e) { setMsg({ text: errText(e), kind: 'error' }); } finally { setBusy(false); load(gameRef.current); }
  };

  const toggle = (m) => {
    if (busy) return;
    searchRef.current?.focus(); // 用滑鼠點過卡片後，鍵盤操作還能接著用
    run(async () => {
      await api.setEnabled(gameId, m.path, !m.enabled);
      let text = `已${m.enabled ? '停用' : '啟用'}「${m.name}」，回遊戲按 F10 重新載入才會生效`;
      // 同角色同時啟用兩個以上通常會衝突：講出來，並給一鍵「只啟用這個」
      const others = !m.enabled && m.category !== UNCAT ? soloPlan(data.mods, m).disable : [];
      if (others.length) {
        const names = data.mods.filter((x) => others.includes(x.path)).map((x) => x.name);
        text += `。「${m.categoryTw || m.category}」還有 ${others.length} 個啟用中（${names.slice(0, 2).join('、')}${names.length > 2 ? '…' : ''}）`;
      }
      setMsg({ text, kind: 'info', solo: others.length ? { paths: others, name: m.name } : null });
    });
  };
  const disableOthers = ({ paths, name }) => run(async () => {
    const r = await api.setEnabledMany(gameId, paths, false, { group: `solo-${Date.now()}`, label: `只啟用「${name}」` });
    if (r?.errors?.length) setMsg({ text: `${r.errors.length} 個停用失敗：${r.errors[0]}`, kind: 'error' });
    else setMsg({ text: `現在只啟用「${name}」，回遊戲按 F10 重新載入才會生效`, kind: 'info', undo: true });
  });
  // Shift+Enter：直接「只啟用這個」
  const solo = (m) => run(async () => {
    const plan = soloPlan(data.mods, m);
    const opts = { group: `solo-${Date.now()}`, label: `只啟用「${m.name}」` };
    const off = plan.disable.length ? await api.setEnabledMany(gameId, plan.disable, false, opts) : null;
    const on = plan.enable.length ? await api.setEnabledMany(gameId, plan.enable, true, opts) : null;
    const errors = [...(off?.errors || []), ...(on?.errors || [])];
    if (errors.length) setMsg({ text: `沒有完全切換成功，${errors.length} 個失敗：${errors[0]}`, kind: 'error' });
    else setMsg({ text: `現在只啟用「${m.name}」，回遊戲按 F10 重新載入才會生效`, kind: 'info', undo: true });
  });

  const applyPreset = () => run(async () => {
    const p = presetList.find((x) => x.id === presetId);
    if (!p) return;
    const r = await api.presetApply(gameId, p.id);
    const changed = (r.enabled || 0) + (r.disabled || 0);
    setMsg({
      text: changed ? `已套用「${p.name}」：啟用 ${r.enabled}、停用 ${r.disabled}，回遊戲按 F10 重新載入` : `「${p.name}」和目前狀態相同`,
      kind: r.errors?.length ? 'error' : 'info',
      undo: changed > 0,
    });
  });

  // 🎲 隨機換裝：整個遊戲，或只換某個角色（分組標題的 🎲）；換完可以「復原」
  const randomize = (category) => run(async () => {
    const r = await api.randomOutfit(gameId, { tag: randomTag, category });
    if (r.errors?.length) setMsg({ text: `換了 ${r.categories} 個角色，${r.errors.length} 個失敗：${r.errors[0]}`, kind: 'error' });
    else if (!r.categories) setMsg({ text: randomTag ? `沒有標籤 #${randomTag} 的 MOD 可以換` : '沒有可以換的 MOD', kind: 'info' });
    else {
      const what = category ? `換成「${r.picked?.[0] || ''}」` : `${r.categories} 個角色換好了`;
      setMsg({ text: `🎲 ${what}，回遊戲按 F10 重新載入`, kind: 'info', undo: true });
    }
  });
  const undoLast = () => run(async () => {
    const r = await api.undoMod(gameId);
    if (r?.errors?.length) setMsg({ text: `「${r.label}」${r.done ? `復原了 ${r.done} 個，` : '沒有復原：'}${r.errors.length} 個失敗：${r.errors[0]}`, kind: 'error' });
    else setMsg({ text: r ? `已復原：${r.label}，回遊戲按 F10 重新載入` : '沒有可以復原的操作', kind: 'info' });
  });

  const groups = useMemo(() => {
    if (!data?.mods) return [];
    const q = query.trim().toLowerCase();
    const byCat = new Map();
    const catInfo = new Map((data.categories || []).map((c) => [c.name, c]));
    for (const m of data.mods) {
      if (onlyOn && !m.enabled) continue;
      if (q && !`${m.name} ${m.category} ${m.categoryTw} ${m.searchText || ''}`.toLowerCase().includes(q)) continue;
      if (!byCat.has(m.category)) byCat.set(m.category, { key: m.category, name: m.categoryTw || m.category, cover: catInfo.get(m.category)?.cover || null, mods: [] });
      byCat.get(m.category).mods.push(m);
    }
    return [...byCat.values()].sort((a, b) => a.name.localeCompare(b.name, 'zh-Hant'));
  }, [data, query, onlyOn]);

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
    if (keysRef.current || e.nativeEvent.isComposing || e.keyCode === 229) return;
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
      if (e.shiftKey && current.category !== UNCAT) solo(current); else toggle(current);
    }
  };

  // 絕區零一條龍：啟動第三方工具 OneDragon（設定裡選資料夾與跑完動作）
  const runOneDragon = () => {
    // 遊戲沒開時 ModHub 會先透過 XXMI 開遊戲，要等一陣子；先收起面板，結果顯示在主視窗
    setMsg({ text: '一條龍準備中（遊戲沒開會先透過 XXMI 開遊戲），面板即將收起', kind: 'info' });
    api.odRun().catch((e) => setMsg({ text: errText(e), kind: 'error' }));
    setTimeout(() => api.overlayHide(), 1500);
  };

  // 終末地：啟動第三方工具 MaaEnd（主畫面「終末地 → 自動每日」設定實例）
  const runMaaEnd = () => {
    setMsg({ text: 'MaaEnd 準備中（遊戲沒開會先透過 XXMI 開遊戲），面板即將收起', kind: 'info' });
    api.meRun().catch((e) => setMsg({ text: errText(e), kind: 'error' }));
    setTimeout(() => api.overlayHide(), 1500);
  };

  // 星鐵：啟動第三方工具 March7thAssistant（主畫面「星鐵 → 自動每日」設定任務）
  const runM7a = () => {
    setMsg({ text: '三月七小助手準備中（遊戲沒開會先透過 XXMI 開遊戲），面板即將收起', kind: 'info' });
    api.m7aRun().catch((e) => setMsg({ text: errText(e), kind: 'error' }));
    setTimeout(() => api.overlayHide(), 1500);
  };

  const pickMode = (m) => { setMode(m); api.overlaySetWide(m === 'map').catch(() => {}); };
  const showMap = HAS_MAP.has(gameId) && mode === 'map';

  const game = games.find((g) => g.id === gameId);
  const total = data?.mods?.length || 0;
  const enabled = data?.mods?.filter((m) => m.enabled).length || 0;

  return (
    <div className="ov" onKeyDown={onListKey}>
      <header className="ov-head">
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
        <div className="spacer" />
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
        <input ref={searchRef} className="search" placeholder="搜尋角色或 MOD…" value={query} onChange={(e) => { setQuery(e.target.value); setSel(-1); }} />
        <label className="check"><input type="checkbox" checked={onlyOn} onChange={(e) => { setOnlyOn(e.target.checked); setSel(-1); }} />只看啟用</label>
        <div className="ov-view">
          <button className={view === 'grid' ? 'active' : ''} onClick={() => setView('grid')} title="圖片">▦</button>
          <button className={view === 'list' ? 'active' : ''} onClick={() => setView('list')} title="清單">☰</button>
        </div>
      </div>

      <div className="ov-presets">
        <button className="ov-chip ov-dice" disabled={busy} onClick={() => randomize('')}
          title={`每個角色隨機挑一個 MOD${randomTag ? `（只從 #${randomTag} 挑，主畫面「🎲 隨機」可以改）` : ''}`}>🎲 隨機換裝{randomTag ? ` #${randomTag}` : ''}</button>
        <button className="ov-chip" disabled={busy} onClick={undoLast} title="復原上一個操作（啟用 / 停用、套用組合、隨機換裝…）">↶ 復原</button>
      </div>

      {presetList.length > 0 && (
        <div className="ov-presets">
          <span>預設組合</span>
          {presetList.map((p) => (
            <button key={p.id} className={`ov-chip ${p.id === presetId ? 'active' : ''}`} onClick={() => setPresetId(p.id === presetId ? '' : p.id)} title={`${p.count} 個啟用的 MOD`}>{p.name}</button>
          ))}
          {presetId && <button className="btn small primary" disabled={busy} onClick={applyPreset}>套用</button>}
        </div>
      )}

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
        {data && !data.missing && groups.length === 0 && <div className="empty">沒有符合條件的 MOD</div>}
        {groups.map((g) => (
          <section key={g.name} className="ov-group">
            <h4>
              {g.cover ? <img className="ov-avatar" src={img(g.cover)} alt="" /> : <span className="ov-avatar">{g.name.slice(0, 1)}</span>}
              <b>{g.name}</b>
              <span>{g.mods.filter((m) => m.enabled).length}/{g.mods.length}</span>
              {g.mods.length > 1 && (
                <button className="ov-group-dice" disabled={busy} onClick={() => randomize(g.key)} title={`「${g.name}」隨機換一個 MOD`} aria-label={`${g.name} 隨機換一個`}>🎲</button>
              )}
            </h4>
            {view === 'grid' ? (
              <div className="ov-grid">
                {g.mods.map((m) => (
                  <button key={m.id} data-nav className={`ov-card ${m.enabled ? 'on' : 'off'} ${m === current ? 'ov-sel' : ''}`} disabled={busy} onClick={() => toggle(m)}
                    title={`${m.folderName}（點一下${m.enabled ? '停用' : '啟用'}）`}>
                    {m.preview ? <img src={img(m.preview)} alt="" loading="lazy" /> : <div className="ov-noimg">無預覽圖</div>}
                    <span className="ov-state">{m.enabled ? '啟用' : '停用'}</span>
                    {m.keyCount > 0 && <KeysBadge m={m} onOpen={setKeysFor} />}
                    <span className="ov-card-name">{m.name}</span>
                  </button>
                ))}
              </div>
            ) : g.mods.map((m) => (
              <label key={m.id} data-nav className={`ov-mod ${m.enabled ? 'on' : 'off'} ${m === current ? 'ov-sel' : ''}`} title={m.folderName}>
                {m.preview ? <img className="ov-thumb" src={img(m.preview)} alt="" loading="lazy" /> : <span className="ov-thumb" />}
                <span className="ov-name">{m.name}</span>
                {m.keyCount > 0 && <KeysBadge m={m} onOpen={setKeysFor} />}
                <span className="switch">
                  <input type="checkbox" checked={m.enabled} disabled={busy} onChange={() => toggle(m)} />
                  <span />
                </span>
              </label>
            ))}
          </section>
        ))}
      </div>

      {keysFor && <KeysDialog gameId={gameId} mod={keysFor} compact onClose={() => setKeysFor(null)} />}

      <footer className="ov-foot">
        <kbd>↑</kbd><kbd>↓</kbd> 選 · <kbd>Enter</kbd> 切換（<kbd>Shift</kbd>+<kbd>Enter</kbd> 只啟用這個） · 改完回遊戲按 <kbd>F10</kbd> 重新載入 · <kbd>Esc</kbd>{hotkey ? <> 或 <kbd>{hotkey}</kbd></> : null} 收起
        {game && !running && <span className="ov-hint">　沒偵測到執行中的遊戲，顯示 {game.short || game.name}</span>}
      </footer>
      </>}
    </div>
  );
}

/** 卡片 / 清單上的「⌨ 按鍵數」：點了看按鍵，不會切換 MOD */
function KeysBadge({ m, onOpen }) {
  const open = (e) => { e.preventDefault(); e.stopPropagation(); onOpen(m); };
  return (
    <span className="ov-keys" role="button" tabIndex={0} title="查看按鍵設定" onClick={open}
      onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') open(e); }}>⌨ {m.keyCount}</span>
  );
}

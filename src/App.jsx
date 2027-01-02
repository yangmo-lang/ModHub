import React, { Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { JobsButton, JobsPanel, InstallDialog, quickUpdates } from './Jobs.jsx';
import { getJobs, removeJobById, setJobsList, upsertJob } from './lib/jobsStore.js';
import Sidebar from './local/Sidebar.jsx';
import LocalView from './local/LocalView.jsx';
import { allSeen, problemKeys, saveSeen } from './lib/prelaunchSeen.js';
import { cancelNote, markRandom } from './lib/launchCancel.js';
import { fixesNow, tellFixes } from './lib/fixLeftover.js';
import useModInsights from './local/useModInsights.js';
import { AutoUpdateBar } from './UpdateBar.jsx';
import PageBoundary, { lazyRetry } from './PageBoundary.jsx';
import { api, img, errText, fmtSize } from './common.jsx';
import { useToast } from './hooks.js';
import { useAppearance, BG_DEFAULTS } from './theme.js';
import useDailyToasts from './useDailyToasts.js';
import { CHAIN_SETTINGS_EVENT } from './lib/gotoChain.js';
import { sectionsFor } from './lib/settingsSections.js';
import { setRecordsTab } from './lib/recordsTab.js';
import { openCodexSection } from './lib/codexSection.js';
import { ALL, UNCAT, EMPTY_FACET, loadSidebarPrefs, saveSidebarPrefs, loadModSort, saveModSort, sortMods, facetIsActive, facetOptionsOf, splitCategories, missingCharsOf, filterMods, GONE_WHERE, inGame, skippedNote, nameQuery } from './lib/localMods.js';

// 分頁：切到才載入
const Overview = lazyRetry(() => import('./Overview.jsx'));
const Online = lazyRetry(() => import('./Online.jsx'));
const Codex = lazyRetry(() => import('./Codex.jsx'));
const Blueprint = lazyRetry(() => import('./Blueprint.jsx'));
const Planner = lazyRetry(() => import('./Planner.jsx'));
const Gacha = lazyRetry(() => import('./Gacha.jsx'));
const Records = lazyRetry(() => import('./Records.jsx'));
const MapView = lazyRetry(() => import('./MapView.jsx'));
const AutoDaily = lazyRetry(() => import('./AutoDaily.jsx'));
const RedeemDialog = lazyRetry(() => import('./RedeemDialog.jsx'));
const MaaEndDaily = lazyRetry(() => import('./MaaEndDaily.jsx'));
const M7aDaily = lazyRetry(() => import('./M7aDaily.jsx'));
// 對話框：打開才載入（設定、組合、第一次導引、Ctrl+K 等不常用，不必塞在啟動時的主程式包）
const KeysDialog = lazyRetry(() => import('./KeysDialog.jsx'));
const Presets = lazyRetry(() => import('./Presets.jsx'));
const Picker = lazyRetry(() => import('./Picker.jsx'));
const PrelaunchDialog = lazyRetry(() => import('./PrelaunchDialog.jsx'));
const CommandPalette = lazyRetry(() => import('./CommandPalette.jsx'));
const Welcome = lazyRetry(() => import('./Welcome.jsx'));
const Settings = lazyRetry(() => import('./Settings.jsx'));

const VIEW_LABEL = {
  local: '本機 MOD', online: '線上下載', codex: '圖鑑 / 前瞻', planner: '養成計算', gacha: '抽卡紀錄',
  records: '戰績', blueprint: '藍圖', map: '互動地圖', daily: '自動每日',
};

const LOADER_KEY = 'modhub.efmiLoader';
const VIEW_KEY = 'modhub.view'; // { gameId, view }：主視窗在系統匣被釋放後，重新建立時回到原處

/**
 * 回到上次的遊戲與分頁；格式不對就忽略。
 * 一般重開也回去（常看總覽、自動每日的人不用每次再點兩下），但線上下載與互動地圖一開就要連網，
 * 只有在系統匣被釋放後重建（網址帶 #restore，使用者以為視窗一直開著）才回到那兩頁
 */
function restoredView() {
  const rebuilt = window.location.hash === '#restore';
  try {
    const v = JSON.parse(localStorage.getItem(VIEW_KEY));
    if (!v || typeof v !== 'object') return null;
    const known = v.view === 'home' || Object.hasOwn(VIEW_LABEL, v.view);
    return { gameId: v.gameId, view: known && (rebuilt || (v.view !== 'online' && v.view !== 'map')) ? v.view : null };
  } catch { return null; }
}
const LATER_KEY = 'modhub.installLater'; // 安裝確認按過「稍後」的工作 id：重建視窗時不再自動跳
function laterIds() {
  try { const l = JSON.parse(localStorage.getItem(LATER_KEY)); return Array.isArray(l) ? l : []; } catch { return []; }
}
function rememberLater(id) {
  localStorage.setItem(LATER_KEY, JSON.stringify([...laterIds().filter((x) => x !== id), id].slice(-50)));
}
const DAILY_GAMES = new Set(['SRMI', 'ZZMI', 'EFMI']);
const RECORD_GAMES = new Set(['SRMI', 'ZZMI', 'EFMI', 'GIMI']); // 戰績（角色狀況與深淵類挑戰）
const GACHA_PLAN_GAMES = new Set(['SRMI', 'ZZMI', 'EFMI', 'GIMI']); // Ctrl+K「抽卡規劃」

export default function App() {
  const [state, setState] = useState(null);
  const [gameId, setGameId] = useState(null);
  const [data, setData] = useState({ categories: [], mods: [] });
  const [category, setCategory] = useState(ALL);
  const [query, setQuery] = useState('');
  const [filter, setFilter] = useState('all');
  const [busy, setBusy] = useState(false);
  const [showSettings, setShowSettings] = useState(false);
  const [showMissing, setShowMissing] = useState(false);
  const [showPresets, setShowPresets] = useState(false);
  const [xxmiOk, setXxmiOk] = useState(null); // null = 還沒查完
  const [launching, setLaunching] = useState(null); // 正在啟動的遊戲 id
  const [syncing, setSyncing] = useState(null);
  const [sort, setSort] = useState(() => loadSidebarPrefs().sort);
  const [modSort, setModSort] = useState(loadModSort);
  useEffect(() => { saveModSort(modSort); }, [modSort]);
  const [facet, setFacet] = useState(() => ({ ...EMPTY_FACET, hasMods: loadSidebarPrefs().hasMods }));
  useEffect(() => { saveSidebarPrefs({ sort, hasMods: facet.hasMods }); }, [sort, facet.hasMods]);
  const [keysFor, setKeysFor] = useState(null); // 顯示按鍵設定的 MOD
  const [picker, setPicker] = useState(null); // { mode: 'map', category } | { mode: 'move', mod }
  const [gachaPlanReq, setGachaPlanReq] = useState(0); // Ctrl+K「抽卡規劃」直接打開規劃
  const [restored] = useState(restoredView);
  const [view, setView] = useState(restored?.view || 'local'); // 'home'（總覽）| 'local' | 'online' | 'codex' | 'planner' | 'gacha' | 'records' | 'blueprint' | 'map' | 'daily'
  useEffect(() => { if (gameId) localStorage.setItem(VIEW_KEY, JSON.stringify({ gameId, view })); }, [gameId, view]);
  const pendingOpen = useRef(null); // 從總覽切到別的遊戲時，等切換完再套用的篩選（{ filter, category, checkUpdates }）
  const [mapOpened, setMapOpened] = useState(false); // 開過地圖後保留 <webview>，切分頁回來不用重新載入
  useEffect(() => { if (view === 'map') setMapOpened(true); }, [view]);
  // 離開抽卡紀錄就清掉 Ctrl+K 的規劃請求，之後點「抽卡紀錄」分頁才會回到紀錄而不是規劃
  useEffect(() => { if (view !== 'gacha') setGachaPlanReq(0); }, [view]);
  const [onlineSeed, setOnlineSeed] = useState(null); // 從圖鑑「找 MOD」帶過去的搜尋字
  const plannerFocus = useRef(null); // 圖鑑「去調整」要選的養成目標
  const [showRedeem, setShowRedeem] = useState(false); // Ctrl+K「兌換碼」
  const onlineMemo = useRef(null); // 線上下載上次的搜尋條件（切分頁會卸載那一頁）
  const overviewMemo = useRef(null); // 總覽上次的內容：再進去先顯示，背景重讀
  const localMemo = useRef(new Map()); // 同上：本機 MOD 每個遊戲的多選與捲動位置
  const [jobsOpen, setJobsOpen] = useState(false);
  const seenJobsRef = useRef(new Set());
  const [installing, setInstalling] = useState(null); // job
  const [dragOver, setDragOver] = useState(false);
  const [dragGameId, setDragGameId] = useState('');
  const [showAdult, setShowAdultState] = useState(false);
  const [toasts, showToast, attachToast, dismissToast] = useToast();

  // 下載 / 安裝佇列
  const openInstall = (j) => {
    if (j.gameId !== gameRef.current) setGameId(j.gameId);
    setInstalling(j);
  };
  const jobsRef = useRef([]);
  /**
   * 解壓完自動跳出安裝確認；下面的情況只提示，讓使用者自己按下載清單的「安裝…」：
   * - 正開著別的對話框（例如在設定裡打字）：安裝視窗會搶走焦點，還會把背後的遊戲切走
   * - 一次更新好幾個 MOD：一個一個跳很煩，清單上有「全部安裝更新」。只看差不多同時按的；以前按過「稍後」留著的不算
   */
  // 差不多同時按更新的其他 MOD（按過「稍後」的不算，那是使用者另外決定的）
  const sameBatch = (j) => {
    const later = laterIds();
    return !j.replacePath ? [] : jobsRef.current.filter((x) => x.id !== j.id && x.replacePath && x.gameId === j.gameId && !later.includes(x.id)
      && Math.abs((x.createdAt || 0) - (j.createdAt || 0)) < 10 * 60000);
  };
  const autoInstall = (j) => {
    if (installingRef.current) return;
    const together = sameBatch(j);
    const busy = together.filter((x) => ['queued', 'downloading', 'verifying', 'extracting'].includes(x.status)).length;
    // 「全部安裝更新」只在有兩個以上可以直接裝的時候才出現；沒有那個按鈕就照常跳視窗
    const ready = quickUpdates([j, ...together]).length;
    if (busy) { showToast(`「${j.title}」下載好了，還有 ${busy} 個更新在下載`); return; }
    if (ready > 1) { setJobsOpen(true); showToast(`${ready} 個更新都下載好了：按「下載」清單的「全部安裝更新」`); return; }
    if (document.querySelector('.modal-bg:not([data-install-ok])')) { setJobsOpen(true); showToast(`「${j.title}」可以安裝了：按「下載」清單的「安裝…」`); return; }
    openInstall(j);
  };
  const autoInstallRef = useRef(null);
  autoInstallRef.current = autoInstall;
  const installingRef = useRef(null);
  installingRef.current = installing;
  useEffect(() => {
    const isActive = (j) => !['done', 'cancelled'].includes(j.status);
    api.listJobs().then((list) => {
      setJobsList(list);
      jobsRef.current = getJobs();
      seenJobsRef.current = new Set(list.map((x) => x.id));
      if (list.some(isActive)) setJobsOpen(true);
      // 視窗被釋放期間解壓好、還沒看過的：照平常一樣跳出安裝確認。按過「稍後」的、上次留到現在的只提示，
      // 不然每次打開都跳一次，還會把還原好的遊戲與分頁切走
      const ready = list.filter((j) => j.status === 'ready' && !j.error);
      const later = laterIds();
      const fresh = window.location.hash === '#restore' ? ready.find((j) => !later.includes(j.id)) : null;
      if (fresh) autoInstallRef.current(fresh);
      else if (ready.length) showToast(`有 ${ready.length} 個下載好的 MOD 還沒安裝，在左邊的「下載」清單`);
    });
    const offU = api.onJobUpdate((j) => {
      const was = jobsRef.current.find((x) => x.id === j.id)?.status;
      upsertJob(j);
      jobsRef.current = getJobs();
      if (!seenJobsRef.current.has(j.id)) {
        seenJobsRef.current.add(j.id);
        if (isActive(j)) setJobsOpen(true);
      }
      // 剛解壓完 → 自動跳出安裝確認
      if (j.status === 'ready' && was !== 'ready' && !j.error) setTimeout(() => autoInstallRef.current(j), 0);
      if (j.status === 'error' && was !== 'error') {
        showToast(`${j.title}：${j.error}`, 'error');
        // 一起更新的最後一個失敗了：先好的那個還在等，要接著問
        if (was) setTimeout(() => { const w = sameBatch(j).find((x) => x.status === 'ready' && !x.error); if (w) autoInstallRef.current(w); }, 0);
      }
    });
    const offR = api.onJobRemoved((id) => {
      removeJobById(id);
      jobsRef.current = getJobs();
      seenJobsRef.current.delete(id);
    });
    const offF = api.onJobFocus(() => setView('online'));
    return () => { offU(); offR(); offF(); };
  }, [showToast]);

  const setShowAdult = (v) => {
    setShowAdultState(v);
    api.saveSettings({ showAdult: v });
  };
  const autoSynced = useRef(new Set());
  const gameRef = useRef(null);
  gameRef.current = gameId;
  // 終末地的 MOD 載入方式：XXMI（EFMI\Mods）或 EFF（遊戲資料夾 plugin\mods），本機 MOD 頁上方切換
  const [loader, setLoaderState] = useState(() => localStorage.getItem(LOADER_KEY) || 'xxmi');
  const setLoader = (l) => { setLoaderState(l); localStorage.setItem(LOADER_KEY, l); };
  const scanId = gameId === 'EFMI' && loader === 'eff' ? 'EFF' : gameId; // 主程序用 'EFF' 代表終末地的 EFF
  const isEff = scanId === 'EFF';
  const scanRef = useRef(null);
  scanRef.current = scanId;

  useEffect(
    () => api.onCharProgress((p) => {
      // 只更新由介面發起、仍在進行中的同步
      setSyncing((s) => (s && s.gameId === p.gameId && p.gameId === gameRef.current ? { gameId: p.gameId, done: p.done, total: p.total } : s));
    }),
    [],
  );

  const loadState = useCallback(async () => {
    const s = await api.getState();
    setState(s);
    api.xxmiAvailable().then(setXxmiOk).catch(() => setXxmiOk(false));
    setShowAdultState(Boolean(s.settings.showAdult));
    const back = s.games.some((g) => g.id === restored?.gameId) ? restored.gameId : null;
    setGameId((cur) => cur || back || s.settings.lastGame || s.games[0].id);
  }, [restored]);
  useEffect(() => { loadState(); }, [loadState]);

  // 一律掃描「目前」選中的遊戲；切換遊戲後或已有較新掃描請求時，舊結果直接丟掉
  // silent：資料夾自動監看觸發的掃描，不顯示「掃描中」也不跳錯誤提示
  const scanSeqRef = useRef(0);
  const rescan = useCallback(async (opts) => {
    const s = scanRef.current;
    const g = gameRef.current;
    if (!s) return;
    const seq = ++scanSeqRef.current;
    const silent = opts?.silent === true;
    if (!silent) setBusy(true);
    try {
      const d = await api.scan(s);
      if (s === scanRef.current && seq === scanSeqRef.current) setData({ ...d, gameId: g, scanId: s, scanSeq: seq });
    } catch (e) {
      if (s === scanRef.current && seq === scanSeqRef.current && !silent) showToast(errText(e), 'error');
    } finally {
      if (s === scanRef.current && seq === scanSeqRef.current) setBusy(false);
    }
  }, [showToast]);

  // 在檔案總管新增 / 刪除 / 改名 MOD 後自動更新清單
  useEffect(
    () => api.onModsChanged(({ gameId: g }) => { if (g === scanRef.current) rescan({ silent: true }); }),
    [rescan],
  );

  // 冷啟動背景按鍵預熱完成：原地補齊各 MOD 的按鍵數，避免觸發第二次完整重掃與衝突/更新檢查
  useEffect(
    () => api.onKeysWarmed?.(({ gameId: g, counts }) => {
      if (g !== scanRef.current || !counts) return;
      setData((cur) => {
        if (cur.scanId !== g) return cur;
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
    }),
    [],
  );

  // Mods 資料夾還不存在時，去 XXMI 開完遊戲回來就重看一次
  useEffect(() => {
    if (!data.missing) return undefined;
    const again = () => rescan({ silent: true });
    window.addEventListener('focus', again);
    return () => window.removeEventListener('focus', again);
  }, [data.missing, rescan]);
  // 主程序的提醒：存檔損毀、設定存不進去…
  useEffect(() => api.onAppWarn?.(({ message }) => showToast(message, 'error')), [showToast]);
  // 正在看的分類不見了（最後一個 MOD 移走、資料夾在外面改名）：回到「全部」，不然右邊一片空白像 MOD 都沒了
  useEffect(() => {
    if (category !== ALL && data.gameId === gameId && !data.missing && !data.categories.some((c) => c.name === category)) setCategory(ALL);
  }, [data]); // eslint-disable-line react-hooks/exhaustive-deps

  const openDailyRef = useRef(null);
  // 工具分頁的「到總覽設定」
  useEffect(() => {
    const go = () => setView('home');
    window.addEventListener(CHAIN_SETTINGS_EVENT, go);
    return () => window.removeEventListener(CHAIN_SETTINGS_EVENT, go);
  }, []);
  useDailyToasts(showToast, (g) => openDailyRef.current?.(g)); // 自動每日工具的啟動 / 失敗 / 排隊提示

  // 終末地切換 XXMI / EFF
  const firstLoader = useRef(true);
  useEffect(() => {
    if (firstLoader.current) { firstLoader.current = false; return; }
    if (gameRef.current !== 'EFMI') return;
    setCategory(ALL);
    setData({ categories: [], mods: [] });
    if (pendingOpen.current?.afterLoader) applyPendingOpen();
    rescan();
  }, [loader]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    setCategory(ALL);
    setQuery('');
    setSyncing(null);
    setBusy(false);
    setFacet((f) => ({ ...EMPTY_FACET, hasMods: f.hasMods }));
    setFilter((f) => (f === 'update' || f === 'conflict' ? 'all' : f)); // 那是上一款的檢查結果
    setData({ categories: [], mods: [] });
    setShowPresets(false);
    setPicker(null); setKeysFor(null); // 是上一款的 MOD 或分類
    rescan();
    if (gameId) api.saveSettings({ lastGame: gameId });
    if (gameId && gameId !== 'EFMI') setView((v) => (v === 'blueprint' || v === 'map' ? 'local' : v));
    if (gameId && !DAILY_GAMES.has(gameId)) setView((v) => (v === 'daily' ? 'local' : v));
    if (gameId && !RECORD_GAMES.has(gameId)) setView((v) => (v === 'records' ? 'local' : v));
    // 只開放部分分頁的遊戲（原神）：切過去時目前分頁不支援就回本機 MOD
    const feats = state?.games.find((g) => g.id === gameId)?.features;
    if (gameId && feats) setView((v) => (v === 'home' || feats.includes(v) ? v : 'local'));
    applyPendingOpen();
  }, [gameId]); // eslint-disable-line react-hooks/exhaustive-deps

  const syncChars = useCallback(async (silent = false) => {
    const g = gameRef.current;
    setSyncing({ gameId: g, done: 0, total: 0 });
    try {
      const r = await api.syncCharacters(g);
      if (!silent || r.failed) showToast(`已同步圖鑑（${r.version}）：${r.count} 位角色${r.failed ? `，${r.failed} 張頭像下載失敗` : ''}`, r.failed ? 'error' : 'info');
    } catch (e) {
      showToast(`同步圖鑑失敗：${errText(e)}`, 'error');
    } finally {
      setSyncing((s) => (s && s.gameId === g ? null : s));
      if (g === gameRef.current) rescan();
    }
  }, [rescan, showToast]);

  // 第一次打開某遊戲且沒有圖鑑快取時，自動同步一次
  useEffect(() => {
    if (!gameId || busy || syncing || data.missing || data.gameId !== gameId) return;
    if (data.charDbSupported && !data.charDb && !autoSynced.current.has(gameId) && data.modsDir) {
      autoSynced.current.add(gameId);
      syncChars(true);
    }
  }, [data, gameId, busy, syncing, syncChars]);

  const game = state?.games.find((g) => g.id === gameId);
  const can = (f) => !game?.features || game.features.includes(f); // 這個遊戲有沒有這個分頁
  const q = query.trim().toLowerCase();
  const facetActive = facetIsActive(facet);
  const insights = useModInsights({ gameId, scanId, data, showToast, attachToast });

  const facetOptions = useMemo(() => facetOptionsOf(data.allCharacters || []), [data.allCharacters]);
  const { charCats, otherCats } = useMemo(() => splitCategories(data, { q, sort, facet }), [data, q, sort, facet]);
  const missingChars = useMemo(() => missingCharsOf(data.missingCharacters || [], { q, sort, facet }), [data.missingCharacters, q, sort, facet]);
  const visibleCatNames = useMemo(() => new Set([...charCats, ...otherCats].map((c) => c.name)), [charCats, otherCats]);
  const visibleMods = useMemo(
    () => sortMods(filterMods(data.mods, { category, filter, q, facet, visibleCatNames, updates: insights.updates, conflicts: insights.conflicts }), modSort),
    [data.mods, category, filter, q, facet, visibleCatNames, insights.updates, insights.conflicts, modSort],
  );

  // 側欄「全部」的數字：不看目前選了哪個分類
  const allCount = useMemo(
    () => (category === ALL ? visibleMods : filterMods(data.mods, { category: ALL, filter, q, facet, visibleCatNames, updates: insights.updates, conflicts: insights.conflicts })).length,
    [visibleMods, data.mods, category, filter, q, facet, visibleCatNames, insights.updates, insights.conflicts],
  );

  // 總覽 → 某個遊戲的某個分頁（同一個遊戲直接套用；換遊戲時等切換的重設跑完再套用）
  function applyPendingOpen() {
    const o = pendingOpen.current;
    if (!o) return;
    pendingOpen.current = null;
    if (o.filter) setFilter(o.filter);
    if (o.category) setCategory(o.category);
    if (o.checkUpdates) wantCheck.current = true;
  }
  const wantCheck = useRef(false);
  useEffect(() => {
    if (wantCheck.current && data.gameId === gameId && !busy) { wantCheck.current = false; insights.checkUpdates(); }
  }, [data, gameId, busy]); // eslint-disable-line react-hooks/exhaustive-deps
  const openFromOverview = (g, v, opts = {}) => {
    pendingOpen.current = { filter: opts.filter || (v === 'local' ? 'all' : undefined), category: opts.category, checkUpdates: opts.checkUpdates };
    if (opts.recordsTab) setRecordsTab(opts.recordsTab);
    setView(v);
    if (g === gameId && v === 'local') {
      // 點「15 MOD」就要看到 15 個：之前留著的分類、搜尋、屬性篩選先清掉（換遊戲時本來就會清）
      setCategory(ALL);
      setQuery('');
      setFacet((f) => ({ ...EMPTY_FACET, hasMods: f.hasMods }));
    }
    if (g === gameId) {
      applyPendingOpen();
      // 已經在這一款：資料沒變，不會觸發上面的 effect，直接檢查
      if (wantCheck.current && data.gameId === gameId && !busy) { wantCheck.current = false; insights.checkUpdates(); }
    }
    else setGameId(g);
  };

  openDailyRef.current = (g) => openFromOverview(g, 'daily');

  // 執行會改動 MOD 的操作；做完重新掃描。這次操作有記到復原紀錄的話，訊息旁邊出現「復原」
  const act = async (fn, okMsg, slot) => {
    setBusy(true);
    const start = Date.now() - 50;
    const fixes = fixesNow(scanId);
    try {
      await fn();
      if (okMsg) showToast(okMsg, 'info', null, slot);
    } catch (e) {
      showToast(errText(e), 'error');
    } finally {
      await rescan();
    }
    const top = await api.undoPeek?.(scanId).catch(() => null);
    if (top && !top.gone && top.at >= start) attachToast({ label: '復原', run: undoLast });
    tellFixes(scanId, fixes, showToast);
  };
  const undoLast = async () => {
    setBusy(true);
    const fixes = fixesNow(scanId);
    try {
      const r = await api.undoMod(scanId);
      if (!r) showToast('沒有可以復原的操作');
      else if (r.gone) showToast(`${r.label}不能在這裡復原：${GONE_WHERE[r.gone]}。再按一次 Ctrl+Z 會復原更早的操作`, 'error');
      else if (r.errors.length) showToast(`${r.label}：${r.done ? `復原了 ${r.done} 個，` : '沒有復原：'}${r.errors.length} 個失敗：${r.errors[0]}`, 'error');
      else showToast(`已復原：${r.label}（遊戲內按 F10 重新載入）`);
    } catch (e) {
      showToast(errText(e), 'error');
    } finally {
      await rescan();
    }
    tellFixes(scanId, fixes, showToast);
  };
  const undoRef = useRef(undoLast);
  undoRef.current = undoLast;
  // Ctrl+Z：在本機 MOD 頁復原上一個操作（輸入框裡照常是文字的復原）
  useEffect(() => {
    if (view !== 'local') return undefined;
    const onKey = (e) => {
      if (!(e.ctrlKey || e.metaKey) || e.shiftKey || e.key.toLowerCase() !== 'z') return;
      if (e.target.closest?.('input, textarea, select, .modal')) return;
      e.preventDefault();
      undoRef.current();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [view]);

  // 開關先變，不等掃描；失敗的話重新掃描後會變回來
  const [flip, setFlip] = useState('');
  const shownMods = useMemo(() => (flip ? visibleMods.map((m) => (m.path === flip ? { ...m, enabled: !m.enabled } : m)) : visibleMods), [visibleMods, flip]);
  const toggle = (m) => {
    // 同一個角色同時開兩個造型通常會打架：啟用時直接講。UI、NPC 這類分類本來就會開很多個，不提
    const others = !m.enabled && data.categories.find((c) => c.name === m.category)?.character
      ? data.mods.filter((x) => x.enabled && x.category === m.category && x.path !== m.path) : [];
    const also = m.parentDisabled && !m.enabled ? '。所在的分類停用中，遊戲還是不會載入' : others.length ? `。同角色另有啟用中：${others.slice(0, 2).map((x) => x.name).join('、')}${others.length > 2 ? ` 等 ${others.length} 個` : ''}` : '';
    setFlip(m.path);
    return act(() => api.setEnabled(scanId, m.path, !m.enabled), `${m.enabled ? '已停用' : '已啟用'}：${m.name}（遊戲內按 F10 重新載入）${also}`, 'toggle').finally(() => setFlip(''));
  };
  // 刪除 = 移到資源回收筒（主程序會先跳確認視窗）；按取消就不顯示訊息
  const trash = async (m) => {
    let ok = false;
    await act(async () => { ok = await api.trashMod(scanId, m.path); });
    if (ok) showToast(`已將「${m.name}」移到資源回收筒`);
  };
  const createCat = (c) => act(() => api.createCategory(gameId, c.id), `已建立角色資料夾：${c.nameTw}`);
  const fillCovers = () => act(async () => {
    const n = await api.fillCovers(gameId);
    showToast(n ? `已為 ${n} 個角色資料夾補上 _cover 頭像` : '所有角色資料夾都已有封面');
  });

  const applyMapping = (cat, charId) => act(
    () => api.setMapping(gameId, cat.name, charId),
    charId === null ? `「${cat.name}」改回自動辨識` : charId === '__none__' ? `「${cat.name}」標記為非角色分類` : `「${cat.name}」已手動對應角色`,
  );
  const moveMod = (mod, target, label) => act(() => api.moveToCategory(gameId, mod.path, target), `已將 ${mod.name} 移入「${label}」`);

  const coversToFill = data.categories.filter((c) => !c.hasOwnCover && c.character?.avatar).length;

  // 從電腦拖進來的壓縮檔要放哪：工作 id → { target, explicit }，給安裝確認當預設值（見 InstallDialog）
  const launchBtn = useRef(null);
  const installPlace = useRef(new Map());
  const currentPlace = () => {
    const c = view === 'local' && !isEff ? data.categories.find((x) => x.name === category && !x.virtual) : null;
    return c ? { target: c.character ? `char:${c.character.id}` : `cat:${c.name}` } : null;
  };
  const rememberPlace = (ids, place) => { if (place) for (const id of ids) installPlace.current.set(id?.id || id, place); };
  const installFiles = async (paths, to, targetGameId = gameId) => {
    setDragOver(false);
    setDragGameId('');
    if (!paths.length) return;
    const zips = paths.filter((p) => /\.(zip|7z|rar)$/i.test(p));
    const others = paths.filter((p) => !zips.includes(p)).map((p) => p.split(/[\\/]/).pop());
    if (!zips.length) {
      showToast(others.some((n) => /\.(png|jpe?g|webp|gif)$/i.test(n)) ? '要換預覽圖的話，把圖片拖到那個 MOD 卡片的圖上；安裝只支援 zip / 7z / rar' : '只支援 zip / 7z / rar 壓縮檔', 'error');
      return;
    }
    const gid = targetGameId || gameId;
    const targetGame = state?.games.find((g) => g.id === gid) || game;
    const place = gid === gameId
      ? (to ? { target: to.none ? '' : to.charId ? `char:${to.charId}` : `cat:${to.categoryName}`, explicit: true } : currentPlace())
      : null;
    try {
      const r = await api.installFromPaths(gid, zips);
      rememberPlace(r, place);
      const skip = [others.length && `略過不支援的 ${others.slice(0, 3).join('、')}${others.length > 3 ? ` 等 ${others.length} 個` : ''}`, r.length < zips.length && `${zips.length - r.length} 個讀不到`].filter(Boolean);
      showToast(`準備安裝 ${r.length} 個壓縮檔到「${targetGame?.name}」${skip.length ? `；${skip.join('，')}` : ''}`);
    } catch (e) {
      showToast(errText(e), 'error');
    }
  };
  const pickArchives = async () => {
    const place = currentPlace(); // 選檔視窗開著時可能切走，先記下現在看的是哪個角色
    try {
      const r = await api.pickArchives(gameId);
      rememberPlace(r, place);
      return r;
    } catch (e) {
      showToast(errText(e), 'error');
      return [];
    }
  };
  const onDrop = (e) => {
    e.preventDefault();
    setDragOver(false);
    const files = [...e.dataTransfer.files].map((f) => api.pathForFile(f)).filter(Boolean);
    // 圖片拖到 MOD 卡片的預覽圖上 → 換預覽圖；其他照舊當壓縮檔安裝
    const thumb = e.target.closest?.('[data-mod-path]');
    if (thumb && view === 'local' && files.length === 1 && /\.(png|jpe?g|webp|gif)$/i.test(files[0])) {
      act(async () => { await api.setModPreview(scanId, thumb.dataset.modPath, { path: files[0] }); showToast('已更換預覽圖（舊的 _cover 圖片在資源回收筒）'); });
      return;
    }
    installFiles(files);
  };
  /** 搜尋的角色還沒有 MOD、只對得到一位：直接給去線上找的按鈕 */
  const searchedChar = query && missingChars.length === 1 ? missingChars[0] : null;
  /** 去線上搜這個角色（空字串 = 清掉搜尋） */
  const findOnline = (c) => { setOnlineSeed({ term: c ? c.en || c.name : '', charId: c?.id || '', n: Date.now() }); setView('online'); };
  const catChar = data.categories.find((c) => c.name === category)?.character || null;
  const selectCategory = (name) => {
    setCategory(name);
    if (view !== 'online') return;
    // 線上下載頁也看得到這一欄：點角色就搜那個角色的 MOD，點「全部」清掉搜尋；UI 這類分類沒有對應的搜尋
    const c = data.categories.find((x) => x.name === name)?.character;
    if (c || name === ALL) findOnline(c);
  };
  /** 跳到本機清單裡剛裝好的那個 MOD 所在的分類 */
  const showInstalled = (gid, file) => {
    const norm = (p) => String(p || '').replace(/[\\/]+$/, '').toLowerCase();
    const parts = String(file).split(/[\\/]/);
    const parent = parts.slice(0, -1).join('\\');
    const root = state?.games.find((g) => g.id === gid)?.modsDir;
    const category = norm(parent) === norm(root) ? UNCAT : parts.at(-2);
    if (gid === 'EFMI' && gid === gameId && isEff) {
      // 從 EFF 換到 XXMI 會重設分類：等換完再選
      pendingOpen.current = { filter: 'all', category, afterLoader: true };
      setView('local');
      setQuery('');
      setLoader('xxmi');
      return;
    }
    if (gid === 'EFMI') setLoader('xxmi');
    openFromOverview(gid, 'local', { category });
  };
  // 穩定化 Sidebar 的回呼，讓 Sidebar 的 React.memo 確實生效
  const sbRef = useRef({});
  sbRef.current = { selectCategory, syncChars, fillCovers, createCat, findOnline, installFiles, act, gameId, showToast };
  const sbSetCategory = useCallback((name) => sbRef.current.selectCategory(name), []);
  const sbSyncChars = useCallback(() => sbRef.current.syncChars(), []);
  const sbFillCovers = useCallback(() => sbRef.current.fillCovers(), []);
  const sbCreateCat = useCallback((id) => sbRef.current.createCat(id), []);
  const sbEditCategory = useCallback((c) => setPicker({ mode: 'map', category: c }), []);
  const sbPickMissing = useCallback((c) => sbRef.current.findOnline(c), []);
  const sbDropFiles = useCallback((target, paths) => sbRef.current.installFiles(paths, target), []);
  const sbDropMods = useCallback((target, label, paths) => sbRef.current.act(async () => {
    const r = await api.moveMany(sbRef.current.gameId, paths, target);
    if (r.errors.length) sbRef.current.showToast(`移入「${label}」${r.done} 個，${r.errors.length} 個失敗：${r.errors[0]}`, 'error');
    else sbRef.current.showToast(`已將 ${r.done} 個 MOD 移入「${label}」`);
  }), []);
  const toggleJobsOpen = useCallback(() => setJobsOpen((v) => !v), []);
  const closeJobsPanel = useCallback(() => setJobsOpen(false), []);
  // 開遊戲前先檢查（設定 prelaunchCheck 可以關掉）；XXMI 視窗（gui）不檢查
  const [prelaunch, setPrelaunch] = useState(null);
  // 「先處理」要 LocalView 打開哪個視窗：{ n, gameId, open }，處理過就清掉，切分頁回來才不會又跳出來
  const [fixRequest, setFixRequest] = useState(null);
  const fixSeq = useRef(0);
  // target：檢查視窗或總覽接著按的，要開指定的那一款
  const launchGame = async (gui, { skipCheck = false, randomDone = false, target = gameId, fromOverview = false } = {}) => {
    const tg = state?.games.find((g) => g.id === target);
    let outfit = null; // 這次啟動前換的裝，取消時要改回來
    // 檢查要一下子：途中切到別款就取消，不要跳出別款的視窗，也不要開使用者已經離開的遊戲
    const cancelled = async () => {
      if (fromOverview || gameRef.current === target) return false;
      const note = await cancelNote(api, target, outfit);
      setLaunching(null);
      showToast(note.text, note.kind);
      if (gameRef.current === target) rescan({ silent: true }); // 等的時候又切回來了
      return true;
    };
    // 已經在執行就先問，不要默默再開一次（開遊戲前檢查的對話框接著按的，前面已經問過）
    if (!gui && !skipCheck) {
      setLaunching(target); // 查有沒有在執行要 0.4 秒，按下去就要有反應
      const already = await Promise.resolve(api.gameRunning?.(target)).catch(() => false);
      if (await cancelled()) return;
      if (already && !window.confirm(`「${tg?.name}」已經在執行，還要再啟動一次嗎？`)) { setLaunching(null); return; }
    }
    let rnd = randomDone;
    if (!gui && !skipCheck && state?.settings?.prelaunchCheck !== false && !(target === 'EFMI' && loader === 'eff')) {
      setLaunching(target);
      // 設定成「每次啟動前自動換」的遊戲：先換好再檢查，檢查的才是這次真的會載入的 MOD（換過就不在啟動時再換）
      const auto = state?.settings?.randomOnLaunch?.[target];
      if (auto?.on && !rnd) {
        outfit = await markRandom(api, target, await api.randomOutfit(target, { tag: auto.tag || '', excludeTag: auto.excludeTag || '', onlyActive: Boolean(auto.onlyActive) }).catch((e) => { showToast(`這次沒有隨機換裝：${errText(e)}`, 'error'); return null; }));
        if (await cancelled()) return;
        rnd = true;
        rescan({ silent: true }); // 自己改的，監看不會通知這個視窗
      }
      const r = await api.prelaunchCheck(target).catch(() => null);
      if (await cancelled()) return;
      setLaunching(null);
      // 檢查失敗（null）時不動記住的清單
      const skip = r ? allSeen(target, r) : false;
      if (r?.total && !skip) { setPrelaunch({ ...r, gameId: target, randomDone: rnd }); return; }
      if (skip) showToast(`略過 ${r.total} 個先前選擇不提醒的問題`);
    }
    setLaunching(target);
    let hold = 3000; // 避免連點重複啟動
    try {
      await api.xxmiLaunch(target, { gui, randomDone: rnd });
      // XXMI 開起來到遊戲視窗出現要一陣子，按鈕多鎖一下，免得以為沒反應又按一次
      if (!gui) hold = 15000;
      showToast(gui ? `已開啟 XXMI Launcher（${tg?.short}）` : `已交給 XXMI 啟動「${tg?.name}」，遊戲視窗出現前要等一下`);
    } catch (e) {
      showToast(errText(e), 'error');
    } finally {
      setTimeout(() => setLaunching(null), hold);
    }
  };
  // Ctrl+K 指令面板（任何畫面都能開；再按一次關掉）
  const [showPalette, setShowPalette] = useState(false);
  const [palettePresets, setPalettePresets] = useState([]);
  useEffect(() => {
    if (!showPalette || !gameId || isEff) { setPalettePresets([]); return undefined; }
    let alive = true;
    Promise.resolve(api.presetList?.(gameId)).then((list) => { if (alive) setPalettePresets(Array.isArray(list) ? list : []); }).catch(() => {});
    return () => { alive = false; };
  }, [showPalette, gameId, isEff]);
  useEffect(() => {
    const onKey = (e) => {
      if (!(e.ctrlKey || e.metaKey) || e.shiftKey || e.altKey || e.key.toLowerCase() !== 'k') return;
      e.preventDefault();
      // 對話框裡正在填東西：從面板跳走會直接丟掉，先不開
      if (document.querySelector('.modal-bg:not(.palette-bg) :is(input:not([type=checkbox], [type=radio]), textarea)')) return;
      setShowPalette((v) => !v);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);
  const paletteCommands = () => {
    const out = [];
    const VIEWS = [
      ['local', '本機 MOD', 'local mods'], ['online', '線上下載', 'online gamebanana download'], ['codex', '圖鑑 / 前瞻', 'codex'],
      ['planner', '養成計算', 'planner'], ['gacha', '抽卡紀錄', 'gacha pity 保底'], ['records', '戰績', 'records abyss 深淵 忘卻之庭 式輿 角色'],
      ['blueprint', '藍圖', 'blueprint'], ['map', '互動地圖', 'map'], ['daily', '自動每日', 'daily 執行 每日'],
    ];
    const TOOL = { SRMI: '三月七小助手', ZZMI: '一條龍 onedragon', EFMI: 'maaend' };
    const hasView = (g, v) => (!g.features || g.features.includes(v)) && !((v === 'blueprint' || v === 'map') && g.id !== 'EFMI')
      && !(v === 'daily' && !DAILY_GAMES.has(g.id)) && !(v === 'records' && !RECORD_GAMES.has(g.id));
    const showLocal = (opts = {}) => {
      setView('local');
      setFilter(opts.filter || 'all');
      setCategory(opts.category ?? ALL);
      setQuery(opts.query ?? '');
    };
    out.push({ id: 'v:home', group: '分頁', label: '總覽', keywords: 'home overview', run: () => setView('home') });
    for (const [v, label, kw] of VIEWS) {
      if (!can(v) || ((v === 'blueprint' || v === 'map') && gameId !== 'EFMI') || (v === 'daily' && !DAILY_GAMES.has(gameId)) || (v === 'records' && !RECORD_GAMES.has(gameId))) continue;
      out.push({ id: `v:${v}`, group: '分頁', label, hint: game?.short, keywords: `${kw} ${game?.short || ''} ${v === 'daily' ? TOOL[gameId] : ''}`, run: () => setView(v) });
    }
    // 別款遊戲的分頁：打了字才列，例如「絕區零 抽卡」
    for (const g of state?.games || []) {
      if (g.id === gameId) continue;
      for (const [v, label, kw] of VIEWS) {
        if (hasView(g, v)) out.push({ id: `v:${g.id}:${v}`, group: '其他遊戲', label: `${g.short}：${label}`, hint: g.short, hideWhenEmpty: true, keywords: `${g.name} ${kw} ${v === 'daily' ? TOOL[g.id] : ''}`, run: () => openFromOverview(g.id, v) });
      }
    }
    for (const g of state?.games || []) {
      if (g.id === gameId && !isHome) continue;
      out.push({ id: `g:${g.id}`, group: '切換遊戲', label: g.name, hint: g.short, keywords: `${g.id} ${g.short}`, run: () => { setGameId(g.id); if (isHome) setView('local'); } });
    }
    const A = (id, label, run, keywords = '', hint) => out.push({ id: `a:${id}`, group: '動作', label, keywords, hint, run });
    if (can('gacha') && GACHA_PLAN_GAMES.has(gameId)) A('gachaPlan', '抽卡規劃', () => { setView('gacha'); setGachaPlanReq(Date.now()); }, 'gacha plan odds 機率 存抽 保底 規劃', game?.short);
    if (xxmiOk) A('launch', `啟動${game?.short || '遊戲'}`, () => launchGame(false), 'launch start play 開遊戲');
    if (!isEff) A('updates', '檢查 MOD 更新', () => { showLocal({ filter: 'update' }); insights.checkUpdates().then((n) => { if (!n) setFilter((f) => (f === 'update' ? 'all' : f)); }); }, 'update check gamebanana');
    // EFF 的 MOD 不支援預設組合與隨機換裝（主程序沒有 EFF 的這兩項功能）
    if (!isEff) A('presets', '預設組合', () => { setView('local'); setShowPresets(true); }, 'preset 組合 套用');
    if (!isEff) {
      for (const p of palettePresets) {
        out.push({
          id: `p:${gameId}:${p.id}`, group: '預設組合', label: `套用組合：${p.name}`, hint: `${p.count} 個 MOD`,
          keywords: `preset 組合 套用 ${p.name}`,
          run: () => act(async () => {
            const r = await api.presetApply(gameId, p.id);
            if (r.errors?.length) { showToast(`已套用「${p.name}」，但有 ${r.errors.length} 個 MOD 失敗：${r.errors[0]}`, 'error'); return; }
            showToast(`已套用組合「${p.name}」：啟用 ${r.enabled}、停用 ${r.disabled}${r.missing?.length ? `，${r.missing.length} 個找不到` : ''}（遊戲內按 F10 重新載入）`);
          }),
        });
      }
    }
    if (!isEff) A('random', '隨機換裝', () => {
      const rnd = state?.settings?.randomOnLaunch?.[scanId] || {};
      act(async () => {
        const r = await api.randomOutfit(scanId, { tag: rnd.tag || '', excludeTag: rnd.excludeTag || '', onlyActive: Boolean(rnd.onlyActive) });
        if (r.errors.length) showToast(`換了 ${r.categories} 個角色，${r.errors.length} 個失敗：${r.errors[0]}`, 'error');
        else showToast(r.categories ? `隨機換裝：${r.categories} 個角色，啟用 ${r.enabled}、停用 ${r.disabled}（遊戲內按 F10 重新載入）${skippedNote(r)}` : `沒有可以換的 MOD${skippedNote(r)}`);
      });
    }, 'random 骰子', state?.settings?.randomOnLaunch?.[scanId]?.tag ? `#${state.settings.randomOnLaunch[scanId].tag}` : undefined);
    A('sign', '全部簽到', () => { import('./HoyoDaily.jsx').then((m) => m.signAllGames(showToast)).catch((e) => showToast(errText(e), 'error')); }, 'sign 簽到 每日');
    A('redeem', '兌換碼', () => setShowRedeem(true), 'redeem code 序號 兌換');
    A('undo', '復原上一個操作', () => undoLast(), 'undo ctrl+z');
    A('rescan', '重新掃描 MOD 資料夾', () => rescan(), 'rescan refresh 重新整理');
    A('conflict', '只看有衝突的 MOD', () => showLocal({ filter: 'conflict' }), 'conflict 衝突');
    A('health', 'MOD 健康檢查', () => { setView('local'); setFixRequest({ n: ++fixSeq.current, gameId, open: 'health' }); }, 'health check 檢查 健檢 空間 重複', game?.short);
    A('enabled', '只看啟用中的 MOD', () => showLocal({ filter: 'on' }), 'enabled on');
    A('video', '攻略影片視窗', () => api.videoOpen({ gameId }).catch((e) => showToast(errText(e), 'error')), 'video guide youtube bilibili b站 影片', game?.short);
    A('efEssence', '終末地：基質目標', () => { openCodexSection('weapon'); setGameId('EFMI'); setView('codex'); }, 'essence 基質 武器 詞條 終末地', '終末地');
    A('clearCache', '清除網頁與圖片快取', async () => {
      try {
        const r = await api.storageClearCache();
        showToast(r.skipped ? `已清出 ${fmtSize(r.freed)}（部分開啟中視窗已略過）` : `已清出 ${fmtSize(r.freed)}`);
      } catch (e) { showToast(errText(e), 'error'); }
    }, 'cache clear 快取 空間 清理 瘦身');
    A('settings', '設定', () => setShowSettings(true), 'settings 主題 字體 背景');
    for (const s of sectionsFor(api.lang)) {
      out.push({ id: `s:${s.title}`, group: '設定', label: `設定：${s.label}`, keywords: `${s.title} ${s.keywords}`, hideWhenEmpty: true, run: () => setShowSettings(s.title) });
    }
    A('install', '從壓縮檔安裝 MOD', async () => { const r = await pickArchives(); if (r.length) showToast(`準備安裝 ${r.length} 個壓縮檔`); }, 'install zip 7z rar 安裝', game?.short);
    for (const c of data.categories || []) {
      if (c.virtual) continue;
      out.push({
        id: `c:${c.name}`, group: '角色 / 分類', label: c.displayName || c.name, hint: `${c.enabled}/${c.total}`, hideWhenEmpty: true,
        keywords: `${c.name} ${c.character?.en || ''}`, run: () => showLocal({ category: c.name }),
      });
    }
    for (const m of data.mods || []) {
      out.push({
        id: `m:${m.path}`, group: 'MOD', label: m.name, hint: `${m.categoryTw || m.category}${inGame(m) ? ' · 啟用中' : ''}`, hideWhenEmpty: true,
        keywords: `${m.category} ${(m.tags || []).map((t) => `#${t}`).join(' ')} ${m.note || ''} ${m.searchText || ''}`,
        run: () => showLocal({ category: m.category, query: nameQuery(m.name) }),
        altRun: () => toggle(m),
        altHint: m.enabled ? 'Shift+Enter 直接停用' : 'Shift+Enter 直接啟用',
      });
    }
    return out;
  };
  useAppearance({ theme: state?.settings?.theme, fontSize: state?.settings?.fontSize });
  // 第一次使用：還沒看過導引、而且一個遊戲的 Mods 資料夾都找不到時自動跳出
  const [welcome, setWelcome] = useState(false);
  const welcomeChecked = useRef(false);
  useEffect(() => {
    if (!state || welcomeChecked.current) return;
    welcomeChecked.current = true;
    if (!state.settings.onboarded && !state.games.some((g) => g.available)) setWelcome(true);
  }, [state]);
  const gameNames = Object.fromEntries((state?.games || []).map((g) => [g.id, g.short]));

  if (!state) return <div className="loading">載入中…</div>;
  const totalOn = data.mods.filter(inGame).length;
  // 自訂背景：遮罩 0–95% 對應面板不透明度；模糊時把圖放大一點，避免邊緣透出底色
  const bgImage = state.settings.bgImage;
  // 開著哪些對話框：變了就清掉對話框區的錯誤（關掉壞掉的那個後其他對話框照常能開）
  const dialogKey = [installing?.id, keysFor?.path, picker?.mode, showPresets, showSettings, Boolean(prelaunch), welcome, showPalette, showRedeem].join('|');
  const bgDim = (state.settings.bgDim ?? BG_DEFAULTS.bgDim) / 100;
  const bgBlur = state.settings.bgBlur ?? BG_DEFAULTS.bgBlur;
  const bgVars = bgImage ? {
    '--glass': (0.35 + bgDim * 0.6).toFixed(3),
    '--glass-card': Math.min(0.97, 0.5 + bgDim * 0.5).toFixed(3),
    '--tint': (bgDim * 0.55).toFixed(3),
  } : undefined;

  const isHome = view === 'home';
  return (
    <div
      className={`app ${bgImage ? 'has-bg' : ''} ${dragOver ? 'drag' : ''} ${isHome || view === 'planner' || view === 'gacha' || view === 'records' || view === 'blueprint' || view === 'daily' || view === 'codex' || view === 'map' ? 'no-cats' : ''}`}
      onDragOver={(e) => { if (e.dataTransfer.types.includes('Files')) { e.preventDefault(); setDragOver([...e.dataTransfer.items].every((i) => i.type.startsWith('image/')) ? 'image' : 'file'); } }}
      onDragLeave={(e) => { if (e.currentTarget === e.target || !e.relatedTarget) setDragOver(false); }}
      onDrop={onDrop}
      style={bgVars}
    >
      {bgImage && (
        <>
          <div className="app-bg" style={{ backgroundImage: `url("${img(bgImage)}")`, inset: -bgBlur * 2, filter: bgBlur ? `blur(${bgBlur}px)` : undefined }} />
          <div className="app-bg-tint" />
        </>
      )}
      {dragOver && (
        <div className="drop-hint">
          {dragOver === 'image'
            ? '放到 MOD 卡片的圖上，就會換成這張預覽圖'
            : isHome
              ? `拖到左側遊戲圖示上選擇目標遊戲，或直接放開以安裝到「${game?.name}」（zip / 7z / rar）`
              : `放開以安裝到「${game?.name}」（zip / 7z / rar），拖到左側角色或遊戲圖示上可以直接指定`}
        </div>
      )}
      <nav className="games">
        <div className="brand">Mod<span>Hub</span></div>
        <button className={`game home-btn ${isHome ? 'active' : ''}`} onClick={() => setView('home')} title="所有遊戲的 MOD、更新、卡池與保底">
          <span className="home-ico" aria-hidden="true">⌂</span>
          <span className="game-id">總覽</span>
        </button>
        {state.games.map((g) => (
          <button key={g.id} className={`game ${!isHome && g.id === gameId ? 'active' : ''} ${g.available ? '' : 'missing'} ${dragGameId === g.id ? 'drop-over' : ''}`}
            onClick={() => { setGameId(g.id); if (isHome) setView('local'); }}
            onDragOver={(e) => { if ([...(e.dataTransfer?.types || [])].includes('Files')) { e.preventDefault(); e.stopPropagation(); e.dataTransfer.dropEffect = 'copy'; if (dragGameId !== g.id) setDragGameId(g.id); } }}
            onDragLeave={(e) => { if (!e.currentTarget.contains(e.relatedTarget) && dragGameId === g.id) setDragGameId(''); }}
            onDrop={(e) => {
              if (![...(e.dataTransfer?.types || [])].includes('Files')) return;
              e.preventDefault();
              e.stopPropagation();
              setDragGameId('');
              const files = [...e.dataTransfer.files].map((f) => api.pathForFile(f)).filter(Boolean);
              installFiles(files, null, g.id);
            }}
            title={`${g.name}${g.available ? '' : `（找不到 ${g.modsDir}）`}`}>
            {g.logo
              ? <img className="game-logo" src={img(g.logo)} alt={g.name} draggable="false" />
              : <span className={`game-logo game-badge badge-${g.id.toLowerCase()}`} title="找不到 XXMI Launcher 的遊戲圖塊，請在設定確認 XXMI 資料夾">{g.short}</span>}
            <span className="game-id">{g.short}</span>
          </button>
        ))}
        <div className="spacer" />
        <JobsButton open={jobsOpen} onToggle={toggleJobsOpen} />
        <button className="game settings-btn" onClick={() => setShowPalette(true)} title="指令面板：切遊戲、跳分頁、找角色或 MOD、執行動作（Ctrl+K）">🔍 搜尋</button>
        <button className="game settings-btn" onClick={() => setShowSettings(true)}>⚙ 設定</button>
      </nav>

      {!isHome && (
        <Sidebar
          game={game} gameId={gameId} isEff={isEff} setLoader={setLoader} data={data} totalOn={totalOn} visibleCount={allCount}
          syncing={syncing} busy={busy} coversToFill={coversToFill} syncChars={sbSyncChars} fillCovers={sbFillCovers}
          sort={sort} setSort={setSort} facet={facet} setFacet={setFacet} facetOptions={facetOptions} facetActive={facetActive}
          category={category} setCategory={sbSetCategory} charCats={charCats} otherCats={otherCats}
          missingChars={missingChars} showMissing={showMissing} setShowMissing={setShowMissing} createCat={sbCreateCat}
          onEditCategory={sbEditCategory}
          conflictsByCat={insights.conflictsByCat}
          onPickMissing={sbPickMissing}
          onDropFiles={isEff ? null : sbDropFiles}
          onDropMods={isEff ? null : sbDropMods}
        />
      )}

      <main className="main">
        {isHome ? <PageBoundary label="首頁總覽" resetKey="home"><Suspense fallback={<div className="lazy-loading">載入中…</div>}><Overview memo={overviewMemo} onOpen={openFromOverview} showToast={showToast} xxmiOk={xxmiOk} launching={launching} onLaunch={(gid) => launchGame(false, { target: gid, fromOverview: true })} /></Suspense></PageBoundary> : (
        <>
        <div className="viewtabs">
          <button className={view === 'local' ? 'active' : ''} onClick={() => setView('local')}>本機 MOD{insights.updateCount ? <span className="tab-badge" title="可以更新的 MOD">{insights.updateCount}</span> : null}</button>
          <button className={view === 'online' ? 'active' : ''} onClick={() => setView('online')}>線上下載</button>
          <button className={view === 'codex' ? 'active' : ''} onClick={() => setView('codex')}>圖鑑 / 前瞻</button>
          <button className={view === 'planner' ? 'active' : ''} onClick={() => setView('planner')}>養成計算</button>
          {can('gacha') && <button className={view === 'gacha' ? 'active' : ''} onClick={() => setView('gacha')}>抽卡紀錄</button>}
          {RECORD_GAMES.has(gameId) && <button className={view === 'records' ? 'active' : ''} onClick={() => setView('records')}>戰績</button>}
          {gameId === 'EFMI' && <button className={view === 'blueprint' ? 'active' : ''} onClick={() => setView('blueprint')}>藍圖</button>}
          {gameId === 'EFMI' && <button className={view === 'map' ? 'active' : ''} onClick={() => setView('map')}>互動地圖</button>}
          {DAILY_GAMES.has(gameId) && <button className={view === 'daily' ? 'active' : ''} onClick={() => setView('daily')}>自動每日</button>}
          <div className="spacer" />
          <button className="btn small" onClick={async () => { const r = await pickArchives(); if (r.length) showToast(`準備安裝 ${r.length} 個壓縮檔`); }}>📦 從壓縮檔安裝</button>
          {xxmiOk === false && (
            <button className="btn small" onClick={() => setShowSettings(true)} title="找不到 XXMI Launcher.exe，所以不能從這裡啟動遊戲。請確認「XXMI Launcher 資料夾」">找不到 XXMI · 去設定</button>
          )}
          {xxmiOk && (
            <span className="launch-group">
              <button className="btn small primary" ref={launchBtn} onClick={() => launchGame(false)} disabled={Boolean(launching)}
                title="與 XXMI 的 Quick Start 捷徑相同：載入 MOD 並啟動遊戲">{launching === gameId ? '啟動中…' : `▶ 啟動${game?.short || ''}`}</button>
              <button className="btn small" onClick={() => launchGame(true)} disabled={Boolean(launching)} title="開啟 XXMI Launcher 視窗">XXMI</button>
            </span>
          )}
        </div>
        <PageBoundary label={VIEW_LABEL[view] || '這個分頁'} resetKey={`${gameId}:${view}`}>
        <Suspense fallback={<div className="lazy-loading">載入中…</div>}>
        {mapOpened && gameId === 'EFMI' && (
          <div className="map-host" style={{ display: view === 'map' ? 'flex' : 'none' }}><MapView gameId="EFMI" /></div>
        )}
        {view === 'map' && gameId === 'EFMI' ? null : view === 'daily' && gameId === 'SRMI' ? (
          <M7aDaily key={gameId} showToast={showToast} onOpenPlanner={() => setView('planner')} />
        ) : view === 'daily' && gameId === 'ZZMI' ? (
          <AutoDaily showToast={showToast} onOpenPlanner={() => setView('planner')} />
        ) : view === 'daily' && gameId === 'EFMI' ? (
          <MaaEndDaily key={gameId} showToast={showToast} onPickWeapons={() => { openCodexSection('weapon'); setView('codex'); }} onOpenPlanner={() => setView('planner')} />
        ) : view === 'blueprint' && gameId === 'EFMI' ? (
          <Blueprint showToast={showToast} />
        ) : view === 'records' && RECORD_GAMES.has(gameId) ? (
          <Records
            key={gameId}
            gameId={gameId}
            gameName={game?.name || ''}
            showToast={showToast}
            categories={data.categories}
            onShowLocal={(name) => openFromOverview(gameId, 'local', { category: name })}
            onFindMods={(term) => { setOnlineSeed({ term, n: Date.now() }); setView('online'); }}
            onOpenPlanner={(key) => { plannerFocus.current = key; setView('planner'); }}
          />
        ) : view === 'gacha' ? (
          <Gacha gameId={gameId} gameName={game?.name || ''} showToast={showToast} planReq={gachaPlanReq} />
        ) : view === 'planner' ? (
          <Planner gameId={gameId} gameName={game?.name || ''} showToast={showToast} focusKey={plannerFocus} onOpenDaily={() => setView('daily')} />
        ) : view === 'codex' ? (
          <Codex
            gameId={gameId}
            gameName={game?.name || ''}
            categories={data.categories}
            onShowLocal={(name) => openFromOverview(gameId, 'local', { category: name })}
            onFindMods={(term) => { setOnlineSeed({ term, n: Date.now() }); setView('online'); }}
            onOpenPlanner={(key) => { plannerFocus.current = key; setView('planner'); }}
            onOpenDaily={() => setView('daily')}
          />
        ) : view === 'online' ? (
          <Online gameId={gameId} characters={data.allCharacters || []} showAdult={showAdult} setShowAdult={setShowAdult} showToast={showToast} seed={onlineSeed} memo={onlineMemo} onShowInstalled={showInstalled} onOpenSettings={(s) => setShowSettings(s)} onOpenJobs={() => setJobsOpen(true)} />
        ) : (
          <LocalView
            key={scanId} memo={localMemo.current}
            gameId={gameId} scanId={scanId} isEff={isEff} data={data} busy={busy} visibleMods={shownMods}
            query={query} setQuery={setQuery} filter={filter} setFilter={setFilter} modSort={modSort} setModSort={setModSort}
            rescan={rescan} setShowPresets={setShowPresets} onShowSettings={(s) => setShowSettings(s || true)} showToast={showToast}
            act={act} setPicker={setPicker} setKeysFor={setKeysFor} setCategory={setCategory}
            toggle={toggle} trash={trash} moveMod={moveMod} insights={insights}
            settings={state?.settings || {}} gameName={game?.short || ''}
            onSaveSettings={async (patch) => { await api.saveSettings(patch); await loadState(); }}
            category={category} xxmiOk={xxmiOk} onOpenXxmi={() => launchGame(true)}
            findOnline={searchedChar ? { name: searchedChar.nameTw, open: () => findOnline(searchedChar) } : catChar && !query ? { name: catChar.nameTw, open: () => findOnline(catChar) } : null}
            facetActive={facetActive} onClearFacet={() => setFacet((f) => ({ ...EMPTY_FACET, hasMods: f.hasMods }))}
            fixRequest={fixRequest} onFixHandled={() => setFixRequest(null)}
            onOpenOnline={() => setView('online')} onShowWelcome={() => setWelcome(true)}
          />
        )}
        </Suspense>
        </PageBoundary>
        </>
        )}
      </main>

      <JobsPanel open={jobsOpen} onClose={closeJobsPanel} gameNames={gameNames} onInstall={openInstall} onDismiss={(j) => api.cancelJob(j.id)} onShowInstalled={showInstalled} />

      <PageBoundary label="對話框" floating resetKey={dialogKey}
        onClose={() => { setInstalling(null); setKeysFor(null); setPicker(null); setShowPresets(false); setShowSettings(false); setPrelaunch(null); setWelcome(false); setShowPalette(false); setShowRedeem(false); }}>
      <Suspense fallback={null}>
      {installing && (
        <InstallDialog
          key={installing.id}
          job={installing} place={installPlace.current.get(installing.id)}
          characters={installing.gameId === data.gameId ? data.allCharacters || [] : []}
          categories={installing.gameId === data.gameId ? data.categories : []}
          onClose={() => { rememberLater(installing.id); setInstalling(null); }}
          onDone={(p, fixes) => {
            const doneId = installing.id;
            const doneGame = installing.gameId;
            // 整條路徑太長又看不出重點：講名稱和分類，並可以直接跳過去看（裝到 EFF 的不在這個清單）
            const [folder, mod] = String(p).split(/[\\/]/).slice(-2);
            const gameDir = state?.games.find((g) => g.id === doneGame)?.modsDir || '';
            const inMods = Boolean(gameDir) && String(p).toLowerCase().startsWith(gameDir.toLowerCase());
            const place = inMods && String(p).split(/[\\/]/).length > gameDir.split(/[\\/]/).length + 1 ? data.categories.find((c) => c.name === folder)?.displayName || folder : '';
            const modName = mod.replace(/^DISABLED_/i, '');
            showToast(`${place ? `已安裝「${modName}」到 ${place}` : `已安裝「${modName}」`}（遊戲內按 F10 重新載入）`, 'info', inMods ? { label: '在清單裡看', plain: true, run: () => showInstalled(doneGame, p) } : null);
            tellFixes(doneGame, fixes, showToast);
            if (doneGame === gameId) rescan();
            // 連續安裝接力：還有其他待安裝（未按稍後）的工作時自動接開下一個
            const later = laterIds();
            const next = jobsRef.current.find((x) => x.id !== doneId && x.status === 'ready' && !later.includes(x.id));
            if (next) openInstall(next);
            else setInstalling(null);
          }}
        />
      )}

      {keysFor && <KeysDialog gameId={scanId} mod={keysFor} onClose={() => setKeysFor(null)} />}

      {picker && (
        <Picker
          picker={picker}
          characters={data.allCharacters || []}
          categories={data.categories.filter((c) => !c.virtual)}
          onClose={() => setPicker(null)}
          onMap={(charId) => { applyMapping(picker.category, charId); setPicker(null); }}
          onMove={(target, label) => {
            if (picker.mods) {
              const mods = picker.mods;
              act(async () => {
                const r = await api.moveMany(gameId, mods.map((m) => m.path), target);
                if (r.errors.length) showToast(`移入「${label}」${r.done} 個，${r.errors.length} 個失敗：${r.errors[0]}`, 'error');
                else showToast(`已將 ${r.done} 個 MOD 移入「${label}」`);
              });
            } else moveMod(picker.mod, target, label);
            setPicker(null);
          }}
        />
      )}

      {showPresets && (
        <Presets
          gameId={gameId}
          gameName={game?.name || ''}
          enabledCount={data.mods.filter((m) => m.enabled).length} // 組合記的是 MOD 自己的開關，和分類有沒有停用無關
          mods={data.gameId === gameId ? data.mods : []}
          showToast={showToast}
          onClose={() => setShowPresets(false)}
          onApplied={(p, r, fixes) => {
            setShowPresets(false);
            const parts = [`啟用 ${r.enabled}`, `停用 ${r.disabled}`];
            if (r.missing.length) parts.push(`${r.missing.length} 個找不到`);
            if (r.errors.length) showToast(`已套用「${p.name}」，但有 ${r.errors.length} 個 MOD 失敗：${r.errors[0]}`, 'error');
            else showToast(`已套用「${p.name}」：${parts.join('、')}（遊戲內按 F10 重新載入）`);
            if (r.enabled || r.disabled) attachToast({ label: '復原', run: undoLast });
            tellFixes(gameId, fixes, showToast);
            rescan();
          }}
        />
      )}

      {showSettings && (
        <Settings gameId={gameId} settings={state.settings} onClose={() => setShowSettings(false)} section={typeof showSettings === 'string' ? showSettings : null}
          onShowWelcome={() => { setShowSettings(false); setWelcome(true); }}
          onOpenDaily={(g) => { setShowSettings(false); openFromOverview(g, 'daily'); }}
          onBgChange={(ns) => setState((s) => ({ ...s, settings: ns }))}
          onSave={async (patch) => { await api.saveSettings(patch); await loadState(); setShowSettings(false); rescan(); }} />
      )}

      {prelaunch && (
        <PrelaunchDialog result={prelaunch} gameName={state.games.find((g) => g.id === prelaunch.gameId)?.short || ''}
          onClose={() => { setPrelaunch(null); launchBtn.current?.focus(); }} // 檢查時按鈕是停用的，焦點已經掉了，要自己放回去
          onLaunch={(remember) => {
            const r = prelaunch;
            if (remember) saveSeen(r.gameId, problemKeys(r));
            setPrelaunch(null);
            launchGame(false, { skipCheck: true, randomDone: r.randomDone, target: r.gameId });
          }}
          onFix={(remember) => {
            const r = prelaunch;
            if (remember) saveSeen(r.gameId, problemKeys(r));
            setPrelaunch(null);
            const open = r.issues.length ? 'health' : r.conflicts.length ? 'conflicts' : null;
            // 和總覽跳過來一樣：分類、搜尋、篩選清掉，不然要處理的 MOD 可能被濾掉看不到
            openFromOverview(r.gameId, 'local', { filter: open ? 'all' : 'update' });
            if (open) setFixRequest({ n: ++fixSeq.current, gameId: r.gameId, open });
          }}
          onDisableCheck={async () => {
            const { randomDone: done, gameId: target } = prelaunch;
            setPrelaunch(null);
            await api.saveSettings({ prelaunchCheck: false }).catch((e) => showToast(`設定存檔失敗：${errText(e)}`, 'error'));
            await loadState();
            showToast('已關閉開遊戲前檢查（可以在「設定 → 啟動遊戲」再打開）');
            launchGame(false, { skipCheck: true, randomDone: done, target });
          }} />
      )}

      {welcome && (
        <Welcome onClose={() => setWelcome(false)}
          onDone={async (patch) => {
            setWelcome(false);
            await api.saveSettings(patch).catch((e) => showToast(`設定存檔失敗：${errText(e)}`, 'error'));
            await loadState();
            rescan();
            if (patch.xxmiRoot) showToast(`已改用 XXMI 資料夾：${patch.xxmiRoot}`);
          }} />
      )}

      {showRedeem && <RedeemDialog initialGame={isHome ? undefined : gameId} onClose={() => setShowRedeem(false)} showToast={showToast} onOpenRecords={(g) => openFromOverview(g, 'records')} />}

      {showPalette && <CommandPalette commands={paletteCommands()} onClose={() => setShowPalette(false)} note={game ? `角色與 MOD 只搜目前的遊戲（${game.short}）` : ''} />}
      </Suspense>
      </PageBoundary>

      <AutoUpdateBar />

      <div className="toasts" aria-live="polite">
        {toasts.map((t) => (
          <div key={t.id} className={`toast ${t.kind}`} role={t.kind === 'error' ? 'alert' : undefined}>
            {t.msg}
            {t.action && <button className="toast-action" onClick={() => { dismissToast(t.id); if (!t.action.plain) showToast('復原中…'); t.action.run(); }}>{t.action.label}{t.action.plain ? '' : '（Ctrl+Z）'}</button>}
            {t.kind === 'error' && <button className="toast-close" onClick={() => dismissToast(t.id)} title="關閉這則訊息" aria-label="關閉這則訊息">✕</button>}
          </div>
        ))}
      </div>
    </div>
  );
}

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { UPDATES_CHECKED } from '../lib/events.js';
import { api, errText } from '../common.jsx';

/**
 * 本機 MOD 的附加資訊：
 * - updates：檢查更新的結果（Map 路徑 → { hasUpdate, remoteVersion, … }），切遊戲時讀上次的結果
 * - conflicts：啟用中 MOD 的 hash 衝突（Map 路徑 → [其他 MOD]），每次掃描後在背景重算
 */
export default function useModInsights({ gameId, scanId, data, showToast, attachToast }) {
  const [updates, setUpdates] = useState({ checkedAt: 0, results: {} });
  const [checking, setChecking] = useState(null); // { done, total } | null
  const [conflicts, setConflicts] = useState({ pairs: [], byMod: {}, pending: true });
  const scan = data.scanSeq ?? data; // 第幾次掃描：之後補上按鍵數不算新的掃描，不用再算一次衝突、讀一次更新
  const gameRef = useRef(gameId);
  gameRef.current = gameId;

  // 切遊戲、或掃描結果變了（例如剛更新完一個 MOD）→ 重讀上次檢查的結果
  useEffect(() => { setUpdates({ checkedAt: 0, results: {} }); }, [gameId]);
  useEffect(() => {
    if (!gameId || data.gameId !== gameId) return undefined; // 還沒掃完：等清單出來再讀，切一次遊戲只讀一次
    let alive = true;
    api.updatesGet(gameId, true).then((r) => { if (alive && gameRef.current === gameId) setUpdates(r); }).catch(() => {});
    return () => { alive = false; };
  }, [gameId, data.gameId, scan]);

  useEffect(() => {
    setChecking(null);
    return api.onUpdatesProgress((p) => { if (p.gameId === gameRef.current) setChecking({ done: p.done, total: p.total }); });
  }, [gameId]);

  /** @returns 有更新的數量 */
  const checkUpdates = useCallback(async () => {
    const g = gameRef.current;
    let found = 0;
    setChecking({ done: 0, total: 0 });
    try {
      const r = await api.updatesCheck(g);
      if (g !== gameRef.current) return;
      setUpdates(r);
      const list = Object.values(r.results);
      const n = list.filter((x) => x.hasUpdate).length;
      found = n;
      const failed = list.filter((x) => x.error && !x.offline).length;
      const offline = list.filter((x) => x.offline).length;
      if (!list.length) showToast('沒有可以檢查的 MOD：只有從 ModHub「線上下載」安裝的 MOD 會記錄來源');
      else {
        const same = list.filter((x) => x.pageUpdated && x.state === 'same').length;
        const parts = [n ? `${n} 個有更新` : '', same ? `${same} 個只有頁面更新、你的檔案沒變` : '', failed ? `${failed} 個查不到（可能已下架）` : '', offline ? `${offline} 個連不上，請稍後再查` : '', !n && failed + offline < list.length ? `${failed + offline ? '其他' : ''}都是最新版` : ''].filter(Boolean);
        showToast(`檢查了 ${list.length} 個 MOD：${parts.join('，')}`, failed + offline && !n ? 'error' : 'info');
      }
    } catch (e) {
      showToast(`檢查更新失敗：${errText(e)}`, 'error');
    } finally {
      if (g === gameRef.current) setChecking(null);
    }
    return found;
  }, [showToast]);

  /** 重讀檢查結果（連結來源、按更新才發現檔案沒變之後） */
  const reloadUpdates = useCallback(() => {
    const g = gameRef.current;
    return api.updatesGet(g).then((r) => { if (g === gameRef.current) setUpdates(r); }).catch(() => {});
  }, []);
  useEffect(() => {
    window.addEventListener(UPDATES_CHECKED, reloadUpdates);
    return () => window.removeEventListener(UPDATES_CHECKED, reloadUpdates);
  }, [reloadUpdates]);

  /** 略過這一版更新：作者再更新時才會再提醒 */
  const skipUpdate = async (m) => {
    const g = gameId;
    const set = async (on) => { const r = await api.updatesSkip(g, m.path, on); if (g === gameRef.current) setUpdates(r); };
    try {
      await set(true);
      showToast(`「${m.name}」略過這一版，作者再更新時才會提醒`);
      attachToast?.({ label: '取消略過', plain: true, run: () => set(false).catch((e) => showToast(errText(e), 'error')) });
    } catch (e) { showToast(errText(e), 'error'); }
  };

  // 衝突偵測：掃描結果出來後再算（讀 ini 比較慢，不擋住清單顯示）
  useEffect(() => {
    if (!scanId || data.gameId !== gameId || data.missing) { setConflicts({ pairs: [], byMod: {}, pending: !data.missing }); return undefined; }
    let alive = true;
    const t = setTimeout(() => {
      api.modConflicts(scanId, true).then((r) => { if (alive) setConflicts(r); }).catch(() => { if (alive) setConflicts({ pairs: [], byMod: {} }); });
    }, 150);
    return () => { alive = false; clearTimeout(t); };
  }, [scanId, gameId, data.gameId, data.missing, scan]);

  const updateMap = useMemo(() => new Map(Object.entries(updates.results || {})), [updates]);
  // 卡片、分類上的「!」與「只看有衝突」只算嚴重的；只重疊一兩個部位的在衝突清單裡另外列
  const conflictMap = useMemo(() => new Map(Object.entries(conflicts.byMod || {})
    .map(([p, list]) => [p, list.filter((c) => c.major !== false)]).filter(([, list]) => list.length)), [conflicts]);
  // 分類 → 有衝突的 MOD 數（左側分類的「!」）
  const conflictsByCat = useMemo(() => {
    const m = new Map();
    for (const mod of data.mods || []) if (conflictMap.get(mod.path)?.length) m.set(mod.category, (m.get(mod.category) || 0) + 1);
    return m;
  }, [data.mods, conflictMap]);

  return {
    updates: updateMap,
    updatesCheckedAt: updates.checkedAt,
    updateCount: (data.mods || []).filter((m) => updateMap.get(m.path)?.hasUpdate).length,
    checking,
    checkUpdates,
    reloadUpdates,
    skipUpdate,
    conflicts: conflictMap,
    conflictPairs: conflicts.pairs || [],
    conflictsPending: Boolean(conflicts.pending), // 第一次還沒算完：不能說成「沒有衝突」
    libraries: conflicts.libraries || [], // 缺少的前置 MOD（見 mod-health.cjs checkLibraries）
    conflictsByCat,
  };
}

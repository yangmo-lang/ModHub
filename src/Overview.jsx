import { locale, ts } from './i18n/index.js';
import React, { useEffect, useRef, useState } from 'react';
import { api, errText, img } from './common.jsx';
import { ago } from './hooks.js';
import GiToday from './GiToday.jsx';
import ChallengeBrief from './ChallengeBrief.jsx';
import { bannerGoneDays, staleNotice } from './lib/gachaStale.js';
import { UPDATES_CHECKED } from './lib/events.js';
import { HoyoBar, HoyoSection, signGame, useHoyoDaily } from './HoyoDaily.jsx';
import { sameGameDay } from './lib/gameDay.js';
import { openCodexSection } from './lib/codexSection.js';
import GachaGap from './GachaGap.jsx';
import DailyChain, { useDailyChain } from './DailyChain.jsx';

/** 保底進度條 */
function Pity({ p }) {
  const pct = Math.min(100, Math.round((p.pity / p.pityMax) * 100));
  return (
    <div className="ov-pity" title={`距離保底 ${p.pityMax - p.pity} 抽${p.banner ? ` · 本期已抽 ${p.banner.paid}/${p.banner.max}` : ''}`}>
      <span className="ov-pity-label">{p.label}</span>
      <div className={`ov-bar ${pct >= 75 ? 'hot' : ''}`}><i style={{ width: `${pct}%` }} /></div>
      <span className="ov-pity-num">{p.pity}<small>/{p.pityMax}</small></span>
    </div>
  );
}

/** 保底要列的卡池。終末地武器每池各自保底，結束的池墊多少都沒用：只留最近抽的那一池，太久沒抽就不列 */
export function pityPools(pools, now = Date.now()) {
  const list = (pools || []).filter((p) => p.pityMax && p.total > 0);
  const isWeapon = (p) => /^weapon:/.test(p.pool || '');
  const latest = list.filter(isWeapon).reduce((a, p) => (!a || (p.last || 0) > (a.last || 0) ? p : a), null);
  return list.filter((p) => !isWeapon(p) || (p === latest && !bannerGoneDays(p.pool, p.last, now)))
    .map((p) => (p.banner && bannerGoneDays(p.pool, p.last, now) ? { ...p, banner: null } : p)); // 「本期已抽」不帶到新卡池
}

/** 今天執行的結果；不是今天或沒有紀錄可讀的工具回傳 null */
export function dailyResultText(r) {
  if (!r || !sameGameDay(r.startedAt)) return null;
  if (r.running) return { text: '執行中' };
  if (r.none) return { text: '今天啟動過，但沒有執行紀錄', bad: true };
  const hint = r.hint ? `；${r.hint}` : ''; // 工具自己的提醒，和失敗是兩回事
  if (!r.fail && !r.notrun) return { text: `${r.ok ? `今天完成 ${r.ok} 項` : '今天的項目先前都已完成'}${hint}` };
  const names = (r.failed || []).slice(0, 2).join('、');
  const failed = !r.fail ? '' : `、失敗 ${r.fail}${names ? `：${names}${r.fail > 2 ? '…' : ''}` : ''}${r.note ? `（${r.note}）` : ''}`; // note：看得出來的原因
  return { text: `今天成功 ${r.ok}${r.notrun ? `、沒執行 ${r.notrun}` : ''}${failed}${hint}`, bad: true };
}

function dailyText(d) {
  if (!d) return null;
  if (!d.scheduled) return `${d.tool}：沒有設定定時`;
  const ranToday = sameGameDay(d.lastRunAt); // lastKey 只代表定時到過，排隊後沒跑成也會有
  // chain = 被依序執行接手後排第幾個（0 = 這次排不進去）
  const when = d.chain === undefined ? `每天 ${d.time}` : d.chain ? `依序執行 ${d.time} 開始，第 ${d.chain} 個` : `依序執行 ${d.time}，但這一套不會執行`;
  return `${d.tool}：${when}${ranToday && !dailyResultText(d.result) ? ' · 今天已執行' : ''}`;
}

// 這些是每週或累積型的進度，不算「今天沒做」
const NOT_DAILY = /本週|每週|模擬宇宙|懸賞/;

/**
 * 今天還沒做的事：簽到、便籤上的每日項目、滿了的體力與派遣、自動每日沒跑或有失敗
 * 只列讀得到而且確定的；沒登入、讀取失敗、昨天以前的舊便籤都不猜
 * @returns { todos: [{ key, gameId, text, view?（點了切到哪個分頁）, sign?（點了直接簽到） }], known: 有沒有任何可以判斷的來源 }
 */
export function todayTodos(games, { sign, notes } = {}, now = new Date()) {
  const todos = [];
  let known = false;
  for (const g of games || []) {
    const add = (id, text, view, more) => todos.push({ key: `${g.id}:${id}`, gameId: g.id, text, view, ...more });
    const s = sign?.games?.[g.id];
    if (s && s.loggedIn !== false && !s.error && typeof s.signed === 'boolean') {
      known = true;
      if (!s.signed) add('sign', '簽到', undefined, { sign: true });
    }
    const n = notes?.[g.id];
    if (n?.loggedIn && !n.error && (!n.stale || sameGameDay(n.stale.at, now))) {
      known = true;
      for (const it of n.items || []) if (!it.done && !NOT_DAILY.test(it.label)) add(it.label, `${it.label} ${it.value}`, g.daily ? 'daily' : undefined); // 有自動每日的可以直接去跑
      if (n.stamina?.max > 0 && (!n.stamina.fullAt || n.stamina.fullAt <= now.getTime())) add('stamina', `${n.stamina.label}已滿`);
      if (n.expeditions?.total > 0 && n.expeditions.done >= n.expeditions.total) add('expedition', '派遣可領取');
    }
    const d = g.daily;
    if (d) {
      const r = d.result && sameGameDay(d.result.startedAt, now) ? d.result : null;
      if (d.scheduled || r) known = true;
      if (r && !r.running && (r.none || r.fail || r.notrun)) add('daily', `${d.tool}有沒完成的項目`, 'daily');
      else if (r && !r.running && r.hint) add('activity', r.hint, 'daily');
      else if (!r && d.scheduled && !sameGameDay(d.lastRunAt, now)) add('daily', `${d.tool}還沒跑（定時 ${d.time}）`, 'daily');
    }
  }
  return { todos, known };
}

function TodayBar({ games, hoyo, onOpen, showToast }) {
  const [signing, setSigning] = useState('');
  const { todos, known } = todayTodos(games, { sign: hoyo.sign, notes: hoyo.notes });
  if (!known) return null;
  const act = async (t) => {
    if (!t.sign) { onOpen(t.gameId, t.view); return; }
    setSigning(t.gameId);
    await signGame(t.gameId, showToast);
    setSigning('');
    hoyo.reload();
  };
  // 體力、派遣要進遊戲處理，沒有可以按的動作：不要做成按鈕
  const chip = (t) => (t.sign || t.view
    ? <button key={t.key} type="button" className="hoyo-chip todo" disabled={t.sign && Boolean(signing)} onClick={() => act(t)} title={t.sign ? '按一下就簽到' : '去「自動每日」'}>{t.sign ? (signing === t.gameId ? '簽到中…' : '簽到 ▸') : `${t.text} ▸`}</button>
    : <span key={t.key} className="hoyo-chip todo">{t.text}</span>);
  return (
    <div className="ov-todo" role="region" aria-label="今天還沒做">
      <b>今天還沒做</b>
      {todos.length === 0 && <span className="card-meta">讀得到的簽到、每日與派遣都處理好了</span>}
      {games.filter((g) => todos.some((t) => t.gameId === g.id)).map((g) => (
        <React.Fragment key={g.id}>
          <span className="card-meta">{g.short || g.name}</span>
          {todos.filter((t) => t.gameId === g.id).map(chip)}
        </React.Fragment>
      ))}
    </div>
  );
}

const POOLS_STALE_MS = 6 * 60 * 60000; // 和圖鑑快取的效期一樣：更新過的不用再抓
/**
 * 「重新整理」順便更新過期的卡池。一款一款來（不同時打圖鑑來源），終末地資料最大放最後
 * @returns { updating: 正在更新的遊戲名, update(games) }
 */
function usePoolUpdate(load, showToast) {
  const [updating, setUpdating] = useState('');
  const busy = useRef(false);
  const alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    return () => { alive.current = false; };
  }, []);
  const update = async (games) => {
    if (busy.current) return;
    const todo = (games || [])
      .filter((g) => (!g.features || g.features.includes('codex')) && !(g.poolsFetchedAt && Date.now() - g.poolsFetchedAt <= POOLS_STALE_MS))
      .sort((a, b) => (a.id === 'EFMI') - (b.id === 'EFMI'));
    if (!todo.length) return;
    busy.current = true;
    const failed = [];
    for (const g of todo) {
      if (!alive.current) return;
      const name = g.short || g.name;
      setUpdating(name);
      try {
        let d = await api.codexGet(g.id, false);
        // 和圖鑑分頁一樣：先拿到舊資料時再要一次，等背景更新完
        // 上次有卡池來源沒讀到的也再要一次
        if (d?.revalidating || (d?.cached && d.preview?.scheduleErrors?.length)) d = await api.codexGet(g.id, true);
        const err = d?.stale ? d.error : d?.preview?.scheduleErrors?.[0];
        if (err) failed.push(`${name}：${err}`);
      } catch (e) {
        failed.push(`${name}：${errText(e)}`);
      }
      if (!alive.current) return;
      await load();
    }
    busy.current = false;
    if (!alive.current) return;
    setUpdating('');
    if (failed.length) showToast?.(`卡池更新失敗：${failed.join('；')}`, 'error');
  };
  return { updating, update };
}

/** 有讀過圖鑑、但現在沒有卡池可列時要說什麼 */
function noPoolsText(fetchedAt) {
  if (!fetchedAt) return '還沒讀取過，打開「圖鑑 / 前瞻」後就會顯示';
  const days = Math.floor((Date.now() - fetchedAt) / 86400000);
  return days >= 1 ? `上次讀取是 ${days} 天前，當時的卡池都結束了，按「重新整理」更新` : '目前沒有卡池資料';
}

const RUN = { SRMI: ['m7aRun', 'onM7aStage', 'm7a'], ZZMI: ['odRun', 'onOdStage', 'od'], EFMI: ['meRun', 'onMeStage', 'me'] };
/**
 * 從總覽直接執行自動每日。這些工具都是模擬滑鼠操作，同時跑兩個會互搶：按下去時查實際在跑的程序，有別的在跑就不開。
 * 不用畫面上的狀態去鎖別款的按鈕，工具剛開就被關掉時要過一陣子才知道結束，會白白鎖住
 * @returns { starting, start(gameId) }
 */
function useDailyRun(reload, showToast) {
  const [starting, setStarting] = useState('');
  useEffect(() => {
    const offs = Object.entries(RUN).map(([g, [, on]]) => api[on]?.((s) => setStarting((cur) => (s?.stage ? g : cur === g ? '' : cur))));
    return () => offs.forEach((off) => off?.());
  }, []);
  const start = async (gameId) => {
    setStarting(gameId);
    // 畫面上的狀態可能是舊的（面板、定時或使用者自己開的）：真的要開之前再問一次
    const others = await Promise.resolve(api.dailyOthers?.(RUN[gameId][2])).catch(() => null);
    if (others?.length) {
      setStarting('');
      showToast?.(`${others.join('、')}還在跑，同時執行會互搶滑鼠；等它跑完或關掉後再按`, 'error');
      reload();
      return;
    }
    try { await api[RUN[gameId][0]](); } catch { /* 主視窗會提示（useDailyToasts） */ }
    setStarting('');
    reload();
  };
  return { starting, start };
}

let checkAllRunning = false; // 「檢查全部更新」跑到一半切走再回來，不要再跑一輪

/**
 * 首頁總覽：所有遊戲一頁看完（只讀快取，不連網）
 * onOpen(gameId, view, opts)：切到那個遊戲的某個分頁（opts.filter = 'update' 會直接篩出有更新的 MOD）
 */
export default function Overview({ onOpen, showToast, memo, onLaunch = null, xxmiOk = false, launching = null }) {
  const [games, setGames] = useState(memo?.current?.games || null);
  const [gacha, setGacha] = useState(memo?.current?.gacha || {});
  const [err, setErr] = useState('');
  const [efEssence, setEfEssence] = useState(null);
  const [checkingAll, setCheckingAll] = useState('');
  const [refreshing, setRefreshing] = useState(false);
  const mounted = useRef(true);
  const loadSeq = useRef(0);
  const load = () => {
    const seq = ++loadSeq.current;
    setErr('');
    Promise.resolve().then(() => api.meEssence?.()).then((s) => { if (mounted.current && seq === loadSeq.current) setEfEssence(s || null); }).catch(() => {});
    return Promise.all([api.overviewGet(), api.gachaOverview().catch(() => ({}))])
      .then(([g, gc]) => { if (memo) memo.current = { games: g, gacha: gc || {} }; if (mounted.current && seq === loadSeq.current) { setGames(g); setGacha(gc || {}); } })
      .catch((e) => { if (mounted.current && seq === loadSeq.current) setErr(errText(e)); });
  };
  const loadRef = useRef(load);
  loadRef.current = load;
  useEffect(() => {
    mounted.current = true;
    loadRef.current();
    return () => { mounted.current = false; };
  }, []);
  const pools = usePoolUpdate(load, showToast);
  const hoyo = useHoyoDaily();
  // 總覽常常開著放很久（或縮在系統匣）：回到視窗時資料超過 5 分鐘就重讀，不然看到的是昨天的「今天」
  const loadedAt = useRef(Date.now());
  const reload = () => { loadedAt.current = Date.now(); load(); hoyo.reload(); };
  const reloadRef = useRef(reload);
  reloadRef.current = reload;
  const runner = useDailyRun(() => reloadRef.current(), showToast);
  const [chain, setChain] = useDailyChain();
  // 依序執行有一套結束、或整串結束：重讀結果，不然會把剛跑成功的又排進下一次
  const chainWas = useRef(null);
  useEffect(() => {
    const was = chainWas.current;
    const now = chain && { running: Boolean(chain.running), done: chain.done?.length || 0 };
    chainWas.current = now;
    if (was && now && (now.done > was.done || (was.running && !now.running))) loadRef.current();
  }, [chain]);
  useEffect(() => {
    const onFocus = () => { if (!document.hidden && Date.now() - loadedAt.current > 5 * 60000) reloadRef.current(); };
    window.addEventListener('focus', onFocus);
    const onChecked = () => loadRef.current();
    window.addEventListener(UPDATES_CHECKED, onChecked);
    // 一直開著沒離開過就不會有 focus：過了凌晨 4 點（遊戲的今天）或午夜（簽到的今天）也要重讀
    const daily = setInterval(() => {
      const at = loadedAt.current;
      if (!document.hidden && (!sameGameDay(at) || new Date(at).toDateString() !== new Date().toDateString())) reloadRef.current();
    }, 60000);
    // 從面板或定時啟動、跑完都要更新，不然按鈕的「執行中」是舊的
    const offs = ['onDailyResult', 'onDailyChanged', 'onM7aStarted', 'onOdStarted', 'onMeStarted'].map((on) => api[on]?.(() => reloadRef.current()));
    return () => { window.removeEventListener('focus', onFocus); window.removeEventListener(UPDATES_CHECKED, onChecked); clearInterval(daily); offs.forEach((off) => off?.()); };
  }, []);

  if (err && !games) return <div className="empty">讀取總覽失敗：{err}<br /><button className="btn" onClick={load}>重試</button></div>;
  if (!games) return <div className="empty">載入中…</div>;
  const totalUpdates = games.reduce((s, g) => s + g.updates, 0);
  const totalMods = games.reduce((s, g) => s + g.mods, 0);
  const trackedGames = games.filter((g) => g.available && g.tracked > 0);
  const checkAllUpdates = async () => {
    if (checkingAll || !trackedGames.length) return;
    if (checkAllRunning) { showToast?.('正在檢查更新，查完會通知'); return; }
    checkAllRunning = true;
    let found = 0;
    let checked = 0;
    let offline = 0; // 被限流或斷線，沒查到的 MOD
    let gone = 0; // 查得到網站但沒有這個 MOD
    let reason = '';
    const failed = [];
    try {
      for (let i = 0; i < trackedGames.length; i++) {
        const g = trackedGames[i];
        // 切到別頁也查完剩下的，結果一樣會通知
        if (mounted.current) setCheckingAll(`${i + 1}/${trackedGames.length} · ${g.short || g.name}`);
        let r = null;
        try { r = await api.updatesCheck?.(g.id); } catch (e) { reason ||= errText(e); }
        if (r?.results) {
          checked++;
          const list = Object.values(r.results);
          found += list.filter((x) => x?.hasUpdate).length;
          offline += list.filter((x) => x?.offline).length;
          gone += list.filter((x) => x?.error && !x.offline).length;
          window.dispatchEvent(new Event(UPDATES_CHECKED)); // 切走再回來的總覽、開著的本機 MOD 都要跟著更新
        } else {
          failed.push(g.short || g.name);
        }
      }
      // 有沒查到的就不能說「都是最新版」
      const missed = [found ? `${found} 個有更新` : '', gone ? `${gone} 個查不到（可能已下架）` : '', offline ? `${offline} 個連不上，請稍後再查` : ''].filter(Boolean).join('，');
      if (checked === 0) showToast?.(reason ? `檢查更新失敗：${reason}` : '檢查更新失敗，請檢查網路連線', 'error');
      else if (offline + gone && failed.length) showToast?.(`已檢查 ${checked}/${trackedGames.length} 款遊戲：${missed}（${failed.join('、')}檢查失敗）`, 'error');
      else if (offline + gone) showToast?.(`已檢查 ${trackedGames.length} 款遊戲：${missed}`, offline ? 'error' : 'info');
      else if (failed.length) showToast?.(`已檢查 ${checked}/${trackedGames.length} 款遊戲${found ? `，發現 ${found} 個可更新 MOD` : ''}（${failed.join('、')}檢查失敗）`, 'error');
      else showToast?.(found ? `已檢查 ${trackedGames.length} 款遊戲，共發現 ${found} 個可更新 MOD` : `已檢查 ${trackedGames.length} 款遊戲，目前都是最新版`);
      if (mounted.current) reload();
    } finally {
      checkAllRunning = false;
      if (mounted.current) setCheckingAll('');
    }
  };
  const onRefresh = async () => {
    if (refreshing || pools.updating) return;
    setRefreshing(true);
    try {
      loadedAt.current = Date.now();
      hoyo.reload();
      await Promise.all([load(), pools.update(games)]);
    } finally {
      if (mounted.current) setRefreshing(false);
    }
  };

  return (
    <div className="overview">
      <header className="ov-head">
        <div>
          <h2>總覽</h2>
          <span className="card-meta">{totalMods} 個 MOD{totalUpdates ? ` · ${totalUpdates} 個可以更新` : ''} · 卡池與抽卡資料來自各分頁上次讀取的結果</span>
        </div>
        <div className="row ov-head-actions">
          {trackedGames.length > 0 && (
            <button className="btn" disabled={Boolean(checkingAll)} onClick={checkAllUpdates} title="依序檢查所有有記錄來源的遊戲 MOD 更新">
              {checkingAll ? `檢查更新…（${checkingAll}）` : '⇩ 檢查全部更新'}
            </button>
          )}
          <button className="btn" disabled={Boolean(pools.updating) || refreshing} onClick={onRefresh}>
            {pools.updating ? `更新卡池中…（${pools.updating}）` : refreshing ? '重新整理中…' : '↻ 重新整理'}
          </button>
        </div>
      </header>
      <TodayBar games={games} hoyo={hoyo} onOpen={onOpen} showToast={showToast} />
      <HoyoBar sign={hoyo.sign} onChanged={hoyo.reload} showToast={showToast} onOpenRecords={(g) => onOpen(g, 'records')} />
      <DailyChain games={games} chain={chain} setChain={setChain} showToast={showToast} onChanged={reload} onOpenDaily={(g) => onOpen(g, 'daily')} />
      <div className="ov-grid">
        {games.map((g) => {
          const gc = gacha[g.id];
          const pools = pityPools(gc?.summary?.pools);
          const can = (f) => !g.features || g.features.includes(f);
          return (
            <section key={g.id} id={`ov-${g.id}`} className={`ov-card ${g.available ? '' : 'missing'}`}>
              <button className="ov-logo" onClick={() => onOpen(g.id, 'local')} title={`切到${g.name}`}>
                {g.logo ? <img src={img(g.logo)} alt="" draggable="false" /> : <span className={`game-badge badge-${g.id.toLowerCase()}`}>{g.short}</span>}
              </button>
              <div className="ov-body">
                <div className="ov-title-row">
                  <h3>{g.name}</h3>
                  {g.available && xxmiOk && onLaunch && (
                    <button className="btn small primary" disabled={Boolean(launching)} onClick={() => onLaunch(g.id)} title="透過 XXMI 載入 MOD 並啟動遊戲">
                      {launching === g.id ? '啟動中…' : '▶ 啟動'}
                    </button>
                  )}
                </div>
                {g.available ? (
                  <div className="ov-stats">
                    <button className="ov-stat" onClick={() => onOpen(g.id, 'local')}><b>{g.mods}</b><small>MOD</small></button>
                    <button className="ov-stat" onClick={() => onOpen(g.id, 'local', { filter: 'on' })}><b>{g.enabled}</b><small>啟用中</small></button>
                    {g.uncategorized > 0 && <button className="ov-stat attn" onClick={() => onOpen(g.id, 'local', { category: '未分類' })} title="還沒放進角色資料夾的 MOD"><b>{g.uncategorized}</b><small>未分類</small></button>}
                    <button className={`ov-stat ${g.updates ? 'update' : ''}`} onClick={() => onOpen(g.id, 'local', { filter: g.updates ? 'update' : undefined, checkUpdates: !g.updates })}
                      title={g.updatesCheckedAt ? `上次檢查：${ago(g.updatesCheckedAt)}（共 ${g.tracked} 個有記錄來源）` : '還沒檢查過：按一下切過去並檢查'}>
                      <b>{g.updatesCheckedAt ? g.updates : '–'}</b><small>{g.updatesCheckedAt ? '可更新' : '未檢查'}</small>
                    </button>
                  </div>
                ) : <div className="card-meta">找不到 Mods 資料夾（XXMI 還沒裝這個遊戲？）</div>}

                {can('codex') && (
                  <div className="ov-section">
                    <div className="ov-label">卡池<button className="link" onClick={() => onOpen(g.id, 'codex')}>{g.poolsFetchedAt ? '看圖鑑 / 前瞻' : '讀取卡池'}</button></div>
                    {g.pools.length ? g.pools.map((p, i) => (
                      <div key={i} className={`ov-pool ${p.upcoming ? 'upcoming' : ''}`}>
                        <span className="ov-pool-name" title={`${p.type} · ${p.name}`}>{p.items.length ? p.items.map((x) => x.name).join('、') : p.name || p.type}</span>
                        <span className={`ov-pool-time ${!p.upcoming && p.daysLeft <= 3 ? 'soon' : ''}`}>
                          {p.upcoming ? `${new Date(p.start).toLocaleDateString(locale(), { month: 'numeric', day: 'numeric' })} 開始` : p.hoursLeft ? `剩 ${p.hoursLeft} 小時` : `剩 ${p.daysLeft} 天`}
                        </span>
                      </div>
                    )) : <span className="card-meta">{noPoolsText(g.poolsFetchedAt)}</span>}
                  </div>
                )}

                {gc !== undefined && can('gacha') && (
                  <div className="ov-section">
                    <div className="ov-label">抽卡保底<button className="link" onClick={() => onOpen(g.id, 'gacha')}>{gc ? '看紀錄' : '匯入紀錄'}</button></div>
                    {pools.length ? pools.slice(0, 3).map((p) => <Pity key={p.pool || p.label} p={p} />)
                      : <span className="card-meta">{gc ? '沒有可以顯示的卡池' : '還沒有抽卡紀錄'}</span>}
                    {staleNotice(gc?.updatedAt, undefined, g.id) && <span className="card-meta warn-text">{staleNotice(gc.updatedAt, undefined, g.id)}</span>}
                    <GachaGap gap={gc?.gap} updatedAt={gc?.updatedAt} hideLight={Boolean(staleNotice(gc?.updatedAt, undefined, g.id))} onUpdate={() => onOpen(g.id, 'gacha')} />
                    {gc?.updatedAt && <span className="card-meta"><span translate="no">{gc.account?.name || gc.account?.uid || ''}</span> · 更新於 {ago(gc.updatedAt)}</span>}
                  </div>
                )}

                {g.challenges && <ChallengeBrief brief={g.challenges} onOpen={() => onOpen(g.id, 'records', { recordsTab: 'challenges' })} />}

                {['SRMI', 'ZZMI', 'GIMI', 'EFMI'].includes(g.id) && (
                  <HoyoSection gameId={g.id} note={hoyo.notes?.[g.id]} sign={hoyo.sign} onSigned={hoyo.reload} showToast={showToast} onLogin={() => onOpen(g.id, 'records')} />
                )}

                {g.id === 'GIMI' && g.available && <GiToday onOpenPlanner={() => onOpen(g.id, 'planner')} />}

                {g.daily && (
                  <div className="ov-section">
                    <div className="ov-label">自動每日
                      {g.daily.ready && (
                        <button className="link ov-run" disabled={Boolean(runner.starting) || Boolean(g.daily.result?.running) || Boolean(chain?.running)} onClick={() => runner.start(g.id)}
                          title={chain?.running ? '正在依序執行自動每日，跑完才能單獨執行' : `執行${g.daily.tool}（會模擬操作遊戲）`}>
                          {runner.starting === g.id ? '啟動中…' : g.daily.result?.running ? '執行中' : '▶ 執行'}
                        </button>
                      )}
                      <button className="link" onClick={() => onOpen(g.id, 'daily')}>設定</button></div>
                    <span className={`card-meta ${g.daily.scheduled ? 'ov-on' : ''}`}>{dailyText(g.daily)}</span>
                    {dailyResultText(g.daily.result) && <span className={dailyResultText(g.daily.result).bad ? 'error-text' : 'card-meta'}>{dailyResultText(g.daily.result).text}</span>}
                    {g.id === 'EFMI' && efEssence?.found && efEssence.supported && efEssence.selected?.length > 0 && (
                      <div className="ov-essence">
                        <span className="card-meta">{ts('🎯 基質目標：{0} 把', efEssence.selected.length)}{efEssence.enabled ? '' : '（已暫停）'}</span>
                        <button className="link" onClick={() => { openCodexSection('weapon'); onOpen('EFMI', 'codex'); }}>管理</button>
                      </div>
                    )}
                  </div>
                )}
              </div>
            </section>
          );
        })}
      </div>
    </div>
  );
}

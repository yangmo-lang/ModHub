import { locale } from './i18n/index.js';
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { keepText, staleNotice } from './lib/gachaStale.js';
import GachaPlanner, { PLAN_POOLS, endedBannerDays, groupForPool, lastTopUp } from './GachaPlanner.jsx';
import { MODELS, modelKeyFor } from './lib/gachaOdds.js';
import GachaSpend from './GachaSpend.jsx';
import GachaGap from './GachaGap.jsx';
import { useDialog } from './lib/useDialog.js';
import { pressable } from './lib/a11y.js';
import { errText } from './lib/errText.js';

const api = window.modhub;
const UIGF_GAMES = new Set(['SRMI', 'ZZMI', 'GIMI']);
const WEAPON_WORD = { EFMI: '武器', SRMI: '光錐', ZZMI: '音擎', GIMI: '武器' };
const pad2 = (n) => String(n).padStart(2, '0');
const fmtShort = (t) => {
  if (!t) return '';
  const d = new Date(t);
  return `${String(d.getFullYear()).slice(2)}/${pad2(d.getMonth() + 1)}/${pad2(d.getDate())} ${pad2(d.getHours())}:${pad2(d.getMinutes())}`;
};
const fmtDay = (t) => {
  if (!t) return '';
  const d = new Date(t);
  return `${String(d.getFullYear()).slice(2)}/${pad2(d.getMonth() + 1)}/${pad2(d.getDate())}`;
};
const fmtFull = (t) => (t ? new Date(t).toLocaleString(locale()) : '');
const HOYO = (g) => g === 'ZZMI' || g === 'SRMI' || g === 'GIMI';
const SPEND = '__spend'; // 抽卡分頁「💰 花費」
const pct = (x) => (x == null ? '—' : `${(x * 100).toFixed(2)}%`);

const GAME_TEXT = {
  SRMI: { page: '躍遷紀錄', where: '「躍遷」→「查看詳情」→「紀錄」', top: '5★', mid: '4★', low: '3★', token: 'authkey', freeText: '免費', bigText: 'UP', noAccount: true, noOfficialPage: true },
  EFMI: { page: '尋訪紀錄', where: '「尋訪」頁面 →「尋訪紀錄」', top: '6★', mid: '5★', low: '4★', token: 'u8_token', freeText: '加急尋訪', bigText: '當期信物' },
  GIMI: { page: '祈願紀錄', where: '「祈願」→「歷史紀錄」', top: '5★', mid: '4★', low: '3★', token: 'authkey', freeText: '免費', bigText: 'UP', noOfficialPage: true },
  ZZMI: { page: '調頻紀錄', where: '「調頻」→「調頻紀錄」', top: 'S', mid: 'A', low: 'B', token: 'authkey', freeText: '免費', bigText: 'UP' },
};

function luck(pity, max) {
  if (!pity) return 'free';
  const r = pity / (max || 80);
  return r <= 0.5 ? 'good' : r <= 0.8 ? 'mid' : 'bad';
}

function Avatar({ src, name, size = 52, className = '' }) {
  return src
    ? <img className={`g-ava ${className}`} src={src} alt="" style={{ width: size, height: size }} loading="lazy" referrerPolicy="no-referrer" />
    : <div className={`g-ava ph ${className}`} style={{ width: size, height: size }}>{(name || '?').slice(0, 1)}</div>;
}

export { staleNotice };

// 依遊戲重建整頁：上一個遊戲還沒回來的讀取或更新，不會蓋到現在這個遊戲的畫面
export default function Gacha(props) {
  return <GachaView key={props.gameId} {...props} />;
}

let handledPlanReq = 0; // 已經打開過的「抽卡規劃」請求：切遊戲會重建整頁，不要又自己打開
const updating = new Map(); // 遊戲 → 進行中的更新：切走再回來時接上，不用重按也不會重複按
const lastGroup = new Map(); // 遊戲 → 上次看的卡池：切分頁會卸載這一頁，回來要停在同一個

function GachaView({ gameId, gameName, showToast, planReq = 0 }) {
  const [supported, setSupported] = useState(null);
  const [accounts, setAccounts] = useState([]);
  const [accountId, setAccountId] = useState('');
  const [vis, setVis] = useState(null);
  const [loading, setLoading] = useState(Boolean(GAME_TEXT[gameId])); // 讀取中不要顯示「還沒有紀錄」的教學
  const loadSeq = useRef(0);
  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState(null);
  const [error, setError] = useState('');
  const [pasting, setPasting] = useState(false);
  const [groupKey, setGroupKey] = useState(() => lastGroup.get(gameId) || '');
  useEffect(() => { if (groupKey) lastGroup.set(gameId, groupKey); }, [gameId, groupKey]);
  const [detail, setDetail] = useState(null); // { group, banner }
  const [logins, setLogins] = useState(null);
  const [loginBusy, setLoginBusy] = useState('');
  const [lcx, setLcx] = useState(null); // 離愁軒視窗：null | 'open' | 'reading'
  const [planning, setPlanning] = useState(Boolean(planReq) && planReq !== handledPlanReq); // 「🎯 抽卡規劃」：不用先有紀錄也能算
  useEffect(() => {
    if (!planReq || planReq === handledPlanReq) return;
    handledPlanReq = planReq;
    setPlanning(true);
    setDetail(null);
  }, [planReq]);
  const T = GAME_TEXT[gameId];
  const cnOnly = (logins || []).some((l) => l.loggedIn) && !(logins || []).some((l) => l.loggedIn && !l.provider.startsWith('miyoushe')); // 只登入米游社
  const loggedIn = (logins || []).some((l) => l.loggedIn && !l.provider.startsWith('miyoushe')); // 米游社的登入換不到抽卡憑證，國服只能從遊戲更新

  useEffect(() => { api.gachaSupported().then(setSupported).catch(() => { /* 問不到就照常顯示 */ }); }, []);
  useEffect(() => api.onGachaProgress((p) => p.gameId === gameId && setProgress(p)), [gameId]);

  const loadVisual = async (id) => {
    const seq = ++loadSeq.current; // 快速切換帳號時，只採用最後一次選的
    setAccountId(id);
    setDetail(null);
    if (!id) { setVis(null); setLoading(false); return; }
    setLoading(true);
    try {
      const v = await api.gachaVisual(gameId, id);
      if (seq !== loadSeq.current) return;
      setVis(v);
      setGroupKey((k) => (k === SPEND || v?.groups.some((g) => g.key === k) ? k : v?.groups[0]?.key || ''));
    } catch (e) {
      if (seq !== loadSeq.current) return;
      setVis(null);
      setError(`讀不出抽卡紀錄：${errText(e)}`);
    }
    setLoading(false);
  };
  // 背景查到新的卡池或圖鑑資料：照目前的帳號重讀，不動選的卡池、開著的明細與捲動位置
  const quietSeq = useRef(0);
  const reloadQuiet = async () => {
    const seq = loadSeq.current;
    const quiet = ++quietSeq.current;
    if (!accountId) return;
    const v = await Promise.resolve(api.gachaVisual(gameId, accountId)).catch(() => null); // 讀不到就留著現在的畫面
    if (!v || seq !== loadSeq.current || quiet !== quietSeq.current) return; // 期間換了帳號、按了更新：那邊會自己讀
    setVis(v);
    setDetail((d) => {
      if (!d) return d;
      const group = v.groups.find((g) => g.key === d.group.key);
      const banner = group?.banners[d.group.banners.indexOf(d.banner)];
      return banner && banner.start === d.banner.start && group.banners.length === d.group.banners.length ? { group, banner } : d; // 卡池重新分過就先留著舊的
    });
  };
  const quietRef = useRef(null);
  quietRef.current = reloadQuiet;
  useEffect(() => api.onGachaRefreshed?.((p) => p.gameId === gameId && quietRef.current()), [gameId]);
  const loadAccounts = async (preferId) => {
    let list;
    // 讀不到清單時說原因，不要一直停在「讀取紀錄中…」
    try { list = await api.gachaAccounts(gameId); } catch (e) { setLoading(false); setError(`讀不出抽卡紀錄：${errText(e)}`); return; }
    setAccounts(list);
    await loadVisual(preferId || list[0]?.id || '');
  };
  const refreshLogins = async () => {
    setLogins(null);
    try { setLogins(await api.gachaLoginStatus(gameId)); } catch { setLogins([]); }
  };

  useEffect(() => {
    if (GAME_TEXT[gameId]) { loadAccounts(); refreshLogins(); }
    const job = updating.get(gameId);
    if (!job) return undefined;
    let alive = true;
    setBusy(true);
    job.then((r) => alive && loadAccounts(r.account.id)).catch((e) => alive && setError(errText(e)))
      .finally(() => { if (alive) { setBusy(false); setProgress(null); } });
    return () => { alive = false; };
  }, [gameId]); // eslint-disable-line react-hooks/exhaustive-deps

  const update = async (url, mode) => {
    setBusy(true);
    setError('');
    setProgress({ stage: mode === 'account' ? '登入帳號' : '讀取連結' });
    try {
      const job = api.gachaUpdate(gameId, { ...(mode ? { mode } : url ? { url } : {}), ...(accountId && { accountId }) });
      updating.set(gameId, job);
      const r = await job.finally(() => updating.delete(gameId));
      showToast(`${r.accounts > 1 ? `已更新 ${r.accounts} 個角色，` : ''}${r.added ? `新增 ${r.added} 筆紀錄` : '已是最新，沒有新紀錄'}${r.warning ? `。${r.warning}` : ''}`, r.warning ? 'error' : 'info');
      await loadAccounts(r.account.id);
      setPasting(false);
    } catch (e) {
      setError(errText(e));
    } finally {
      setBusy(false);
      setProgress(null);
    }
  };
  const doLogin = async (provider) => {
    setLoginBusy(provider);
    try {
      const s = await api.gachaLogin(gameId, provider);
      showToast(s.loggedIn ? `已登入 ${s.label}` : '登入視窗已關閉，尚未登入', s.loggedIn ? 'info' : 'error');
      await refreshLogins();
    } catch (e) { showToast(errText(e), 'error'); } finally { setLoginBusy(''); }
  };
  const doLogout = async (provider) => {
    setLoginBusy(provider);
    try { await api.gachaLogout(gameId, provider); showToast('已登出'); await refreshLogins(); } catch (e) { showToast(errText(e), 'error'); } finally { setLoginBusy(''); }
  };

  if (supported && !supported.includes(gameId)) {
    return <div className="gacha"><div className="empty">{gameName}的抽卡紀錄還不支援（目前支援星鐵、絕區零、原神、終末地）</div></div>;
  }
  if (!T) return null;
  const group = vis?.groups.find((g) => g.key === groupKey) || vis?.groups[0];
  // 和上方主要的更新按鈕做同一件事
  const gapNote = vis && (
    <GachaGap gap={vis.gap} updatedAt={vis.updatedAt} hideLight={Boolean(staleNotice(vis.updatedAt, undefined, gameId))}
      updateText={busy ? '更新中…' : '現在更新'} disabled={busy} onUpdate={() => (loggedIn && !T.noAccount ? update(null, 'account') : update())} />
  );

  return (
    <div className="gacha">
      <header className="toolbar">
        {accounts.length > 0 && (
          <select className="sel" value={accountId} onChange={(e) => loadVisual(e.target.value)}>
            {accounts.map((a) => <option key={a.id} value={a.id}>{a.name || a.uid || a.id}{a.server ? ` · ${a.server}` : ''}</option>)}
          </select>
        )}
        {loggedIn && !T.noAccount && <button className="btn primary" onClick={() => update(null, 'account')} disabled={busy}>{busy ? '更新中…' : '↻ 用帳號更新'}</button>}
        <button className={`btn ${loggedIn && !T.noAccount ? '' : 'primary'}`} onClick={() => update()} disabled={busy}>{busy && (!loggedIn || T.noAccount) ? '更新中…' : '從遊戲更新'}</button>
        <button className="btn" onClick={() => setPasting(true)} disabled={busy}>貼上網址</button>
        {PLAN_POOLS[gameId] && (
          <button className={`btn ${planning ? 'active' : ''}`} aria-pressed={planning} title="存的抽數抽到下一個 UP 的機率（沒有紀錄也能用）"
            onClick={() => { setPlanning(!planning); setDetail(null); }}>🎯 抽卡規劃</button>
        )}
        <div className="spacer" />
        {progress && <span className="codex-src">{progress.stage}{progress.count != null ? ` · 已讀 ${progress.count} 筆` : ''}</span>}
        <button className="btn" title={gameId === 'GIMI' ? '支援 ModHub JSON 與 UIGF v2～v4' : UIGF_GAMES.has(gameId) ? '支援 ModHub JSON、UIGF v4 與 SRGF' : 'ModHub JSON'} onClick={async () => {
          try {
            const v = await api.gachaImport(gameId, accountId);
            if (!v) return;
            setError(''); // 上一次更新失敗的訊息不要留在匯入好的資料上面
            const im = v.imported;
            showToast(im ? `已匯入 UIGF：${im.accounts} 個帳號、新增 ${im.added} 筆${im.skipped ? `（${im.skipped} 筆格式不符略過）` : ''}` : '已匯入');
            loadAccounts(v.account.id);
          } catch (e) { showToast(errText(e), 'error'); }
        }}>匯入</button>
        {vis && <button className="btn" onClick={async () => { try { const p = await api.gachaExport(gameId, accountId); if (p) showToast(`已匯出到 ${p}`); } catch (e) { showToast(errText(e), 'error'); } }}>匯出</button>}
        {vis && UIGF_GAMES.has(gameId) && <button className="btn" title="UIGF v4.0 標準格式，可匯入其他支援 UIGF 的抽卡分析工具" onClick={async () => { try { const p = await api.gachaExport(gameId, accountId, 'uigf'); if (p) showToast(`已匯出 UIGF 到 ${p}`); } catch (e) { showToast(errText(e), 'error'); } }}>匯出 UIGF</button>}
        {HOYO(gameId) && !T.noOfficialPage && <button className="btn" onClick={() => api.gachaOfficial(gameId)} title={`HoYoLAB 官方${T.page}`}>官方頁面</button>}
        {gameId === 'EFMI' && (
          <button className="btn" disabled={busy || lcx === 'reading'} title="補上 ModHub 開始記錄之前的卡池（離愁軒只有出貨摘要）"
            onClick={async () => { try { await api.gachaLcxOpen(); setLcx('open'); } catch (e) { showToast(errText(e), 'error'); } }}>從離愁軒補紀錄</button>
        )}
      </header>

      {gameId === 'EFMI' && lcx && (
        <div className="lcx-bar">
          <span>已開啟離愁軒視窗：在視窗裡登入離愁軒（需要先在離愁軒匯入過抽卡紀錄），看到各卡池後按「讀取並匯入」。ModHub 只讀取頁面上顯示的卡池摘要，不會保存你的離愁軒帳號。</span>
          <div className="spacer" />
          <button className="btn small primary" disabled={lcx === 'reading'} onClick={async () => {
            setLcx('reading');
            try {
              const v = await api.gachaLcxRead(accountId);
              showToast(`已從離愁軒補上 ${v.cards} 個卡池的摘要${v.uid && !v.uidMatched ? `（離愁軒 UID ${v.uid} 沒有對應的帳號，已補到目前帳號）` : ''}`);
              setLcx(null);
              loadAccounts(v.account.id);
            } catch (e) { showToast(errText(e), 'error'); setLcx('open'); }
          }}>{lcx === 'reading' ? '讀取中…' : '讀取並匯入'}</button>
          <button className="btn small" disabled={lcx === 'reading'} onClick={() => { api.gachaLcxClose(); setLcx(null); }}>取消</button>
        </div>
      )}

      <div className="account-bar">
        <b>官方帳號</b>
        {logins === null && <span className="card-meta">檢查登入狀態…</span>}
        {(logins || []).map((l) => (
          <div key={l.provider} className={`acct ${l.loggedIn ? 'on' : ''}`}>
            <span className="acct-name">{l.label}</span>
            {l.loggedIn
              ? <span className="card-meta">已登入{l.roles?.length ? `：${l.roles.map((r) => `${r.name || r.uid}${r.server ? `（${r.server}）` : ''}`).join('、')}` : '（沒有角色）'}</span>
              : <span className="card-meta" title={l.error || ''}>{l.error ? '無法確認登入狀態（連線失敗？）' : '未登入'}</span>}
            {l.loggedIn
              ? <button className="link" disabled={!!loginBusy} onClick={() => doLogout(l.provider)}>登出</button>
              : <button className="btn small" disabled={!!loginBusy} onClick={() => doLogin(l.provider)}>{loginBusy === l.provider ? '登入視窗已開啟…' : '登入'}</button>}
          </div>
        ))}
        <span className="card-meta acct-note" title="帳號密碼只輸入在官方網頁上；ModHub 不保存密碼或 token">🔒 帳密只在官方頁面輸入</span>
      </div>

      <div className="gacha-body g-light">
        {error && (
          <div className="warn-box big">
            {error}
            <div className="steps"><b>怎麼取得：</b>{T.noAccount || cnOnly ? '' : '登入上方官方帳號後按「用帳號更新」；或'}開啟{gameName} → {T.where}，等頁面載入後回到 ModHub 按「從遊戲更新」。</div>
          </div>
        )}

        {planning && gapNote}
        {planning && <PlanView gameId={gameId} vis={vis} T={T} onClose={() => setPlanning(false)} />}

        {!planning && !vis && loading && <div className="card-meta center">讀取紀錄中…</div>}

        {!planning && !vis && !loading && !error && <Intro gameId={gameId} gameName={gameName} T={T} cnOnly={cnOnly} />}

        {!planning && vis && !detail && (
          <>
            <div className="g-title">
              <div className="g-title-row">
                <h1>{vis.account.name ? <span translate="no">{vis.account.name}</span> : '我'} 的抽卡數據統計</h1>
                <button type="button" className="btn small" title="複製抽卡統計與各池保底摘要" onClick={() => {
                  const lines = [`${gameName} · ${vis.account.name || '我'}：抽卡統計`];
                  lines.push(`總抽數：${vis.totals.pulls}${vis.totals.free ? ` (+${vis.totals.free})` : ''} ｜ ${T.top} 出率：${pct(vis.totals.topRate)} ｜ UP 不歪率：${pct(vis.totals.upWin)}`);
                  if (vis.totals.avgUpChar) lines.push(`平均限定${T.top}角色：${vis.totals.avgUpChar.avg.toFixed(1)} 抽`);
                  if (vis.totals.avgUpWeapon) lines.push(`平均限定${WEAPON_WORD[gameId] || '武器'}：${vis.totals.avgUpWeapon.avg.toFixed(1)} 抽`);
                  for (const g of vis.groups) {
                    if (!g.pulls) continue;
                    const mk = MODELS[modelKeyFor(gameId, g.key)];
                    const guar = mk?.guarantee && lastTopUp(g) === false ? ' [大保底]' : '';
                    const pity = g.pityMax ? ` · 已墊 ${g.pityNow || 0}/${g.pityMax}` : '';
                    lines.push(`- ${g.label}：${g.pulls} 抽${pity}${guar}`);
                  }
                  navigator.clipboard?.writeText(lines.join('\n')).then(() => showToast?.('已複製抽卡統計摘要')).catch(() => showToast?.('無法存取剪貼簿', 'error'));
                }}>📋 複製統計</button>
              </div>
              <div className="g-sub">
                {groupKey === SPEND ? '花費' : group?.label || ''} — 更新於 {fmtFull(vis.updatedAt)}
                {vis.totals.source === 'official' && <span className="g-src">含 HoYoLAB 官方統計（全部版本）</span>}
                {vis.totals.history && <span className="g-src">含{vis.totals.history}補充的早期卡池（只有出貨摘要）</span>}
              </div>
            </div>

            {staleNotice(vis.updatedAt, undefined, gameId) && <div className="warn-box">{staleNotice(vis.updatedAt, undefined, gameId)}</div>}
            {gapNote}
            {vis.totals.officialStale && (
              <div className="warn-box">HoYoLAB 官方統計停在 {fmtFull(vis.totals.officialStale.at)}，之後的 {vis.totals.officialStale.newer} 抽只算進抽數與已墊；出貨清單要登入 HoYoLAB 後按「用帳號更新」才會補上。</div>
            )}

            <div className="g-stats">
              <div className="g-stat"><b>{vis.totals.pulls.toLocaleString()}{vis.totals.free ? <em>+{vis.totals.free}</em> : null}</b><span>總累計抽數</span></div>
              <div className="g-stat"><b>{pct(vis.totals.topRate)}</b><span>{T.top} 出率（含保底）</span></div>
              <div className="g-stat" title={`有機會歪的 ${vis.totals.upKnown || 0} 次裡，拿到 UP 的比例（保底必中的 ${vis.totals.upSure || 0} 次不算）`}><b>{pct(vis.totals.upWin)}</b><span>UP 不歪率</span></div>
              {vis.totals.avgUpChar && (
                <div className="g-stat" title={`限定角色卡池：${vis.totals.avgUpChar.pulls} 抽（不含目前已墊）÷ ${vis.totals.avgUpChar.ups} 個 UP`}>
                  <b>{vis.totals.avgUpChar.avg.toFixed(1)}</b><span>平均限定{T.top}角色抽數</span>
                </div>
              )}
              {vis.totals.avgUpWeapon && (
                <div className="g-stat" title={`限定${WEAPON_WORD[gameId] || '武器'}卡池：${vis.totals.avgUpWeapon.pulls} 抽（不含目前已墊）÷ ${vis.totals.avgUpWeapon.ups} 個 UP`}>
                  <b>{vis.totals.avgUpWeapon.avg.toFixed(1)}</b><span>平均限定{WEAPON_WORD[gameId] || '武器'}抽數</span>
                </div>
              )}
            </div>

            <div className="g-tabs">
              {vis.groups.map((g) => {
                const mk = MODELS[modelKeyFor(gameId, g.key)];
                const pity = g.pityNow || 0;
                const pMax = g.pityMax || mk?.hard || 0;
                const soft = pMax > 0 && pity > 0 && ((mk?.softStart && pity >= mk.softStart) || (pMax - pity <= 15));
                const guar = Boolean(mk?.guarantee && lastTopUp(g) === false);
                return (
                  <button key={g.key} className={groupKey !== SPEND && g.key === group?.key ? 'active' : ''} onClick={() => setGroupKey(g.key)}>
                    {g.label}
                    <small>{g.pulls ? g.pulls.toLocaleString() : ''}</small>
                    {pMax > 0 && pity > 0 && (
                      <span className={`g-tab-pity ${soft ? 'soft' : ''}`} title={soft ? '已接近或進入軟保底區間' : '目前已墊抽數'}>{pity}/{pMax}</span>
                    )}
                    {guar && <span className="g-tab-guar" title="下一個最高星保證為當期 UP">大保</span>}
                  </button>
                );
              })}
              <button className={groupKey === SPEND ? 'active' : ''} onClick={() => setGroupKey(SPEND)} title="每月抽了幾抽、換算貨幣與台幣">💰 花費</button>
            </div>

            {groupKey === SPEND && <GachaSpend gameId={gameId} accountId={accountId} version={`${vis.updatedAt}|${vis.recordCount}`} T={T} />}
            {group && groupKey !== SPEND && <GroupView key={group.key} gameId={gameId} accountId={vis.account?.id} group={group} allGroups={vis.groups} T={T} onOpen={(banner, grp) => setDetail({ group: grp || group, banner })} />}

            {vis.totals.source === 'records' && (
              <p className="card-meta center">{gameId === 'ZZMI' ? '提示：登入 HoYoLAB 後按「用帳號更新」，可取得官方統計（全部版本、UP 判定與每期卡池）。' : '提示：'}逐抽紀錄 API 只保留{keepText(gameId)}，請定期更新。</p>
            )}
          </>
        )}

        {!planning && vis && detail && (
          <BannerDetail gameId={gameId} accountId={accountId} vis={vis} group={detail.group} banner={detail.banner} T={T}
            onBack={() => setDetail(null)}
            onSelectBanner={(b) => setDetail({ group: detail.group, banner: b })} />
        )}
      </div>

      {pasting && <PasteDialog gameId={gameId} busy={busy} onClose={() => setPasting(false)} onSubmit={update} error={error} T={T} />}
    </div>
  );
}

/** 獨立的抽卡規劃：選卡池，有紀錄就帶入已墊／大保底，沒有就從 0 開始 */
export function PlanView({ gameId, vis, T, onClose }) {
  const pools = PLAN_POOLS[gameId] || [];
  const [poolKey, setPoolKey] = useState(pools[0]?.key || '');
  const pool = pools.find((p) => p.key === poolKey) || pools[0];
  // 每次都給新物件的話，外層一重畫（跳通知、更新進度）自己填的已墊就變回 0
  const group = useMemo(() => pool && groupForPool(gameId, pool, vis?.groups), [gameId, pool, vis?.groups]);
  if (!pool) return null;
  return (
    <div className="gplan-view">
      <div className="g-title">
        <h1>🎯 抽卡規劃</h1>
        <div className="g-sub">
          {group.banners ? `已從抽卡紀錄帶入目前已墊${T?.bigText ? '與保底狀態' : ''}` : '還沒有這個卡池的紀錄，已墊從 0 開始，可以自己改'}
        </div>
      </div>
      <div className="g-tabs">
        {pools.map((p) => (
          <button key={p.key} className={p.key === pool.key ? 'active' : ''} onClick={() => setPoolKey(p.key)}>{p.label}</button>
        ))}
        <button onClick={onClose} title="回到抽卡紀錄">← 回抽卡紀錄</button>
      </div>
      <GachaPlanner key={`${gameId}|${vis?.account?.id}|${pool.key}|${group.key}`} gameId={gameId} group={group} T={T} alwaysOpen />
    </div>
  );
}

function Intro({ gameId, gameName, T, cnOnly }) {
  const byAccount = !T.noAccount && !cnOnly;
  const cnNote = <p className="card-meta">國服請用「從遊戲更新」：米游社不提供網頁登入的抽卡憑證。上方的米游社登入用在戰績、簽到和養成同步。</p>;
  return (
    <div className="gacha-intro">
      <h3>{gameName} · {T.page}</h3>
      {cnOnly && !T.noAccount && cnNote}
      {byAccount && (
        <>
          <p><b>{gameId === 'EFMI' ? '方法一：登入官方帳號（不用開遊戲）' : '方法一：登入 HoYoLAB（國際服，不用開遊戲）'}</b></p>
          <ol>
            <li>在上方「官方帳號」按「登入」{gameId === 'EFMI' ? '' : '（國際服）'}，會開啟{gameId === 'EFMI' ? '鷹角通行證' : 'HoYoLAB'}官方登入頁，在官方頁面輸入帳號密碼。</li>
            <li>登入後按「↻ 用帳號更新」，帳號底下的每個角色都會自動下載紀錄。</li>
          </ol>
        </>
      )}
      <p><b>{byAccount ? '方法二：從遊戲讀取' : '從遊戲讀取'}</b></p>
      <ol>
        <li>開啟遊戲，進入{T.where}，等紀錄頁面載入完成。</li>
        <li>回到 ModHub 按「從遊戲更新」。</li>
      </ol>
      {gameId !== 'EFMI' && byAccount && cnNote}
      <p className="card-meta">還沒有紀錄也能先按上方「🎯 抽卡規劃」，算存的抽數抽到 UP 的機率。</p>
      {T.noAccount && (
        <p className="card-meta">星鐵只能從遊戲讀取，或用「貼上網址」貼上遊戲內紀錄頁的網址；上方的登入用在戰績、簽到和養成同步。</p>
      )}
      <p className="card-meta">紀錄存在本機，之後只下載新的；token / 連結本身不會被保存。</p>
    </div>
  );
}

/** 一種卡池類型：最近幾期大欄位 + 過往卡池速覽 */
function GroupView({ gameId, accountId, group, allGroups, T, onOpen }) {
  const [search, setSearch] = useState('');
  const [onlyOff, setOnlyOff] = useState(false);
  const [searchAll, setSearchAll] = useState(false);
  const main = group.banners.slice(0, 3);
  const past = group.banners.slice(3);
  // 跨卡池搜尋高星出貨紀錄（例如查歪了幾次常駐或上次抽到某角色）
  const needle = search.trim().toLowerCase();
  const filtering = Boolean(needle || onlyOff);
  const hits = useMemo(() => {
    if (!filtering) return [];
    const scope = searchAll && allGroups?.length ? allGroups : [group];
    const out = [];
    for (const grp of scope) {
      for (const b of grp.banners || []) {
        for (const e of b.entries || []) {
          if (e.type !== 'top') continue;
          if (onlyOff && e.isUp !== false) continue;
          if (needle && !String(e.name || '').toLowerCase().includes(needle) && !String(b.name || '').toLowerCase().includes(needle)) continue;
          out.push({ group: grp, banner: b, entry: e });
        }
      }
    }
    return out;
  }, [group, allGroups, searchAll, needle, onlyOff, filtering]);
  // 有大保底的卡池才講；最近一隻是不是 UP 判斷不了就不講
  const lastUp = MODELS[modelKeyFor(gameId, group.key)]?.guarantee ? lastTopUp(group) : null;
  const ended = endedBannerDays(group); // 和抽卡規劃同一個判斷，兩邊才不會一個說進行中、一個說換過了
  // 最新一期上方的「距下一次」：角色池結束了保底仍會帶到下一期，照樣顯示；武器池結束就沒用了
  const showNext = (b, i) => i === 0 && Boolean(b.current || b.over) && !(ended && group.key === 'weapon');
  return (
    <>
      <GachaPlanner key={`${gameId}|${accountId}|${group.key}`} gameId={gameId} group={group} T={T} />
      <div className="row g-search-bar">
        {group.avgUp && (
          <p className="g-avg">
            這個卡池平均 <b>{group.avgUp.avg.toFixed(1)}</b> 抽出一個 UP（{group.avgUp.ups} 個 UP、{group.avgUp.pulls} 抽，不含目前已墊）
          </p>
        )}
        {(group.banners.length > 1 || (allGroups?.length || 0) > 1) && (
          <div className="g-search-tools">
            <label className="check"><input type="checkbox" checked={onlyOff} onChange={(e) => setOnlyOff(e.target.checked)} />只看歪</label>
            {(allGroups?.length || 0) > 1 && (
              <label className="check"><input type="checkbox" checked={searchAll} onChange={(e) => setSearchAll(e.target.checked)} />全部卡池</label>
            )}
            <div className="search-wrap g-search-wrap">
              <input className="search" placeholder={`搜尋歷期 ${T.top} 或卡池…`} aria-label="搜尋歷期出貨紀錄" value={search} onChange={(e) => setSearch(e.target.value)} />
              {search && <button type="button" className="search-clear" onClick={() => setSearch('')} aria-label="清除搜尋">✕</button>}
            </div>
          </div>
        )}
      </div>
      {filtering && (
        <div className="g-search-res">
          <div className="card-meta">找到 {hits.length} 筆 {T.top} 紀錄{hits.length > 0 ? '（點擊可查看該期逐抽）' : ''}</div>
          {hits.length > 0 && (
            <div className="g-hitrow">
              {hits.map((h, i) => (
                <button type="button" key={`${h.group.key}-${h.banner.id}-${i}`} className={`g-hit small g-hit-btn ${h.entry.isUp === false ? 'off' : ''}`} onClick={() => onOpen(h.banner, h.group)} title={`${h.banner.name} · ${fmtDay(h.entry.time)}`}>
                  <Avatar src={h.entry.icon} name={h.entry.name} size={40} />
                  <div className="g-hit-name">
                    <b>{h.entry.name}</b>
                    <small>{searchAll ? `${h.group.label} · ` : ''}{h.banner.name}</small>
                    {h.entry.isUp === false && <span className="g-wai">歪</span>}
                  </div>
                  <div className="g-hit-num">
                    <b className={luck(h.entry.pity, h.group.pityMax)}>{h.entry.free ? '—' : h.entry.pity}</b>
                    <small>{fmtShort(h.entry.time)}</small>
                  </div>
                </button>
              ))}
            </div>
          )}
        </div>
      )}
      <div className="g-cols">
        {main.map((b, i) => (
          <div key={b.id} className="g-col">
            <div className="g-col-head" onClick={() => onOpen(b)} {...pressable(() => onOpen(b))} title="查看這期的逐抽紀錄">
              <b>{b.name}{b.version ? <small> {b.version}</small> : null}</b>
              <span>
                {b.pulls != null ? <>總計 <b>{b.pulls - (b.free || 0)}</b>{b.free ? <> + <em>{b.free}</em></> : null} 抽</> : `${b.tops.reduce((s, t) => s + t.count, 0)} 個 ${T.top}`}
                {b.current && !ended ? <span className="g-live">進行中</span> : null}
                {b.history ? <span className="g-src" title={b.note || ''}>{b.history}{b.note ? ' ⚠' : ''}</span> : <span className="g-more">逐抽 ›</span>}
              </span>
            </div>

            {showNext(b, i) && (
              <div className="g-next">
                <div className="g-q">?</div>
                <div>
                  <small>距下一次 {T.top}</small>
                  <b>剩餘 {Math.max(0, group.pityMax - group.pityNow)} 抽必得</b>
                  {group.bigPity && (
                    <small className="g-big">
                      {ended ? `最後一次抽是 ${ended} 天前，這期應該已經結束，付費抽數不會帶到新卡池` : group.bigPity.gotUp ? `本期已獲得 UP` : `本期已付費 ${group.bigPity.paid} 抽，剩餘 ${group.bigPity.remaining} 抽可獲得${T.bigText}`}
                    </small>
                  )}
                  <small>目前已墊 {group.pityNow} 抽</small>
                  {lastUp != null && <small className="g-big">{lastUp ? '上一個是 UP，這次可能歪' : '大保底：下一個必定是 UP'}</small>}
                </div>
              </div>
            )}
            {!showNext(b, i) && b.pad > 0 && (
              <div className="g-pad"><span>已墊 {b.pad} 抽</span><small>{fmtShort(b.end)}</small></div>
            )}
            {/* 存抽好幾週時，上面那塊不顯示，大保底還是要看得到 */}
            {!showNext(b, i) && i === 0 && lastUp != null && <div className="g-pad"><span>{lastUp ? '上一個是 UP，下次可能歪' : '大保底：下一個必定是 UP'}</span></div>}

            {b.entries.map((e, k) => (e.type === 'top' ? (
              <div key={k} className={`g-hit ${e.isUp === false ? 'off' : ''}`}>
                <Avatar src={e.icon} name={e.name} />
                <div className="g-hit-name">
                  <b title={e.name}>{e.name}</b>
                  {e.isUp === false && <span className="g-wai">歪</span>}
                  {e.free && <span className="g-freetag">{T.freeText}</span>}
                </div>
                <div className="g-hit-num">
                  <b className={luck(e.pity, group.pityMax)}>{e.free ? '—' : e.pity}</b>
                  {e.nth && b.pulls != null ? <small>該池第 {e.nth} 抽</small> : null}
                  <small>{fmtShort(e.time)}</small>
                </div>
              </div>
            ) : e.type === 'free' ? (
              <div key={k} className="g-freebar"><span>已使用 {e.count} 抽{T.freeText}</span><small>{fmtShort(e.time)}</small></div>
            ) : null))}

            {!b.entries.some((e) => e.type === 'top') && <div className="g-empty">這期還沒有出 {T.top}</div>}
          </div>
        ))}
      </div>

      {past.length > 0 && (
        <>
          <h3 className="g-h3">過往卡池速覽</h3>
          <div className="g-past">
            {past.map((b) => (
              <div key={b.id} className="g-past-card" onClick={() => onOpen(b)} {...pressable(() => onOpen(b))}>
                <div className="g-past-head">
                  <b>{b.name}{b.history ? <span className="g-src" title={b.note || ''}>{b.history}{b.note ? ' ⚠' : ''}</span> : null}</b>
                  <small>{b.version ? `v${b.version} · ` : ''}{b.pulls != null ? `總計 ${b.pulls - (b.free || 0)}${b.free ? ` + ${b.free}` : ''} 抽` : ''}</small>
                </div>
                <div className="g-past-tops">
                  {b.tops.length ? b.tops.map((t, k) => (
                    <span key={k} className="g-past-top" title={t.name}>
                      <Avatar src={t.icon} name={t.name} size={38} />
                      {t.isUp === false && <i className="g-wai mini">歪</i>}
                      <small>x{t.count}</small>
                    </span>
                  )) : <span className="card-meta">沒有 {T.top}</span>}
                </div>
                <small className="g-past-date">{fmtDay(b.end || b.start)}</small>
              </div>
            ))}
          </div>
        </>
      )}
    </>
  );
}

/** 單一卡池：出貨紀錄 + 逐抽格子 */
function BannerDetail({ gameId, accountId, vis, group, banner, T, onBack, onSelectBanner }) {
  const [grid, setGrid] = useState(null);
  const [gridErr, setGridErr] = useState('');
  const [tier, setTier] = useState('');
  const [bq, setBq] = useState('');
  const banners = group?.banners || [];
  const bannerIdx = banners.indexOf(banner);
  // 清單是新的在前：上一期（比較早的）在後面
  const prevBanner = bannerIdx >= 0 && bannerIdx < banners.length - 1 ? banners[bannerIdx + 1] : null;
  const nextBanner = bannerIdx > 0 ? banners[bannerIdx - 1] : null;
  const at = `${group?.key}|${banner.id}|${banner.start}`; // 背景更新後物件會換新，但還是同一期：搜尋字和已經展開的格子要留著
  useEffect(() => { setBq(''); }, [gameId, accountId, at]);
  useEffect(() => {
    let alive = true;
    setGridErr('');
    if (banner.history) { setGrid([]); return () => {}; }
    const opts = gameId === 'EFMI'
      ? (group.key === 'weapon' ? { isWeaponGroup: true, bannerId: banner.id } : { pool: group.key, bannerId: banner.id })
      : gameId === 'SRMI' ? { pool: group.key, bannerId: banner.bannerId || undefined }
        : { pool: group.pool || group.key };
    api.gachaGrid(gameId, accountId, opts).then((g) => {
      if (!alive) return;
      // 絕區零：官方卡池沒有 id 對應，依時間區間篩選（有時間的話）
      let list = g;
      if ((gameId === 'ZZMI' || gameId === 'GIMI') && banner.start && banner.end && banner.start <= banner.end) list = g.filter((x) => x.time >= banner.start - 3600000 && x.time <= banner.end + 3600000);
      setGrid(list);
    }).catch((e) => { if (alive) { setGridErr(errText(e)); setGrid([]); } });
    return () => { alive = false; };
  }, [gameId, accountId, group, banner]);
  const bNeedle = bq.trim().toLowerCase();
  const shown = useMemo(() => (grid || []).filter((x) => (!tier || x.tier === tier) && (!bNeedle || String(x.name || '').toLowerCase().includes(bNeedle))), [grid, tier, bNeedle]);
  const midSummary = useMemo(() => {
    const counts = new Map();
    for (const x of grid || []) if (x.tier === 'mid' && x.name) counts.set(x.name, (counts.get(x.name) || 0) + 1);
    return [...counts.entries()].sort((a, b) => b[1] - a[1]);
  }, [grid]);
  const [limit, setLimit] = useState(150);
  const moreRef = useRef(null);
  useEffect(() => { setLimit(150); }, [gameId, accountId, at, tier, bNeedle]);
  useEffect(() => {
    const el = moreRef.current;
    if (!el || limit >= shown.length || typeof IntersectionObserver === 'undefined') return undefined;
    const io = new IntersectionObserver((entries) => {
      if (entries[0]?.isIntersecting) setLimit((n) => n + 150);
    }, { rootMargin: '240px' });
    io.observe(el);
    return () => io.disconnect();
  }, [limit, shown.length]);
  const tops = banner.entries.filter((e) => e.type === 'top');
  const fair = tops.filter((t) => t.isUp != null && !t.free && !t.sure); // 有機會歪的：保底必中的不算

  return (
    <div className="g-detail">
      <div className="g-detail-back row" style={{ gap: 8, alignItems: 'center' }}>
        <button className="btn" onClick={onBack}>‹ 返回總覽</button>
        {onSelectBanner && banners.length > 1 && (
          <>
            <span className="spacer" />
            <button className="btn small ghost" disabled={!prevBanner} onClick={() => prevBanner && onSelectBanner(prevBanner)}>‹ 上一期</button>
            <span className="card-meta">{bannerIdx + 1} / {banners.length}</span>
            <button className="btn small ghost" disabled={!nextBanner} onClick={() => nextBanner && onSelectBanner(nextBanner)}>下一期 ›</button>
          </>
        )}
      </div>
      <div className="g-title">
        <h1>{banner.name}{banner.version ? <small> v{banner.version}</small> : null}</h1>
        <div className="g-sub">{group.label} · {fmtDay(banner.start)}{banner.end ? ` – ${fmtDay(banner.end)}` : ''}</div>
      </div>
      <div className="g-stats">
        <div className="g-stat"><b>{banner.pulls != null ? <>{banner.pulls - (banner.free || 0)}{banner.free ? <em>+{banner.free}</em> : null}</> : '—'}</b><span>當期總抽數</span></div>
        <div className="g-stat"><b>{tops.length}</b><span>{T.top} 數量</span></div>
        <div className="g-stat"><b>{fair.length ? pct(fair.filter((t) => t.isUp).length / fair.length) : '—'}</b><span>本期不歪率</span></div>
      </div>

      {banner.upList?.length > 0 && (
        <div className="g-uplist">
          <span>本期 UP</span>
          {banner.upList.map((u) => <span key={u.name} className="g-up"><Avatar src={u.icon} name={u.name} size={34} />{u.name}</span>)}
        </div>
      )}

      {tops.length > 0 && (
        <div className="g-hitrow">
          {tops.map((e, k) => (
            <div key={k} className={`g-hit small ${e.isUp === false ? 'off' : ''}`}>
              <Avatar src={e.icon} name={e.name} size={44} />
              <div className="g-hit-name"><b title={e.name}>{e.name}</b>{e.isUp === false && <span className="g-wai">歪</span>}</div>
              <div className="g-hit-num"><b className={luck(e.pity, group.pityMax)}>{e.free ? '—' : e.pity}</b><small>{fmtShort(e.time)}</small></div>
            </div>
          ))}
        </div>
      )}

      <div className="g-grid-head">
        <b>逐抽紀錄</b>
        <span className="card-meta">{grid ? `${shown.length} 抽` : '讀取中…'}</span>
        <div className="seg small">
          {[['', '全部'], ['top', T.top], ['mid', T.mid], ['low', T.low]].map(([k, l]) => <button key={k} className={tier === k ? 'active' : ''} onClick={() => setTier(k)}>{l}</button>)}
        </div>
        {(grid?.length || 0) > 0 && (
          <div className="search-wrap" style={{ maxWidth: 190 }}>
            <input className="search" placeholder="搜尋角色或武器…" aria-label="搜尋當期逐抽紀錄" value={bq} onChange={(e) => setBq(e.target.value)}
              onKeyDown={(e) => { if (e.key === 'Escape' && bq) { e.stopPropagation(); setBq(''); } }} />
            {bq && <button type="button" className="search-clear" onClick={() => setBq('')} title="清除搜尋" aria-label="清除搜尋">✕</button>}
          </div>
        )}
        <span className="card-meta">（官方逐抽紀錄只保留{keepText(gameId)}）</span>
      </div>
      {midSummary.length > 0 && (
        <div className="card-meta" style={{ marginBottom: 8 }}>
          本期 {T.mid} 出貨：{midSummary.slice(0, 8).map(([name, n]) => `${name}×${n}`).join('、')}{midSummary.length > 8 ? ` 等 ${midSummary.length} 種` : ''}
        </div>
      )}
      {grid && !shown.length && <div className="g-empty">{banner.history ? `這期來自${banner.history}，只有出貨摘要，沒有逐抽紀錄` : "沒有可顯示的逐抽紀錄"}</div>}
      <div className={`g-grid ${gameId === 'EFMI' ? 'ef' : ''}`}>
        {shown.slice(0, limit).map((x) => (
          <div key={x.id} className={`g-cell g-${x.tier}`} title={`${x.banner || ''} ${fmtFull(x.time)}`}>
            <Avatar src={x.icon} name={x.name} size={46} />
            <div className="g-cell-text">
              <b>{x.name}</b>
              <small>{fmtDay(x.time)}</small>
            </div>
            <div className="g-cell-num">
              <b>{x.free ? '免' : x.n}</b>
              <small>T{x.t}</small>
            </div>
          </div>
        ))}
      </div>
      {gridErr && <div className="warn-box">讀取逐抽明細失敗：{gridErr}</div>}
      {limit < shown.length && (
        <div ref={moreRef} className="more-mods">
          <button className="btn" onClick={() => setLimit((n) => n + 150)}>顯示更多（還有 {shown.length - limit} 抽）</button>
        </div>
      )}
    </div>
  );
}

function PasteDialog({ busy, onClose, onSubmit, error, T }) {
  const dlg = useDialog({ onClose: busy ? null : onClose, label: '貼上網址', dirty: () => Boolean(url.trim()) });
  const [url, setUrl] = useState('');
  const extractUrl = (s) => {
    const m = /https?:\/\/[^\s"'<>]+/i.exec(String(s || ''));
    return m ? m[0] : String(s || '').trim();
  };
  const pasteClip = async () => {
    try {
      const txt = await navigator.clipboard?.readText?.();
      if (txt) setUrl(extractUrl(txt));
    } catch {}
  };
  return (
    <div className="modal-bg" onClick={busy ? undefined : onClose}>
      <div className="modal" onClick={(e) => e.stopPropagation()} {...dlg}>
        <h3>貼上紀錄網址</h3>
        <p className="card-meta">貼上含 {T.token}=… 的{T.page}網址（若含前後文字會自動擷取網址）。網址只用來這次下載，不會被保存。請勿把網址分享給別人。</p>
        <textarea className="paste" value={url} onChange={(e) => setUrl(e.target.value)} placeholder="https://…" />
        {error && <div className="error-text">{error}</div>}
        <div className="row end">
          {navigator.clipboard?.readText && <button type="button" className="btn" disabled={busy} onClick={pasteClip}>從剪貼簿貼上</button>}
          <span className="spacer" />
          <button className="btn ghost" disabled={busy} onClick={onClose}>取消</button>
          <button className="btn primary" disabled={busy || !url.trim()} onClick={() => onSubmit(extractUrl(url))}>{busy ? '下載中…' : '下載紀錄'}</button>
        </div>
      </div>
    </div>
  );
}

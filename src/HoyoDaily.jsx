// 首頁的 HoYoLAB 每日：即時便籤（體力回滿時間、每日任務、派遣）、每日簽到（可設定每天固定時間自動簽）、兌換碼
import React, { Suspense, useCallback, useEffect, useRef, useState } from 'react';
import { api, errText } from './common.jsx';
import { ago } from './hooks.js';
import { lazyRetry } from './PageBoundary.jsx';

const RedeemDialog = lazyRetry(() => import('./RedeemDialog.jsx'));

export const HOYO_GAMES = ['SRMI', 'ZZMI', 'GIMI'];
const GAME_NAME = { SRMI: '星鐵', ZZMI: '絕區零', GIMI: '原神', EFMI: '終末地' };
/** 每日簽到的來源：終末地走 SKPORT（國服：森空島），其他是 HoYoLAB（國服：米游社） */
const SIGN_SOURCE = (gameId, cn) => (gameId === 'EFMI' ? (cn ? '森空島' : 'SKPORT') : cn ? '米游社' : 'HoYoLAB');

const pad2 = (n) => String(n).padStart(2, '0');
/** 回滿時間：今天 14:30／明天 02:10／12/7 08:00 */
export function fullAtText(t, now = Date.now()) {
  if (!t || t <= now) return '已滿';
  const d = new Date(t);
  const today = new Date(now);
  const dayDiff = Math.round((new Date(d.getFullYear(), d.getMonth(), d.getDate()) - new Date(today.getFullYear(), today.getMonth(), today.getDate())) / 86400000);
  const hm = `${pad2(d.getHours())}:${pad2(d.getMinutes())}`;
  return dayDiff === 0 ? `今天 ${hm} 回滿` : dayDiff === 1 ? `明天 ${hm} 回滿` : `${d.getMonth() + 1}/${d.getDate()} ${hm} 回滿`;
}
/** 剩多久：3 小時 20 分 */
export function leftText(t, now = Date.now()) {
  const m = Math.max(0, Math.round((t - now) / 60000));
  return m >= 60 ? `${Math.floor(m / 60)} 小時${m % 60 ? ` ${m % 60} 分` : ''}` : `${m} 分鐘`;
}

/** 便籤與簽到資料（首頁載入時讀一次，按重新整理再讀） */
export function useHoyoDaily() {
  const [notes, setNotes] = useState(null);
  const [sign, setSign] = useState(null);
  const load = useCallback(() => {
    api.hoyoNotes?.().then(setNotes).catch(() => setNotes({}));
    api.hoyoSignStatus?.().then(setSign).catch(() => setSign(null));
  }, []);
  useEffect(() => {
    load();
    const off1 = api.onHoyoSigned?.(() => api.hoyoSignStatus().then(setSign).catch(() => {}));
    const off2 = api.onHoyoAutoRedeemed?.(() => api.hoyoSignStatus().then(setSign).catch(() => {}));
    return () => { off1?.(); off2?.(); };
  }, [load]);
  return { notes, sign, setSign, reload: load };
}

/** 簽到一款遊戲；要驗證時開官方頁面 */
export async function signGame(gameId, showToast) {
  try {
    const r = (await api.hoyoSign(gameId))[gameId];
    showToast?.(`${GAME_NAME[gameId]}簽到：${r.message}`, r.ok ? 'info' : 'error');
    if (r.captcha) api.hoyoOpenSignPage(gameId);
  } catch (e) { showToast?.(errText(e), 'error'); }
}
/** 所有已登入的遊戲一起簽到 */
export async function signAllGames(showToast) {
  try {
    const r = await api.hoyoSign();
    const logged = Object.values(r).filter((x) => x.loggedIn);
    const lines = logged.map((x) => `${GAME_NAME[x.gameId]}：${x.ok ? (x.already ? '已簽過' : '簽到成功') : `失敗，${x.message}`}`);
    showToast?.(lines.length ? lines.join('，') : '還沒有登入任何官方帳號', lines.some((l) => l.includes('失敗')) ? 'error' : 'info');
    for (const x of logged) if (x.captcha) api.hoyoOpenSignPage?.(x.gameId);
  } catch (e) { showToast?.(errText(e), 'error'); }
}

/** 單一遊戲卡片裡的「即時便籤」＋「每日簽到」區塊 */
export function HoyoSection({ gameId, note, sign, onSigned, showToast, onLogin }) {
  const [busy, setBusy] = useState(false);
  const [now, setNow] = useState(() => Date.now());
  const fullAt = note?.stamina?.fullAt;
  useEffect(() => {
    if (!fullAt) return undefined;
    setNow(Date.now());
    const id = setInterval(() => setNow(Date.now()), 60000);
    return () => clearInterval(id);
  }, [fullAt]);
  if (!note && !sign) return null;
  if (note && !note.loggedIn) {
    return (
      <div className="ov-section">
        <div className="ov-label">即時便籤</div>
        <span className="card-meta">{onLogin ? <button className="link" onClick={onLogin}>到「戰績」登入官方帳號</button> : '登入官方帳號'}後，這裡會顯示體力和每日進度</span>
      </div>
    );
  }
  const s = note?.stamina;
  const isFullNow = Boolean(s && (!s.fullAt || s.fullAt <= now));
  const liveCur = (() => {
    if (!s) return 0;
    if (isFullNow) return s.max;
    if (note?.at && s.fullAt > note.at && now > note.at) {
      const gained = Math.floor(((now - note.at) / (s.fullAt - note.at)) * Math.max(0, s.max - s.cur));
      return Math.min(s.max, s.cur + gained);
    }
    return s.cur;
  })();
  const pct = s?.max ? Math.min(100, Math.round((liveCur / s.max) * 100)) : 0;
  const g = sign?.games?.[gameId];
  const doSign = async () => {
    setBusy(true);
    await signGame(gameId, showToast);
    setBusy(false);
    onSigned?.();
  };
  return (
    <>
      {note && (
        <div className="ov-section hoyo-note">
          <div className="ov-label"><span>即時便籤{note.server && <small> · {note.server}</small>}</span>{note.at && <span className="card-meta">{note.stale ? `網路讀不到，顯示 ${ago(note.stale.at)}的資料` : ''}</span>}</div>
          {note.error ? <span className="card-meta error-text">{note.error}</span> : s && (
            <>
              <div className="hoyo-stamina" title={!isFullNow && s.fullAt ? `還要 ${leftText(s.fullAt, now)}` : ''}>
                <span className="lbl">{s.label}</span>
                <div className={`ov-bar ${pct >= 90 ? 'hot' : ''}`}><i style={{ width: `${pct}%` }} /></div>
                <b>{liveCur}<small>/{s.max}</small></b>
              </div>
              <span className={`card-meta ${isFullNow ? 'hoyo-full' : ''}`}>
                {fullAtText(s.fullAt, now)}{!isFullNow && s.fullAt > now ? `（剩 ${leftText(s.fullAt, now)}）` : ''}{note.reserve ? ` · ${note.reserve.label} ${note.reserve.cur}` : ''}
              </span>
              <div className="hoyo-items">
                {note.items.map((it) => <span key={it.label} className={`hoyo-chip ${it.done ? 'done' : 'todo'}`}>{it.label} <b>{it.value}</b></span>)}
                {note.expeditions?.total > 0 && (
                  <span className={`hoyo-chip ${note.expeditions.done >= note.expeditions.total ? 'todo' : 'done'}`} title={note.expeditions.nextAt ? `全部完成：${fullAtText(note.expeditions.nextAt, now).replace(' 回滿', '')}` : '全部完成'}>
                    派遣 <b>{note.expeditions.done}/{note.expeditions.total} 完成</b>
                  </span>
                )}
              </div>
            </>
          )}
        </div>
      )}
      {/* 還沒簽的在上面「今天還沒做」和簽到列都看得到，這裡只講出了什麼問題 */}
      {g && g.loggedIn !== false && g.error && (
        <div className="ov-section">
          <div className="ov-label">{SIGN_SOURCE(gameId, g.cn)} 簽到
            <button className="link" disabled={busy} onClick={doSign}>{busy ? '簽到中…' : '再試一次'}</button>
            <button className="link" onClick={() => api.hoyoOpenSignPage?.(gameId)}>開官方簽到頁</button>
          </div>
          <span className="card-meta error-text">{g.error}</span>
        </div>
      )}
    </>
  );
}

/** 首頁上方的「每日簽到」列：定時自動簽到、一鍵全部簽到、兌換碼 */
export function HoyoBar({ sign, onChanged, showToast, onOpenRecords }) {
  const [busy, setBusy] = useState(false);
  const [signingId, setSigningId] = useState('');
  const [redeem, setRedeem] = useState(false);
  // 設定直接讀存檔：簽到狀態要等四款遊戲連線查完才回來，照它顯示會先看到沒勾的 09:00，一按就蓋掉原本的時間
  const [cfg, setCfg] = useState(null); // { enabled, time, redeem, remind }
  const edits = useRef(0);
  const readCfg = useCallback(() => {
    const n = edits.current;
    Promise.resolve(api.getState?.()).then((s) => {
      const o = s?.settings;
      if (o && n === edits.current) setCfg({ enabled: Boolean(o.signScheduleEnabled), time: o.signScheduleTime || '09:00', redeem: Boolean(o.autoRedeemCodes), remind: Boolean(o.remindEnabled) });
    }).catch(() => {});
  }, []);
  useEffect(() => { if (!redeem) readCfg(); }, [redeem, sign, readCfg]); // 兌換碼視窗裡也能開關自動尋碼，關掉後重讀
  const ready = Boolean(cfg || sign);
  const sch = cfg || sign?.schedule || { enabled: false, time: '09:00' };
  const autoRedeem = cfg ? cfg.redeem : Boolean(sign?.autoRedeem?.enabled);
  const loggedGames = Object.entries(sign?.games || {}).filter(([, g]) => g?.loggedIn);
  const anyLogged = loggedGames.length > 0;
  const unsignedCount = loggedGames.filter(([, g]) => !g.signed || g.error).length;
  const allSigned = anyLogged && unsignedCount === 0;
  const save = async (patch, shown) => {
    edits.current += 1;
    setCfg({ enabled: sch.enabled, time: sch.time || '09:00', redeem: autoRedeem, remind: Boolean(cfg?.remind), ...shown }); // 先反映在畫面上，時間打到一半不會被舊值蓋掉
    try { await api.saveSettings(patch); } catch (e) { showToast?.(errText(e), 'error'); readCfg(); }
  };
  const signAll = async () => {
    setBusy(true);
    await signAllGames(showToast);
    setBusy(false);
    onChanged?.();
  };
  const signOne = async (gid) => {
    setSigningId(gid);
    await signGame(gid, showToast);
    setSigningId('');
    onChanged?.();
  };
  const last = sign?.last;
  return (
    <div className="hoyo-bar">
      <b>每日簽到</b>
      <label className="hoyo-sch" title="ModHub 開著時，每天到這個時間幫已登入的遊戲簽到（國際服、國服都會簽）；晚開會補簽，每天最多一次">
        <input type="checkbox" checked={sch.enabled} disabled={!ready} onChange={(e) => save({ signScheduleEnabled: e.target.checked, signScheduleTime: sch.time || '09:00' }, { enabled: e.target.checked })} />
        每天
        <input type="time" value={sch.time || '09:00'} disabled={!ready} onChange={(e) => e.target.value && save({ signScheduleTime: e.target.value }, { time: e.target.value })} />
        自動簽到
      </label>
      <label className="hoyo-sch" title="ModHub 開著時每 6 小時自動搜尋網路最新兌換碼，替所有已登入的國際服遊戲（星鐵／絕區零／原神）自動兌換新碼">
        <input type="checkbox" checked={autoRedeem} disabled={!ready} onChange={(e) => save({ autoRedeemCodes: e.target.checked }, { redeem: e.target.checked })} />
        自動尋碼兌換
      </label>
      <label className="hoyo-sch" title="ModHub 開著（縮到系統匣也算）時，用 Windows 通知提醒：體力再 1 小時就滿、派遣完成、卡池剩不到一天。定時自動每日會先用掉的體力不提醒">
        <input type="checkbox" checked={Boolean(cfg?.remind)} disabled={!cfg} onChange={(e) => save({ remindEnabled: e.target.checked }, { remind: e.target.checked })} />
        體力與卡池提醒
      </label>
      {loggedGames.length > 0 && (
        <span className="hoyo-items" style={{ margin: 0 }}>
          {loggedGames.map(([gid, g]) => {
            const label = GAME_NAME[gid] || gid;
            if (g.signed && !g.error) return <span key={gid} className="hoyo-chip done" title={`${label}：今天已簽到`}>✓ {label}</span>;
            return (
              <button key={gid} type="button" className="hoyo-chip todo" disabled={busy || signingId === gid}
                title={g.error ? `${label}：${g.error}（點一下重試簽到）` : `${label}：點一下立即簽到`}
                onClick={() => signOne(gid)}>
                {signingId === gid ? '…' : g.error ? '!' : '○'} {label}
              </button>
            );
          })}
        </span>
      )}
      {sign && !anyLogged && (
        <span className={`card-meta ${sch.enabled ? 'warn-text' : ''}`}>
          {sch.enabled ? '還沒登入任何帳號，不會簽到' : '尚未登入官方帳號'}
          {onOpenRecords && <> · <button className="link" onClick={() => onOpenRecords('SRMI')}>去登入</button></>}
        </span>
      )}
      {last && <span className="card-meta" title={Object.values(last.results || {}).map((x) => `${GAME_NAME[x.gameId]}：${x.message}`).join('\n')}>上次{last.reason === 'schedule' ? '自動' : ''}簽到 {ago(last.at)}</span>}
      <div className="spacer" />
      <button className="btn small" disabled={busy || !anyLogged || allSigned} title={sign && !anyLogged ? '先到「戰績」登入官方帳號' : allSigned ? '已登入的遊戲今天都已簽到' : undefined} onClick={signAll}>
        {busy ? '簽到中…' : allSigned ? '✓ 今日已全簽' : unsignedCount > 0 ? `✓ 全部簽到（${unsignedCount}）` : '✓ 全部簽到'}
      </button>
      <button className="btn small" onClick={() => setRedeem(true)}>🎁 兌換碼</button>
      {redeem && <Suspense fallback={null}><RedeemDialog onClose={() => setRedeem(false)} showToast={showToast} onOpenRecords={onOpenRecords} /></Suspense>}
    </div>
  );
}

// 首頁的 HoYoLAB 每日：即時便籤（體力回滿時間、每日任務、派遣）、每日簽到（可設定每天固定時間自動簽）、兌換碼
import React, { useCallback, useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { api, errText } from './common.jsx';
import { ago } from './hooks.js';
import { useDialog } from './lib/useDialog.js';

export const HOYO_GAMES = ['SRMI', 'ZZMI', 'GIMI'];
const GAME_NAME = { SRMI: '星鐵', ZZMI: '絕區零', GIMI: '原神', EFMI: '終末地' };
/** 每日簽到的來源：終末地走 SKPORT（國服：森空島），其他是 HoYoLAB（國服：米游社） */
const SIGN_SOURCE = (gameId, cn) => (gameId === 'EFMI' ? (cn ? '森空島' : 'SKPORT') : cn ? '米游社' : 'HoYoLAB');

const pad2 = (n) => String(n).padStart(2, '0');
/** 回滿時間：今天 14:30／明天 02:10／12/7 08:00 */
export function fullAtText(t, now = Date.now()) {
  if (!t) return '已滿';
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
    const off = api.onHoyoSigned?.(() => api.hoyoSignStatus().then(setSign).catch(() => {}));
    return () => off?.();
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
    const lines = Object.values(r).filter((x) => x.loggedIn).map((x) => `${GAME_NAME[x.gameId]}：${x.ok ? (x.already ? '已簽過' : '簽到成功') : `失敗，${x.message}`}`);
    showToast?.(lines.length ? lines.join('，') : '還沒有登入任何官方帳號', lines.some((l) => l.includes('失敗')) ? 'error' : 'info');
  } catch (e) { showToast?.(errText(e), 'error'); }
}

/** 單一遊戲卡片裡的「即時便籤」＋「每日簽到」區塊 */
export function HoyoSection({ gameId, note, sign, onSigned, showToast, onLogin }) {
  const [busy, setBusy] = useState(false);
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
  const pct = s?.max ? Math.min(100, Math.round((s.cur / s.max) * 100)) : 0;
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
              <div className="hoyo-stamina" title={s.fullAt ? `還要 ${leftText(s.fullAt)}` : ''}>
                <span className="lbl">{s.label}</span>
                <div className={`ov-bar ${pct >= 90 ? 'hot' : ''}`}><i style={{ width: `${pct}%` }} /></div>
                <b>{s.cur}<small>/{s.max}</small></b>
              </div>
              <span className={`card-meta ${!s.fullAt ? 'hoyo-full' : ''}`}>
                {fullAtText(s.fullAt)}{note.reserve ? ` · ${note.reserve.label} ${note.reserve.cur}` : ''}
              </span>
              <div className="hoyo-items">
                {note.items.map((it) => <span key={it.label} className={`hoyo-chip ${it.done ? 'done' : 'todo'}`}>{it.label} <b>{it.value}</b></span>)}
                {note.expeditions?.total > 0 && (
                  <span className={`hoyo-chip ${note.expeditions.done >= note.expeditions.total ? 'todo' : 'done'}`} title={note.expeditions.nextAt ? `全部完成：${fullAtText(note.expeditions.nextAt).replace(' 回滿', '')}` : '全部完成'}>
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
  const [redeem, setRedeem] = useState(false);
  const sch = sign?.schedule || { enabled: false, time: '09:00' };
  const anyLogged = Object.values(sign?.games || {}).some((g) => g.loggedIn);
  const save = async (patch) => { await api.saveSettings(patch); onChanged?.(); };
  const signAll = async () => {
    setBusy(true);
    await signAllGames(showToast);
    setBusy(false);
    onChanged?.();
  };
  const last = sign?.last;
  return (
    <div className="hoyo-bar">
      <b>每日簽到</b>
      <label className="hoyo-sch" title="ModHub 開著時，每天到這個時間幫已登入的遊戲簽到（國際服、國服都會簽）；晚開會補簽，每天最多一次">
        <input type="checkbox" checked={sch.enabled} onChange={(e) => save({ signScheduleEnabled: e.target.checked, signScheduleTime: sch.time || '09:00' })} />
        每天
        <input type="time" value={sch.time || '09:00'} onChange={(e) => e.target.value && save({ signScheduleTime: e.target.value })} />
        自動簽到
      </label>
      {sign && !anyLogged && sch.enabled && <span className="card-meta warn-text">還沒登入任何帳號，不會簽到{onOpenRecords && <> · <button className="link" onClick={() => onOpenRecords('SRMI')}>去登入</button></>}</span>}
      {last && <span className="card-meta" title={Object.values(last.results || {}).map((x) => `${GAME_NAME[x.gameId]}：${x.message}`).join('\n')}>上次{last.reason === 'schedule' ? '自動' : ''}簽到 {ago(last.at)}</span>}
      <div className="spacer" />
      <button className="btn small" disabled={busy || !anyLogged} title={sign && !anyLogged ? '先到「戰績」登入官方帳號' : undefined} onClick={signAll}>{busy ? '簽到中…' : '✓ 全部簽到'}</button>
      <button className="btn small" onClick={() => setRedeem(true)}>🎁 兌換碼</button>
      {redeem && <RedeemDialog onClose={() => setRedeem(false)} showToast={showToast} onOpenRecords={onOpenRecords} />}
    </div>
  );
}

const REDEEM_KEY = 'modhub.redeemGame';
/** 兌換碼：選遊戲和角色，貼上一個或多個碼 */
export function RedeemDialog({ onClose, showToast, initialGame, onOpenRecords }) {
  // 沒指定就用上次選的遊戲
  const [gameId, setGameIdState] = useState(() => [initialGame, localStorage.getItem(REDEEM_KEY)].find((g) => HOYO_GAMES.includes(g)) || 'SRMI');
  const setGameId = (g) => { setGameIdState(g); localStorage.setItem(REDEEM_KEY, g); };
  const [roles, setRoles] = useState(undefined); // undefined = 讀取中；null = 沒登入
  const [uid, setUid] = useState('');
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const dlg = useDialog({ onClose: busy ? null : onClose, label: '兌換碼', dirty: () => Boolean(text.trim()) && text !== sent })
  const [sent, setSent] = useState(''); // 已經送出兌換的那些;
  const [prog, setProg] = useState(null);
  const [results, setResults] = useState(null);
  useEffect(() => {
    let alive = true; // 很快切到別的遊戲時，較慢回來的上一款角色清單不能蓋掉現在這款
    setRoles(undefined); setResults(null);
    api.hoyoRoles(gameId).then((r) => { if (alive) { setRoles(r); setUid(r?.[0]?.uid || ''); } }).catch(() => alive && setRoles(null));
    return () => { alive = false; };
  }, [gameId]);
  useEffect(() => api.onHoyoRedeemProgress?.((p) => setProg(p)), []);
  const run = async () => {
    setBusy(true); setResults(null); setProg(null);
    try {
      const r = await api.hoyoRedeem(gameId, uid, text);
      setResults(r.results);
      setSent(text);
      const ok = r.results.filter((x) => x.ok).length;
      showToast?.(`兌換完成：成功 ${ok} 個${r.results.length > ok ? `，其他 ${r.results.length - ok} 個看清單` : ''}`);
    } catch (e) { showToast?.(errText(e), 'error'); } finally { setBusy(false); setProg(null); }
  };
  // 放到 body 底下：首頁卡片開了自訂背景會有 backdrop-filter（自成一層），對話框留在列裡會被後面的卡片蓋住
  return createPortal(
    <div className="modal-bg" onClick={busy ? undefined : onClose}>
      <div className="modal redeem-dialog" onClick={(e) => e.stopPropagation()} {...dlg}>
        <h3>🎁 兌換碼</h3>
        <div className="redeem-row">
          <div className="seg">
            {HOYO_GAMES.map((g) => <button key={g} className={g === gameId ? 'active' : ''} disabled={busy} onClick={() => setGameId(g)}>{GAME_NAME[g]}</button>)}
          </div>
          {roles === undefined ? <span className="card-meta">讀取角色中…</span>
            : roles === 'cn' ? <span className="card-meta">國服沒有網頁兌換，請在遊戲裡輸入兌換碼</span>
            : !roles?.length ? <span className="card-meta error-text">這個遊戲還沒登入 HoYoLAB{onOpenRecords ? <> · <button className="link" onClick={() => { onClose(); onOpenRecords(gameId); }}>去登入</button></> : '（到抽卡紀錄或戰績分頁登入）'}</span>
              : (
                <select className="sel" value={uid} disabled={busy} onChange={(e) => setUid(e.target.value)}>
                  {roles.map((r) => <option key={r.uid} value={r.uid} translate="no">{r.name || r.uid} · {r.uid}{r.server ? ` · ${r.server}` : ''}</option>)}
                </select>
              )}
        </div>
        <textarea className="redeem-text" rows={4} placeholder="貼上兌換碼，可以一次貼多個（空白、逗號或換行分開）" value={text} disabled={busy} onChange={(e) => setText(e.target.value)} />
        <span className="card-meta">兌換過的碼會記下來，下次自動略過。官方限制每個碼之間要隔約 5 秒。</span>
        {busy && prog && <div className="card-meta">兌換中 {prog.done}/{prog.total}…</div>}
        {results && (
          <ul className="redeem-results">
            {results.map((r) => <li key={r.code} className={r.ok ? 'ok' : r.skipped ? 'skip' : 'bad'}><code>{r.code}</code> {r.ok ? '✓ ' : r.skipped ? '· ' : '✗ '}{r.message}</li>)}
          </ul>
        )}
        <div className="row end">
          <button className="btn" disabled={busy} onClick={onClose}>關閉</button>
          <button className="btn primary" disabled={busy || !Array.isArray(roles) || !roles.length || !text.trim()} onClick={run}>{busy ? '兌換中…' : '兌換'}</button>
        </div>
      </div>
    </div>,
    document.body,
  );
}

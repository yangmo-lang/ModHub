import React, { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { api, errText } from './common.jsx';
import { useDialog } from './lib/useDialog.js';
import { HOYO_GAMES } from './HoyoDaily.jsx';

const GAME_NAME = { SRMI: '星鐵', ZZMI: '絕區零', GIMI: '原神', EFMI: '終末地' };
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
  const [sent, setSent] = useState(''); // 已經送出兌換的那些
  const dlg = useDialog({ onClose: busy ? null : onClose, label: '兌換碼', dirty: () => Boolean(text.trim()) && text !== sent });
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

export default RedeemDialog;

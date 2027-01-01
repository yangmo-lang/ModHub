import React, { useEffect, useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import { api, errText } from './common.jsx';
import { useDialog } from './lib/useDialog.js';
import { HOYO_GAMES } from './HoyoDaily.jsx';

const GAME_NAME = { SRMI: '星鐵', ZZMI: '絕區零', GIMI: '原神', EFMI: '終末地' };
const REDEEM_KEY = 'modhub.redeemGame';

function previewCodes(text) {
  const seen = new Set();
  const out = [];
  const push = (raw) => {
    const c = String(raw || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
    if (c.length >= 5 && c.length <= 20 && !seen.has(c)) { seen.add(c); out.push(c); }
  };
  const rest = String(text || '').replace(/https?:\/\/[^\s,，、;；|]+/gi, (url) => {
    try {
      const u = new URL(url);
      for (const k of ['code', 'cdkey', 'redeem', 'gift']) for (const v of u.searchParams.getAll(k)) push(v);
    } catch {}
    return ' ';
  });
  for (const raw of rest.toUpperCase().split(/[\s,，、;；|]+/)) push(raw);
  return out;
}

/** 兌換碼：選遊戲和角色，貼上一個或多個碼 */
export function RedeemDialog({ onClose, showToast, initialGame, onOpenRecords }) {
  // 沒指定就用上次選的遊戲
  const [gameId, setGameIdState] = useState(() => [initialGame, localStorage.getItem(REDEEM_KEY)].find((g) => HOYO_GAMES.includes(g)) || 'SRMI');
  const setGameId = (g) => { setGameIdState(g); localStorage.setItem(REDEEM_KEY, g); };
  const [roles, setRoles] = useState(undefined); // undefined = 讀取中；null = 沒登入
  const [rolesErr, setRolesErr] = useState(''); // 連不上，不是沒登入
  const [rolesTry, setRolesTry] = useState(0);
  const [uid, setUid] = useState('');
  const [usedMap, setUsedMap] = useState({});
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const [sent, setSent] = useState(''); // 已經送出兌換的那些
  const dlg = useDialog({ onClose: busy ? null : onClose, label: '兌換碼', dirty: () => Boolean(text.trim()) && text !== sent });
  const [prog, setProg] = useState(null);
  const [results, setResults] = useState(null);
  const [online, setOnline] = useState(null); // { codes, fetchedAt, sources, partialError }
  const [fetching, setFetching] = useState(false);
  const [fetchErr, setFetchErr] = useState('');
  const [autoOn, setAutoOn] = useState(false);
  const [autoBusy, setAutoBusy] = useState(false);
  const gameRef = React.useRef(gameId);
  gameRef.current = gameId;
  const autoBusyRef = React.useRef(false);
  autoBusyRef.current = autoBusy;
  const fetchSeq = React.useRef(0);
  useEffect(() => {
    let alive = true;
    Promise.resolve(api.getState?.()).then((s) => { if (alive) setAutoOn(Boolean(s?.settings?.autoRedeemCodes)); }).catch(() => {});
    return () => { alive = false; };
  }, []);
  const fetchOnline = async (g = gameId, force = false) => {
    if (!api.hoyoCodesFetch) return;
    const seq = ++fetchSeq.current;
    setFetching(true);
    setFetchErr('');
    try {
      const r = await api.hoyoCodesFetch(g, force);
      if (seq === fetchSeq.current && g === gameRef.current) setOnline(r);
    } catch (e) {
      if (seq === fetchSeq.current && g === gameRef.current) setFetchErr(errText(e));
    } finally {
      if (seq === fetchSeq.current) setFetching(false);
    }
  };
  useEffect(() => {
    let alive = true; // 很快切到別的遊戲時，較慢回來的上一款角色清單不能蓋掉現在這款
    const seq = ++fetchSeq.current;
    setRoles(undefined); setRolesErr(''); setUid(''); setResults(null); setUsedMap({}); setOnline(null); setFetchErr('');
    api.hoyoRoles(gameId)
      .then((r) => { if (alive) { setRoles(r); setUid(Array.isArray(r) ? r[0]?.uid || '' : ''); } })
      .catch((e) => { if (alive) { setRoles(null); setUid(''); setRolesErr(errText(e)); } });
    if (api.hoyoCodesFetch) {
      setFetching(true);
      Promise.resolve(api.hoyoCodesFetch(gameId, false))
        .then((r) => { if (alive && seq === fetchSeq.current) setOnline(r); })
        .catch((e) => { if (alive && seq === fetchSeq.current) setFetchErr(errText(e)); })
        .finally(() => { if (alive && seq === fetchSeq.current) setFetching(false); });
    }
    return () => { alive = false; };
  }, [gameId, rolesTry]);
  useEffect(() => {
    if (!uid) { setUsedMap({}); return undefined; }
    let alive = true;
    Promise.resolve(api.hoyoCodesUsed?.(gameId, uid)).then((m) => alive && setUsedMap(m || {})).catch(() => alive && setUsedMap({}));
    return () => { alive = false; };
  }, [gameId, uid, results]);
  useEffect(() => api.onHoyoRedeemProgress?.((p) => {
    // 非全遊戲巡檢時，忽略背景自動尋碼或其他遊戲的進度，避免混入目前視窗
    if (!autoBusyRef.current && (p?.auto || (p?.gameId && p.gameId !== gameRef.current))) return;
    setProg(p);
    if (p?.last) {
      const item = autoBusyRef.current && p.gameId ? { ...p.last, gameId: p.gameId } : p.last;
      const itemKey = `${item.gameId || ''}:${item.code}`;
      setResults((prev) => {
        const list = Array.isArray(prev) ? prev : [];
        return [...list.filter((x) => `${x.gameId || ''}:${x.code}` !== itemKey), item];
      });
    }
  }), []);
  const parsed = useMemo(() => previewCodes(text), [text]);
  const freshOnline = useMemo(() => (online?.codes || []).filter((c) => !usedMap[c.code]?.ok && !usedMap[c.code]?.used && !usedMap[c.code]?.expired), [online, usedMap]);
  const canRedeemWeb = Array.isArray(roles) && roles.length > 0 && Boolean(uid);
  const pasteClip = async () => {
    try {
      const clip = await navigator.clipboard?.readText?.();
      if (!clip?.trim()) { showToast?.('剪貼簿裡沒有文字', 'error'); return; }
      setText((prev) => (prev.trim() ? `${prev.trim()}\n${clip.trim()}` : clip.trim()));
    } catch { showToast?.('無法讀取剪貼簿，請直接按 Ctrl+V 貼上', 'error'); }
  };
  const copyFresh = async () => {
    const list = freshOnline.map((c) => c.code);
    if (!list.length) return;
    try {
      await navigator.clipboard.writeText(list.join('\n'));
      showToast?.(`已複製 ${list.length} 組新兌換碼`);
    } catch { showToast?.('無法寫入剪貼簿', 'error'); }
  };
  const redeemCodes = async (codeText) => {
    setBusy(true); setResults(null); setProg(null);
    try {
      const r = await api.hoyoRedeem(gameId, uid, codeText);
      setResults(r.results);
      if (codeText === text) setSent(text);
      const ok = r.results.filter((x) => x.ok).length;
      showToast?.(`兌換完成：成功 ${ok} 個${r.results.length > ok ? `，其他 ${r.results.length - ok} 個看清單` : ''}`);
    } catch (e) { showToast?.(errText(e), 'error'); } finally { setBusy(false); setProg(null); }
  };
  const run = () => redeemCodes(text);
  const redeemFresh = () => {
    if (!freshOnline.length) return;
    redeemCodes(freshOnline.map((c) => c.code).join('\n'));
  };
  const toggleAuto = async (checked) => {
    setAutoOn(checked);
    try {
      await api.saveSettings?.({ autoRedeemCodes: checked });
      showToast?.(checked ? '已開啟自動尋碼兌換（每 6 小時自動巡檢所有已登入遊戲）' : '已關閉自動尋碼兌換');
    } catch (e) {
      setAutoOn(!checked);
      showToast?.(errText(e), 'error');
    }
  };
  const runAutoAll = async () => {
    if (!api.hoyoAutoRedeem || busy || autoBusy) return;
    setAutoBusy(true); setBusy(true); setResults(null); setProg(null);
    try {
      const r = await api.hoyoAutoRedeem();
      if (r?.busy) { showToast?.('目前正在兌換中，請稍候', 'error'); return; }
      const games = Object.entries(r?.games || {});
      const nameOf = (gid) => GAME_NAME[gid] || gid;
      const parts = games.filter(([, g]) => g?.ok?.length).map(([gid, g]) => `${nameOf(gid)} +${g.ok.length}`);
      // 連不上或送出失敗的要講，不能說成沒有新碼
      const bad = games.filter(([, g]) => g?.error || g?.expired || g?.failed).map(([gid, g]) => (g.error || g.expired ? `${nameOf(gid)}：${g.error || g.expired}` : `${nameOf(gid)}：${g.failed} 組沒有兌換成功`));
      if (bad.length) showToast?.(`${parts.length ? `成功兌換 ${parts.join('、')} 組；` : ''}${bad.join('；')}`, 'error');
      else if (parts.length) showToast?.(`自動巡檢完成：成功兌換 ${parts.join('、')} 組新碼！`);
      else showToast?.(r?.attempted ? `自動巡檢完成（檢查了 ${r.attempted} 組，沒有新的可用兌換碼）` : '自動巡檢完成：目前沒有未領取的新兌換碼');
    } catch (e) { showToast?.(errText(e), 'error'); } finally { setAutoBusy(false); setBusy(false); setProg(null); }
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
            : rolesErr ? <span className="card-meta error-text">{rolesErr} · <button className="link" onClick={() => setRolesTry((n) => n + 1)}>重試</button></span>
            : !roles?.length ? <span className="card-meta error-text">這個遊戲還沒登入 HoYoLAB{onOpenRecords ? <> · <button className="link" onClick={() => { onClose(); onOpenRecords(gameId); }}>去登入</button></> : '（到抽卡紀錄或戰績分頁登入）'}</span>
              : (
                <select className="sel" value={uid} disabled={busy} onChange={(e) => setUid(e.target.value)}>
                  {roles.map((r) => <option key={r.uid} value={r.uid} translate="no">{r.name || r.uid} · {r.uid}{r.server ? ` · ${r.server}` : ''}</option>)}
                </select>
              )}
        </div>
        <div className="redeem-online" style={{ border: '1px solid var(--line)', borderRadius: 8, padding: '8px 10px', display: 'flex', flexDirection: 'column', gap: 6, background: 'var(--panel-2)' }}>
          <div className="row" style={{ alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
            <b>網路最新有效兌換碼</b>
            {fetching ? <span className="card-meta">搜尋中…</span>
              : online ? <span className="card-meta">找到 {online.codes.length} 組{freshOnline.length ? ` · ${freshOnline.length} 組未領` : ' · 皆已領過或已過期'}</span> : null}
            <span className="spacer" />
            <button className="btn small ghost" disabled={busy || fetching} onClick={() => fetchOnline(gameId, true)}>↻ 重新搜尋</button>
            {freshOnline.length > 0 && canRedeemWeb && (
              <button className="btn small primary" disabled={busy || fetching} onClick={redeemFresh}>⚡ 一鍵兌換新碼（{freshOnline.length}）</button>
            )}
            {freshOnline.length > 0 && !canRedeemWeb && (
              <button className="btn small" disabled={busy || fetching} onClick={copyFresh}>📋 複製新碼（{freshOnline.length}）</button>
            )}
          </div>
          {fetchErr && <span className="card-meta error-text">{fetchErr}</span>}
          {online?.partialError && <span className="card-meta">{online.partialError}</span>}
          {online && online.codes.length > 0 && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 4, maxHeight: 150, overflowY: 'auto' }}>
              {online.codes.map((c) => {
                const st = usedMap[c.code];
                const used = Boolean(st?.ok || st?.used);
                const expired = Boolean(!used && st?.expired);
                return (
                  <div key={c.code} className="row" style={{ gap: 6, alignItems: 'center', fontSize: 12, opacity: used || expired ? 0.6 : 1 }}>
                    <code style={{ fontWeight: 600 }}>{c.code}</code>
                    <span className={`tag-chip ${used || expired ? 'ghost' : ''}`} style={{ fontSize: 11, padding: '0 6px' }}>
                      {used ? '已用過' : expired ? '已過期' : '新碼'}
                    </span>
                    {c.rewards && <span className="card-meta" style={{ flex: 1, minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }} title={c.rewards}>{c.rewards}</span>}
                    {!used && !expired && (
                      <button className="link" disabled={busy} onClick={() => {
                        if (canRedeemWeb) redeemCodes(c.code);
                        else navigator.clipboard?.writeText(c.code).then(() => showToast?.(`已複製 ${c.code}`)).catch(() => {});
                      }}>{canRedeemWeb ? '兌換' : '複製'}</button>
                    )}
                  </div>
                );
              })}
            </div>
          )}
          {online && online.codes.length === 0 && !fetching && <span className="card-meta">目前沒有查到新的有效兌換碼</span>}
        </div>
        <textarea className="redeem-text" rows={3} placeholder="也可以手動貼上兌換碼或官方兌換連結，一次貼多個（空白、逗號或換行分開）" value={text} disabled={busy} onChange={(e) => setText(e.target.value)} />
        {parsed.length > 0 && !busy && (
          <div className="row" style={{ flexWrap: 'wrap', gap: 6 }}>
            <small className="muted">辨識到 {parsed.length} 組：</small>
            {parsed.slice(0, 12).map((c) => {
              const seen = usedMap[c]?.ok || usedMap[c]?.used;
              return <span key={c} className={`tag-chip ${seen ? 'ghost' : ''}`} title={seen ? '此帳號已兌換過，送出時會自動略過' : undefined}><code>{c}</code>{seen && <small>（已用過）</small>}</span>;
            })}
            {parsed.length > 12 && <small className="muted">…等 {parsed.length} 組</small>}
          </div>
        )}
        <span className="card-meta">兌換過的碼會記下來，下次自動略過。官方限制每個碼之間要隔約 5 秒。</span>
        {busy && prog && <div className="card-meta">兌換中{prog.gameId && autoBusy ? `（${GAME_NAME[prog.gameId] || prog.gameId}）` : ''} {prog.done}/{prog.total}…</div>}
        {results && (
          <ul className="redeem-results">
            {results.map((r) => <li key={`${r.gameId || ''}:${r.code}`} className={r.ok ? 'ok' : r.skipped ? 'skip' : 'bad'}>{r.gameId && <small className="muted">[{GAME_NAME[r.gameId] || r.gameId}] </small>}<code>{r.code}</code> {r.ok ? '✓ ' : r.skipped ? '· ' : '✗ '}{r.message}</li>)}
          </ul>
        )}
        <div className="row" style={{ alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
          <label className="check" style={{ fontSize: 12 }} title="ModHub 開著時每 6 小時自動尋找最新兌換碼，替所有已登入的國際服遊戲兌換尚未領過的新碼">
            <input type="checkbox" checked={autoOn} disabled={busy} onChange={(e) => toggleAuto(e.target.checked)} />
            自動尋找並兌換新碼（所有已登入遊戲）
          </label>
          <span className="spacer" />
          {api.hoyoAutoRedeem && (
            <button className="link" disabled={busy || autoBusy} onClick={runAutoAll}>{autoBusy ? '巡檢中…' : '⚡ 立即巡檢全部遊戲'}</button>
          )}
        </div>
        <div className="row end">
          <button className="btn ghost" disabled={busy} onClick={pasteClip}>📋 貼上</button>
          <span className="spacer" />
          <button className="btn" disabled={busy} onClick={onClose}>關閉</button>
          <button className="btn primary" disabled={busy || !canRedeemWeb || !text.trim()} onClick={run}>{busy ? '兌換中…' : '兌換'}</button>
        </div>
      </div>
    </div>,
    document.body,
  );
}

export default RedeemDialog;

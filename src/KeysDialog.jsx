import React, { useEffect, useMemo, useState } from 'react';
import { api, errText } from './common.jsx';
import { useDialog } from './lib/useDialog.js';
import { useZhName } from './lib/zhNames.js';

/** 作者寫的英文說明後面補上中文（遊戲內面板不翻：翻譯引擎要占幾百 MB 記憶體） */
function ZhLabel({ gameId, text }) {
  const zh = useZhName(gameId, text);
  return zh ? <small className="key-zh"> {zh}</small> : null;
}

/** MOD 選項的預設值：改 ini 的 [Constants]（persist 的話連 d3dx_user.ini），不用每次進遊戲再按 */
export function OptionsSection({ gameId, mod }) {
  const [data, setData] = useState(null);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState(null);
  const load = () => api.modOptions(gameId, mod.path).then(setData).catch((e) => setMsg({ kind: 'error', text: errText(e) }));
  useEffect(() => { load(); }, [gameId, mod.path]); // eslint-disable-line react-hooks/exhaustive-deps
  if (!data || (!data.options.length && !data.edited)) return null;
  const run = async (fn, ok) => {
    setBusy(true);
    setMsg(null);
    try { const r = await fn(); setMsg({ kind: 'info', text: ok(r) }); } catch (e) { setMsg({ kind: 'error', text: errText(e) }); } finally { setBusy(false); load(); }
  };
  const set = (o, v) => run(() => api.setModOption(gameId, mod.path, o.file, o.name, v),
    (r) => `「${o.label}」預設改成 ${v}${r.userIni ? '（遊戲存的值也一起改了）' : ''}。遊戲開著的話按 F10 重新載入`);
  return (
    <section className="opt-section">
      <h4 className="ctl-title">選項預設值</h4>
      <span className="card-meta">選好之後，進遊戲就是這個狀態，不用再按鍵切換。最好在遊戲關著時改：遊戲開著時，遊戲結束可能會把它記住的值寫回去。第一次修改時，原本的 ini 會備份成 .modhub-orig。</span>
      {data.options.map((o) => (
        <div key={`${o.file}:${o.name}`} className="opt-row" title={`${o.file} · ${o.name}${o.persist ? ' · persist' : ''}`}>
          <b>{o.label}</b><ZhLabel gameId={gameId} text={o.label} />
          {o.keys.length > 0 && <span className="opt-keys">{o.keys.map((k) => <kbd key={k}>{k}</kbd>)}</span>}
          <span className="spacer" />
          <select className="sel" aria-label={o.label} value={o.current} disabled={busy} onChange={(e) => set(o, e.target.value)}>
            {(o.values.includes(o.current) ? o.values : [o.current, ...o.values]).map((v) => <option key={v} value={v}>{v}{v === o.default && o.saved && o.current !== o.default ? '（ini 預設）' : ''}</option>)}
          </select>
        </div>
      ))}
      {data.edited && (
        <div className="row">
          <button className="btn small ghost" disabled={busy} onClick={() => run(() => api.resetModOptions(gameId, mod.path), (n) => `已還原 ${n} 個 ini`)}>還原原本的 ini</button>
        </div>
      )}
      {msg && <div className={msg.kind === 'error' ? 'error-text' : 'card-meta'}>{msg.text}</div>}
    </section>
  );
}

const canSendKey = (k) => Boolean(k && !k.gamepad && !k.mouse && k.raw);

// 手把按鍵預設收起來；整組只有手把時還是要顯示，不然那一列是空的
const keyChips = (keys, showPad, trigger) => keys
  .filter((k) => showPad || !k.gamepad || keys.every((x) => x.gamepad))
  .map((k, i) => (trigger?.onTrigger && !trigger.isHold && canSendKey(k)
    ? (
      <button key={i} type="button" className="kbd-btn" disabled={trigger.busy} title={`點一下直接送出 ${k.text} 給遊戲`}
        onClick={() => trigger.onTrigger(k.raw, trigger.label, k.text)}>
        {k.text}
      </button>
    )
    : <kbd key={i} className={k.gamepad ? 'pad' : ''} title={k.raw}>{k.text}</kbd>));

// 依 ini 檔分組；只有一個檔時不顯示檔名
const byFile = (binds) => {
  const m = new Map();
  for (const b of binds) {
    if (!m.has(b.file)) m.set(b.file, []);
    m.get(b.file).push(b);
  }
  return [...m.entries()];
};

/** 疊加介面（窄）：一個按鍵一張小卡。按鍵視窗與面板的「⌨ 按鍵」頁共用 */
export function KeyCards({ binds, showPad = false, onTrigger = null, triggerBusy = false }) {
  const groups = byFile(binds);
  return groups.map(([file, list]) => (
    <section key={file}>
      {groups.length > 1 && <h4 title={file}>{file}</h4>}
      {list.map((b) => {
        const isHold = b.type === 'hold';
        const fwdKey = onTrigger && !isHold ? b.keys.find(canSendKey) : null;
        const backKey = onTrigger && !isHold ? b.back.find(canSendKey) : null;
        return (
          <div key={`${b.section}:${b.line}`} className="keys-item">
            <div className="keys-item-head">
              <div className="keys-item-title"><b>{b.label}</b> <small className="muted">{b.typeLabel}</small></div>
              {(fwdKey || backKey) && (
                <div className="keys-item-acts">
                  {backKey && (
                    <button type="button" className="btn small ghost ov-trigger" disabled={triggerBusy}
                      title={`反向切換（送出 ${backKey.text}）`}
                      onClick={() => onTrigger(backKey.raw, `${b.label}（反向）`, backKey.text)}>
                      ◀ 反向
                    </button>
                  )}
                  {fwdKey && (
                    <button type="button" className="btn small primary ov-trigger" disabled={triggerBusy}
                      title={`點一下直接觸發（送出 ${fwdKey.text}）`}
                      onClick={() => onTrigger(fwdKey.raw, b.label, fwdKey.text)}>
                      ▶ 觸發
                    </button>
                  )}
                </div>
              )}
            </div>
            <div className="keys-cell">
              {keyChips(b.keys, showPad, { onTrigger, busy: triggerBusy, label: b.label, isHold })}
              {b.back.length > 0 && <span className="keys-back">反向 {keyChips(b.back, showPad, { onTrigger, busy: triggerBusy, label: `${b.label}（反向）`, isHold })}</span>}
            </div>
            {b.vars.map((v) => (
              <div key={v.name} className="keys-vals"><code>{v.name.replace(/^\$/, '')}</code>{v.values.length ? `：${v.values.join(' → ')}` : ''}</div>
            ))}
            {b.condition && <div className="keys-cond" title={b.condition}>條件：{b.condition}</div>}
          </div>
        );
      })}
    </section>
  ));
}

/** 一個 MOD 的按鍵設定（ini 的 [Key…] 區段）：哪個鍵會切換什麼 */
export default function KeysDialog({ gameId, mod, onClose, compact = false, onTrigger = null, triggerBusy = false, triggerMsg = null }) {
  const dlg = useDialog({ onClose, label: `按鍵設定：${mod.name}` });
  const [list, setList] = useState(null);
  const [err, setErr] = useState('');
  const [showPad, setShowPad] = useState(false);
  const [q, setQ] = useState('');
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    api.modKeys(gameId, mod.path).then(setList).catch((e) => { setErr(errText(e)); setList([]); });
  }, [gameId, mod.path]);

  // EFF 的滑桿（[ControlN]）另外列
  const controls = useMemo(() => (list || []).filter((b) => b.kind === 'control'), [list]);
  const binds = useMemo(() => (list || []).filter((b) => b.kind !== 'control'), [list]);
  const filteredControls = useMemo(() => {
    const s = q.trim().toLowerCase();
    if (!s) return controls;
    return controls.filter((c) => [c.label, c.variable, c.section].some((x) => x && String(x).toLowerCase().includes(s)));
  }, [controls, q]);
  const filteredBinds = useMemo(() => {
    const s = q.trim().toLowerCase();
    if (!s) return binds;
    return binds.filter((b) => [
      b.label, b.section, b.condition,
      ...(b.keys || []).map((k) => k.text),
      ...(b.back || []).map((k) => k.text),
      ...(b.vars || []).flatMap((v) => [v.name, ...(v.values || [])]),
    ].some((x) => x && String(x).toLowerCase().includes(s)));
  }, [binds, q]);
  // 偵測同一個 MOD 裡多個功能綁定到相同按鍵（合併型 MOD 常見）
  const dupKeys = useMemo(() => {
    const byKey = new Map();
    for (const b of binds) {
      for (const k of b.keys || []) {
        const id = String(k.raw || k.text || '').trim().toLowerCase();
        if (!id) continue;
        const arr = byKey.get(id) || [];
        arr.push(b.label || b.section);
        byKey.set(id, arr);
      }
    }
    return byKey;
  }, [binds]);
  const groups = useMemo(() => byFile(filteredBinds), [filteredBinds]);
  const hasPad = (list || []).some((b) => b.keys?.some((k) => k.gamepad));
  const fmt = (v) => (v === null || v === undefined ? '—' : Number.isInteger(v) ? String(v) : v.toFixed(2));
  const copyKeys = () => {
    const lines = [`[${mod.name}]`];
    for (const b of filteredBinds) {
      const ks = (b.keys || []).filter((k) => showPad || !k.gamepad || b.keys.every((x) => x.gamepad)).map((k) => k.text).join(' / ');
      const back = (b.back || []).filter((k) => showPad || !k.gamepad).map((k) => k.text).join(' / ');
      const vals = (b.vars || []).map((v) => `${v.name.replace(/^\$/, '')}${v.values.length ? `=${v.values.join('/')}` : ''}`).join(', ');
      lines.push(`${ks || '—'}${back ? `（反向 ${back}）` : ''} : ${b.label}${vals ? ` [${vals}]` : ''}`);
    }
    for (const c of filteredControls) lines.push(`滑桿 ${c.label} (${c.variable.replace(/^\$/, '')}): ${fmt(c.value ?? c.default)} [${fmt(c.min)}..${fmt(c.max)}]`);
    navigator.clipboard?.writeText(lines.join('\n')).then(() => { setCopied(true); setTimeout(() => setCopied(false), 1800); }).catch(() => {});
  };

  return (
    <div className="modal-bg" onClick={onClose}>
      <div className={`modal keys-modal ${compact ? 'compact' : ''}`} onClick={(e) => e.stopPropagation()} {...dlg}>
        <h3>{controls.length && !binds.length ? '滑桿設定' : '按鍵設定'}：<span translate="no">{mod.name}</span></h3>
        <p className="card-meta">
          從 MOD 的 ini 讀出（[Key…] 區段）。{onTrigger ? '可直接點「▶ 觸發」或鍵帽送出按鍵給遊戲，也能在遊戲裡按鍵盤切換；' : '在遊戲裡按下對應按鍵切換；'}{mod.enabled ? '' : '這個 MOD 目前停用中，啟用並按 F10 後才有作用；'}
          有「條件」的按鍵只在條件成立時有效（例如角色在畫面上）。
        </p>
        {triggerMsg && <div className={`ov-msg ${triggerMsg.kind || ''}`} role={triggerMsg.kind === 'error' ? 'alert' : 'status'} style={{ margin: '0 0 6px' }}>{triggerMsg.text}</div>}
        {(hasPad || binds.length + controls.length >= 6) && (
          <div className="row">
            {binds.length + controls.length >= 6 && (
              <div className="search-wrap" style={{ maxWidth: 220 }}>
                <input className="search" value={q} onChange={(e) => setQ(e.target.value)}
                  onKeyDown={(e) => { if (e.key === 'Escape' && q) { e.preventDefault(); e.stopPropagation(); setQ(''); } }}
                  placeholder="搜尋按鍵、滑桿或功能…" aria-label="搜尋按鍵" />
                {q && <button type="button" className="search-clear" onClick={() => setQ('')} title="清除搜尋" aria-label="清除搜尋">✕</button>}
              </div>
            )}
            {hasPad && <label className="check"><input type="checkbox" checked={showPad} onChange={(e) => setShowPad(e.target.checked)} />顯示手把按鍵</label>}
          </div>
        )}
        {err && <div className="error-text">{err}</div>}
        {!list && <div className="empty">讀取中…</div>}
        {list && !list.length && !err && <div className="empty">這個 MOD 沒有設定按鍵或滑桿</div>}
        <div className="keys-list">
          {!compact && <OptionsSection gameId={gameId} mod={mod} />}
          {filteredControls.length > 0 && (
            <section className="ctl-section">
              <h4 className="ctl-title">滑桿（EFF：遊戲內按 Insert 開面板調整，數值存在 state.ini）</h4>
              {filteredControls.map((c) => {
                const v = c.value ?? c.default;
                const pct = v === null || c.max === c.min ? 0 : Math.max(0, Math.min(100, ((v - c.min) / (c.max - c.min)) * 100));
                return (
                  <div key={c.section} className="ctl-row" title={`${c.section} · ${c.variable}`}>
                    <div className="ctl-head">
                      <b>{c.label}</b>{!compact && <ZhLabel gameId={gameId} text={c.label} />}
                      <code>{c.variable.replace(/^\$/, '')}</code>
                      <span className="ctl-val">{fmt(v)}{c.value === null && c.default !== null ? '（預設）' : ''}</span>
                    </div>
                    <div className="ctl-bar"><span style={{ width: `${pct}%` }} /></div>
                    <div className="ctl-range"><span>{fmt(c.min)}</span><span>{fmt(c.max)}</span></div>
                  </div>
                );
              })}
            </section>
          )}
          {q.trim() && filteredBinds.length === 0 && filteredControls.length === 0 && <div className="empty small">沒有符合「{q.trim()}」的按鍵或滑桿</div>}
          {compact ? <KeyCards binds={filteredBinds} showPad={showPad} onTrigger={onTrigger} triggerBusy={triggerBusy} /> : groups.map(([file, rows]) => (
            <section key={file}>
              {groups.length > 1 && <h4 title={file}>{file}</h4>}
              <table className="keys-table">
                <thead><tr><th>按鍵</th><th>功能</th><th>方式</th><th>切換的值</th></tr></thead>
                <tbody>
                  {rows.map((b) => {
                    const dupHits = (b.keys || []).flatMap((k) => {
                      const arr = dupKeys.get(String(k.raw || k.text || '').trim().toLowerCase()) || [];
                      return arr.length > 1 ? arr.filter((x) => x !== (b.label || b.section)) : [];
                    });
                    return (
                    <tr key={`${b.section}:${b.line}`}>
                      <td className="keys-cell">
                        {keyChips(b.keys, showPad)}
                        {dupHits.length > 0 && <span className="badge manual" title={`與其他功能共用按鍵：${[...new Set(dupHits)].join('、')}`}>重複</span>}
                        {b.back.length > 0 && <span className="keys-back">反向 {keyChips(b.back, showPad)}</span>}
                      </td>
                      <td>
                        <b>{b.label}</b><ZhLabel gameId={gameId} text={b.label} />
                        {b.label !== b.section && <small className="muted"> [{b.section}]</small>}
                        {b.condition && <div className="keys-cond" title={b.condition}>條件：{b.condition}</div>}
                      </td>
                      <td className="nowrap">{b.typeLabel}</td>
                      <td>
                        {b.vars.map((v) => (
                          <div key={v.name} title={v.name}>
                            <code>{v.name.replace(/^\$/, '')}</code>{v.values.length ? `：${v.values.join(' → ')}${v.values.length > 1 && b.type === 'cycle' ? ' ↺' : ''}` : ''}
                          </div>
                        ))}
                      </td>
                    </tr>
                    );
                  })}
                </tbody>
              </table>
            </section>
          ))}
        </div>
        <div className="row end">
          {(binds.length > 0 || controls.length > 0) && (
            <button className="btn ghost" onClick={copyKeys}>{copied ? '已複製 ✓' : '📋 複製按鍵'}</button>
          )}
          <span className="spacer" />
          <button className="btn" onClick={onClose}>關閉</button>
        </div>
      </div>
    </div>
  );
}

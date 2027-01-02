import React, { useState } from 'react';
import { useDialog } from './lib/useDialog.js';

/**
 * 開遊戲前的提醒：啟用中的 MOD 有衝突、缺檔、有新版
 * 「仍然啟動」照常開遊戲；「先處理」回到本機 MOD；可以勾「以後不要檢查」（設定裡也能改回來）
 * 勾「先不提醒」時，兩顆按鈕會帶 true，由呼叫端記住這次的問題
 */
export default function PrelaunchDialog({ result, gameName, onLaunch, onFix, onClose, onDisableCheck }) {
  const dlg = useDialog({ onClose, label: '開遊戲前的檢查' });
  const { conflicts = [], issues = [], updates = [] } = result;
  const [remember, setRemember] = useState(false);
  const [open, setOpen] = useState({});
  const toggle = (k) => setOpen((o) => ({ ...o, [k]: !o[k] }));
  return (
    <div className="modal-bg" onClick={onClose}>
      <div className="modal prelaunch" onClick={(e) => e.stopPropagation()} {...dlg}>
        <h3>啟動{gameName}前的檢查</h3>
        <span className="card-meta">啟用中的 MOD 有下面這些狀況，可以先處理，也可以直接啟動。</span>
        <div className="pl-list">
          {conflicts.length > 0 && (
            <section>
              <b>⚠ {conflicts.length} 組衝突</b>
              <small className="muted">改到同一個模型，遊戲裡可能只會看到其中一個</small>
              <ul>{(open.c ? conflicts : conflicts.slice(0, 5)).map((p) => <li key={`${p.a.path}|${p.b.path}`} translate="no">{p.a.name} ⇄ {p.b.name}</li>)}</ul>
              {conflicts.length > 5 && <button type="button" className="link" onClick={() => toggle('c')}>{open.c ? '收起' : `…另外 ${conflicts.length - 5} 組`}</button>}
            </section>
          )}
          {issues.length > 0 && (
            <section>
              <b>🩺 {issues.length} 個 MOD 可能壞掉</b>
              <ul>{(open.i ? issues : issues.slice(0, 5)).map((m) => <li key={m.path}><span translate="no">{m.name}</span>：{m.issues[0]?.text}{m.issues.length + m.more > 1 ? ` 等 ${m.issues.length + m.more} 個問題` : ''}</li>)}</ul>
              {issues.length > 5 && <button type="button" className="link" onClick={() => toggle('i')}>{open.i ? '收起' : `…另外 ${issues.length - 5} 個`}</button>}
            </section>
          )}
          {updates.length > 0 && (
            <section>
              <b>⇩ {updates.length} 個 MOD 有新版</b>
              <ul>{(open.u ? updates : updates.slice(0, 5)).map((m) => <li key={m.path} translate="no">{m.name}{m.remoteVersion ? ` → ${m.remoteVersion}` : ''}</li>)}</ul>
              {updates.length > 5 && <button type="button" className="link" onClick={() => toggle('u')}>{open.u ? '收起' : `…另外 ${updates.length - 5} 個`}</button>}
            </section>
          )}
        </div>
        <label className="pl-remember">
          <input type="checkbox" checked={remember} onChange={(e) => setRemember(e.target.checked)} />
          這些問題先不提醒（有新的才跳）
        </label>
        <div className="row end">
          <button className="link" onClick={onDisableCheck} title="可以在「設定 → 啟動遊戲」再打開">以後不要檢查</button>
          <span className="spacer" />
          <button className="btn" onClick={() => onFix(remember)}>先處理</button>
          <button className="btn primary" onClick={() => onLaunch(remember)} autoFocus>仍然啟動</button>
        </div>
      </div>
    </div>
  );
}

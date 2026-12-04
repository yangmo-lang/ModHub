import React, { useEffect, useState } from 'react';
import { api, errText } from './common.jsx';
import ElevatedSettings from './Elevated.jsx';
import M7aTasks from './M7aTasks.jsx';

const STAGE = { launching: '透過 XXMI 開遊戲…', waiting: '等遊戲開好…', m7a: '啟動三月七小助手…' };

/** 主畫面「星鐵 → 自動每日」：第三方工具 March7thAssistant 的資料夾、執行任務、定時與完整任務設定 */
export default function M7aDaily({ showToast }) {
  const [st, setSt] = useState(null);
  const [msg, setMsg] = useState('');
  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState(null);
  const [stage, setStage] = useState(null);
  const [running, setRunning] = useState(false);

  const refresh = () => api.m7aStatus().then(setSt).catch((e) => setMsg(errText(e)));
  useEffect(() => {
    refresh();
    const offP = api.onM7aProgress(setProgress);
    const offS = api.onM7aStage((s) => setStage(s?.stage || null));
    const onFocus = () => refresh();
    window.addEventListener('focus', onFocus);
    return () => { offP(); offS(); window.removeEventListener('focus', onFocus); };
  }, []);

  if (!st) return null;

  const save = async (patch) => {
    setSt((s) => ({ ...s, ...patch }));
    await api.saveSettings(patch);
    refresh();
  };

  const run = async () => {
    setRunning(true);
    try { await api.m7aRun(); } catch { /* 錯誤由主視窗的 m7a:error 提示 */ } finally { setTimeout(() => setRunning(false), 3000); }
  };

  const openLauncher = async () => {
    setMsg('');
    try {
      await api.m7aOpenLauncher();
    } catch (e) {
      setMsg(errText(e));
    }
  };

  const download = async () => {
    setBusy(true);
    setMsg('');
    try {
      const r = await api.m7aDownloadPackage();
      if (!r.cancelled) setMsg(`已下載到 ${r.path}。請自行解壓縮到全英文資料夾（例如 C:\\March7thAssistant），開啟 March7th Launcher.exe 完成初次設定，再回來選資料夾。`);
    } catch (e) {
      setMsg(errText(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="autodaily">
      <header className="toolbar">
        <b className="ad-title">自動每日（三月七小助手）</b>
        <div className="spacer" />
        {stage && <span className="card-meta">{STAGE[stage] || stage}</span>}
        {st.found && st.launcherExe && (
          <button className="btn" onClick={openLauncher} title="開啟 March7th Launcher.exe 進行完整設定">開啟啟動器</button>
        )}
        <button className="btn primary" disabled={!st.exe || running || Boolean(stage)} onClick={run}>{running || stage ? '啟動中…' : '▶ 執行三月七小助手'}</button>
      </header>
      <div className="ad-body">
        <div className="update-settings od-settings">
          <b>崩壞：星穹鐵道小助手（March7thAssistant）</b>
          <span className="card-meta">
            由第三方工具 <button className="link" onClick={() => api.openExternal(st.pages.github)}>March7thAssistant</button>（GPL-3.0）執行；
            ModHub 只負責啟動（<code>March7th Assistant.exe {st.m7aTask || 'main'}</code>）並讀寫它的 <code>userdata\config.yaml</code>。它會模擬操作遊戲，可能違反遊戲條款，風險自負。
            在遊戲內面板（Alt+N）選星鐵就有「▶ 三月七」按鈕。
          </span>

          <div className="row">
            <input
              value={st.m7aRoot}
              placeholder={st.found ? `自動找到：${st.found}` : 'March7thAssistant 資料夾（含 March7th Assistant.exe）'}
              onChange={(e) => setSt({ ...st, m7aRoot: e.target.value })}
              onBlur={() => save({ m7aRoot: st.m7aRoot.trim() })}
            />
            <button className="btn" onClick={async () => { const p = await api.pickFolder(); if (p) save({ m7aRoot: p }); }}>瀏覽</button>
          </div>

          {st.found ? (
            <span className="card-meta">
              {st.exe ? `✓ ${st.exe}` : `⚠ 找到資料夾但缺少 March7th Assistant.exe（目前僅有啟動器：${st.launcherExe}）`}
            </span>
          ) : (
            <div className="row">
              <span className="card-meta">{st.configuredButMissing ? '這個資料夾裡找不到 March7th Assistant.exe 或 March7th Launcher.exe' : '還沒找到三月七小助手'}</span>
              <button className="btn small" disabled={busy} onClick={download}>
                {busy ? (progress?.total ? `下載中 ${Math.round((progress.received / progress.total) * 100)}%` : '下載中…') : '下載官方 Windows 版'}
              </button>
              <button className="link" onClick={() => api.openExternal(st.pages.home)}>官方網站</button>
            </div>
          )}

          {st.found && (
            <div className="row">
              <label className="inline">執行任務
                <select className="sel fit" value={st.m7aTask} onChange={(e) => save({ m7aTask: e.target.value })}>
                  {(st.tasks || []).map((t) => <option key={t.id} value={t.id}>{t.label}</option>)}
                </select>
              </label>
              <label className="inline">開遊戲
                <select className="sel fit" value={st.m7aLaunchVia} onChange={(e) => save({ m7aLaunchVia: e.target.value })} title="選 XXMI 時 ModHub 先透過 XXMI 開星鐵（會載入 MOD），遊戲開好後才啟動三月七小助手">
                  <option value="xxmi">ModHub 先透過 XXMI 開（載入 MOD）</option>
                  <option value="m7a">交給三月七小助手開遊戲</option>
                </select>
              </label>
            </div>
          )}

          <div className="row">
            <label className="check">
              <input type="checkbox" checked={Boolean(st.m7aScheduleEnabled)} onChange={(e) => save({ m7aScheduleEnabled: e.target.checked })} />
              每天定時執行
            </label>
            <input type="time" className="od-time" value={st.m7aScheduleTime} disabled={!st.m7aScheduleEnabled} onChange={(e) => save({ m7aScheduleTime: e.target.value })} />
            <span className="card-meta">
              ModHub 開著時（含縮在系統匣）到時間啟動一次；超過 30 分鐘才打開 ModHub 就不補跑；手動執行不影響定時
              {st.nextRun ? ` · 下次定時：${st.nextRun.day === 'today' ? '今天' : '明天'} ${st.nextRun.time}` : ''}
              {st.m7aLastRunDate ? ` · 上次執行 ${st.m7aLastRunDate}` : ''}
            </span>
          </div>

          {st.found && st.exe && <ElevatedSettings compact key={`${st.m7aTask}|${st.found}`} />}
          {msg && <div className="card-meta">{msg}</div>}
        </div>

        {st.found && (
          <div className="update-settings">
            <M7aTasks key={st.found} gameExe={st.gameExe} />
          </div>
        )}
      </div>
    </div>
  );
}

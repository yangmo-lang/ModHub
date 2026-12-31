import React, { useState } from 'react';
import { api, errText, TimePresets } from './common.jsx';
import useAutomationTool from './useAutomationTool.js';
import ScheduleNote from './ScheduleNote.jsx';
import OverlayHint from './OverlayHint.jsx';
import ElevatedSettings from './Elevated.jsx';
import M7aTasks from './M7aTasks.jsx';
import DailyResult from './DailyResult.jsx';
import { FromPlanner } from './FarmLink.jsx';

const STAGE = { launching: '透過 XXMI 開遊戲…', waiting: '等遊戲開好…', m7a: '啟動三月七小助手…' };

const TOOL = {
  status: 'm7aStatus', onProgress: 'onM7aProgress', onStage: 'onM7aStage', run: 'm7aRun', download: 'm7aDownloadPackage',
  downloadedMsg: (p) => `已下載到 ${p}。請自行解壓縮到全英文資料夾（例如 C:\\March7thAssistant），開啟 March7th Launcher.exe 完成初次設定，再回來選資料夾。`,
};

const COMPACT_M7A_KEY = 'modhub.daily.compact.m7a';
/** 主畫面「星鐵 → 自動每日」：第三方工具 March7thAssistant 的資料夾、執行任務、定時與完整任務設定 */
export default function M7aDaily({ showToast, onOpenPlanner }) {
  const { st, setSt, msg, setMsg, busy, progressText, stage, starting, refresh, save, run, download } = useAutomationTool(TOOL);
  const [compactEnv, setCompactEnvState] = useState(() => { try { return localStorage.getItem(COMPACT_M7A_KEY) === '1'; } catch { return false; } });
  const toggleEnv = () => setCompactEnvState((v) => {
    const next = !v;
    try { localStorage.setItem(COMPACT_M7A_KEY, next ? '1' : '0'); } catch {}
    return next;
  });
  if (!st) return <div className="autodaily"><div className={msg ? 'empty error-text' : 'empty'} role={msg ? 'alert' : 'status'}>{msg ? <>讀不到狀態：{msg}<br /><button className="btn" onClick={() => { setMsg(''); refresh(); }}>重試</button></> : '讀取中…'}</div></div>;

  const openLauncher = async () => {
    setMsg('');
    try {
      await api.m7aOpenLauncher();
    } catch (e) {
      setMsg(errText(e));
    }
  };

  return (
    <div className="autodaily">
      <header className="toolbar">
        <b className="ad-title">自動每日（三月七小助手）</b>
        <div className="spacer" />
        {stage && <span className="card-meta">{STAGE[stage] || stage}</span>}
        {st.found && (
          <button className="btn ghost" onClick={toggleEnv}>{compactEnv ? '展開環境設定' : '收合環境設定'}</button>
        )}
        {st.found && st.launcherExe && (
          <button className="btn" onClick={openLauncher} title="開啟 March7th Launcher.exe 進行完整設定">開啟啟動器</button>
        )}
        <button className="btn primary" disabled={!st.exe || starting} onClick={run}>{starting ? '啟動中…' : '▶ 執行三月七小助手'}</button>
      </header>
      <div className="ad-body">
        {st.found && compactEnv && (
          <div className="update-settings od-settings">
            <div className="row" style={{ alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
              <span className="card-meta">
                ✓ 三月七小助手 · 任務：{(st.tasks || []).find((t) => t.id === st.m7aTask)?.label || st.m7aTask || '完整執行'} · {st.m7aLaunchVia === 'xxmi' ? 'XXMI 開遊戲' : '小助手開遊戲'} · {st.m7aScheduleEnabled ? `定時 ${st.m7aScheduleTime || ''}` : '未定時'}
              </span>
              <button type="button" className="link" onClick={toggleEnv}>調整設定</button>
            </div>
          </div>
        )}
        {(!st.found || !compactEnv) && (
        <div className="update-settings od-settings">
          <b>崩壞：星穹鐵道小助手（March7thAssistant）</b>
          <span className="card-meta">
            由第三方工具 <button className="link" onClick={() => api.openExternal(st.pages.github)}>March7thAssistant</button>（GPL-3.0）執行；
            ModHub 只負責啟動（<code>March7th Assistant.exe {st.m7aTask || 'main'}</code>）並讀寫它的 <code>userdata\config.yaml</code>。它會模擬操作遊戲，可能違反遊戲條款，風險自負。
            <OverlayHint game="星鐵" button="▶ 三月七" />
          </span>

          <div className="row">
            <input
              value={st.m7aRoot}
              placeholder={st.found ? `自動找到：${st.found}` : 'March7thAssistant 資料夾（含 March7th Assistant.exe）'}
              onChange={(e) => setSt({ ...st, m7aRoot: e.target.value })}
              onBlur={() => save({ m7aRoot: st.m7aRoot.trim() })}
              onKeyDown={(e) => { if (e.key === 'Enter' && !e.nativeEvent.isComposing) e.currentTarget.blur(); }}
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
                {progressText || '下載官方 Windows 版'}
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
              <input type="checkbox" checked={Boolean(st.m7aScheduleEnabled)} disabled={Boolean(st.takeover)} onChange={(e) => save({ m7aScheduleEnabled: e.target.checked })} />
              每天定時執行
            </label>
            <input type="time" className="od-time" value={st.m7aScheduleTime} disabled={!st.m7aScheduleEnabled || Boolean(st.takeover)} onChange={(e) => e.target.value && save({ m7aScheduleTime: e.target.value })} />
            <TimePresets value={st.m7aScheduleTime} disabled={!st.m7aScheduleEnabled || Boolean(st.takeover)} onPick={(v) => save({ m7aScheduleTime: v })} />
            <ScheduleNote st={st} enabled={st.m7aScheduleEnabled} lastRunDate={st.m7aLastRunDate} save={save} />
          </div>

          {st.found && st.exe && <ElevatedSettings compact key={`${st.m7aTask}|${st.found}`} />}
        </div>
        )}
        {(st.lastResult || msg) && (
          <div className="update-settings od-settings">
            <DailyResult tool="m7a" result={st.lastResult} onRefresh={refresh} onRerun={() => run()} rerunDisabled={starting || !st.found || !st.exe} />
            {msg && <div className="card-meta">{msg}</div>}
          </div>
        )}

        {st.found && (
          <div className="update-settings">
            <FromPlanner onClick={onOpenPlanner} />
            <M7aTasks key={st.found} gameExe={st.gameExe} />
          </div>
        )}
      </div>
    </div>
  );
}

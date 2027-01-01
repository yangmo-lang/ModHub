import React, { useState } from 'react';
import { api, errText, TimePresets } from './common.jsx';
import useAutomationTool from './useAutomationTool.js';
import ElevatedSettings from './Elevated.jsx';
import MaaEndTasks from './MaaEndTasks.jsx';
import DailyResult from './DailyResult.jsx';
import ScheduleNote from './ScheduleNote.jsx';
import OverlayHint from './OverlayHint.jsx';
import { FromPlanner } from './FarmLink.jsx';

// MaaEnd「啟動遊戲」前置任務的伺服器（名稱與 MaaEnd 的繁中介面相同）
const REGION_LABEL = { CN: '國服（官方啟動器）', Global: '國際服（官方啟動器）', Bilibili: 'B服', TapTap: 'TapTap', Steam: 'Steam', Epic: 'Epic' };

const STAGE = { retry: '準備自動重跑…', launching: '透過 XXMI 開遊戲…', waiting: '等遊戲開好…', maaend: '啟動 MaaEnd…' };

const TOOL = {
  status: 'meStatus', onProgress: 'onMeProgress', onStage: 'onMeStage', run: 'meRun', download: 'meDownloadPackage',
  downloadedMsg: (p) => `已下載到 ${p}。請自己解壓縮到想放的資料夾（例如 C:\\MaaEnd），打開 MaaEnd 設定好任務，再回來選資料夾。`,
};

const COMPACT_ME_KEY = 'modhub.daily.compact.me';
/** 主畫面「終末地 → 自動每日」：第三方工具 MaaEnd 的資料夾、要執行的實例、定時；任務清單只讀（在 MaaEnd 裡設定） */
export default function MaaEndDaily({ showToast, onPickWeapons, onOpenPlanner }) {
  const { st, setSt, msg, setMsg, busy, setBusy, progressText, stage, starting, refresh, save, run, runAction, download } = useAutomationTool(TOOL);
  const [compactEnv, setCompactEnvState] = useState(() => { try { return localStorage.getItem(COMPACT_ME_KEY) === '1'; } catch { return false; } });
  const [taskReload, setTaskReload] = useState(0);
  const toggleEnv = () => setCompactEnvState((v) => {
    const next = !v;
    try { localStorage.setItem(COMPACT_ME_KEY, next ? '1' : '0'); } catch {}
    return next;
  });
  if (!st) return <div className="autodaily"><div className={msg ? 'empty error-text' : 'empty'} role={msg ? 'alert' : 'status'}>{msg ? <>讀不到狀態：{msg}<br /><button className="btn" onClick={() => { setMsg(''); refresh(); }}>重試</button></> : '讀取中…'}</div></div>;
  const inst = st.instances.find((i) => i.name === st.instance);
  const setZhtw = async (on) => {
    setBusy(true);
    try { setSt(await api.meSetZhtw(on)); setMsg(on ? '已安裝繁體中文支援，下次啟動 MaaEnd 生效' : '已移除繁體中文支援，下次啟動 MaaEnd 生效'); } catch (e) { setMsg(errText(e)); } finally { setBusy(false); }
  };
  return (
    <div className="autodaily">
      <header className="toolbar">
        <b className="ad-title">自動每日（MaaEnd）</b>
        <div className="spacer" />
        {stage && <span className="card-meta">{STAGE[stage] || stage}</span>}
        {st.found && (
          <>
            <button className="btn ghost" onClick={toggleEnv}>{compactEnv ? '展開環境設定' : '收合環境設定'}</button>
            <button className="btn" disabled={starting} onClick={() => api.meOpenTool().catch((e) => setMsg(errText(e)))} title="開啟 MaaEnd 主視窗調整進階設定或更新">開啟 MaaEnd</button>
          </>
        )}
        <button className="btn primary" disabled={!st.found || !st.instance || starting} onClick={run}>{starting ? '啟動中…' : '▶ 執行 MaaEnd'}</button>
      </header>
      <div className="ad-body">
        {st.found && compactEnv && (
          <div className="update-settings od-settings">
            <div className="row" style={{ alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
              <span className="card-meta">
                ✓ MaaEnd · 實例：{st.instance || '未選擇'} · {st.meLaunchVia === 'xxmi' ? 'XXMI 開遊戲' : 'MaaEnd 開遊戲'} · {st.meScheduleEnabled ? `定時 ${st.meScheduleTime || ''}` : '未定時'}
              </span>
              <button type="button" className="link" onClick={toggleEnv}>調整設定</button>
            </div>
          </div>
        )}
        {(!st.found || !compactEnv) && (
        <div className="update-settings od-settings">
          <b>終末地小助手（MaaEnd）</b>
          <span className="card-meta">
            由第三方工具 <button className="link" onClick={() => api.openExternal(st.pages.github)}>MaaEnd</button>（AGPL-3.0）執行；
            ModHub 只負責啟動（<code>MaaEnd.exe --autostart -i 實例</code>）並讀取它的設定。它會模擬操作遊戲，可能違反遊戲條款，風險自負。
            <OverlayHint game="終末地" button="MaaEnd" />
          </span>
          <div className="row">
            <input value={st.meRoot} placeholder={st.found ? `自動找到：${st.found}` : 'MaaEnd 資料夾（含 MaaEnd.exe）'} onChange={(e) => setSt({ ...st, meRoot: e.target.value })} onBlur={() => save({ meRoot: st.meRoot.trim() })} onKeyDown={(e) => { if (e.key === 'Enter' && !e.nativeEvent.isComposing) e.currentTarget.blur(); }} />
            <button className="btn" onClick={async () => { const p = await api.pickFolder(); if (p) save({ meRoot: p }); }}>瀏覽</button>
          </div>
          {st.found
            ? <span className="card-meta">✓ {st.exe}</span>
            : (
              <div className="row">
                <span className="card-meta">{st.configuredButMissing ? '這個資料夾裡找不到 MaaEnd.exe' : '還沒找到 MaaEnd'}</span>
                <button className="btn small" disabled={busy} onClick={download}>{progressText || '下載官方 Windows 版'}</button>
                <button className="link" onClick={() => api.openExternal(st.pages.home)}>官方網站</button>
              </div>
            )}
          {st.found && (
            <div className="row">
              <label className="inline">執行實例
                <select className="sel fit" value={st.instance} disabled={!st.instances.length} onChange={(e) => save({ meInstance: e.target.value })}>
                  {!st.instances.length && <option value="">（沒有實例）</option>}
                  {st.instances.map((i) => <option key={i.id || i.name} value={i.name}>{i.name}{i.name === st.defaultName ? '（MaaEnd 的自動執行實例）' : ''}</option>)}
                </select>
              </label>
              <label className="inline">開遊戲
                <select className="sel fit" value={st.meLaunchVia} onChange={(e) => save({ meLaunchVia: e.target.value })} title="選 XXMI 時 ModHub 先透過 XXMI 開終末地（會載入 MOD），遊戲開好後才啟動 MaaEnd">
                  <option value="xxmi">ModHub 先透過 XXMI 開（載入 MOD）</option>
                  <option value="maaend">交給 MaaEnd（實例裡的「啟動遊戲」）</option>
                </select>
              </label>
              <label className="check"><input type="checkbox" checked={Boolean(st.meQuit)} onChange={(e) => save({ meQuit: e.target.checked })} />跑完關閉 MaaEnd</label>
            </div>
          )}
          {st.found && st.meLaunchVia === 'maaend' && st.launch && (
            <div className="row">
              <label className="inline">伺服器
                <select className="sel fit" value={st.meRegion || ''} onChange={(e) => save({ meRegion: e.target.value })}>
                  <option value="">自動{st.launch.guess ? `（判斷為 ${REGION_LABEL[st.launch.guess]}）` : st.launch.pretask?.region ? `（沿用 MaaEnd：${REGION_LABEL[st.launch.pretask.region] || st.launch.pretask.region}）` : '（判斷不出來）'}</option>
                  {Object.entries(REGION_LABEL).map(([k, l]) => <option key={k} value={k}>{l}</option>)}
                </select>
              </label>
              <span className="card-meta">
                執行時 ModHub 會打開「{st.instance}」的「啟動遊戲」前置任務，伺服器設為 {REGION_LABEL[st.launch.region] || '（不變）'}
                {st.launch.pretask && (!st.launch.pretask.enabled || (st.launch.region && st.launch.pretask.region !== st.launch.region))
                  ? `（目前 MaaEnd 裡是${st.launch.pretask.enabled ? '' : '沒打開、'}${REGION_LABEL[st.launch.pretask.region] || st.launch.pretask.region || '未設定'}）` : ''}
                。自動判斷依終末地資料夾：{st.launch.gameDir || '（找不到，請到「設定」確認 XXMI 或終末地遊戲資料夾）'}
              </span>
            </div>
          )}
          <div className="row">
            <label className="check"><input type="checkbox" checked={Boolean(st.meScheduleEnabled)} disabled={Boolean(st.takeover)} onChange={(e) => save({ meScheduleEnabled: e.target.checked })} />每天定時執行</label>
            <input type="time" className="od-time" value={st.meScheduleTime} disabled={!st.meScheduleEnabled || Boolean(st.takeover)} onChange={(e) => e.target.value && save({ meScheduleTime: e.target.value })} />
            <TimePresets value={st.meScheduleTime} disabled={!st.meScheduleEnabled || Boolean(st.takeover)} onPick={(v) => save({ meScheduleTime: v })} />
            <ScheduleNote st={st} enabled={st.meScheduleEnabled} lastRunDate={st.meLastRunDate} save={save} />
          </div>
          {st.found && st.zhtw && (
            <div className="row od-zhtw">
              <b>繁體中文遊戲畫面</b>
              <span className="card-meta">{st.zhtw.installed
                ? '✓ 已安裝支援外掛；遊戲文字用繁體中文即可，MaaEnd 更新後會自動補回'
                : st.zhtw.enabled
                  ? '下次執行時會自動裝好支援外掛'
                  : 'MaaEnd 有些畫面只認簡體中文。遊戲文字是繁體中文時，安裝 ModHub 的支援外掛（辨識時繁體、簡體都算對）'}</span>
              {!st.zhtw.installed && <button className="btn small" disabled={busy} onClick={() => setZhtw(true)}>安裝外掛</button>}
              {st.zhtw.enabled && <button className="link" disabled={busy} onClick={() => setZhtw(false)}>移除</button>}
            </div>
          )}
          {/* MaaEnd v3.4.0 起移除了隱藏 UID 的 MOD 檢查（nodes.json 沒有這個節點）：沒勾過就不用顯示 */}
          {st.found && (st.bypassState !== 'missing' || st.meBypassModCheck) && (
            <div className="row od-zhtw">
              <b>隱藏 UID 的 MOD</b>
              <label className="check">
                <input type="checkbox" checked={Boolean(st.meBypassModCheck)} disabled={busy} onChange={async (e) => {
                  const on = e.target.checked;
                  setBusy(true);
                  try { setSt(await api.meSetBypassModCheck(on)); setMsg(on ? '已繞過 MaaEnd 的 MOD 檢查' : '已還原 MaaEnd 的 MOD 檢查'); } catch (err) { setMsg(errText(err)); } finally { setBusy(false); }
                }} />
                繞過 MaaEnd 的 MOD 檢查
              </label>
              <span className="card-meta">
                {st.bypassState === 'bypassed' ? '✓ 已繞過；' : st.bypassState === 'unknown' ? '⚠ MaaEnd 的檢查格式變了，沒辦法自動繞過；' : st.bypassState === 'missing' ? '✓ 目前的 MaaEnd 已沒有這項檢查（v3.4.0 起移除），不需要繞過；以下是舊版的說明：' : ''}
                MaaEnd 每個任務開始前會辨識畫面左下角的 UID，看不到（例如用 Advanced HUD Control 隱藏 UID）就判定有 MOD 並中止。
                勾選後檢查不通過也繼續執行（只改它 nodes.json 裡這一個檢查的下一步，第一次會備份，取消勾選即還原）。
                隱藏 UID 的 MOD 若也遮住其他文字，相關任務仍可能辨識失敗。
              </span>
            </div>
          )}
          {st.found && <ElevatedSettings compact key={`${st.instance}|${st.meQuit}|${st.found}`} />}
        </div>
        )}
        {st.found && st.pendingUpdate && (
          <div className="update-settings od-settings">
            <div className="row od-zhtw">
              <b>MaaEnd 更新</b>
              <span className="card-meta">v{st.pendingUpdate} 已下載、還沒安裝。先打開 MaaEnd 讓它裝完再關掉，下次執行才套得到繁體中文補丁</span>
              <button className="btn small" disabled={starting} onClick={() => api.meOpenTool().catch((e) => setMsg(errText(e)))}>打開 MaaEnd 更新</button>
            </div>
          </div>
        )}
        {(st.lastResult || msg) && (
          <div className="update-settings od-settings">
            <DailyResult tool="me" result={st.lastResult} onRefresh={refresh} onRerun={() => runAction(() => api.meRerun())} onReordered={() => setTaskReload((k) => k + 1)} rerunDisabled={starting} />
            {msg && <div className="card-meta">{msg}</div>}
          </div>
        )}

        {st.found && (
          <div className="update-settings">
            <FromPlanner onClick={onOpenPlanner} />
            {st.error
              ? <span className="card-meta">{st.error}</span>
              : <MaaEndTasks instanceId={inst?.id || ''} instanceName={inst?.name || ''} onPickWeapons={onPickWeapons} reloadKey={taskReload} />}
            <span className="card-meta">MaaEnd 開著時再按執行不會自動開始，請先關閉 MaaEnd。</span>
          </div>
        )}
      </div>
    </div>
  );
}

import React from 'react';
import { gotoChain } from './lib/gotoChain.js';

/** 計算距離下一次定時的文字（如「約 2 小時 15 分後」），超過 24 小時或格式不符回傳空字串 */
function countdown(next) {
  if (!next?.time) return '';
  const m = /^(\d{1,2}):(\d{2})$/.exec(next.time);
  if (!m) return '';
  const now = new Date();
  const target = new Date(now.getFullYear(), now.getMonth(), now.getDate() + (next.day === 'tomorrow' ? 1 : 0), Number(m[1]), Number(m[2]), 0, 0);
  const mins = Math.round((target.getTime() - now.getTime()) / 60000);
  if (mins <= 0 || mins > 24 * 60) return '';
  const h = Math.floor(mins / 60);
  const r = mins % 60;
  if (h && r) return `（約 ${h} 小時 ${r} 分後）`;
  if (h) return `（約 ${h} 小時後）`;
  return `（約 ${r} 分鐘後）`;
}

/**
 * 三套自動每日「每天定時執行」後面的說明：錯過時間會不會補跑、下次與上次執行。
 * 定時要 ModHub 開著才會跑，沒開「開機自動啟動」時重開機後就不會執行，所以在這裡提醒並可直接開啟。
 * 被依序執行接手（st.takeover）時改講依序的時間與順位
 * @param st status()：{ nextRun, catchUp, openAtLogin, takeover }；save(patch) 存設定並重讀狀態
 */
export default function ScheduleNote({ st, enabled, lastRunDate, save }) {
  const t = st.takeover;
  if (t) {
    return (
      <>
        <span className="card-meta">
          已由依序執行接手：每天 {t.time} 開始，{t.position ? `第 ${t.position} 個` : '但這一套目前不會執行（到總覽看原因）'}
          {t.next ? ` · 下次：${t.next.day === 'today' ? '今天' : '明天'} ${t.next.time}${countdown(t.next)}` : ''}
          {lastRunDate ? ` · 上次執行 ${lastRunDate}` : ''}
{' '}
          <button type="button" className="link" onClick={gotoChain}>到總覽設定</button>
        </span>
        {!st.openAtLogin && (
          <span className="card-meta warn-text">
            重新開機後要先打開 ModHub，定時才會執行。
            <button className="link" onClick={() => save({ openAtLogin: true })}>開機時自動啟動 ModHub</button>
          </span>
        )}
      </>
    );
  }
  return (
    <>
      <span className="card-meta">想讓幾套自動接著跑，可以<button type="button" className="link" onClick={gotoChain}>到總覽設定排序</button></span>
      {enabled && <span className="card-meta">
        ModHub 開著時（含縮在系統匣）到時間啟動一次；{st.catchUp ? '錯過時間的話，當天之後打開 ModHub 仍會補跑一次' : '超過 30 分鐘才打開 ModHub 就不補跑'}；手動執行不影響定時
        {st.nextRun ? ` · 下次定時：${st.nextRun.day === 'today' ? '今天' : '明天'} ${st.nextRun.time}${countdown(st.nextRun)}` : ''}
        {lastRunDate ? ` · 上次執行 ${lastRunDate}` : ''}
      </span>}
      {enabled && st.powerNote?.next.length > 0 && (
        <span className="card-meta warn-text">跑完會{st.powerNote.power}，之後的{st.powerNote.next.join('、')}定時就不會執行；改用依序執行會自動排到最後。</span>
      )}
      {enabled && st.powerNote && st.catchUp && (
        <span className="card-meta warn-text">當天補跑時，跑完也會{st.powerNote.power}。</span>
      )}
      {enabled && !st.openAtLogin && (
        <span className="card-meta warn-text">
          重新開機後要先打開 ModHub，定時才會執行。
          <button className="link" onClick={() => save({ openAtLogin: true })}>開機時自動啟動 ModHub</button>
        </span>
      )}
      {enabled && !st.catchUp && (
        <span className="card-meta">
          電腦那時沒開或在睡眠（不會自動喚醒）的話，這天就不會執行。
          <button className="link" onClick={() => save({ dailyCatchUp: true })}>改成當天補跑一次</button>
        </span>
      )}
    </>
  );
}

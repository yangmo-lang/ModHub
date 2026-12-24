import React from 'react';

/**
 * 三套自動每日「每天定時執行」後面的說明：錯過時間會不會補跑、下次與上次執行。
 * 定時要 ModHub 開著才會跑，沒開「開機自動啟動」時重開機後就不會執行，所以在這裡提醒並可直接開啟。
 * @param st status()：{ nextRun, catchUp, openAtLogin }；save(patch) 存設定並重讀狀態
 */
export default function ScheduleNote({ st, enabled, lastRunDate, save }) {
  return (
    <>
      <span className="card-meta">
        ModHub 開著時（含縮在系統匣）到時間啟動一次；{st.catchUp ? '錯過時間的話，當天之後打開 ModHub 仍會補跑一次' : '超過 30 分鐘才打開 ModHub 就不補跑'}；手動執行不影響定時
        {st.nextRun ? ` · 下次定時：${st.nextRun.day === 'today' ? '今天' : '明天'} ${st.nextRun.time}` : ''}
        {lastRunDate ? ` · 上次執行 ${lastRunDate}` : ''}
      </span>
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

import React, { useEffect, useRef } from 'react';
import { api } from './common.jsx';

const LABEL = { ok: '成功', already: '先前已完成', skip: '今天不用跑', running: '執行中', notrun: '沒執行' };
const two = (n) => String(n).padStart(2, '0');
const when = (ms) => {
  const d = new Date(ms);
  return `${two(d.getMonth() + 1)}-${two(d.getDate())} ${two(d.getHours())}:${two(d.getMinutes())}`;
};

/**
 * 自動每日「上次結果」（electron/daily-result.cjs 的格式）。結果送達時呼叫 onRefresh 重讀狀態；
 * refreshOnFocus：切回視窗時也重讀（所在頁面沒有自己做這件事時）
 * onRerun：工具會略過已經成功的項目時才給（一條龍），有失敗或沒執行時顯示「重跑」
 */
export default function DailyResult({ tool, result, onRefresh, onRerun, rerunDisabled = false, refreshOnFocus = false }) {
  const refresh = useRef(onRefresh);
  refresh.current = onRefresh;
  useEffect(() => {
    const off = api.onDailyResult?.((r) => { if (r?.tool === tool) refresh.current?.(); });
    const onFocus = () => refresh.current?.();
    if (refreshOnFocus) window.addEventListener('focus', onFocus);
    return () => {
      if (typeof off === 'function') off();
      window.removeEventListener('focus', onFocus);
    };
  }, [tool, refreshOnFocus]);

  if (!result?.tasks) return null;
  if (result.none) {
    return (
      <div className="daily-result">
        <b>上次結果</b>
        <span className="card-meta">{when(result.startedAt)} · {result.watching ? '執行中，還沒有紀錄' : '這次沒有留下執行紀錄'}</span>
      </div>
    );
  }
  const of = (s) => result.tasks.filter((t) => t.status === s);
  const already = of('already').length;
  // 沒在監看卻停在「執行中」＝工具中途被關掉：和總覽、通知一樣算沒執行
  const running = result.watching ? of('running').length : 0;
  const notrun = of('notrun').length + (result.watching ? 0 : of('running').length);
  const rest = result.tasks.filter((t) => t.status !== 'fail');
  return (
    <div className="daily-result">
      <b>上次結果</b>
      <span className="card-meta">
        {when(result.startedAt)}{result.watching ? '（執行中）' : ''} · 成功 {result.ok}、失敗 {result.fail}、沒執行 {notrun}
        {running > 0 ? `、執行中 ${running}` : ''}{already > 0 ? `、先前已完成 ${already}` : ''}
      </span>
      {result.fail > 0 && <span className="error-text">失敗：{result.failed.join('、')}</span>}
      {result.error && <span className="error-text">原因：{result.error}</span>}
      {tool === 'od' && result.fail > 0 && result.ok === 0 && <span className="error-text">全部失敗通常是遊戲停在登入、更新或公告畫面，請手動開一次遊戲確認</span>}
      {onRerun && !result.watching && (result.fail > 0 || notrun > 0) && (
        <div className="row">
          <button className="btn small" disabled={rerunDisabled} onClick={onRerun}>▶ 重跑沒完成的項目</button>
          <span className="card-meta">今天已經成功的項目 OneDragon 會自動跳過</span>
        </div>
      )}
      {rest.length > 0 && (
        <details>
          <summary>其他 {rest.length} 項</summary>
          <ul>
            {rest.map((t) => <li key={t.id}>{t.name}：{t.interrupted || (t.status === 'running' && !result.watching) ? '中斷' : LABEL[t.status]}</li>)}
          </ul>
        </details>
      )}
    </div>
  );
}

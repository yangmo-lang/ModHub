import React, { useEffect, useRef, useState } from 'react';
import { api, errText } from './common.jsx';

const LABEL = { ok: '成功', already: '先前已完成', skip: '今天不用跑', running: '執行中', notrun: '沒執行' };
const two = (n) => String(n).padStart(2, '0');
const when = (ms) => {
  const d = new Date(ms);
  return `${two(d.getMonth() + 1)}-${two(d.getDate())} ${two(d.getHours())}:${two(d.getMinutes())}`;
};

/**
 * 自動每日「上次結果」（electron/daily-result.cjs 的格式）。結果送達時呼叫 onRefresh 重讀狀態；
 * refreshOnFocus：切回視窗時也重讀（所在頁面沒有自己做這件事時）
 * onRerun：只重跑沒完成的項目（一條龍會自己略過已成功的，MaaEnd 由 ModHub 暫時取消勾選），有失敗或沒執行時顯示「重跑」
 */
export default function DailyResult({ tool, result, onRefresh, onRerun, onReordered, rerunDisabled = false, refreshOnFocus = false }) {
  const refresh = useRef(onRefresh);
  refresh.current = onRefresh;
  useEffect(() => {
    const off = api.onDailyResult?.((r) => { if (r?.tool === tool) refresh.current?.(); });
    const offChanged = api.onDailyChanged?.(() => refresh.current?.()); // 開始自動重跑
    const onFocus = () => refresh.current?.();
    if (refreshOnFocus) window.addEventListener('focus', onFocus);
    return () => {
      if (typeof off === 'function') off();
      if (typeof offChanged === 'function') offChanged();
      window.removeEventListener('focus', onFocus);
    };
  }, [tool, refreshOnFocus]);
  const [msg, setMsg] = useState('');
  const tell = async (fn) => { setMsg(''); try { setMsg((await fn()) || ''); } catch (e) { setMsg(errText(e)); } };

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
  const failed = result.tasks.filter((t) => t.status === 'fail');
  const { cause, streaks = {}, warnings = [] } = result;
  const updated = cause?.id === 'gameUpdated';
  const busy = Boolean(result.watching || result.retrying);
  const shot = (t) => tell(async () => ((await api.meFailShot(t.from, t.at)).found ? '' : `找不到「${t.name}」失敗時的畫面（MaaEnd 會自己清掉舊的）`));
  return (
    <div className="daily-result">
      <b>上次結果</b>
      <span className="card-meta">
        {when(result.startedAt)}{result.retrying ? '（準備自動重跑）' : result.watching ? '（執行中）' : ''} · 成功 {result.ok}、失敗 {result.fail}、沒執行 {notrun}
        {running > 0 ? `、執行中 ${running}` : ''}{already > 0 ? `、先前已完成 ${already}` : ''}
      </span>
      {result.fail > 0 && <span className="error-text">失敗：{result.failed.map((n) => (streaks[n] ? `${n}（連續 ${streaks[n]} 天）` : n)).join('、')}</span>}
      {result.error && <span className="error-text">原因：{result.error}</span>}
      {cause && <span className="error-text">原因：{cause.text}。{busy ? '' : `${cause.todo}。`}</span>}
      {!cause && result.step && <span className="error-text">有 {result.stepCount} 項都卡在「{result.step}」這一步</span>}
      {tool === 'od' && !cause && result.fail > 0 && result.ok === 0 && <span className="error-text">全部失敗通常是遊戲停在登入、更新或公告畫面，請手動開一次遊戲確認</span>}
      {warnings.map((w) => <span key={w} className="card-meta">提醒：{w}</span>)}
      {tool === 'me' && result.reorder && !busy && (
        <div className="row"><button type="button" className="btn small" onClick={() => tell(async () => { await api.meRewardLast(); onReordered?.(); return '已把領獎勵移到後面，下次執行就會照新的順序'; })}>幫我調整順序</button></div>
      )}
      {result.retried && !busy && <span className="card-meta">第一次因為「{result.retried}」沒跑完，已自動重跑一次</span>}
      {result.retryNote && !busy && <span className="card-meta">沒有自動重跑：{result.retryNote}</span>}
      {onRerun && !busy && (result.fail > 0 || notrun > 0) && (
        <div className="row">
          <button className="btn small" disabled={rerunDisabled} onClick={() => onRerun({ reopen: updated })}>{updated ? '▶ 關掉遊戲重跑' : '▶ 重跑沒完成的項目'}</button>
          <span className="card-meta">{updated ? '遊戲還開著的話會先關掉再重開' : tool === 'od' ? '今天已經成功的項目 OneDragon 會自動跳過' : tool === 'm7a' ? '再執行一次三月七小助手（已完成的項目會自動跳過）' : '只跑沒完成的；做完的會暫時取消勾選，跑完自動勾回來'}</span>
        </div>
      )}
      {failed.length > 0 && (
        <details>
          <summary>看失敗的紀錄</summary>
          <ul>
            {failed.map((t) => (
              <li key={t.id}>{t.name}
                {tool === 'me' && t.from > 0 && <button type="button" className="link" onClick={() => shot(t)}>看失敗畫面</button>}
                {t.lines?.length > 0 && <div className="daily-lines">{t.lines.map((l, i) => <div key={i}>{l}</div>)}</div>}
              </li>
            ))}
          </ul>
          {tool === 'od' && <button type="button" className="link" onClick={() => tell(async () => { await api.odOpenLogs(); })}>打開 OneDragon 的紀錄資料夾</button>}
          {tool === 'm7a' && <button type="button" className="link" onClick={() => tell(async () => { await api.m7aOpenLogs(); })}>打開三月七小助手的紀錄資料夾</button>}
        </details>
      )}
      {msg && <span className="card-meta">{msg}</span>}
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

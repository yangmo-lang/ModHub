// 總覽的「依序執行自動每日」：順序、關機排最後、監看都在主程序（electron/daily-chain.cjs），這裡只負責挑要跑哪幾套與顯示進度
import React, { useEffect, useState } from 'react';
import { api, errText } from './common.jsx';
import { sameGameDay } from './lib/gameDay.js';

const TOOL = { SRMI: 'm7a', ZZMI: 'od', EFMI: 'me' };
const NAME = { m7a: '星鐵', od: '絕區零', me: '終末地' };

/** 依序執行的狀態；視窗重建或重新整理後用 chainStatus 接回 */
export function useDailyChain() {
  const [chain, setChain] = useState(null);
  useEffect(() => {
    let live = true;
    let pushed = false; // 事件比查詢結果新
    const off = api.onDailyChain?.((s) => { pushed = true; setChain(s); });
    Promise.resolve(api.dailyChainStatus?.()).then((s) => { if (live && !pushed && s) setChain(s); }).catch(() => {});
    return () => { live = false; off?.(); };
  }, []);
  return [chain, setChain];
}

/** 今天已經全部成功：不用再跑 */
function succeededToday(r) {
  return Boolean(r && sameGameDay(r.startedAt) && !r.running && !r.none && !r.fail && !r.notrun);
}

function confirmText(plan, skipped) {
  return [
    `依序執行：${plan.order.map((t) => t.label).join(' → ')}`,
    skipped.length ? `今天已經成功、這次跳過：${skipped.join('、')}` : '',
    '',
    '執行期間工具會控制滑鼠和鍵盤，請不要使用電腦。',
    '沒有設定「免確認啟動」的話，每一套開始時可能跳系統管理員詢問，沒人按就會跳過那一套。',
    plan.odClose ? '絕區零也設定了跑完關機類動作：這次改成只關閉遊戲（不改你存的設定）。' : '',
    plan.power ? `最後的${plan.power.label}跑完會執行：${plan.power.text}。` : '',
  ].filter((l, i) => l || i === 2).join('\n');
}

export default function DailyChain({ games, chain, setChain, showToast }) {
  const [asking, setAsking] = useState(false);
  const ready = games.filter((g) => TOOL[g.id] && g.daily?.ready);
  const running = Boolean(chain?.running);
  if (!running && ready.length < 2) return null;

  const start = async () => {
    setAsking(true);
    try {
      let todo = ready.filter((g) => !succeededToday(g.daily.result));
      if (!todo.length) {
        if (!window.confirm('今天的自動每日都跑成功了，要全部再跑一次嗎？')) return;
        todo = ready;
      }
      const ids = todo.map((g) => TOOL[g.id]);
      const plan = await api.dailyChainPlan(ids);
      const skipped = ready.filter((g) => !todo.includes(g)).map((g) => NAME[TOOL[g.id]]);
      if (!window.confirm(confirmText(plan, skipped))) return;
      setChain(await api.dailyChainStart(ids));
    } catch (e) {
      showToast?.(errText(e), 'error');
    } finally {
      setAsking(false);
    }
  };
  const stop = async () => {
    try { setChain(await api.dailyChainStop()); } catch (e) { showToast?.(errText(e), 'error'); }
  };

  return (
    <div className="ov-todo" role="region" aria-label="依序執行自動每日">
      <b>自動每日</b>
      {running ? (
        <>
          <span className="card-meta">
            {chain.current ? `依序執行中：${NAME[chain.current]}` : '依序執行中：等上一套結束'}
            {chain.queue.length ? ` · 接下來 ${chain.queue.map((id) => NAME[id]).join('、')}` : ''}
          </span>
          <button type="button" className="btn small" disabled={chain.stopping} onClick={stop}>{chain.stopping ? '跑完這個就會停' : '跑完這個就停'}</button>
        </>
      ) : (
        <button type="button" className="btn small" disabled={asking} onClick={start} title={`一套跑完才開下一套：${ready.map((g) => NAME[TOOL[g.id]]).join('、')}`}>▶ 依序執行自動每日</button>
      )}
      {running
        ? chain.done.map((d) => <span key={d.id} className={d.state === 'ok' ? 'card-meta' : 'error-text'}>{d.text}</span>)
        : chain?.summary && <span className="card-meta">上次{chain.summary}</span>}
    </div>
  );
}

import { locale } from './i18n/index.js';
import { useEffect, useRef } from 'react';
import { api } from './common.jsx';

/** 補看的通知發生在什麼時候；不是今天的要連日期一起寫 */
export function whenText(at, now = Date.now()) {
  if (!at) return '';
  const d = new Date(at);
  const day = d.toDateString() === new Date(now).toDateString() ? '' : `${d.getMonth() + 1}/${d.getDate()} `;
  return `${day}${d.toLocaleTimeString(locale(), { hour: '2-digit', minute: '2-digit', hour12: false })} `;
}

/**
 * 自動每日工具（一條龍、MaaEnd、三月七小助手）的啟動、失敗與定時排隊提示
 * @param openDaily (gameId) 切到那個遊戲的「自動每日」；失敗的提示會帶「看結果」
 */
export default function useDailyToasts(toast, openDaily) {
  const openRef = useRef(openDaily);
  openRef.current = openDaily;
  const see = (gameId) => (gameId && openRef.current ? { label: '看結果', plain: true, run: () => openRef.current(gameId) } : null);
  // 視窗隱藏時累積的系統通知：打開（含從縮小、系統匣叫回）後依序顯示，一次只有一則提示，所以錯開時間
  useEffect(() => {
    let alive = true;
    const timers = new Set();
    const take = () => {
      if (document.hidden || !alive) return;
      api.noticesTake?.()
        .then((list) => {
          if (!alive) return;
          (Array.isArray(list) ? list : []).forEach((n, i) => {
            const t = setTimeout(() => { timers.delete(t); if (alive) toast(`${whenText(n.at)}${n.title}：${n.body}`, n.level === 'error' ? 'error' : undefined, see(n.gameId)); }, i * 3600);
            timers.add(t);
          });
        })
        .catch(() => {});
    };
    take();
    window.addEventListener('focus', take);
    const off = api.onDailyChanged?.(take); // 主程序有新的通知要講時也會送這個
    return () => { alive = false; off?.(); window.removeEventListener('focus', take); for (const t of timers) clearTimeout(t); };
  }, [toast]);

  // 絕區零一條龍（定時或疊加介面啟動）的結果
  useEffect(() => {
    // 視窗看不到時不跳：重要的會走系統通知，打開後由上面補看，不然同一件事會出現兩則
    // 事件帶著 away：人沒在看（視窗被遊戲蓋住、離開電腦），主程序已經用氣球講、也排好補看，這裡不跳
    const showToast = (...a) => { if (!document.hidden) toast(...a); };
    const offS = api.onOdStarted(({ reason }) => showToast(reason === 'schedule' ? '已依排程啟動 OneDragon 一條龍' : '已啟動 OneDragon 一條龍'));
    const offE = api.onOdError(({ message, reason, away }) => !away && showToast(reason === 'early' ? `一條龍${message}` : reason === 'missed' ? `一條龍：${message}` : `${reason === 'schedule' ? '一條龍定時執行' : '一條龍'}失敗：${message}`, 'error', see('ZZMI')));
    const offGP = api.onOdGamePathFilled(({ instances, path, region }) => showToast(`已幫 OneDragon 填入${[path && '遊戲路徑', region && '遊戲區服'].filter(Boolean).join('與') || '設定'}（實例 ${instances.join('、')}）`));
    const offMS = api.onMeStarted(({ reason, instance }) => showToast(`${reason === 'schedule' ? '已依排程啟動' : '已啟動'} MaaEnd（${instance}）`));
    const offME = api.onMeError(({ message, reason, away }) => !away && showToast(reason === 'missed' ? `MaaEnd：${message}` : `${reason === 'schedule' ? 'MaaEnd 定時執行' : 'MaaEnd'}失敗：${message}`, 'error', see('EFMI')));
    const offM7S = api.onM7aStarted(({ reason, task }) => showToast(`${reason === 'schedule' ? '已依排程啟動' : '已啟動'}三月七小助手（${task}）`));
    const offM7E = api.onM7aError(({ message, reason, away }) => !away && showToast(reason === 'missed' ? `三月七小助手：${message}` : `${reason === 'schedule' ? '三月七小助手定時執行' : '三月七小助手'}失敗：${message}`, 'error', see('SRMI')));
    const offCE = api.onDailyChainError?.(({ message, away }) => !away && showToast(`依序執行定時沒有執行：${message}`, 'error'));
    // 定時排隊：其他自動每日工具還在跑時先等（electron/daily-queue.cjs）
    const offDW = api.onDailyWaiting(({ tool, others, playing, away }) => !(away && playing) && showToast(playing
      ? `${tool}的定時已到，但你正在玩遊戲；停止操作 3 分鐘後才開始`
      : `${tool}的定時已到，等 ${others.join('、')} 結束後再開始（若它已跑完但視窗還開著，關掉就會開始）`));
    const offDR = api.onDailyResume(({ tool, waitedMs }) => showToast(`${tool}的定時開始執行（等了 ${Math.max(1, Math.round(waitedMs / 60000))} 分鐘）`));
    // HoYoLAB 每天固定時間自動簽到的結果（electron/hoyo-daily-main.cjs）
    const NAMES = { SRMI: '星鐵', ZZMI: '絕區零', GIMI: '原神', EFMI: '終末地' };
    const offHS = api.onHoyoSigned?.(({ reason, results, away }) => {
      if (reason !== 'schedule') return;
      const list = Object.values(results || {}).filter((r) => r.loggedIn);
      if (!list.length) return;
      const bad = list.filter((r) => !r.ok);
      if (away && bad.length) return; // 都成功的沒有氣球，照樣提示
      showToast(`自動簽到：${list.map((r) => `${NAMES[r.gameId]}：${r.ok ? (r.already ? '已簽過' : '簽到成功') : `失敗，${r.message}`}`).join('，')}`, bad.length ? 'error' : undefined);
    });
    // 自動尋碼兌換的結果：同一個登入問題主程序只報一次，這裡不講就再也看不到
    const offAR = api.onHoyoAutoRedeemed?.(({ reason, games, problems, away }) => {
      if (reason !== 'auto' || away) return;
      const bad = Object.entries(problems || {});
      if (bad.length) showToast(`自動兌換沒有成功：${bad.map(([g, why]) => `${NAMES[g] || g}：${why}`).join('；')}`, 'error');
      const good = Object.entries(games || {}).filter(([, g]) => g?.ok?.length);
      if (good.length) showToast(`自動兌換新碼成功：${good.map(([id, g]) => `${NAMES[id] || id} +${g.ok.length} 組（${g.ok.slice(0, 3).join('、')}${g.ok.length > 3 ? '…' : ''}）`).join('；')}，獎勵已寄至遊戲內信箱`);
    });
    // 一條龍 / MaaEnd / 三月七跑完（或停掉）時的結果（electron/daily-result.cjs）
    const offRes = api.onDailyResult?.((r) => {
      if (r.chain) return; // 依序執行中：全部跑完再統一說一次
      const tool = { od: '絕區零一條龍', m7a: '三月七小助手' }[r.tool] || 'MaaEnd';
      const go = see({ od: 'ZZMI', m7a: 'SRMI' }[r.tool] || 'EFMI');
      if (r.none) { if (!r.away) showToast(`${tool}：這次沒有留下執行紀錄`, 'error', go); return; }
      const notrun = (r.tasks || []).filter((t) => t.status === 'notrun' || t.status === 'running').length;
      if (r.away && (r.fail || notrun || r.retried || r.warnings?.length)) return; // 和主程序 noticeOf 會通知的條件一樣
      if (!r.fail && !notrun) { showToast(`${tool}${r.retried ? '自動重跑後' : ''}完成：成功 ${r.ok} 項${r.warnings?.length ? `；${r.warnings.join('；')}` : ''}`); return; }
      const parts = [r.fail && `${r.fail} 項失敗（${r.failed.slice(0, 3).join('、')}${r.failed.length > 3 ? '…' : ''}）`, notrun && `${notrun} 項沒有執行`].filter(Boolean);
      showToast(`${tool}：${parts.join('、')}${r.cause ? `；${r.cause.text}` : ''}`, 'error', go);
    });
    // 依序執行全部結束：和系統通知同一段文字（主視窗從系統匣釋放重建時先讀目前狀態，避免漏掉完成通知）
    let chainRunning = false;
    let sawChainEvent = false;
    Promise.resolve(api.dailyChainStatus?.()).then((s) => { if (!sawChainEvent && s) chainRunning = Boolean(s.running); }).catch(() => {});
    const offChain = api.onDailyChain?.((s) => {
      sawChainEvent = true;
      if (chainRunning && !s.running && s.summary && !s.away) showToast(s.summary, s.bad ? 'error' : undefined);
      chainRunning = Boolean(s.running);
    });
    return () => { offS(); offE(); offGP(); offMS(); offME(); offM7S(); offM7E(); offDW(); offDR(); offHS?.(); offAR?.(); offRes?.(); offChain?.(); offCE?.(); };
  }, [toast]);
}

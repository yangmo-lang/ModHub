import { useEffect } from 'react';
import { api } from './common.jsx';

/** 自動每日工具（一條龍、MaaEnd、三月七小助手）的啟動、失敗與定時排隊提示 */
export default function useDailyToasts(showToast) {
  // 絕區零一條龍（定時或疊加介面啟動）的結果
  useEffect(() => {
    const offS = api.onOdStarted(({ reason }) => showToast(reason === 'schedule' ? '已依排程啟動 OneDragon 一條龍' : '已啟動 OneDragon 一條龍'));
    const offE = api.onOdError(({ message, reason }) => showToast(`${reason === 'schedule' ? '一條龍定時執行' : '一條龍'}失敗：${message}`, 'error'));
    const offGP = api.onOdGamePathFilled(({ instances, path, region }) => showToast(`已幫 OneDragon 填入${[path && '遊戲路徑', region && '遊戲區服'].filter(Boolean).join('與') || '設定'}（實例 ${instances.join('、')}）`));
    const offMS = api.onMeStarted(({ reason, instance }) => showToast(`${reason === 'schedule' ? '已依排程啟動' : '已啟動'} MaaEnd（${instance}）`));
    const offME = api.onMeError(({ message, reason }) => showToast(`${reason === 'schedule' ? 'MaaEnd 定時執行' : 'MaaEnd'}失敗：${message}`, 'error'));
    const offM7S = api.onM7aStarted(({ reason, task }) => showToast(`${reason === 'schedule' ? '已依排程啟動' : '已啟動'}三月七小助手（${task}）`));
    const offM7E = api.onM7aError(({ message, reason }) => showToast(`${reason === 'schedule' ? '三月七小助手定時執行' : '三月七小助手'}失敗：${message}`, 'error'));
    // 定時排隊：其他自動每日工具還在跑時先等（electron/daily-queue.cjs）
    const offDW = api.onDailyWaiting(({ tool, others }) => showToast(`${tool}的定時已到，等 ${others.join('、')} 結束後再開始（若它已跑完但視窗還開著，關掉就會開始）`));
    const offDR = api.onDailyResume(({ tool, waitedMs, timedOut, others }) => showToast(timedOut ? `${others.join('、')} 超過 ${Math.round(waitedMs / 3600000)} 小時還沒結束，照常開始${tool}的定時` : `${tool}的定時開始執行（等了 ${Math.max(1, Math.round(waitedMs / 60000))} 分鐘）`, timedOut ? 'error' : undefined));
    // HoYoLAB 每天固定時間自動簽到的結果（electron/hoyo-daily-main.cjs）
    const NAMES = { SRMI: '星鐵', ZZMI: '絕區零', GIMI: '原神' };
    const offHS = api.onHoyoSigned?.(({ reason, results }) => {
      if (reason !== 'schedule') return;
      const list = Object.values(results || {}).filter((r) => r.loggedIn);
      if (!list.length) return;
      const bad = list.filter((r) => !r.ok);
      showToast(`HoYoLAB 自動簽到：${list.map((r) => `${NAMES[r.gameId]}${r.ok ? (r.already ? '已簽過' : '成功') : `失敗（${r.message}）`}`).join('，')}`, bad.length ? 'error' : undefined);
    });
    return () => { offS(); offE(); offGP(); offMS(); offME(); offM7S(); offM7E(); offDW(); offDR(); offHS?.(); };
  }, [showToast]);
}

// 抽卡紀錄太久沒更新的提醒：抽卡頁和首頁總覽共用同一套門檻與文字
// 官方逐抽紀錄約保留 6 個月：超過 4 個月沒更新就提醒
const KEEP_DAYS = 180;
const WARN_DAYS = 120;
export function staleNotice(updatedAt, now = Date.now()) {
  if (!updatedAt) return '';
  const days = Math.floor((now - updatedAt) / 86400000);
  if (days < WARN_DAYS) return '';
  return days < KEEP_DAYS
    ? `已經 ${days} 天沒更新。官方只保留約 ${KEEP_DAYS / 30} 個月的紀錄，請在 ${KEEP_DAYS - days} 天內更新，否則舊紀錄會漏掉。`
    : `已經 ${days} 天沒更新，超過官方保留的約 ${KEEP_DAYS / 30} 個月：中間可能有紀錄已經查不到，墊抽數也可能不準。請盡快更新。`;
}

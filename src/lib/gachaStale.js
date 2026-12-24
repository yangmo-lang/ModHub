// 抽卡紀錄太久沒更新的提醒：抽卡頁和首頁總覽共用同一套門檻與文字
// 官方逐抽紀錄約保留 6 個月：超過 4 個月沒更新就提醒
// 終末地只查得到約 90 天（從實際紀錄與社群工具的說明得知，不是官方公告）：60 天就提醒
const DAY = 86400000;
const KEEP = { keep: 180, warn: 120, text: '約 6 個月' };
const KEEP_BY_GAME = { EFMI: { keep: 90, warn: 60, text: '約 90 天' } };
export const keepText = (gameId) => (KEEP_BY_GAME[gameId] || KEEP).text;
export function staleNotice(updatedAt, now = Date.now(), gameId = '') {
  if (!updatedAt) return '';
  const { keep, warn, text } = KEEP_BY_GAME[gameId] || KEEP;
  const days = Math.floor((now - updatedAt) / DAY);
  if (days < warn) return '';
  return days < keep
    ? `已經 ${days} 天沒更新。官方只保留${text}的紀錄，請在 ${keep - days} 天內更新，否則舊紀錄會漏掉。`
    : `已經 ${days} 天沒更新，超過官方保留的${text}：中間可能有紀錄已經查不到，墊抽數也可能不準。請盡快更新。`;
}

/**
 * 終末地：紀錄裡最後抽的那期卡池多半已經結束時，回傳距今天數；否則 0。
 * 抽卡頁的「進行中」、抽卡規劃的「本期已付費」、總覽的武器保底都用這一個判斷。
 * 角色卡池大約兩到三週就換；武器池開比較久（看過開 85 天的），太短會把還開著的當成結束
 * @param key 卡池分組：char:…Special / …Rerun、weapon（或 weapon:<池>）；常駐等不會結束的回 0
 */
export function bannerGoneDays(key, lastPullAt, now = Date.now()) {
  const limit = /^weapon/.test(key || '') ? 90 : /Special|Rerun/.test(key || '') ? 21 : 0;
  return limit && lastPullAt && now - lastPullAt > limit * DAY ? Math.floor((now - lastPullAt) / DAY) : 0;
}

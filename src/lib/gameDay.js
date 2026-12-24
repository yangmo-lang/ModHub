// 遊戲的「今天」：這幾款都在凌晨 4 點換日。半夜跑過的每日算前一天，早上還要再跑
const RESET_MS = 4 * 3600000;
const dayOf = (t) => new Date(Number(t) - RESET_MS).toDateString();
/** t 和 now 是不是同一個遊戲日 */
export const sameGameDay = (t, now = Date.now()) => Boolean(t) && dayOf(t) === dayOf(now);

/**
 * 養成計畫的讀寫。存檔失敗（磁碟滿了、檔案被占用）時把那份留在記憶體：
 * 切走再回來要看得到剛剛的修改，下次存檔一起寫進去。
 */
const unsaved = new Map(); // gameId → { plan, known }
const known = new Map(); // gameId → 存檔裡最後看到的目標 key，用來分出「別的分頁後來加的」和「這裡刪掉的」
const latest = new Map(); // gameId → 最後一次存檔的序號
let seq = 0;

const keysOf = (plan) => new Set((plan?.entries || []).map((e) => e.key));

/** 讀計畫；有上次沒存成的修改就以它為準，再補上期間在圖鑑、戰績加的目標 */
export async function readPlan(api, gameId) {
  const disk = await api.plannerGet(gameId);
  const mine = unsaved.get(gameId);
  if (!mine) { known.set(gameId, keysOf(disk)); return disk; }
  const had = keysOf(mine.plan);
  const added = (disk.entries || []).filter((e) => !mine.known.has(e.key) && !had.has(e.key));
  return added.length ? { ...mine.plan, entries: [...mine.plan.entries, ...added] } : mine.plan;
}

/** 存計畫；失敗會丟錯，內容留到下次 */
export async function savePlan(api, gameId, plan) {
  const n = ++seq;
  latest.set(gameId, n);
  try {
    await api.plannerSave(gameId, plan);
  } catch (e) {
    if (latest.get(gameId) === n) unsaved.set(gameId, { plan, known: known.get(gameId) || new Set() });
    throw e;
  }
  known.set(gameId, keysOf(plan));
  if (latest.get(gameId) === n) unsaved.delete(gameId);
}

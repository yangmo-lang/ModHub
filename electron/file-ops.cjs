// 正在搬動 MOD 檔案的工作：安裝、還原、封存都是非同步的，期間使用者還能按別的東西
// - 掃描時略過複製到一半的資料夾
// - 套用組合、隨機換裝這種「整個遊戲一起改」的操作先擋下來
// - 結束 ModHub 前先問
const path = require('node:path');

const running = new Map(); // key → { label, root }
const copying = new Set();
const norm = (p) => path.resolve(String(p)).toLowerCase();

/** @param root 會搬動哪個 Mods 資料夾裡的 MOD；沒給就只影響結束前的確認 */
async function track(label, root, fn) {
  const key = Symbol(label);
  running.set(key, { label, root: root ? norm(root) : '' });
  try { return await fn(); } finally { running.delete(key); }
}

/** 正在做的事（給結束前的確認用） */
const labels = () => [...new Set([...running.values()].map((x) => x.label))];

/** 這個 Mods 資料夾正在安裝或還原：MOD 可能剛好不在原位，整批改啟用狀態會漏掉它 */
function assertIdle(root) {
  const busy = [...running.values()].find((x) => x.root && x.root === norm(root));
  if (busy) throw new Error(`${busy.label}，完成後再試一次`);
}

/** 複製到一半的資料夾：期間掃描看不到它；中途被關掉留下來的不在這裡面，照樣列出讓使用者能刪 */
async function whileCopying(paths, fn) {
  const keys = paths.map(norm);
  for (const k of keys) copying.add(k);
  try { return await fn(); } finally { for (const k of keys) copying.delete(k); }
}
const isCopying = (p) => copying.size > 0 && copying.has(norm(p));

module.exports = { track, labels, assertIdle, whileCopying, isCopying };

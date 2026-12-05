/** 本機 MOD 鍵盤操作：方向鍵在卡片格子裡移動 */
export function moveFocus(index, key, cols, count) {
  if (!count) return -1;
  if (index < 0) return 0;
  const c = Math.max(1, cols);
  let i = index;
  if (key === 'ArrowRight') i += 1;
  else if (key === 'ArrowLeft') i -= 1;
  else if (key === 'ArrowDown') i += c;
  else if (key === 'ArrowUp') i -= c;
  else if (key === 'Home') i = 0;
  else if (key === 'End') i = count - 1;
  return Math.min(count - 1, Math.max(0, i));
}

/** 格子目前一排幾張：看前幾張卡片有幾張在同一排 */
export function columnsOf(grid) {
  const cards = grid ? [...grid.querySelectorAll(':scope > .card')] : [];
  if (cards.length < 2) return 1;
  const top = cards[0].offsetTop;
  let n = 0;
  for (const c of cards) { if (c.offsetTop !== top) break; n++; }
  return Math.max(1, n);
}

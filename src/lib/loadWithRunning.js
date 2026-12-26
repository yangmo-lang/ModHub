/**
 * 自動每日的任務清單：先顯示清單，「執行中」查到再補（查程序要 0.4 秒左右）。
 * 重新讀取時先沿用上次的狀態，提示才不會閃；寫入時主程序會再擋一次，補上之前誤按也不會改到
 */
export function loadWithRunning(tasks, running, setData) {
  return tasks.then((d) => {
    setData((old) => ({ ...d, running: old?.running }));
    Promise.resolve(running()).then((on) => setData((cur) => (cur ? { ...cur, running: Boolean(on) } : cur))).catch(() => {});
  });
}

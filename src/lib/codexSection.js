// 別的分頁要直接打開圖鑑的某一區（自動每日「從圖鑑選武器」）。放在小模組，App 不必把延後載入的 Codex 拉進主程式包
let pending = null;
export const openCodexSection = (kind) => { pending = kind; };
export const takeCodexSection = () => {
  const p = pending;
  pending = null;
  return p;
};

// 別的分頁要直接打開圖鑑的某一區（自動每日「從圖鑑選武器」）。放在小模組，App 不必把延後載入的 Codex 拉進主程式包
const EVENT = 'modhub:codex-section';
let pending = null;
export const openCodexSection = (kind) => {
  pending = kind;
  if (typeof window !== 'undefined') window.dispatchEvent(new CustomEvent(EVENT, { detail: kind }));
};
export const takeCodexSection = () => {
  const p = pending;
  pending = null;
  return p;
};
export const onCodexSection = (fn) => {
  if (typeof window === 'undefined') return () => {};
  const h = (e) => fn(e.detail);
  window.addEventListener(EVENT, h);
  return () => window.removeEventListener(EVENT, h);
};

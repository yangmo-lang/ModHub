// 工具分頁的「到總覽設定」：切到總覽並展開「排序與定時」。
// 總覽那時還沒掛上，事件會漏掉，所以另外記一個旗標讓它掛上後自己讀
let pending = false;
export const CHAIN_SETTINGS_EVENT = 'modhub:chain-settings';
export function gotoChain() {
  pending = true;
  window.dispatchEvent(new Event(CHAIN_SETTINGS_EVENT));
}
export function takeGotoChain() {
  const p = pending;
  pending = false;
  return p;
}

import { t } from '../i18n/index.js';

// 不是 <button> 但可以點的元素（卡片、縮圖）：讓鍵盤也能用 Tab 選到、Enter / 空白鍵觸發
export function pressable(onPress, label) {
  return {
    role: 'button',
    tabIndex: 0,
    ...(label ? { 'aria-label': t(label) } : {}),
    onKeyDown: (e) => {
      if (e.target !== e.currentTarget) return; // 卡片裡的按鈕自己處理
      if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); onPress(e); }
    },
  };
}

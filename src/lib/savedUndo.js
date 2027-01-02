// 移除藍圖收藏，提示上可以復原（名稱、標籤、備註與位置都放回去）
import { loadSaved, removeSaved, restoreSaved } from './blueprintSaved.js';

export function removeWithUndo(code, showToast) {
  const list = loadSaved();
  const index = list.findIndex((x) => x.code === code);
  if (index < 0) return;
  const old = list[index];
  removeSaved(code);
  showToast('已從個人收藏移除', 'info', {
    label: '復原',
    plain: true,
    run: () => { if (restoreSaved(old, index).full) showToast('個人收藏已滿（最多 200 個）', 'error'); },
  });
}

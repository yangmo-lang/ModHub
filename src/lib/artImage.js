// 讀圖、解碼、輸出：需要瀏覽器的部分放這裡，測試時換掉
import { ART_W, ART_H } from './artCrop.js';

export const readImage = (file) => new Promise((resolve, reject) => {
  const reader = new FileReader();
  reader.onload = () => resolve(String(reader.result));
  reader.onerror = () => reject(reader.error);
  reader.readAsDataURL(file);
});

export const decodeImage = (src) => new Promise((resolve, reject) => {
  const el = new Image();
  el.onload = () => (el.naturalWidth && el.naturalHeight ? resolve({ el, width: el.naturalWidth, height: el.naturalHeight }) : reject(new Error('empty')));
  el.onerror = () => reject(new Error('decode'));
  el.src = src;
});

/** WebP（保留透明）；瀏覽器給別的格式就改用 PNG */
export function exportArt(el, { sx, sy, sw, sh }) {
  const canvas = document.createElement('canvas');
  canvas.width = ART_W; canvas.height = ART_H;
  const ctx = canvas.getContext('2d');
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(el, sx, sy, sw, sh, 0, 0, ART_W, ART_H);
  const webp = canvas.toDataURL('image/webp', 0.92);
  return webp.startsWith('data:image/webp') ? webp : canvas.toDataURL('image/png');
}

// 自訂角色圖的裁切：輸出固定 3:4；view = 放大倍率 + 框中心在原圖上的位置（像素）
export const ART_W = 900;
export const ART_H = 1200;
export const MAX_ZOOM = 4;

const between = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
/** 框在原圖上蓋住的大小；1 倍＝剛好蓋滿框 */
const spanOf = ({ width, height }, zoom) => {
  const scale = Math.max(ART_W / width, ART_H / height) * zoom;
  return { sw: ART_W / scale, sh: ART_H / scale };
};

/** 限制倍率和位置：框裡永遠不會露出空白 */
export function clampView(size, { zoom, cx, cy }) {
  const z = between(Number(zoom) || 1, 1, MAX_ZOOM);
  const { sw, sh } = spanOf(size, z);
  return { zoom: z, cx: between(cx, sw / 2, size.width - sw / 2), cy: between(cy, sh / 2, size.height - sh / 2) };
}

export const initialView = (size) => clampView(size, { zoom: 1, cx: size.width / 2, cy: size.height / 2 });

export function cropRect(size, view) {
  const v = clampView(size, view);
  const { sw, sh } = spanOf(size, v.zoom);
  return { sx: v.cx - sw / 2, sy: v.cy - sh / 2, sw, sh };
}

/** 圖片跟著移動 (dx, dy) 個畫面像素；frameWidth 是畫面上框的寬度 */
export function panView(size, view, dx, dy, frameWidth) {
  const k = spanOf(size, view.zoom).sw / frameWidth;
  return clampView(size, { ...view, cx: view.cx - dx * k, cy: view.cy - dy * k });
}

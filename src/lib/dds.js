// 讀 DDS 檔頭，把各層交給顯示卡解（three.js 內建的 DDSLoader 不支援 MOD 最常用的 BC7）
import { RED_GREEN_RGTC2_Format, RED_RGTC1_Format, RGBA_BPTC_Format, RGBA_S3TC_DXT1_Format, RGBA_S3TC_DXT3_Format, RGBA_S3TC_DXT5_Format, RGBAFormat } from 'three';

const FOUR = { DXT1: [RGBA_S3TC_DXT1_Format, 8], DXT3: [RGBA_S3TC_DXT3_Format, 16], DXT5: [RGBA_S3TC_DXT5_Format, 16], ATI1: [RED_RGTC1_Format, 8], BC4U: [RED_RGTC1_Format, 8], ATI2: [RED_GREEN_RGTC2_Format, 16], BC5U: [RED_GREEN_RGTC2_Format, 16] };
// DXGI_FORMAT 編號（typeless / unorm / srgb）
const DXGI = [[70, 72, RGBA_S3TC_DXT1_Format, 8], [73, 75, RGBA_S3TC_DXT3_Format, 16], [76, 78, RGBA_S3TC_DXT5_Format, 16], [79, 80, RED_RGTC1_Format, 8], [82, 83, RED_GREEN_RGTC2_Format, 16], [97, 99, RGBA_BPTC_Format, 16]];

/** @returns { compressed, format, width, height, mipmaps: [{ data, width, height }] }；看不懂回 null */
export function parseDds(u8) {
  const v = new DataView(u8.buffer, u8.byteOffset, u8.byteLength);
  if (u8.byteLength < 128 || v.getUint32(0, true) !== 0x20534444) return null;
  const height = v.getUint32(12, true);
  const width = v.getUint32(16, true);
  if (!width || !height || width > 16384 || height > 16384) return null;
  const four = String.fromCharCode(...u8.subarray(84, 88));
  const isFour = (v.getUint32(80, true) & 4) !== 0;
  let at = 128;
  let format = null;
  let block = 0;
  let bgr = false;
  if (isFour && four === 'DX10') {
    const code = v.getUint32(128, true);
    at = 148;
    const hit = DXGI.find(([a, b]) => code >= a && code <= b);
    if (hit) [, , format, block] = hit;
    else if (code >= 27 && code <= 29) format = RGBAFormat;
    else if (code === 87 || (code >= 90 && code <= 91)) { format = RGBAFormat; bgr = true; } else return null;
  } else if (isFour) {
    if (!FOUR[four]) return null;
    [format, block] = FOUR[four];
  } else if (v.getUint32(88, true) === 32) { format = RGBAFormat; bgr = v.getUint32(92, true) === 0xff0000; } else return null;
  const mipmaps = [];
  let [w, h] = [width, height];
  for (let i = Math.max(1, Math.min(16, v.getUint32(28, true) || 1)); i > 0; i--) {
    const size = block ? Math.max(1, Math.ceil(w / 4)) * Math.max(1, Math.ceil(h / 4)) * block : w * h * 4;
    if (at + size > u8.byteLength) break;
    const data = u8.slice(at, at + size);
    if (bgr) for (let k = 0; k < data.length; k += 4) { const t = data[k]; data[k] = data[k + 2]; data[k + 2] = t; }
    mipmaps.push({ data, width: w, height: h });
    at += size;
    w = Math.max(1, w >> 1);
    h = Math.max(1, h >> 1);
  }
  if (!mipmaps.length) return null;
  // 縮小版不完整（只有前幾層）時只用第一層，不然縮小看會變黑
  const last = mipmaps[mipmaps.length - 1];
  return { compressed: block > 0, format, width, height, mipmaps: last.width === 1 && last.height === 1 ? mipmaps : mipmaps.slice(0, 1) };
}

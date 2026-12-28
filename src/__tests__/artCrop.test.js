import { describe, it, expect } from 'vitest';
import { MAX_ZOOM, clampView, cropRect, initialView, panView } from '../lib/artCrop.js';

const wide = { width: 1600, height: 1200 };
const tall = { width: 300, height: 1000 };

describe('lib/artCrop', () => {
  it('1 倍剛好蓋滿 3:4 的框，置中', () => {
    expect(cropRect(wide, initialView(wide))).toEqual({ sx: 350, sy: 0, sw: 900, sh: 1200 });
    expect(cropRect(tall, initialView(tall))).toEqual({ sx: 0, sy: 300, sw: 300, sh: 400 });
  });

  it('倍率限制在 1～4 倍', () => {
    expect(clampView(wide, { zoom: 0.2, cx: 800, cy: 600 }).zoom).toBe(1);
    expect(clampView(wide, { zoom: 99, cx: 800, cy: 600 }).zoom).toBe(MAX_ZOOM);
    expect(cropRect(wide, { zoom: 4, cx: 800, cy: 600 })).toEqual({ sx: 687.5, sy: 450, sw: 225, sh: 300 });
  });

  it('拖到多遠都不會露出空白', () => {
    const start = initialView(wide);
    const right = cropRect(wide, panView(wide, start, 9999, 9999, 300));
    expect(right).toEqual({ sx: 0, sy: 0, sw: 900, sh: 1200 });
    const left = cropRect(wide, panView(wide, start, -9999, -9999, 300));
    expect(left.sx + left.sw).toBe(1600);
    expect(left.sy + left.sh).toBe(1200);
  });

  it('移動量照畫面上框的寬度換算', () => {
    expect(panView(wide, initialView(wide), 10, 0, 300).cx).toBe(800 - 30);
  });

  it('縮小時位置跟著收回範圍內', () => {
    const corner = clampView(wide, { zoom: 4, cx: 0, cy: 0 });
    const out = cropRect(wide, { ...corner, zoom: 1 });
    expect(out.sx).toBeGreaterThanOrEqual(0);
    expect(out.sy).toBe(0);
  });
});

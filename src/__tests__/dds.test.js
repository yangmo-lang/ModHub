import { describe, expect, it } from 'vitest';
import { RGBA_BPTC_Format, RGBAFormat } from 'three';
import { parseDds } from '../lib/dds.js';
import { orient, upright } from '../lib/modelView.js';

const dds = ({ w = 8, h = 8, mips = 1, four = 'DX10', code = 99, body }) => {
  const head = new Uint8Array(four === 'DX10' ? 148 : 128);
  const v = new DataView(head.buffer);
  v.setUint32(0, 0x20534444, true); v.setUint32(12, h, true); v.setUint32(16, w, true); v.setUint32(28, mips, true); v.setUint32(80, 4, true);
  [...four].forEach((c, i) => { head[84 + i] = c.charCodeAt(0); });
  if (four === 'DX10') v.setUint32(128, code, true);
  return new Uint8Array([...head, ...body]);
};

it('BC7：各層大小正確；縮小版不完整時只用第一層', () => {
  const full = parseDds(dds({ mips: 4, body: new Uint8Array(64 + 16 * 3) }));
  expect([full.format, full.compressed, full.mipmaps.length, full.mipmaps[1].width]).toEqual([RGBA_BPTC_Format, true, 4, 4]);
  expect(parseDds(dds({ mips: 4, body: new Uint8Array(64 + 16) })).mipmaps).toHaveLength(1);
});

it('BGRA 換成 RGBA；看不懂、不完整的回 null', () => {
  const t = parseDds(dds({ w: 1, h: 1, code: 87, body: [1, 2, 3, 4] }));
  expect([t.format, ...t.mipmaps[0].data]).toEqual([RGBAFormat, 3, 2, 1, 4]);
  expect(parseDds(dds({ code: 2, body: new Uint8Array(64) }))).toBe(null);
  expect(parseDds(dds({ body: new Uint8Array(3) }))).toBe(null);
  expect(parseDds(new Uint8Array(10))).toBe(null);
});

it('方向：Z 朝上的轉成 Y 朝上', () => {
  const p = { position: new Float32Array([0, 0, 0, 1, 0.2, 2]) };
  expect([...upright([p])(p.position)].map((x) => Math.round(x * 10) / 10 + 0)).toEqual([0, 0, 0, -1, 2, -0.2]);
  const y = { position: new Float32Array([0, 0, 0, 1, 2, 0.5]) };
  expect([...upright([y])(y.position)].slice(3)).toEqual([-1, 2, 0.5]);
});

describe('正反面與描邊用的法線', () => {
  const tri = new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0, 1, 0, 0, 0, 1, 0, 0, 0, -1]);
  const index = new Uint32Array([0, 1, 2, 3, 5, 4]);
  it('三角形方向和法線相反時整個翻過來，一致時不動', () => {
    const up = new Float32Array(18).map((_, i) => (i % 3 === 2 ? 1 : 0));
    const one = new Uint32Array([0, 1, 2]);
    expect(orient(tri, up, one).index).toBe(one);
    const down = up.map((v) => -v);
    expect([...orient(tri, down, one).index]).toEqual([0, 2, 1]);
  });
  it('同一個位置的點共用平均法線，接縫不會裂開', () => {
    const n = new Float32Array([0, 0, 1, 0, 0, 1, 0, 0, 1, 1, 0, 0, 1, 0, 0, 1, 0, 0]);
    const { smooth } = orient(tri, n, index);
    expect([...smooth.slice(3, 6)]).toEqual([...smooth.slice(9, 12)]);
    expect(smooth[3]).toBeCloseTo(Math.SQRT1_2);
  });
});

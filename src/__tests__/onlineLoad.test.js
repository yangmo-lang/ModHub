import { describe, it, expect, vi } from 'vitest';
import { loadEnough, toSearchTerm } from '../Online.jsx';

const pageOf = (p, safe, adult, hasMore = true) => ({
  items: [...Array.from({ length: safe }, (_, i) => ({ id: `${p}s${i}` })), ...Array.from({ length: adult }, (_, i) => ({ id: `${p}a${i}`, adult: true }))], hasMore, total: 100,
});

describe('線上清單：隱藏成人內容後不夠看就接著載入', () => {
  it('接著抓到至少 12 個看得到的，頁碼停在最後抓的那頁', async () => {
    const f = vi.fn(async (p) => pageOf(p, 5, 10));
    const r = await loadEnough(f, 1, false);
    expect(f).toHaveBeenCalledTimes(3);
    expect(r.page).toBe(3);
    expect(r.items.filter((x) => !x.adult)).toHaveLength(15);
    expect(r.total).toBe(100);
  });
  it('有顯示成人內容、或這頁沒有被隱藏的，就只抓一頁', async () => {
    const a = vi.fn(async (p) => pageOf(p, 5, 10));
    await loadEnough(a, 1, true);
    expect(a).toHaveBeenCalledTimes(1);
    const b = vi.fn(async (p) => pageOf(p, 3, 0));
    await loadEnough(b, 2, false);
    expect(b).toHaveBeenCalledTimes(1);
  });
  it('最多連抓 4 頁；後面的頁失敗時保留已抓到的', async () => {
    const f = vi.fn(async (p) => pageOf(p, 0, 15));
    expect((await loadEnough(f, 1, false)).page).toBe(4);
    const g = vi.fn(async (p) => { if (p > 1) throw new Error('逾時'); return pageOf(p, 2, 13); });
    const r = await loadEnough(g, 1, false);
    expect(r).toMatchObject({ page: 1, hasMore: true });
    expect(r.items).toHaveLength(15);
  });
  it('開啟隱藏已安裝時，未安裝項目不夠看也會自動補抓下一頁（有更新的照樣算可見）', async () => {
    const f = vi.fn(async (p) => ({
      items: [
        ...Array.from({ length: 4 }, (_, i) => ({ id: `${p}n${i}`, installed: null })),
        ...Array.from({ length: 1 }, (_, i) => ({ id: `${p}u${i}`, installed: { name: 'a' }, hasUpdate: true })),
        ...Array.from({ length: 10 }, (_, i) => ({ id: `${p}i${i}`, installed: { name: 'b' }, hasUpdate: false })),
      ],
      hasMore: true,
      total: 100,
    }));
    const r = await loadEnough(f, 1, true, true);
    expect(f).toHaveBeenCalledTimes(3);
    expect(r.page).toBe(3);
  });
});

describe('線上搜尋：角色中文名換成英文名', () => {
  const chars = [{ nameTw: '流螢', name: '流萤', en: 'Firefly' }, { nameTw: '三月七', name: '三月七', en: 'March 7th' }, { nameTw: '無英文', name: '無英文', en: '' }];
  it('繁簡中文名都換，其他字保留；沒有英文名或認不出的照原樣', () => {
    expect(toSearchTerm('流螢', chars)).toBe('Firefly');
    expect(toSearchTerm(' 流萤泳裝 ', chars)).toBe('Firefly 泳裝');
    expect(toSearchTerm('三月七 swimsuit', chars)).toBe('March 7th swimsuit');
    expect(toSearchTerm('無英文', chars)).toBe('無英文');
    expect(toSearchTerm('acheron', chars)).toBe('acheron');
  });
});

import { describe, it, expect } from 'vitest';
import { critKind, formatBuildSummary, summarizeRelics } from '../lib/relicSummary.js';

describe('relicSummary：展示櫃詞條彙總、雙暴分與純文字配裝摘要', () => {
  it('辨識繁簡英雙暴詞條名稱', () => {
    expect(critKind('暴擊率')).toBe('cr');
    expect(critKind('暴击率')).toBe('cr');
    expect(critKind('CRIT Rate')).toBe('cr');
    expect(critKind('暴擊傷害')).toBe('cd');
    expect(critKind('CRIT DMG')).toBe('cd');
    expect(critKind('生命值%')).toBe('');
  });

  it('正確計算單件與整套雙暴分（CV）、高強化次數與文字摘要', () => {
    const c = {
      name: '遐蝶',
      level: 80,
      badge: '2+1',
      weapon: { name: '讓告別，更美一些', level: 80, refine: '疊1' },
      sets: [{ name: '哀歌覆國的詩人', n: 4 }],
      relics: [
        {
          slot: '頭部',
          level: 15,
          main: { label: '生命值', value: '705' },
          subs: [
            { label: '暴擊率', value: '10.0%', rolls: 4 },
            { label: '暴擊傷害', value: '20.0%', rolls: 3 },
          ],
        },
        {
          slot: '軀幹',
          level: 15,
          main: { label: '暴擊傷害', value: '64.8%' },
          subs: [
            { label: '暴擊率', value: '5.5%', rolls: 2 },
            { label: '速度', value: '4', rolls: 2 },
          ],
        },
      ],
    };
    const sum = summarizeRelics(c.relics, 'SRMI');
    expect(sum.showCv).toBe(true);
    expect(sum.perRelicCv).toEqual([40, 11]);
    expect(sum.subCv).toBe(51);
    expect(sum.totalCv).toBe(115.8);
    expect(sum.totalCr).toBe(15.5);
    expect(sum.totalCd).toBe(84.8);
    expect(sum.totalSpd).toBe(4);
    expect(sum.highRollCount).toBe(1);

    const text = formatBuildSummary(c, 'SRMI', sum);
    expect(text).toContain('遐蝶 Lv.80 (2+1)');
    expect(text).toContain('副詞條雙暴分 51.0 CV');
    expect(text).toContain('[40.0 CV]');
    expect(text).toContain('暴擊率 10.0%(+3)');
  });

  it('終末地不顯示雙暴分（showCv = false）', () => {
    const sum = summarizeRelics([{ slot: '護甲', main: { label: '生命值', value: '500' }, subs: [{ label: '暴擊率', value: '5%', rolls: 1 }] }], 'EFMI');
    expect(sum.showCv).toBe(false);
  });
});

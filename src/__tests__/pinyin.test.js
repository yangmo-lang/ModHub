import { beforeAll, describe, expect, it } from 'vitest';
import { loadPinyin, pinyinHit } from '../lib/pinyin.js';
import { matchesQuery } from '../lib/localMods.js';
import { nameHit } from '../i18n/index.js';

describe('拼音搜尋', () => {
  beforeAll(() => loadPinyin());
  it('全拼與首字母都找得到', () => {
    for (const q of ['hutao', 'ht', 'hut', 'tao']) expect(nameHit(q, '胡桃', 'Hu Tao')).toBe(true);
    expect(nameHit('胡', '胡桃')).toBe(true);
    expect(pinyinHit('linghua', ['神里綾華'])).toBe(true);
  });
  it('只從字的開頭比，短的只從名稱開頭比', () => {
    expect(pinyinHit('an', ['黃泉'])).toBe(false);
    expect(pinyinHit('uang', ['黃泉'])).toBe(false);
    expect(pinyinHit('ta', ['胡桃'])).toBe(false);
    expect(pinyinHit('an', ['安娜'])).toBe(true);
  });
  it('英文、長句子不轉；排除不看拼音', () => {
    expect(pinyinHit('fire', ['Firefly'])).toBe(false);
    expect(pinyinHit('zhe', ['這一整句話不是名稱所以不需要轉成拼音'])).toBe(false);
    expect(matchesQuery('胡桃', 'hutao', { names: ['胡桃'] })).toBe(true);
    expect(matchesQuery('胡桃', '-hutao', { names: ['胡桃'] })).toBe(true);
  });
});

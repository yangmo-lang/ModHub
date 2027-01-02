import React from 'react';
import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen, cleanup } from '@testing-library/react';
import { bookDays, gameWeekday, todayBooks, dayText } from '../lib/giDomains.js';
import GiToday, { BookDay } from '../GiToday.jsx';

afterEach(() => { cleanup(); vi.useRealTimers(); delete window.modhub; });

// 2026-12-07 是星期一
const MON = new Date(2026, 11, 7, 12, 0);

describe('giDomains', () => {
  it('天賦書 → 開放日（簡繁都認得）', () => {
    expect(bookDays('「自由」的哲學').days).toEqual([1, 4, 0]);
    expect(bookDays('「诗文」的教导')).toMatchObject({ series: '詩文', days: [3, 6, 0] });
    expect(bookDays('「紛爭」的指引').series).toBe('紛爭');
    expect(bookDays('燃願瑪瑙')).toBe(null);
  });
  it('04:00 換日；週日全開', () => {
    expect(gameWeekday(MON)).toBe(1);
    expect(gameWeekday(new Date(2026, 11, 7, 3, 0))).toBe(0); // 週一凌晨 3 點還算週日
    expect(todayBooks(MON)).toEqual(['自由', '繁榮', '浮世', '諍言', '公平', '角逐', '月光', '慈愛']);
    expect(todayBooks(new Date(2026, 11, 6, 12))).toHaveLength(24);
    expect(dayText(bookDays('「自由」的哲學'), MON)).toBe('今天可刷');
    expect(dayText(bookDays('「抗爭」的哲學'), MON)).toBe('週二、週五');
  });
});

describe('天賦書輪替', () => {
  it('挪德卡萊、至冬的書查得到；資料有給輪替就照資料，表上沒有的書也認得', () => {
    expect(bookDays('「浪迹」的教导')).toEqual({ series: '浪跡', days: [3, 6, 0] });
    expect(bookDays('「榮光」的哲學').days).toEqual([3, 6, 0]);
    expect(bookDays('「新書」的指引')).toBe(null);
    expect(bookDays('「新書」的指引', 1)).toEqual({ series: '新書', days: [2, 5, 0] });
    expect(bookDays('「自由」的指引', 2)).toEqual({ series: '自由', days: [3, 6, 0] });
    expect(bookDays('「自由」的指引', 9).days).toEqual([1, 4, 0]);
    expect(bookDays('高塔孤王的破瓦', 0)).toBe(null);
  });
  it('總覽：表上沒有的新書也列進今天能刷', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(MON);
    window.modhub = {
      plannerGet: vi.fn(async () => ({ entries: [{ key: 'k' }], inventory: {} })),
      plannerCalc: vi.fn(async () => ({ materials: [{ id: '1', name: '「新書」的指引', short: 2, week: 0 }] })),
    };
    render(<GiToday onOpenPlanner={() => {}} />);
    expect(await screen.findByText('你缺的今天能刷：「新書」的指引 ×2')).toBeTruthy();
  });
});

describe('GiToday', () => {
  it('首頁：今天開放的書、缺的今天能刷', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(MON);
    window.modhub = {
      plannerGet: vi.fn(async () => ({ entries: [{ key: 'k' }], inventory: {} })),
      plannerCalc: vi.fn(async () => ({ materials: [
        { id: '1', name: '「自由」的哲學', short: 3 }, { id: '2', name: '「抗爭」的指引', short: 5 }, { id: '3', name: '燃願瑪瑙', short: 1 },
      ] })),
    };
    render(<GiToday onOpenPlanner={() => {}} />);
    expect(screen.getByText(/今天能刷（週一）/)).toBeTruthy();
    expect(await screen.findByText('你缺的今天能刷：「自由」的哲學 ×3')).toBeTruthy();
    cleanup();
    render(<BookDay name="「抗爭」的指引" />);
    expect(screen.getByText('週二、週五')).toBeTruthy();
  });
});

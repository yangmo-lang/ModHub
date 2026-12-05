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
    expect(todayBooks(MON)).toEqual(['自由', '繁榮', '浮世', '諍言', '公平', '角逐']);
    expect(todayBooks(new Date(2026, 11, 6, 12))).toHaveLength(18);
    expect(dayText(bookDays('「自由」的哲學'), MON)).toBe('今天可刷');
    expect(dayText(bookDays('「抗爭」的哲學'), MON)).toBe('週二、五');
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
    expect(screen.getByText('週二、五')).toBeTruthy();
  });
});

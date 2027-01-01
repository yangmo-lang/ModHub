import React from 'react';
import { describe, it, expect, vi, beforeAll, afterEach } from 'vitest';
import { render, screen, cleanup, fireEvent } from '@testing-library/react';
import { onlyKind, poolKind, spendByMonth } from '../lib/gachaSpend.js';

const t = (s) => new Date(s).getTime();
const recs = [
  { time: t('2026-01-05T10:00:00'), pool: 'hsr:11', tier: 'low' },
  { time: t('2026-01-06T10:00:00'), pool: 'hsr:11', tier: 'top' },
  { time: t('2026-01-07T10:00:00'), pool: 'hsr:12', tier: 'mid' },
  { time: t('2026-03-01T10:00:00'), pool: 'hsr:1', tier: 'low' },
  { time: t('2026-03-02T10:00:00'), pool: 'hsr:11', tier: 'low', gift: true },
];
const api = { gachaGet: vi.fn(async () => ({ records: recs })) };
let GachaSpend;
beforeAll(async () => {
  window.modhub = api;
  GachaSpend = (await import('../GachaSpend.jsx')).default;
});
afterEach(() => { cleanup(); localStorage.clear(); });

describe('gachaSpend', () => {
  it('卡池分類', () => {
    expect(poolKind('GIMI', 'gi:302')).toBe('weapon');
    expect(poolKind('ZZMI', 'zzz:1')).toBe('standard');
    expect(poolKind('EFMI', 'weapon:wp1')).toBe('weapon');
    expect(poolKind('EFMI', 'char:E_CharacterGachaPoolType_Special')).toBe('char');
  });
  it('每月統計，中間沒抽的月份補 0，gift / 免費不算', () => {
    const s = spendByMonth(recs, 'SRMI');
    expect(s.months.map((m) => [m.ym, m.total])).toEqual([['2026-01', 3], ['2026-02', 0], ['2026-03', 1]]);
    expect(s.totals).toMatchObject({ paid: 4, char: 2, weapon: 1, standard: 1, tops: 1, moneyPulls: 4 });
    expect(s.top[0].ym).toBe('2026-01');
    const ef = spendByMonth([{ time: 1, pool: 'weapon:x' }, { time: 2, pool: 'char:Special' }, { time: 3, pool: 'char:Special', free: true }], 'EFMI');
    expect(ef.totals).toMatchObject({ paid: 2, moneyPulls: 1 });
  });
  it('畫面：抽數、貨幣、台幣（可改價格）', async () => {
    render(<GachaSpend gameId="SRMI" accountId="1" T={{ top: '5★' }} />);
    expect(await screen.findByText('付費抽數')).toBeTruthy();
    expect(screen.getByText('640')).toBeTruthy(); // 4 × 160 星瓊
    expect(screen.getByText('NT$ 324')).toBeTruthy(); // 4 × 81
    fireEvent.change(screen.getByLabelText('每抽台幣'), { target: { value: '100' } });
    expect(screen.getByText('NT$ 400')).toBeTruthy();
    expect(localStorage.getItem('modhub.gachaTwd.SRMI')).toBe('100');
  });
  it('停在花費頁更新紀錄後，數字跟著重讀', async () => {
    const spend = (version) => <GachaSpend gameId="SRMI" accountId="1" version={version} T={{ top: '5★' }} />;
    const v = render(spend('1|4'));
    expect(await screen.findByText('640')).toBeTruthy();
    api.gachaGet.mockImplementationOnce(async () => ({ records: [...recs, { time: t('2026-03-03T10:00:00'), pool: 'hsr:11', tier: 'low' }] }));
    v.rerender(spend('2|5'));
    expect(await screen.findByText('800')).toBeTruthy();
  });
});

describe('只看一類卡池', () => {
  const at = (ym, pool, n, tier = 'low') => Array.from({ length: n }, () => ({ time: t(`${ym}-05T10:00:00`), pool, tier }));
  it('邦布不換算；月份和最高星數跟著篩選；沒抽的月份留著', () => {
    const s = spendByMonth([...at('2026-01', 'zzz:2', 9), ...at('2026-01', 'zzz:2', 1, 'top'), ...at('2026-03', 'zzz:5', 22), ...at('2026-03', 'zzz:5', 2, 'top')], 'ZZMI');
    const other = onlyKind(s, 'other');
    expect(other.totals).toMatchObject({ paid: 24, moneyPulls: 0, tops: 2 });
    expect(other.months.map((x) => [x.ym, x.total, x.moneyPulls, x.tops])).toEqual([['2026-01', 0, 0, 0], ['2026-02', 0, 0, 0], ['2026-03', 24, 0, 2]]);
    expect(onlyKind(s, 'char').totals).toMatchObject({ paid: 10, moneyPulls: 10, tops: 1 });
    expect(s.months.reduce((x, y) => x + y.moneyPulls, 0)).toBe(s.totals.moneyPulls);
  });
});

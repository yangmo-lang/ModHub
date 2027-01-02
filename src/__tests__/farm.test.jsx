import React from 'react';
import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen, fireEvent, cleanup } from '@testing-library/react';
import { guessSource, dropOf, estimate, SOURCES } from '../lib/farm.js';
import FarmDays from '../FarmDays.jsx';

afterEach(cleanup);

const books = [
  { id: 'b2', name: '「自由」的教導', rarity: 2, uses: ['skill'], short: 9 },
  { id: 'b3', name: '「自由」的指引', rarity: 3, uses: ['skill'], short: 21 },
  { id: 'b4', name: '「自由」的哲學', rarity: 4, uses: ['skill'], short: 38 },
];

describe('farm', () => {
  it('依用途和星級猜來源', () => {
    expect(guessSource('GIMI', books[2])).toBe('book');
    expect(guessSource('GIMI', { rarity: 5, uses: ['skill'] })).toBe('weekly');
    expect(guessSource('GIMI', { rarity: 2, uses: ['cstage', 'skill'] })).toBe('none'); // 怪物掉落
    expect(guessSource('GIMI', { rarity: 4, name: '燃願瑪瑙塊', uses: ['cstage'] })).toBe('gem');
    expect(guessSource('GIMI', { rarity: 4, name: '某 BOSS 材料', uses: ['cstage'] })).toBe('boss');
    expect(guessSource('GIMI', { rarity: 1, uses: ['gold'] })).toBe('mora');
    expect(guessSource('SRMI', { rarity: 3, uses: ['skill', 'node'] })).toBe('calyx');
    expect(guessSource('SRMI', { rarity: 4, uses: ['cstage'] })).toBe('shadow');
    // 貨幣與首領材料看 id：用途、星級和一般素材一樣
    expect(guessSource('ZZMI', { id: '10', rarity: 2, uses: ['skill', 'cstage'] })).toBe('none');
    expect(guessSource('SRMI', { id: '2', rarity: 3, uses: ['skill'] })).toBe('none');
    expect(guessSource('GIMI', { id: '202', rarity: 3, uses: ['skill'] })).toBe('mora');
    expect(guessSource('ZZMI', { id: '110501', rarity: 3, uses: ['skill'] })).toBe('expert');
    expect(guessSource('ZZMI', { id: '110001', rarity: 4, uses: ['skill'] })).toBe('notorious');
    expect(guessSource('SRMI', { id: '110504', rarity: 4, uses: ['skill'] })).toBe('echo');
    expect(guessSource('EFMI', { rarity: 3, uses: ['skill'] })).toBe('none');
  });
  it('高星材料用合成換算；分開算加起來等於合成後的總次數', () => {
    const src = SOURCES.GIMI.book;
    expect(dropOf(src, 2)).toBeCloseTo(10.2);
    expect(dropOf(src, 4)).toBeCloseTo(10.2 / 9);
    const r = estimate('GIMI', books, {});
    const greenEq = 9 + 21 * 3 + 38 * 9;
    expect(r.stamina).toBe(Math.ceil((greenEq / 10.2) * 20));
    expect(r.perDay).toBe(180);
    expect(r.days).toBeCloseTo(r.stamina / 180);
  });
  it('不用體力不算；自訂來源；每天體力可改', () => {
    const mats = [{ id: 'x', rarity: 2, uses: ['cstage', 'skill'], short: 50 }, { id: 'y', rarity: 1, uses: [], short: 10 }];
    const r = estimate('GIMI', mats, { perDay: 300, sources: { y: { cost: 30, drop: 2 } } });
    expect(r.unknown).toBe(1);
    expect(r.stamina).toBe(150);
    expect(r.days).toBe(0.5);
  });
});

describe('FarmDays', () => {
  it('顯示總體力與天數，改來源會回傳', () => {
    const onChange = vi.fn();
    render(<FarmDays gameId="GIMI" materials={books} farm={{}} onChange={onChange} />);
    expect(screen.getByText('原粹樹脂')).toBeTruthy();
    fireEvent.change(screen.getByLabelText('「自由」的哲學 的來源'), { target: { value: 'none' } });
    expect(onChange).toHaveBeenCalledWith({ sources: { b4: 'none' } });
    fireEvent.change(screen.getByLabelText('每天可用體力'), { target: { value: '240' } });
    expect(onChange).toHaveBeenLastCalledWith({ perDay: 240 });
  });
});

it('天數列表：天賦書的輪替跟著材料走', () => {
  render(<FarmDays gameId="GIMI" materials={[{ id: 'n', name: '「新書」的教導', rarity: 2, uses: ['skill'], short: 3, week: 1 }]} exp={[]} onChange={() => {}} />);
  expect(screen.getByTitle('天賦秘境開放：週二、週五、週日')).toBeTruthy();
});

describe('週本每週次數與沒算到的', () => {
  const weekly = (id, short) => ({ id, name: id, rarity: 5, uses: ['skill'], short });
  it('原神每種週本各算，取最久的；第一週當天就能打', () => {
    const r = estimate('GIMI', [weekly('a', 18), weekly('b', 9)], {}); // 20 次與 10 次
    expect([r.weekly, r.days]).toEqual([true, 19 * 7 + 1]);
    expect(estimate('GIMI', [weekly('a', 0.9)], { perDay: 180 }).weekly).toBe(false); // 一次：當天就打完
  });
  it('星鐵、絕區零的週本合計每週 3 次；體力比較久時照體力', () => {
    const echo = (id, short) => ({ id, rarity: 4, uses: ['skill'], short });
    expect(estimate('SRMI', [echo('110504', 12), echo('110505', 12), echo('110506', 12)], {}).days).toBe(3 * 7 + 1);
    expect(estimate('ZZMI', [echo('110005', 9)], {}).days).toBe(15);
    const slow = estimate('ZZMI', [echo('110005', 9)], { perDay: 10 });
    expect([slow.weekly, slow.days]).toEqual([false, 54]);
  });
  it('怪物掉落與倉鼠籠不用體力', () => {
    expect(guessSource('SRMI', { id: '114013', rarity: 4, uses: ['wstage'] })).toBe('none');
    expect(guessSource('SRMI', { id: '110183', rarity: 4, uses: ['wstage'] })).toBe('calyx');
    expect(guessSource('ZZMI', { id: '100941', rarity: 4, uses: ['skill'] })).toBe('none');
  });
  it('經驗、信用點沒算到時寫「至少」並點名；都算到就不寫', () => {
    const mats = [{ id: '110183', name: '月狂獠牙', rarity: 4, uses: ['skill'], short: 139 }, { id: '2', name: '信用點', rarity: 3, uses: ['skill'], short: 1e6 }];
    const exp = [{ pool: 'hsrChar', label: '角色經驗', shortExp: 1e6 }];
    const r = render(<FarmDays gameId="SRMI" materials={mats} exp={exp} farm={{}} onChange={() => {}} />);
    expect(screen.getByText('至少')).toBeTruthy();
    expect(screen.getByText('沒算：經驗、信用點')).toBeTruthy();
    r.rerender(<FarmDays gameId="SRMI" materials={mats.slice(0, 1)} exp={[]} farm={{}} onChange={() => {}} />);
    expect(screen.getByText('大約')).toBeTruthy();
    expect(screen.queryByText(/^沒算/)).toBeNull();
  });
  it('只缺沒算到的：不寫 0 天', () => {
    render(<FarmDays gameId="SRMI" materials={[]} exp={[{ pool: 'hsrChar', label: '角色經驗', shortExp: 500 }]} farm={{}} onChange={() => {}} />);
    expect(screen.getAllByText('—')).toHaveLength(2);
  });
});

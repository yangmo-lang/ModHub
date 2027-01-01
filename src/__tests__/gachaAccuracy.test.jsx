import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';

const DAY = 86400000;
const NOW = new Date(2026, 5, 20, 12).getTime();
const SPECIAL = 'char:E_CharacterGachaPoolType_Special';
let vis = null;
const api = new Proxy({
  gachaSupported: async () => ['EFMI', 'ZZMI'],
  gachaAccounts: async () => [{ id: '1' }],
  gachaLoginStatus: async () => [],
  gachaVisual: async () => vis,
}, { get: (t, k) => t[k] ?? (/^on[A-Z]/.test(String(k)) ? () => () => {} : async () => null) });
window.modhub = api;
const { default: Gacha } = await import('../Gacha.jsx');
const { PLAN_POOLS, endedBannerDays, groupForPool, startFromGroup } = await import('../GachaPlanner.jsx');
const { pityPools } = await import('../Overview.jsx');
const { bannerGoneDays, staleNotice } = await import('../lib/gachaStale.js');
const { poolKind, spendByMonth } = await import('../lib/gachaSpend.js');
const { default: GachaSpend } = await import('../GachaSpend.jsx');

describe('紀錄保留期限提醒：終末地約 90 天', () => {
  it('28 天不提醒，60 天起提醒，超過 90 天說明可能查不到', () => {
    const at = (days, g) => staleNotice(NOW - days * DAY, NOW, g);
    expect(at(28, 'EFMI')).toBe('');
    expect(at(59, 'EFMI')).toBe('');
    expect(at(60, 'EFMI')).toContain('約 90 天的紀錄，請在 30 天內');
    expect(at(95, 'EFMI')).toContain('可能有紀錄已經查不到');
    expect(at(95, 'ZZMI')).toBe('');
    expect(at(150, 'ZZMI')).toContain('約 6 個月');
  });
});

describe('總覽的終末地保底', () => {
  const p = (pool, last, extra) => ({ pool, label: pool, pity: 1, pityMax: 40, total: 5, last: NOW - last * DAY, ...extra });
  it('武器只列最近抽的那一池，太久沒抽就不列；其他池不變', () => {
    const list = [p(SPECIAL, 5), p('char:E_CharacterGachaPoolType_Standard', 5), p('weapon:old', 60), p('weapon:new', 30), p('weapon:mid', 45)];
    expect(pityPools(list, NOW).map((x) => x.pool)).toEqual([SPECIAL, 'char:E_CharacterGachaPoolType_Standard', 'weapon:new']);
    expect(pityPools([p('weapon:old', 120)], NOW)).toEqual([]);
    expect(pityPools([p('zzz:2', 300), p('zzz:3', 300)], NOW)).toHaveLength(2);
  });
  it('結束的角色池不再寫「本期已抽」，墊抽照列', () => {
    const banner = { paid: 100, max: 120 };
    expect(pityPools([p(SPECIAL, 30, { banner })], NOW)[0]).toMatchObject({ pity: 1, banner: null });
    expect(pityPools([p(SPECIAL, 3, { banner })], NOW)[0].banner).toEqual(banner);
  });
});

describe('卡池結束的判斷只有一套', () => {
  const group = (key, days) => ({ key, pityNow: 30, pityMax: 80, bigPity: { paid: 100, remaining: 20, gotUp: false }, banners: [{ end: NOW - days * DAY, entries: [] }] });
  it('抽卡規劃與共用判斷一致；武器池開得久，結束後連墊抽也歸零', () => {
    for (const [key, days] of [[SPECIAL, 20], [SPECIAL, 28], ['weapon', 28], ['weapon', 91]]) {
      expect(endedBannerDays(group(key, days), NOW)).toBe(bannerGoneDays(key, NOW - days * DAY, NOW));
    }
    expect(startFromGroup(group(SPECIAL, 28), NOW)).toMatchObject({ pity: 30, bannerPaid: 0 });
    expect(startFromGroup(group('weapon', 28), NOW)).toMatchObject({ pity: 30, bannerPaid: 100 });
    expect(startFromGroup(group('weapon', 91), NOW)).toMatchObject({ pity: 0, bannerPaid: 0 });
  });
});

describe('抽卡頁的「進行中」', () => {
  beforeEach(() => { vi.spyOn(Date, 'now').mockReturnValue(NOW); });
  afterEach(() => { cleanup(); vi.restoreAllMocks(); });
  const show = async (gameId, group) => {
    vis = { account: { name: '測試' }, updatedAt: NOW, icons: {}, totals: { pulls: 10, free: 0, topRate: 0, upWin: null, source: 'records' }, groups: [group] };
    render(<Gacha gameId={gameId} gameName={gameId} showToast={() => {}} />);
    await screen.findByText('甲池');
  };
  const banner = (extra) => ({ id: 'a', name: '甲池', pulls: 10, free: 0, start: NOW - 40 * DAY, pad: 3, entries: [], tops: [], ...extra });
  const ef = (days) => ({ key: SPECIAL, label: '特許尋訪', pityNow: 3, pityMax: 80, pulls: 10, bigPity: { paid: 10, remaining: 110, gotUp: false }, banners: [banner({ current: true, end: NOW - days * DAY })] });

  it('終末地：還在期間照舊；結束後不標進行中，也不說剩幾抽拿信物，已墊保留', async () => {
    await show('EFMI', ef(5));
    expect(screen.getByText('進行中')).toBeTruthy();
    expect(screen.getByText(/剩餘 110 抽可獲得/)).toBeTruthy();
    cleanup();
    await show('EFMI', ef(28));
    expect(screen.queryByText('進行中')).toBeNull();
    expect(screen.queryByText(/剩餘 110 抽可獲得/)).toBeNull();
    expect(screen.getByText(/最後一次抽是 28 天前/)).toBeTruthy();
    expect(screen.getByText('目前已墊 3 抽')).toBeTruthy();
  });

  it('逐抽頁：上一期是比較早的那期', async () => {
    await show('EFMI', { ...ef(5), banners: [banner({ id: 'b', name: '甲池', current: true, end: NOW - DAY }), banner({ id: 'a', name: '舊池', end: NOW - 40 * DAY })] });
    fireEvent.click(screen.getByText('甲池').closest('.g-banner')?.querySelector('button') || screen.getByText('甲池'));
    expect((await screen.findByText('下一期 ›')).disabled).toBe(true);
    fireEvent.click(screen.getByText('‹ 上一期'));
    expect(await screen.findByRole('heading', { name: /舊池/ })).toBeTruthy();
    expect(screen.getByText('‹ 上一期').disabled).toBe(true);
  });

  it('絕區零官方統計：卡池都結束了仍看得到已墊', async () => {
    await show('ZZMI', { key: 'GACHA_TYPE_CHARACTER_UP', pool: 'zzz:2', label: '獨家頻段', pityNow: 7, pityMax: 90, pulls: 10, banners: [banner({ pulls: null, current: false, over: true, end: NOW - DAY })] });
    expect(screen.queryByText('進行中')).toBeNull();
    expect(screen.getByText('目前已墊 7 抽')).toBeTruthy();
  });
});

describe('絕區零復刻頻段', () => {
  it('抽卡規劃各用各的保底，沒有紀錄時不拿別池代替', () => {
    const up = { key: 'GACHA_TYPE_CHARACTER_UP', pityNow: 3 };
    const ret = { key: 'GACHA_TYPE_CHARACTER_RETURN', pityNow: 5 };
    const [main, , again] = PLAN_POOLS.ZZMI;
    expect(groupForPool('ZZMI', main, [ret, up])).toBe(up);
    expect(groupForPool('ZZMI', again, [up, ret])).toBe(ret);
    expect(groupForPool('ZZMI', main, [ret])).toEqual({ key: 'zzz:2' });
    expect(groupForPool('ZZMI', again, [up])).toEqual({ key: again.key });
  });
  it('花費：復刻算限定；邦布不算菲林，抽數照列', async () => {
    expect([poolKind('ZZMI', 'zzz:102'), poolKind('ZZMI', 'zzz:103')]).toEqual(['char', 'weapon']);
    const records = ['zzz:2', 'zzz:102', 'zzz:103', 'zzz:5', 'zzz:5'].map((pool, i) => ({ id: String(i), pool, time: NOW, tier: 'low' }));
    expect(spendByMonth(records, 'ZZMI').totals).toMatchObject({ paid: 5, char: 2, weapon: 1, other: 2, moneyPulls: 3 });
    window.modhub = { ...window.modhub, gachaGet: async () => ({ records }) };
    render(<GachaSpend gameId="ZZMI" accountId="1" T={{ top: 'S' }} />);
    expect(await screen.findByText('480')).toBeTruthy();
    expect(screen.getByText(/邦布券，據了解不能用菲林換/)).toBeTruthy();
    cleanup();
  });
});

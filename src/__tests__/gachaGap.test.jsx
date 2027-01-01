import React from 'react';
import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen, cleanup, fireEvent, act } from '@testing-library/react';
import { gapNotice } from '../lib/gachaStale.js';

const DAY = 86400000;
const NOW = Date.now();
let vis;
let logins;
let gc;
const api = {
  gachaSupported: async () => ['SRMI', 'ZZMI'], gachaAccounts: async () => [{ id: '1' }], gachaLoginStatus: async () => logins,
  gachaVisual: async () => vis, gachaUpdate: vi.fn(() => new Promise(() => {})),
  overviewGet: async () => [{ id: 'ZZMI', name: '絕區零', short: '絕區零', available: true, mods: 0, enabled: 0, updates: 0, pools: [] }],
  gachaOverview: async () => ({ ZZMI: gc }),
};
window.modhub = new Proxy(api, { get: (t, k) => t[k] ?? (/^on[A-Z]/.test(String(k)) ? () => () => {} : async () => null) });
const { default: Gacha } = await import('../Gacha.jsx');
const { default: Overview } = await import('../Overview.jsx');
afterEach(() => { cleanup(); vi.clearAllMocks(); logins = []; localStorage.clear(); });
logins = [];

const owned = { newest: NOW - 2 * DAY, owned: ['挽晝'] };
const light = { newest: NOW - 2 * DAY, owned: [] };
const page = async (more, group) => {
  vis = {
    account: { name: '測試' }, updatedAt: NOW - 10 * DAY, icons: {}, totals: { pulls: 10, free: 0, topRate: 0, upWin: null, source: 'records' },
    groups: [{ key: 'zzz:2', label: '獨家頻段', pityNow: 7, pityMax: 90, pulls: 10, banners: [{ id: 'a', name: '甲池', pulls: 10, free: 0, start: NOW - 40 * DAY, end: NOW - DAY, pad: 3, entries: [], tops: [], current: true }], ...group }],
    ...more,
  };
  render(<Gacha gameId="ZZMI" gameName="絕區零" showToast={() => {}} />);
  await screen.findByText('甲池');
};

describe('抽卡紀錄比卡池舊', () => {
  it('文字：確定漏了講角色，否則只說可能；沒有新卡池不講', () => {
    const at = new Date(2026, 10, 27).getTime();
    expect(gapNotice({ newest: at, owned: ['甲', '乙', '丙'] }, at)).toEqual({ strong: true, text: '你已經有「甲」、「乙」 等 3 個，但抽卡紀錄沒有，已墊不準' });
    expect(gapNotice({ newest: new Date(2026, 11, 2).getTime(), owned: [] }, at)).toEqual({ strong: false, text: '紀錄停在 11/27，12/2 開了新卡池；之後有抽的話，已墊會不準' });
    expect(gapNotice(null, at)).toBeNull();
  });

  it('抽卡頁：登入時用帳號更新，沒登入從遊戲更新；抽卡規劃也看得到', async () => {
    logins = [{ provider: 'p', label: 'HoYoLAB', loggedIn: true }];
    await page({ gap: owned });
    expect(screen.getByRole('alert').textContent).toContain('你已經有「挽晝」');
    fireEvent.click(screen.getByText('🎯 抽卡規劃', { selector: '.toolbar button' }));
    expect(screen.getAllByRole('alert')).toHaveLength(1);
    await act(async () => { fireEvent.click(screen.getByText('現在更新')); });
    expect(api.gachaUpdate).toHaveBeenCalledWith('ZZMI', { mode: 'account', accountId: '1' });
  });

  it('太久沒更新的提醒已經在講了：不重複說可能不準，確定漏的照講', async () => {
    await page({ gap: light });
    expect(screen.getByText(/開了新卡池/)).toBeTruthy();
    cleanup();
    await page({ gap: light, updatedAt: NOW - 130 * DAY });
    expect(screen.queryByText(/開了新卡池/)).toBeNull();
    cleanup();
    await page({ gap: owned, updatedAt: NOW - 130 * DAY });
    expect(screen.getByText(/你已經有「挽晝」/)).toBeTruthy();
  });

  it('總覽：在保底旁邊，按「去更新」到抽卡頁', async () => {
    gc = { account: { name: 'x' }, updatedAt: NOW - 10 * DAY, gap: owned, summary: { pools: [{ label: '獨家頻段', pity: 7, pityMax: 90, total: 10 }] } };
    const onOpen = vi.fn();
    render(<Overview onOpen={onOpen} showToast={() => {}} />);
    expect((await screen.findByRole('alert')).textContent).toContain('你已經有「挽晝」');
    fireEvent.click(screen.getByText('去更新'));
    expect(onOpen).toHaveBeenCalledWith('ZZMI', 'gacha');
  });
});

describe('抽卡頁的大保底', () => {
  const sure = '大保底：下一個必定是 UP';
  it('最新一期還在：寫在「距下一次」裡面', async () => {
    await page({}, { lastUp: false });
    expect(screen.getByText(sure).closest('.g-next')).toBeTruthy();
    cleanup();
    await page({}, { lastUp: true });
    expect(screen.getByText('上一個是 UP，這次可能歪')).toBeTruthy();
  });
  it('存抽很久、那一塊不顯示時，大保底還是看得到；判斷不了就不寫', async () => {
    const banners = [{ id: 'a', name: '甲池', pulls: 10, free: 0, start: NOW - 90 * DAY, end: NOW - 60 * DAY, pad: 3, entries: [], tops: [] }];
    await page({}, { lastUp: false, banners });
    expect(screen.getByText(sure).closest('.g-pad')).toBeTruthy();
    cleanup();
    await page({}, { banners });
    expect(screen.queryByText(/大保底：|上一個是 UP/)).toBeNull();
  });
});

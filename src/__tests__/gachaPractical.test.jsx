import React from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';

const api = new Proxy({
  gachaSupported: async () => ['SRMI', 'ZZMI'],
  gachaAccounts: vi.fn(async () => []),
  gachaLoginStatus: async () => [],
}, { get: (t, k) => t[k] ?? (/^on[A-Z]/.test(String(k)) ? () => () => {} : async () => null), set: (t, k, v) => { t[k] = v; return true; } });
window.modhub = api;
const { default: Gacha, staleNotice } = await import('../Gacha.jsx');
const { startFromGroup, lastTopUp } = await import('../GachaPlanner.jsx');

const DAY = 86400000;

describe('官方紀錄保留期限提醒', () => {
  it('4 個月內不提醒，接近與超過 6 個月分別說明', () => {
    const now = 400 * DAY;
    expect(staleNotice(now - 30 * DAY, now)).toBe('');
    expect(staleNotice(now - 150 * DAY, now)).toContain('30 天內');
    expect(staleNotice(now - 200 * DAY, now)).toContain('可能有紀錄已經查不到');
  });
});

describe('抽卡規劃的大保底', () => {
  it('出貨清單比紀錄舊時以 lastUp 為準', () => {
    expect(startFromGroup({ lastUp: false }).guaranteed).toBe(true);
    expect(startFromGroup({ lastUp: true, banners: [{ entries: [{ type: 'top', isUp: false, time: 1 }] }] }).guaranteed).toBe(false);
  });
});

describe('抽卡頁切來切去', () => {
  afterEach(cleanup);
  const page = (gameId, extra) => <Gacha gameId={gameId} gameName={gameId} showToast={() => {}} {...extra} />;

  it('關掉抽卡規劃後切遊戲，不會又自己打開', async () => {
    const view = render(page('SRMI', { planReq: 111 }));
    fireEvent.click(await screen.findByText(/回抽卡紀錄/));
    view.rerender(page('ZZMI', { planReq: 111 }));
    await act(async () => {});
    expect(screen.queryByText(/回抽卡紀錄/)).toBeNull();
  });

  it('更新途中切走再回來：按鈕仍鎖著，完成後重讀', async () => {
    let done;
    api.gachaUpdate = vi.fn(() => new Promise((r) => { done = r; }));
    const first = render(page('SRMI'));
    fireEvent.click(await screen.findByRole('button', { name: /從遊戲更新/ }));
    first.unmount();
    render(page('SRMI'));
    await waitFor(() => expect(screen.queryByRole('button', { name: /從遊戲更新/ })?.disabled ?? true).toBe(true));
    const before = api.gachaAccounts.mock.calls.length;
    await act(async () => { done({ account: { id: '1' }, added: 9 }); });
    await waitFor(() => expect(api.gachaAccounts.mock.calls.length).toBeGreaterThan(before));
    await waitFor(() => expect(screen.getByRole('button', { name: /從遊戲更新/ }).disabled).toBe(false));
  });
});

describe('終末地抽卡規劃：本期已付費', () => {
  const group = { key: 'char:E_CharacterGachaPoolType_Special', pityNow: 30, bigPity: { paid: 100, gotUp: false }, banners: [{ end: 100 * DAY, entries: [] }] };

  it('最後一次抽的那期還在時照紀錄帶入', () => {
    expect(startFromGroup(group, 105 * DAY).bannerPaid).toBe(100);
  });

  it('那期早就結束時不帶到新卡池，已墊照舊', () => {
    const s = startFromGroup(group, 140 * DAY);
    expect(s.bannerPaid).toBe(0);
    expect(s.pity).toBe(30);
  });
});

describe('大保底提示', () => {
  const top = (isUp, time) => ({ type: 'top', isUp, time, pity: 1, name: 'x' });
  it('最近一隻歪 / UP / 不知道要分得出來', () => {
    expect(lastTopUp({ banners: [{ entries: [top(false, 2), top(true, 1)] }] })).toBe(false);
    expect(lastTopUp({ banners: [{ entries: [top(true, 2), top(false, 1)] }] })).toBe(true);
    expect(lastTopUp({ banners: [{ entries: [top(null, 2), top(false, 1)] }] })).toBeNull();
    expect(lastTopUp({ banners: [{ entries: [] }] })).toBeNull();
    expect(lastTopUp({ lastUp: false, banners: [] })).toBe(false);
    // 只是照名單猜的：歪的確定，「是 UP」不能講
    expect(lastTopUp({ upGuess: true, lastUp: true })).toBeNull();
    expect(lastTopUp({ upGuess: true, lastUp: false })).toBe(false);
    expect(lastTopUp({ upGuess: true, banners: [{ entries: [top(true, 2)] }] })).toBeNull();
    expect(startFromGroup({ banners: [] }).guaranteed).toBe(false);
  });
});

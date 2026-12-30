import React from 'react';
import { describe, it, expect, vi, beforeAll, afterEach } from 'vitest';
import { render, screen, fireEvent, cleanup, act } from '@testing-library/react';

const H = 3600000;
const game = (id, short, extra) => ({ id, name: short, short, available: false, mods: 0, enabled: 0, updates: 0, pools: [], ...extra });
let games = [];
const api = {
  overviewGet: vi.fn(async () => games),
  gachaOverview: vi.fn(async () => ({})),
  codexGet: vi.fn(async () => ({})),
};
let Overview;
beforeAll(async () => {
  window.modhub = new Proxy(api, { get: (t, k) => t[k] || (String(k).startsWith('on') ? () => () => {} : async () => null) });
  Overview = (await import('../Overview.jsx')).default;
});
afterEach(() => { cleanup(); vi.clearAllMocks(); });

const open = async (showToast) => {
  const r = render(<Overview onOpen={() => {}} showToast={showToast} />);
  await act(async () => {});
  return r;
};
const button = () => screen.getByText(/重新整理|更新卡池中/, { selector: '.ov-head button' });

describe('總覽的重新整理更新卡池', () => {
  it('打開時不抓；按下才逐一更新過期的，終末地最後，失敗彙整成一則', async () => {
    games = [
      game('EFMI', '終末地'),
      game('SRMI', '星鐵', { poolsFetchedAt: Date.now() - 7 * H }),
      game('ZZMI', '絕區零', { poolsFetchedAt: Date.now() - H }),
      game('WWMI', '鳴潮', { poolsFetchedAt: Date.now() - 30 * 24 * H }),
      game('EFF', '特效', { features: ['local'] }),
    ];
    const gates = [];
    api.codexGet.mockImplementation((id, force) => new Promise((res, rej) => gates.push({ id, force, res, rej })));
    const toast = vi.fn();
    await open(toast);
    expect(api.codexGet).not.toHaveBeenCalled();
    await act(async () => { fireEvent.click(button()); });
    expect(button().textContent).toBe('更新卡池中…（星鐵）');
    expect(button().disabled).toBe(true);
    expect(gates).toHaveLength(1); // 不同時打
    const before = api.overviewGet.mock.calls.length;
    await act(async () => { gates[0].res({ revalidating: true }); });
    expect(gates[1]).toMatchObject({ id: 'SRMI', force: true });
    await act(async () => { gates[1].res({}); });
    expect(api.overviewGet.mock.calls.length).toBe(before + 1); // 一款好了就重讀
    await act(async () => { gates[2].res({ stale: true, error: '離線' }); });
    await act(async () => { gates[3].rej(new Error('連不上')); });
    expect(gates.map((g) => g.id)).toEqual(['SRMI', 'SRMI', 'WWMI', 'EFMI']);
    expect(toast).toHaveBeenCalledTimes(1);
    expect(toast.mock.calls[0][0]).toMatch(/鳴潮：離線；終末地：.*連不上/);
    expect(button().textContent).toBe('↻ 重新整理');
  });

  it('離開總覽後不再往下抓', async () => {
    games = [game('SRMI', '星鐵'), game('ZZMI', '絕區零')];
    let done;
    api.codexGet.mockImplementation(() => new Promise((r) => { done = r; }));
    const toast = vi.fn();
    const r = await open(toast);
    await act(async () => { fireEvent.click(button()); });
    r.unmount();
    const before = api.overviewGet.mock.calls.length;
    await act(async () => { done({}); });
    expect(api.codexGet).toHaveBeenCalledTimes(1);
    expect(api.overviewGet.mock.calls.length).toBe(before);
    expect(toast).not.toHaveBeenCalled();
  });

  it('沒有卡池時分得出是舊資料還是真的沒有', async () => {
    games = [game('SRMI', '星鐵', { poolsFetchedAt: Date.now() - 20 * 24 * H }), game('ZZMI', '絕區零', { poolsFetchedAt: Date.now() - H })];
    await open();
    expect(screen.getByText('上次讀取是 20 天前，當時的卡池都結束了，按「重新整理」更新')).toBeTruthy();
    expect(screen.getByText('目前沒有卡池資料')).toBeTruthy();
  });

  it('上次有卡池來源沒讀到：再抓一次，還是失敗就講出來', async () => {
    games = [game('SRMI', '星鐵', { poolsFetchedAt: Date.now() - 7 * H })];
    const bad = { preview: { scheduleErrors: ['卡池時間表：HTTP 500'] } };
    api.codexGet.mockImplementation(async (_id, force) => (force ? bad : { ...bad, cached: true }));
    const toast = vi.fn();
    await open(toast);
    await act(async () => { fireEvent.click(button()); });
    expect(api.codexGet.mock.calls).toEqual([['SRMI', false], ['SRMI', true]]);
    expect(toast.mock.calls[0]).toEqual(['卡池更新失敗（星鐵：卡池時間表：HTTP 500）', 'error']);
  });
});

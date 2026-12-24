import React from 'react';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, act, cleanup, waitFor } from '@testing-library/react';

const api = {};
window.modhub = api;
const { default: Overview } = await import('../Overview.jsx');

const good = () => ({ startedAt: Date.now(), ok: 5, fail: 0, notrun: 0 });
const g = (id, daily) => ({ id, name: id, short: id, available: true, mods: 0, enabled: 0, updates: 0, pools: [], daily: { tool: id, ready: true, scheduled: false, ...daily } });
const PLAN = { order: [{ id: 'od', label: '絕區零' }, { id: 'me', label: '終末地' }], odClose: false, power: { id: 'me', label: '終末地', text: '關機' } };

function setup(games, status = { running: false, queue: [], done: [], summary: '' }) {
  let push;
  Object.assign(api, {
    overviewGet: async () => games, gachaOverview: async () => ({}), hoyoNotes: async () => ({}), hoyoSignStatus: async () => ({ games: {} }),
    dailyChainStatus: vi.fn(async () => status),
    dailyChainPlan: vi.fn(async () => PLAN),
    dailyChainStart: vi.fn(async () => ({ running: true, stopping: false, current: 'od', queue: ['me'], done: [], summary: '' })),
    dailyChainStop: vi.fn(async () => ({ running: true, stopping: true, current: 'od', queue: ['me'], done: [], summary: '' })),
    onDailyChain: (cb) => { push = cb; return () => {}; },
  });
  render(<Overview onOpen={() => {}} showToast={vi.fn()} />);
  return { push: (s) => act(() => push(s)) };
}

const click = async (name) => { await act(async () => { fireEvent.click(screen.getByRole('button', { name })); }); };

describe('依序執行自動每日', () => {
  beforeEach(() => { window.confirm = vi.fn(() => true); });
  afterEach(cleanup);

  it('裝好的工具不到兩個不顯示', async () => {
    setup([g('SRMI'), g('ZZMI', { ready: false })]);
    await waitFor(() => screen.getByText('▶ 執行'));
    expect(screen.queryByText('▶ 依序執行自動每日')).toBeNull();
  });

  it('跳過今天已成功的；確認後執行，單款按鈕鎖住，可以叫它停', async () => {
    const { push } = setup([g('SRMI', { result: good() }), g('ZZMI'), g('EFMI', { result: { ...good(), fail: 1 } })]);
    await waitFor(() => screen.getByText('▶ 依序執行自動每日'));
    await click('▶ 依序執行自動每日');
    expect(api.dailyChainPlan).toHaveBeenCalledWith(['od', 'me']);
    const text = window.confirm.mock.calls[0][0];
    expect(text).toContain('絕區零 → 終末地');
    expect(text).toContain('這次跳過：星鐵');
    expect(text).toContain('不要使用電腦');
    expect(text).toContain('終末地跑完會執行：關機');
    expect(api.dailyChainStart).toHaveBeenCalledWith(['od', 'me']);
    expect(screen.getByText('依序執行中：絕區零 · 接下來 終末地')).toBeTruthy();
    expect(screen.getAllByText('▶ 執行').every((b) => b.disabled)).toBe(true);
    await click('跑完這個就停');
    expect(screen.getByRole('button', { name: '跑完這個就會停' }).disabled).toBe(true);
    push({ running: false, stopping: false, current: null, queue: [], done: [], summary: '自動每日已停止：絕區零成功 2 項' });
    expect(screen.getByText('上次自動每日已停止：絕區零成功 2 項')).toBeTruthy();
    expect(screen.getAllByText('▶ 執行').some((b) => b.disabled)).toBe(false);
  });

  it('取消確認就不執行；全部成功過先問要不要再跑', async () => {
    setup([g('SRMI', { result: good() }), g('ZZMI', { result: good() })]);
    await waitFor(() => screen.getByText('▶ 依序執行自動每日'));
    window.confirm = vi.fn(() => false);
    await click('▶ 依序執行自動每日');
    expect(window.confirm).toHaveBeenCalledTimes(1);
    expect(api.dailyChainPlan).not.toHaveBeenCalled();
    window.confirm = vi.fn().mockReturnValueOnce(true).mockReturnValueOnce(false);
    await click('▶ 依序執行自動每日');
    expect(api.dailyChainPlan).toHaveBeenCalledWith(['m7a', 'od']);
    expect(api.dailyChainStart).not.toHaveBeenCalled();
  });

  it('重新整理後用 chainStatus 還原進度', async () => {
    setup([g('SRMI'), g('ZZMI')], { running: true, stopping: true, current: 'od', queue: [], done: [{ id: 'm7a', state: 'ok', text: '星鐵成功 3 項' }], summary: '' });
    await waitFor(() => screen.getByText('依序執行中：絕區零'));
    expect(screen.getByText('星鐵成功 3 項')).toBeTruthy();
    expect(screen.getByRole('button', { name: '跑完這個就會停' })).toBeTruthy();
  });
});

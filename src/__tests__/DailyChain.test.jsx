import React from 'react';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, act, cleanup, waitFor } from '@testing-library/react';

const api = {};
window.modhub = api;
const { default: Overview } = await import('../Overview.jsx');
const { gotoChain } = await import('../lib/gotoChain.js');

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
    push({ running: false, stopping: false, current: null, queue: [], done: [], summary: '自動每日已停止：絕區零成功 2 項', attention: true, at: Date.now() });
    expect(screen.getByText('自動每日已停止：絕區零成功 2 項')).toBeTruthy();
    // 只是有項目失敗（卡片上已經有寫）、或是昨天的事：不再重複
    push({ running: false, stopping: false, current: null, queue: [], done: [], summary: '自動每日跑完，有項目失敗', attention: false, at: Date.now() });
    expect(screen.queryByText(/有項目失敗/)).toBeNull();
    push({ running: false, stopping: false, current: null, queue: [], done: [], summary: '自動每日停下來了', attention: true, at: Date.now() - 2 * 86400000 });
    expect(screen.queryByText(/停下來了/)).toBeNull();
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

describe('排序與定時', () => {
  afterEach(cleanup);

  const tool = (id, label, more) => ({ id, label, ready: true, skip: false, power: '', ...more });
  function panel(games, patch = {}) {
    let cfg = { tools: [tool('m7a', '星鐵'), tool('od', '絕區零'), tool('me', '終末地')], run: ['m7a', 'od', 'me'], skipped: [], odClose: false, enabled: false, time: '05:20', next: null, openAtLogin: true, ...patch };
    api.saveSettings = vi.fn(async (p) => {
      if (p.chainOrder) cfg = { ...cfg, tools: p.chainOrder.split(',').map((id) => cfg.tools.find((t) => t.id === id)) };
      if ('chainSkip' in p) cfg = { ...cfg, tools: cfg.tools.map((t) => ({ ...t, skip: p.chainSkip.split(',').includes(t.id) })) };
      if ('chainScheduleEnabled' in p) cfg = { ...cfg, enabled: p.chainScheduleEnabled, next: p.chainScheduleEnabled ? { day: 'tomorrow', time: cfg.time } : null };
    });
    api.dailyChainConfig = vi.fn(async () => cfg);
    setup(games);
  }
  const openPanel = async () => { await waitFor(() => screen.getByText(/排序與定時/)); await click(/排序與定時/); };
  afterEach(() => { delete api.dailyChainConfig; });

  it('預設收起；展開後看得到順序與今天狀態，▲▼ 調整後焦點留在同一套', async () => {
    panel([g('SRMI', { result: good() }), g('ZZMI'), g('EFMI', { result: { ...good(), fail: 1 } })]);
    await openPanel();
    expect(screen.getByText('今天已成功')).toBeTruthy();
    expect(screen.getByText('今天還沒跑')).toBeTruthy();
    expect(screen.getByText('今天沒有全部成功')).toBeTruthy();
    expect(screen.getByRole('button', { name: '星鐵往前' }).disabled).toBe(true);
    await click('絕區零往前');
    expect(api.saveSettings).toHaveBeenLastCalledWith({ chainOrder: 'od,m7a,me' });
    expect(document.activeElement).toBe(screen.getByRole('button', { name: '絕區零往後' }));
  });

  it('取消勾選、開啟定時（帶著預設時間）、顯示下一次', async () => {
    panel([g('SRMI'), g('ZZMI'), g('EFMI')]);
    await openPanel();
    await act(async () => { fireEvent.click(screen.getByRole('checkbox', { name: /終末地/ })); });
    expect(api.saveSettings).toHaveBeenLastCalledWith({ chainSkip: 'me' });
    await act(async () => { fireEvent.click(screen.getByRole('checkbox', { name: '每天自動依序執行' })); });
    expect(api.saveSettings).toHaveBeenLastCalledWith({ chainScheduleEnabled: true, chainScheduleTime: '05:20' });
    expect(screen.getByText('下一次執行：明天 05:20')).toBeTruthy();
    await act(async () => { fireEvent.change(screen.getByLabelText('依序執行開始時間'), { target: { value: '06:00' } }); });
    expect(api.saveSettings).toHaveBeenLastCalledWith({ chainScheduleTime: '06:00' });
  });

  it('只有一套可用也能設定，沒有手動依序按鈕；會關機的說明排最後', async () => {
    panel([g('ZZMI')], { tools: [tool('m7a', '星鐵', { ready: false }), tool('od', '絕區零', { power: '關機' }), tool('me', '終末地', { ready: false })], run: ['od'] });
    await openPanel();
    expect(screen.getByText(/目前只有一套可用/)).toBeTruthy();
    expect(screen.getByText('跑完會關機：因為會關機，實際排在最後')).toBeTruthy();
    expect(screen.queryByText('▶ 依序執行自動每日')).toBeNull();
  });

  it('手動按鈕照設定的順序、不含沒勾的；工具分頁按「到總覽設定」會自動展開', async () => {
    window.confirm = vi.fn(() => true);
    gotoChain();
    panel([g('SRMI'), g('ZZMI'), g('EFMI')], { tools: [tool('me', '終末地'), tool('m7a', '星鐵', { skip: true }), tool('od', '絕區零')], run: ['me', 'od'] });
    await waitFor(() => screen.getByRole('checkbox', { name: '每天自動依序執行' }));
    await click('▶ 依序執行自動每日');
    expect(api.dailyChainPlan).toHaveBeenCalledWith(['me', 'od']);
  });
});

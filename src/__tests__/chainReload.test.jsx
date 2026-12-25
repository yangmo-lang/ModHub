import React from 'react';
import { it, expect, vi, afterEach, beforeEach, describe } from 'vitest';
import { render, screen, cleanup, act } from '@testing-library/react';

let push;
let status;
const game = (id) => ({ id, name: id, short: id, available: true, mods: 0, enabled: 0, updates: 0, pools: [], daily: { tool: id, ready: true, scheduled: false } });
const api = {
  overviewGet: vi.fn(async () => [game('SRMI'), game('ZZMI')]), gachaOverview: async () => ({}),
  onDailyChain: (f) => { push = f; return () => {}; },
  dailyChainStatus: () => status,
};
window.modhub = new Proxy(api, { get: (t, k) => t[k] || (String(k).startsWith('on') ? () => () => {} : () => new Promise(() => {})) });
const { default: Overview } = await import('../Overview.jsx');
beforeEach(() => { status = Promise.resolve({ running: false, queue: [], done: [], summary: '' }); });
afterEach(() => { cleanup(); vi.clearAllMocks(); });
const send = (s) => act(async () => push({ stopping: false, current: null, queue: [], done: [], summary: '', ...s }));
const ok = (id) => ({ id, state: 'ok', text: `${id} 成功` });

describe('依序執行時的總覽', () => {
  it('每一套結束、整串結束各重讀一次；開始和換下一套不用', async () => {
    render(<Overview onOpen={() => {}} showToast={() => {}} />);
    await screen.findByText('▶ 依序執行自動每日');
    const reads = () => { const n = api.overviewGet.mock.calls.length; api.overviewGet.mockClear(); return n; };
    reads();
    await send({ running: true, current: 'm7a', queue: ['od'] });
    expect(reads()).toBe(0);
    await send({ running: true, queue: ['od'], done: [ok('m7a')] });
    expect(reads()).toBe(1);
    await send({ running: true, current: 'od', done: [ok('m7a')] });
    expect(reads()).toBe(0);
    await send({ running: false, done: [ok('m7a')], summary: '自動每日停下來了' });
    expect(reads()).toBe(1);
  });

  it('查詢比事件晚回來時，用比較新的事件', async () => {
    let reply;
    status = new Promise((r) => { reply = r; });
    render(<Overview onOpen={() => {}} showToast={() => {}} />);
    await screen.findByText('▶ 依序執行自動每日');
    await send({ running: true, current: 'od' });
    await act(async () => { reply({ running: false, queue: [], done: [], summary: '' }); });
    expect(screen.getByText(/依序執行中/)).toBeTruthy();
  });
});

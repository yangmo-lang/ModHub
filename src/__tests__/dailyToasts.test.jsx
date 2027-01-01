// 自動每日、簽到、兌換的提示：人在看就跳提示；沒在看（away）由主程序的氣球與補看講，這裡不跳
import { describe, it, expect, vi, beforeAll, beforeEach, afterEach } from 'vitest';
import { renderHook, cleanup, act } from '@testing-library/react';

const subs = {};
const take = vi.fn(async () => []);
let useDailyToasts;
beforeAll(async () => {
  window.modhub = new Proxy({ noticesTake: take }, { get: (t, k) => t[k] || (String(k).startsWith('on') ? (fn) => { subs[k] = fn; return () => { delete subs[k]; }; } : async () => null) });
  useDailyToasts = (await import('../useDailyToasts.js')).default;
});
const toast = vi.fn();
beforeEach(async () => { renderHook(() => useDailyToasts(toast)); await act(async () => {}); vi.clearAllMocks(); });
afterEach(cleanup);
const fire = (on, p) => { toast.mockClear(); subs[on](p); return toast.mock.calls.map((c) => c[0]); };

describe('useDailyToasts', () => {
  it('主程序會通知的事件：人在看跳一次，away 不跳', () => {
    const cases = [
      ['onOdError', { message: 'x', reason: 'schedule' }], ['onMeError', { message: 'x', reason: 'missed' }], ['onM7aError', { message: 'x', reason: 'manual' }],
      ['onDailyChainError', { message: 'x' }], ['onDailyWaiting', { tool: 'a', others: [], playing: true }],
      ['onDailyResult', { tool: 'od', none: true }], ['onDailyResult', { tool: 'od', ok: 1, fail: 1, failed: ['a'], tasks: [] }],
      ['onDailyResult', { tool: 'me', ok: 1, fail: 0, tasks: [], warnings: ['w'] }], ['onDailyResult', { tool: 'me', ok: 1, fail: 0, tasks: [], retried: 'r' }],
      ['onHoyoSigned', { reason: 'schedule', results: { SRMI: { gameId: 'SRMI', loggedIn: true, ok: false, message: 'm' } } }],
      ['onHoyoAutoRedeemed', { reason: 'auto', problems: { SRMI: '登入過期' }, games: {} }],
    ];
    for (const [on, p] of cases) {
      expect(fire(on, p), on).toHaveLength(1);
      expect(fire(on, { ...p, away: true }), on).toEqual([]);
    }
  });

  it('主程序不會另外通知的（排隊等別套、全部成功）：away 照樣跳，不會漏', () => {
    expect(fire('onDailyWaiting', { tool: 'a', others: ['b'], away: true })).toHaveLength(1);
    expect(fire('onDailyResult', { tool: 'od', ok: 3, fail: 0, tasks: [], away: true })).toHaveLength(1);
    expect(fire('onHoyoSigned', { reason: 'schedule', away: true, results: { SRMI: { gameId: 'SRMI', loggedIn: true, ok: true } } })).toHaveLength(1);
  });

  it('依序執行的總結', () => {
    subs.onDailyChain({ running: true });
    expect(fire('onDailyChain', { running: false, summary: 's', away: true })).toEqual([]);
    subs.onDailyChain({ running: true });
    expect(fire('onDailyChain', { running: false, summary: 's' })).toEqual(['s']);
  });

  it('自動兌換：成功與失敗都說；手動的不說', () => {
    const p = { reason: 'auto', problems: { ZZMI: '登入過期' }, games: { SRMI: { ok: ['A', 'B'] }, ZZMI: { ok: [] } } };
    expect(fire('onHoyoAutoRedeemed', p)).toEqual(['自動兌換沒有成功：絕區零：登入過期', '自動兌換新碼成功：星鐵 +2 組（A、B），獎勵已寄至遊戲內信箱']);
    expect(fire('onHoyoAutoRedeemed', { ...p, reason: 'manual' })).toEqual([]);
  });

  it('主程序說有新通知時去拿', async () => {
    await act(async () => { subs.onDailyChanged(); });
    expect(take).toHaveBeenCalledTimes(1);
  });
});

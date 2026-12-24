import { describe, it, expect } from 'vitest';
import { todayTodos } from '../Overview.jsx';

const now = new Date(2026, 11, 24, 12, 0);
const game = (id, daily) => ({ id, short: id, daily });
const note = (over) => ({ loggedIn: true, stamina: { label: '開拓力', cur: 10, max: 300, fullAt: now.getTime() + 1000 }, items: [], ...over });

describe('總覽：今天還沒做', () => {
  it('沒簽到、每日未完成、體力滿、派遣可領；每週項目不算', () => {
    const { todos, known } = todayTodos([game('SRMI')], {
      sign: { games: { SRMI: { loggedIn: true, signed: false } } },
      notes: {
        SRMI: note({
          stamina: { label: '開拓力', cur: 300, max: 300, fullAt: null },
          items: [{ label: '每日實訓', value: '100/500', done: false }, { label: '模擬宇宙積分', value: '0/14000', done: false }, { label: '本週首領減半', value: '剩 3/3', done: false }],
          expeditions: { done: 4, total: 4 },
        }),
      },
    }, now);
    expect(known).toBe(true);
    expect(todos.map((t) => t.text)).toEqual(['簽到', '每日實訓 100/500', '開拓力已滿', '派遣可領取']);
  });

  it('自動每日：定時還沒跑、跑完有失敗要列；今天跑成功不列', () => {
    const daily = (over) => ({ tool: '一條龍', scheduled: true, time: '04:30', lastKey: '', ...over });
    expect(todayTodos([game('ZZMI', daily())], {}, now).todos[0].text).toBe('一條龍還沒跑（定時 04:30）');
    expect(todayTodos([game('ZZMI', daily({ result: { startedAt: now.getTime(), fail: 2 } }))], {}, now).todos[0].text).toBe('一條龍有沒完成的項目');
    expect(todayTodos([game('ZZMI', daily({ result: { startedAt: now.getTime(), ok: 5, fail: 0, notrun: 0 } }))], {}, now).todos).toEqual([]);
    expect(todayTodos([game('ZZMI', daily({ lastRunAt: now.getTime() - 3600000 }))], {}, now).todos).toEqual([]);
    // 定時到過、但排隊時被關掉而沒跑成：還是沒跑
    expect(todayTodos([game('ZZMI', daily({ lastKey: '2026-12-24 04:30', lastRunAt: now.getTime() - 86400000 }))], {}, now).todos[0].text).toBe('一條龍還沒跑（定時 04:30）');
    // 凌晨 1 點跑的算前一天（遊戲 4 點換日），早上還是沒跑；換日後跑的到隔天 4 點前都算今天
    const at = (d, h) => new Date(2026, 11, d, h).getTime();
    const ran = (t, when) => todayTodos([game('ZZMI', daily({ result: { startedAt: t, ok: 5, fail: 0, notrun: 0 }, lastRunAt: t }))], {}, new Date(when)).todos.length;
    expect([ran(at(24, 1), at(24, 10)), ran(at(24, 5), at(25, 2)), ran(at(24, 5), at(25, 5))]).toEqual([1, 0, 1]);
  });

  it('沒登入、讀取失敗、昨天的舊便籤都不猜', () => {
    const r = todayTodos([game('SRMI'), game('ZZMI'), game('GIMI')], {
      sign: { games: { SRMI: { loggedIn: false }, ZZMI: { loggedIn: true, error: '逾時' } } },
      notes: { SRMI: { loggedIn: false }, ZZMI: { loggedIn: true, error: '逾時' }, GIMI: note({ stale: { at: now.getTime() - 86400000 }, items: [{ label: '每日委託', value: '0/4', done: false }] }) },
    }, now);
    expect(r).toEqual({ todos: [], known: false });
  });
});
import { staleNotice } from '../lib/gachaStale.js';
import { staleNotice as fromGacha } from '../Gacha.jsx';

describe('抽卡紀錄保留期限提醒', () => {
  it('總覽和抽卡頁用同一份', () => {
    expect(fromGacha).toBe(staleNotice);
    expect(staleNotice(now.getTime() - 119 * 86400000, now.getTime())).toBe('');
    expect(staleNotice(now.getTime() - 130 * 86400000, now.getTime())).toContain('50 天內更新');
  });
});

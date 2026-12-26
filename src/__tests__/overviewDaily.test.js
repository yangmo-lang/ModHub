import { describe, it, expect } from 'vitest';
import { dailyResultText } from '../Overview.jsx';

describe('總覽的自動每日結果', () => {
  const now = Date.now();
  it('全部成功、有失敗、沒紀錄、執行中', () => {
    expect(dailyResultText({ startedAt: now, ok: 9, fail: 0, notrun: 0 })).toEqual({ text: '今天完成 9 項' });
    expect(dailyResultText({ startedAt: now, ok: 0, fail: 8, notrun: 1 })).toEqual({ text: '今天成功 0、沒執行 1、失敗 8', bad: true });
    expect(dailyResultText({ startedAt: now, none: true })).toMatchObject({ bad: true });
    expect(dailyResultText({ startedAt: now, running: true, fail: 1 })).toEqual({ text: '執行中' });
  });
  it('帶出原因或工具的提醒；只有提醒時不算有問題', () => {
    expect(dailyResultText({ startedAt: now, ok: 0, fail: 8, notrun: 0, note: '遊戲剛更新' })).toEqual({ text: '今天成功 0、失敗 8（遊戲剛更新）', bad: true });
    expect(dailyResultText({ startedAt: now, ok: 14, fail: 0, notrun: 0, hint: '活躍度不滿 100' })).toEqual({ text: '今天完成 14 項；活躍度不滿 100' });
  });
  it('說出是哪一項失敗；提醒不會寫成失敗的原因', () => {
    const r = { startedAt: now, ok: 14, fail: 1, notrun: 0, failed: ['基建任務'], hint: '活躍度不滿 100' };
    expect(dailyResultText(r).text).toBe('今天成功 14、失敗 1：基建任務；活躍度不滿 100');
    expect(dailyResultText({ ...r, fail: 3, failed: ['甲', '乙', '丙'], note: '遊戲剛更新', hint: '' }).text).toBe('今天成功 14、失敗 3：甲、乙…（遊戲剛更新）');
  });
  it('不是今天的結果不顯示', () => {
    expect(dailyResultText({ startedAt: now - 2 * 86400000, ok: 1 })).toBeNull();
    expect(dailyResultText(undefined)).toBeNull();
  });
});

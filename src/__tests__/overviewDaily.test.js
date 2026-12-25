import { describe, it, expect } from 'vitest';
import { dailyResultText } from '../Overview.jsx';

describe('總覽的自動每日結果', () => {
  const now = Date.now();
  it('全部成功、有失敗、沒紀錄、執行中', () => {
    expect(dailyResultText({ startedAt: now, ok: 9, fail: 0, notrun: 0 })).toEqual({ text: '今天完成 9 項' });
    expect(dailyResultText({ startedAt: now, ok: 0, fail: 8, notrun: 1 })).toEqual({ text: '今天成功 0、失敗 8、沒執行 1', bad: true });
    expect(dailyResultText({ startedAt: now, none: true })).toMatchObject({ bad: true });
    expect(dailyResultText({ startedAt: now, running: true, fail: 1 })).toEqual({ text: '執行中' });
  });
  it('帶出原因或工具的提醒；只有提醒時不算有問題', () => {
    expect(dailyResultText({ startedAt: now, ok: 0, fail: 8, notrun: 0, note: '遊戲剛更新' })).toEqual({ text: '今天成功 0、失敗 8（遊戲剛更新）', bad: true });
    expect(dailyResultText({ startedAt: now, ok: 14, fail: 0, notrun: 0, note: '活躍度不滿 100' })).toEqual({ text: '今天完成 14 項（活躍度不滿 100）' });
  });
  it('不是今天的結果不顯示', () => {
    expect(dailyResultText({ startedAt: now - 2 * 86400000, ok: 1 })).toBeNull();
    expect(dailyResultText(undefined)).toBeNull();
  });
});

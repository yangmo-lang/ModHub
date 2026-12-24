// 自動每日「上次結果」區塊
import React from 'react';
import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen, cleanup } from '@testing-library/react';

let notify;
window.modhub = { onDailyResult: (cb) => { notify = cb; return () => {}; } };
const { default: DailyResult } = await import('../DailyResult.jsx');

afterEach(() => cleanup());

const result = (tasks) => ({
  tool: 'od', startedAt: new Date(2026, 11, 24, 5, 0).getTime(), tasks,
  ok: tasks.filter((t) => t.status === 'ok').length, fail: tasks.filter((t) => t.status === 'fail').length,
  failed: tasks.filter((t) => t.status === 'fail').map((t) => t.name),
});

describe('DailyResult', () => {
  it('全部失敗：列出名稱並提示檢查遊戲畫面；只有同一工具的結果會重讀', () => {
    const onRefresh = vi.fn();
    render(<DailyResult tool="od" onRefresh={onRefresh} result={result([{ id: 'a', name: '郵件', status: 'fail' }, { id: 'b', name: '情報板', status: 'already' }])} />);
    expect(screen.getByText(/成功 0、失敗 1、沒執行 0、先前已完成 1/)).toBeTruthy();
    expect(screen.getByText('失敗：郵件')).toBeTruthy();
    expect(screen.getByText(/全部失敗通常是/)).toBeTruthy();
    notify({ tool: 'me' });
    notify({ tool: 'od' });
    expect(onRefresh).toHaveBeenCalledTimes(1);
  });

  it('沒有紀錄與沒有資料', () => {
    const { container, rerender } = render(<DailyResult tool="od" result={{ ...result([]), none: true }} />);
    expect(screen.getByText(/這次沒有留下執行紀錄/)).toBeTruthy();
    rerender(<DailyResult tool="od" result={null} />);
    expect(container.textContent).toBe('');
  });

  it('有沒完成的項目時可以直接重跑；執行中與全部成功不顯示；顯示失敗原因', () => {
    const onRerun = vi.fn();
    const bad = result([{ id: 'a', name: '郵件', status: 'fail' }]);
    const { rerender } = render(<DailyResult tool="od" onRerun={onRerun} result={{ ...bad, error: '啟動遊戲失敗' }} />);
    screen.getByText('▶ 重跑沒完成的項目').click();
    expect(onRerun).toHaveBeenCalledTimes(1);
    expect(screen.getByText('原因：啟動遊戲失敗')).toBeTruthy();
    rerender(<DailyResult tool="od" onRerun={onRerun} result={{ ...bad, watching: true }} />);
    expect(screen.queryByText('▶ 重跑沒完成的項目')).toBeNull();
    rerender(<DailyResult tool="od" onRerun={onRerun} result={result([{ id: 'a', name: '郵件', status: 'ok' }])} />);
    expect(screen.queryByText('▶ 重跑沒完成的項目')).toBeNull();
  });
});

describe('DailyResult：工具中途被關掉', () => {
  it('紀錄停在「執行中」但沒在監看：算沒執行、可以重跑，和總覽、通知說法一致', () => {
    const tasks = [{ id: 'a', name: '郵件', status: 'running' }];
    const { container } = render(<DailyResult tool="od" onRerun={() => {}} result={{ startedAt: Date.now(), tasks, ok: 0, fail: 0, failed: [], watching: false }} />);
    expect(container.textContent).toContain('沒執行 1');
    expect(container.textContent).toContain('郵件：中斷');
    expect(screen.getByText('▶ 重跑沒完成的項目')).toBeTruthy();
  });
});

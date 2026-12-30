import { describe, it, expect, vi } from 'vitest';
import { formatSize, ago } from '../hooks.js';

describe('顯示用的小工具', () => {
  it('formatSize', () => {
    expect(formatSize(0)).toBe('0 B');
    expect(formatSize(512)).toBe('512 B');
    expect(formatSize(1536)).toBe('1.5 KB');
    expect(formatSize(300 * 1024 * 1024)).toBe('300 MB');
  });
  it('ago', () => {
    const now = 1_000_000_000_000;
    expect(ago(0, now)).toBe('');
    expect(ago(now - 30_000, now)).toBe('剛剛');
    expect(ago(now - 5 * 60_000, now)).toBe('5 分鐘前');
    expect(ago(now - 3 * 3600_000, now)).toBe('3 小時前');
    expect(ago(now - 2 * 86400_000, now)).toBe('2 天前');
  });
});

import { renderHook, act } from '@testing-library/react';
import { useToast } from '../hooks.js';

describe('useToast', () => {
  it('attach 把按鈕加到最新的訊息上，沒有訊息時不動作', () => {
    const { result } = renderHook(() => useToast());
    const run = () => {};
    act(() => result.current[2]({ label: '復原', run }));
    expect(result.current[0]).toEqual([]);
    act(() => result.current[1]('已停用'));
    const { id } = result.current[0][0];
    act(() => result.current[2]({ label: '復原', run }));
    expect(result.current[0][0]).toMatchObject({ msg: '已停用', id, action: { label: '復原' } });
  });
});

describe('useToast 多則訊息', () => {
  it('後來的訊息不會蓋掉錯誤；錯誤停得比較久，可以手動關掉', () => {
    vi.useFakeTimers();
    const { result } = renderHook(() => useToast());
    act(() => result.current[1]('啟動失敗', 'error'));
    act(() => result.current[1]('已停用'));
    expect(result.current[0].map((t) => t.msg)).toEqual(['啟動失敗', '已停用']);
    act(() => { vi.advanceTimersByTime(4000); });
    expect(result.current[0].map((t) => t.msg)).toEqual(['啟動失敗']);
    act(() => result.current[3](result.current[0][0].id));
    expect(result.current[0]).toEqual([]);
    vi.useRealTimers();
  });

  it('超過三則先丟掉一般訊息；舊訊息的復原按鈕會拿掉', () => {
    const { result } = renderHook(() => useToast());
    act(() => result.current[1]('錯誤一', 'error'));
    act(() => result.current[1]('甲'));
    act(() => result.current[2]({ label: '復原', run: () => {} }));
    act(() => result.current[1]('乙'));
    expect(result.current[0][1].action).toBe(null);
    act(() => result.current[1]('丙'));
    expect(result.current[0].map((t) => t.msg)).toEqual(['錯誤一', '乙', '丙']);
  });

  it('補充同一次操作的訊息（keepUndo）：前一則的復原還留著', () => {
    const { result } = renderHook(() => useToast());
    act(() => result.current[1]('已停用'));
    act(() => result.current[2]({ label: '復原', run: () => {} }));
    act(() => result.current[1]('修正還在生效', 'info', { label: '移除', plain: true, keepUndo: true, run: () => {} }));
    expect(result.current[0].map((t) => t.action.label)).toEqual(['復原', '移除']);
  });
});

import { describe, it, expect } from 'vitest';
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
  it('attach 把按鈕加到目前的訊息上，沒有訊息時不動作', () => {
    const { result } = renderHook(() => useToast());
    const run = () => {};
    act(() => result.current[2]({ label: '復原', run }));
    expect(result.current[0]).toBe(null);
    act(() => result.current[1]('已停用'));
    const id = result.current[0].id;
    act(() => result.current[2]({ label: '復原', run }));
    expect(result.current[0]).toMatchObject({ msg: '已停用', id, action: { label: '復原' } });
  });
});

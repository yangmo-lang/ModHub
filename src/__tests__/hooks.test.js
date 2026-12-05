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

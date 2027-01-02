import React from 'react';
import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen, fireEvent, cleanup } from '@testing-library/react';
import PrelaunchDialog from '../PrelaunchDialog.jsx';

afterEach(cleanup);

describe('PrelaunchDialog', () => {
  it('列出三種問題，按鈕各自呼叫', () => {
    const fn = { onLaunch: vi.fn(), onFix: vi.fn(), onClose: vi.fn(), onDisableCheck: vi.fn() };
    render(<PrelaunchDialog gameName="星鐵" {...fn} result={{
      conflicts: [{ a: { path: 'a', name: 'A' }, b: { path: 'b', name: 'B' }, shared: 2 }],
      issues: [{ path: 'c', name: 'C', issues: [{ kind: 'missing', text: '缺少檔案：x.dds' }], more: 0 }],
      updates: [{ path: 'd', name: 'D', remoteVersion: '2.0' }],
    }} />);
    expect(screen.getByText('A ⇄ B')).toBeTruthy();
    expect(screen.getByText((_t, el) => el.tagName === 'LI' && el.textContent === 'C：缺少檔案：x.dds')).toBeTruthy();
    expect(screen.getByText('D → 2.0')).toBeTruthy();
    fireEvent.click(screen.getByText('仍然啟動'));
    fireEvent.click(screen.getByText('先處理'));
    fireEvent.click(screen.getByText('以後不要檢查'));
    expect(fn.onLaunch).toHaveBeenCalled();
    expect(fn.onFix).toHaveBeenCalled();
    expect(fn.onDisableCheck).toHaveBeenCalled();
  });
});

import React from 'react';
import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen, fireEvent, cleanup } from '@testing-library/react';
import { ImportView } from '../Presets.jsx';

afterEach(cleanup);

describe('匯入分享的組合', () => {
  it('列出狀態與數量，按鈕呼叫下載與建立', () => {
    const onDownload = vi.fn();
    const onCreate = vi.fn();
    const importing = { name: '日常', items: [
      { key: 'A/x', name: 'x', status: 'have', localName: 'x' },
      { key: 'B/y', name: 'y', status: 'download', origin: { source: 'gamebanana', modId: '1' } },
      { key: 'C/z', name: 'z', status: 'missing' },
    ] };
    render(<ImportView importing={importing} setImporting={() => {}} busy={false} err="" onCreate={onCreate} onDownload={onDownload} onCancel={() => {}} />);
    expect(screen.getByText(/本機已有 1 個、可以從線上下載 1 個、找不到 1 個/)).toBeTruthy();
    expect(screen.getAllByText(/^(已有|可下載|找不到)$/).map((e) => e.textContent)).toEqual(['可下載', '找不到', '已有']);
    fireEvent.click(screen.getByText('建立並下載缺少的 1 個'));
    fireEvent.click(screen.getByText('建立組合'));
    expect(onDownload).toHaveBeenCalled();
    expect(onCreate).toHaveBeenCalled();
  });
});

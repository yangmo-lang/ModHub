import React from 'react';
import { describe, it, expect, vi, beforeAll, afterEach } from 'vitest';
import { render, screen, fireEvent, cleanup } from '@testing-library/react';

const mod = (p, extra = {}) => ({ path: p, name: p, category: 'cat', categoryTw: '分類', enabled: true, size: 1024, files: 2, issues: [], ...extra });
const api = {
  onModHealthProgress: vi.fn(() => () => {}),
  modHealth: vi.fn(async () => ({
    mods: [
      mod('A', { issues: [{ kind: 'missing', text: '缺少檔案：Body.dds', file: 'mod.ini', line: 3 }], size: 5 * 1024 * 1024 }),
      mod('B'), mod('C', { enabled: false }),
    ],
    duplicates: [{ reason: 'ini 內容完全相同', paths: ['B', 'C'] }],
    totalSize: 5 * 1024 * 1024 + 2048,
    categories: [{ category: 'cat', categoryTw: '分類', size: 5 * 1024 * 1024 + 2048, count: 3 }],
  })),
};
let HealthDialog;
beforeAll(async () => {
  window.modhub = api;
  HealthDialog = (await import('../local/HealthDialog.jsx')).default;
});
afterEach(() => { cleanup(); vi.clearAllMocks(); });

const props = () => ({ scanId: 'SRMI', onClose: vi.fn(), onShow: vi.fn(), onOpen: vi.fn(), onDisable: vi.fn(), onTrash: vi.fn() });

describe('HealthDialog', () => {
  it('列出問題，按停用交給清單的動作', async () => {
    const p = props();
    render(<HealthDialog {...p} />);
    expect(await screen.findByText(/缺少檔案：Body\.dds/)).toBeTruthy();
    expect(screen.getByRole('tab', { name: '問題 1' })).toBeTruthy();
    fireEvent.click(screen.getByText('停用'));
    expect(p.onDisable).toHaveBeenCalledWith(expect.objectContaining({ path: 'A' }));
  });

  it('重複與空間分頁', async () => {
    render(<HealthDialog {...props()} />);
    fireEvent.click(await screen.findByRole('tab', { name: '重複 1' }));
    expect(screen.getByText('ini 內容完全相同')).toBeTruthy();
    expect(screen.getAllByText('停用')).toHaveLength(1); // C 已停用，不出現停用按鈕
    fireEvent.click(screen.getByRole('tab', { name: /^空間/ }));
    expect(screen.getByText(/共 3 個 MOD/)).toBeTruthy();
    expect(screen.getByText(/5\.0 MB · 2 個檔案/)).toBeTruthy();
  });
});

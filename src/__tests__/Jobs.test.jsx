import React from 'react';
import { describe, it, expect, vi, beforeAll, afterEach } from 'vitest';
import { render, screen, fireEvent, cleanup } from '@testing-library/react';

const api = { pauseJob: vi.fn(), resumeJob: vi.fn(), openPath: vi.fn() };
let JobsPanel;
beforeAll(async () => {
  window.modhub = api;
  ({ JobsPanel } = await import('../Jobs.jsx'));
});
afterEach(() => { cleanup(); vi.clearAllMocks(); });

const MB = 1024 * 1024;
const jobs = [
  { id: 'a', title: '下載中的 MOD', gameId: 'SRMI', source: 'gamebanana', status: 'downloading', received: 5 * MB, total: 10 * MB, retrying: 2 },
  { id: 'b', title: '暫停的 MOD', gameId: 'SRMI', source: 'nexus', status: 'paused', received: 1 * MB, total: 4 * MB },
  { id: 'c', title: '中斷的 MOD', gameId: 'ZZMI', source: 'gamebanana', status: 'error', resumable: true, received: 1, total: 2, error: '連線逾時' },
  { id: 'd', title: '裝好的 MOD', gameId: 'ZZMI', source: 'local', status: 'done', installedPath: 'C:\\Mods\\x' },
  { id: 'e', title: '待安裝的 MOD', gameId: 'GIMI', source: 'gamebanana', status: 'ready' },
];
const names = { SRMI: '星鐵', ZZMI: '絕區零', GIMI: '原神' };

describe('JobsPanel', () => {
  it('沒有工作時不顯示', () => {
    const { container } = render(<JobsPanel jobs={[]} onInstall={() => {}} onDismiss={() => {}} gameNames={names} />);
    expect(container.innerHTML).toBe('');
  });

  it('顯示進度、重新連線、錯誤；按鈕呼叫對應動作', () => {
    const onInstall = vi.fn();
    const onDismiss = vi.fn();
    render(<JobsPanel jobs={jobs} onInstall={onInstall} onDismiss={onDismiss} gameNames={names} />);
    expect(screen.getByText(/下載 \/ 安裝\s*（4）/)).toBeTruthy();
    expect(screen.getByText('下載中的 MOD').nextSibling.textContent).toMatch(/星鐵 · GameBanana · 下載中 50%/);
    expect(screen.getByText(/第 2 次重新連線/)).toBeTruthy();
    expect(screen.getByText('連線逾時')).toBeTruthy();
    fireEvent.click(screen.getByText('暫停'));
    expect(api.pauseJob).toHaveBeenCalledWith('a');
    fireEvent.click(screen.getByText('繼續'));
    expect(api.resumeJob).toHaveBeenCalledWith('b');
    fireEvent.click(screen.getByText('從中斷處繼續'));
    expect(api.resumeJob).toHaveBeenCalledWith('c');
    fireEvent.click(screen.getByText('開啟資料夾'));
    expect(api.openPath).toHaveBeenCalledWith('ZZMI', 'C:\\Mods\\x');
    fireEvent.click(screen.getByText('安裝…'));
    expect(onInstall).toHaveBeenCalledWith(jobs[4]);
    fireEvent.click(screen.getAllByText('取消')[0]);
    expect(onDismiss).toHaveBeenCalledWith(jobs[0]);
  });

  it('可以收合', () => {
    render(<JobsPanel jobs={jobs} onInstall={() => {}} onDismiss={() => {}} gameNames={names} />);
    fireEvent.click(screen.getByRole('button', { name: /下載 \/ 安裝/ }));
    expect(screen.queryByText('暫停')).toBeNull();
  });
});

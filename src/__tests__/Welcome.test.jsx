import React from 'react';
import { describe, it, expect, vi, beforeAll, afterEach } from 'vitest';
import { render, screen, fireEvent, cleanup } from '@testing-library/react';

const api = {
  onboardDetect: vi.fn(async () => ({
    current: 'C:\\Users\\u\\AppData\\Roaming\\XXMI Launcher',
    currentInfo: null,
    found: [{ root: 'D:\\Games\\XXMI Launcher', exe: true, games: ['SRMI', 'GIMI'] }],
  })),
  pickFolder: vi.fn(async () => 'E:\\XXMI'),
};
let Welcome;
beforeAll(async () => {
  window.modhub = api;
  Welcome = (await import('../Welcome.jsx')).default;
});
afterEach(() => { cleanup(); vi.clearAllMocks(); });

describe('Welcome', () => {
  it('自動選到找到的 XXMI，完成時存 xxmiRoot 與 onboarded', async () => {
    const onDone = vi.fn();
    render(<Welcome onDone={onDone} onClose={() => {}} />);
    expect(await screen.findByText('D:\\Games\\XXMI Launcher')).toBeTruthy();
    expect(screen.getByText(/有 MOD：星鐵、原神/)).toBeTruthy();
    fireEvent.click(screen.getByText('下一步'));
    expect(screen.getByText('Ctrl+K')).toBeTruthy();
    fireEvent.click(screen.getByText('開始使用'));
    expect(onDone).toHaveBeenCalledWith({ onboarded: true, xxmiRoot: 'D:\\Games\\XXMI Launcher' });
  });
  it('找不到時提示；可以自己選資料夾', async () => {
    api.onboardDetect.mockResolvedValueOnce({ current: 'C:\\X', currentInfo: null, found: [] });
    const onDone = vi.fn();
    render(<Welcome onDone={onDone} onClose={() => {}} />);
    expect(await screen.findByText(/在常見位置找不到 XXMI Launcher/)).toBeTruthy();
    fireEvent.click(screen.getByText('選擇資料夾…'));
    expect(await screen.findByText('E:\\XXMI')).toBeTruthy();
    fireEvent.click(screen.getByText('下一步'));
    fireEvent.click(screen.getByText('開始使用'));
    expect(onDone).toHaveBeenCalledWith({ onboarded: true, xxmiRoot: 'E:\\XXMI' });
  });
  it('目前的設定就對時不改 xxmiRoot', async () => {
    api.onboardDetect.mockResolvedValueOnce({ current: 'C:\\X', currentInfo: { root: 'C:\\X', exe: true, games: ['ZZMI'] }, found: [] });
    const onDone = vi.fn();
    render(<Welcome onDone={onDone} onClose={() => {}} />);
    await screen.findByText(/有 MOD：絕區零/);
    fireEvent.click(screen.getByText('下一步'));
    fireEvent.click(screen.getByText('開始使用'));
    expect(onDone).toHaveBeenCalledWith({ onboarded: true });
  });
});

import React from 'react';
import { describe, it, expect, vi, beforeAll, afterEach } from 'vitest';
import { render, screen, fireEvent, cleanup } from '@testing-library/react';

const api = {
  xxmiDetect: vi.fn(async () => ({
    current: 'C:\\Users\\u\\AppData\\Roaming\\XXMI Launcher',
    currentInfo: null,
    found: [{ root: 'D:\\Games\\XXMI Launcher', exe: true, games: ['SRMI', 'GIMI'] }],
  })),
  pickFolder: vi.fn(async () => 'E:\\XXMI'),
  overlayGetHotkey: vi.fn(async () => ({ hotkey: 'Ctrl+M' })),
  openExternal: vi.fn(),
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
    expect(screen.getByText(/遊戲中按 Ctrl\+M 叫出/)).toBeTruthy();
    fireEvent.click(screen.getByText('開始使用'));
    expect(onDone).toHaveBeenCalledWith({ onboarded: true, xxmiRoot: 'D:\\Games\\XXMI Launcher' });
  });
  it('找不到時提示；可以自己選資料夾', async () => {
    api.xxmiDetect.mockResolvedValueOnce({ current: 'C:\\X', currentInfo: null, found: [] });
    const onDone = vi.fn();
    render(<Welcome onDone={onDone} onClose={() => {}} />);
    expect(await screen.findByText(/在常見位置找不到 XXMI Launcher/)).toBeTruthy();
    fireEvent.click(screen.getByText('選擇資料夾…'));
    expect(await screen.findByText('E:\\XXMI')).toBeTruthy();
    // 裡面沒有 XXMI：要再確認一次才放行
    const ask = vi.spyOn(window, 'confirm').mockReturnValueOnce(false).mockReturnValueOnce(true);
    fireEvent.click(screen.getByText('下一步'));
    expect(screen.queryByText('開始使用')).toBeNull();
    fireEvent.click(screen.getByText('下一步'));
    fireEvent.click(screen.getByText('開始使用'));
    expect(ask).toHaveBeenCalledTimes(2);
    ask.mockRestore();
    expect(onDone).toHaveBeenCalledWith({ onboarded: true, xxmiRoot: 'E:\\XXMI' });
  });
  it('目前的設定就對時不改 xxmiRoot', async () => {
    api.xxmiDetect.mockResolvedValueOnce({ current: 'C:\\X', currentInfo: { root: 'C:\\X', exe: true, games: ['ZZMI'] }, found: [] });
    const onDone = vi.fn();
    render(<Welcome onDone={onDone} onClose={() => {}} />);
    await screen.findByText(/有 MOD：絕區零/);
    fireEvent.click(screen.getByText('下一步'));
    fireEvent.click(screen.getByText('開始使用'));
    expect(onDone).toHaveBeenCalledWith({ onboarded: true });
  });
  it('沒裝 XXMI：不假裝選好了，給下載步驟，裝完可重新尋找', async () => {
    api.xxmiDetect.mockResolvedValueOnce({ current: 'C:\\X', currentInfo: null, found: [] });
    render(<Welcome onDone={() => {}} onClose={() => {}} />);
    fireEvent.click(await screen.findByText('到官方 GitHub 下載'));
    expect(api.openExternal).toHaveBeenCalledWith('https://github.com/SpectrumQT/XXMI-Launcher/releases');
    expect(screen.queryByText('自己選的資料夾', { exact: false })).toBeNull();
    expect(screen.getByText('先跳過')).toBeTruthy();
    fireEvent.click(screen.getByText('重新尋找'));
    expect(await screen.findByText('D:\\Games\\XXMI Launcher')).toBeTruthy();
    expect(screen.getByText('下一步')).toBeTruthy();
  });
});

import React from 'react';
import { describe, it, expect, vi, beforeAll, afterEach } from 'vitest';
import { render, screen, fireEvent, cleanup, act } from '@testing-library/react';

const api = {
  xxmiDetect: vi.fn(async () => ({
    current: 'C:\\Users\\u\\AppData\\Roaming\\XXMI Launcher',
    currentInfo: null,
    found: [{ root: 'D:\\Games\\XXMI Launcher', exe: true, games: ['SRMI', 'GIMI'] }],
  })),
  pickFolder: vi.fn(async () => 'E:\\XXMI'),
  overlayGetHotkey: vi.fn(async () => ({ hotkey: 'Ctrl+M' })),
  openExternal: vi.fn(),
  dataImportPick: vi.fn(async () => ({ file: 'D:\\modhub.json', summary: { settings: { count: 2, text: '2 項' } } })),
  dataImportApply: vi.fn(async () => ({ done: ['settings'], skipped: ['xxmiRoot'], backupDir: 'C:\\b' })),
  saveSettings: vi.fn(async () => {}),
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
    expect(screen.getByText(/已有 MOD：星鐵、原神/)).toBeTruthy();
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
    await screen.findByText(/已有 MOD：絕區零/);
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
    expect(screen.getByText('先跳過').className).not.toContain('primary');
    expect(screen.queryByText('之後再說')).toBeNull();
    expect(screen.getByText('選擇資料夾…').className).toContain('primary');
    fireEvent.click(screen.getByText('重新尋找'));
    expect(await screen.findByText('D:\\Games\\XXMI Launcher')).toBeTruthy();
    expect(screen.getByText('下一步')).toBeTruthy();
  });
  it('換電腦：匯入取消或失敗都留在導引，可以照原步驟繼續', async () => {
    const onDone = vi.fn();
    render(<Welcome onDone={onDone} onClose={() => {}} />);
    await screen.findByText('D:\\Games\\XXMI Launcher');
    fireEvent.click(screen.getByText(/從舊電腦匯入/));
    expect(screen.getByText(/不含 MOD 本身/)).toBeTruthy();
    api.dataImportPick.mockResolvedValueOnce(null);
    fireEvent.click(screen.getByText('匯入…'));
    await vi.waitFor(() => expect(screen.getByText('匯入…').disabled).toBe(false));
    api.dataImportPick.mockRejectedValueOnce(new Error('這不是 ModHub 匯出的檔案'));
    fireEvent.click(screen.getByText('匯入…'));
    expect(await screen.findByText('這不是 ModHub 匯出的檔案')).toBeTruthy();
    fireEvent.click(screen.getByText('下一步'));
    expect(screen.getByText('開始使用')).toBeTruthy();
  });

  it.each([
    ['匯入後找不到 MOD：取消「看過導引」，重新載入後再讓使用者選', null, 1],
    ['匯入後找得到 MOD：照匯入的設定', { root: 'C:\\X', exe: true, games: ['SRMI'] }, 0],
  ])('%s', async (_name, currentInfo, saves) => {
    const reload = vi.fn();
    render(<Welcome onDone={() => {}} onClose={() => {}} reload={reload} />);
    await screen.findByText('D:\\Games\\XXMI Launcher');
    fireEvent.click(screen.getByText(/從舊電腦匯入/));
    fireEvent.click(screen.getByText('匯入…'));
    const apply = await screen.findByText('匯入選取的項目');
    api.xxmiDetect.mockResolvedValueOnce({ current: 'C:\\X', currentInfo, found: [] });
    vi.useFakeTimers();
    try {
      await act(async () => { fireEvent.click(apply); });
      expect(screen.getByText(/即將重新載入介面/)).toBeTruthy();
      // 和設定裡一樣：先顯示結果，過幾秒才重新載入
      expect(reload).not.toHaveBeenCalled();
      await act(async () => { await vi.advanceTimersByTimeAsync(3500); });
    } finally { vi.useRealTimers(); }
    expect(reload).toHaveBeenCalledTimes(1);
    expect(api.saveSettings).toHaveBeenCalledTimes(saves);
    if (saves) expect(api.saveSettings).toHaveBeenCalledWith({ onboarded: false });
  });
});


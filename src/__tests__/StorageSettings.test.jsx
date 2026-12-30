import React from 'react';
import { describe, it, expect, vi, beforeAll, afterEach } from 'vitest';
import { render, screen, fireEvent, cleanup, waitFor } from '@testing-library/react';

let StorageSettings;
const api = {};
beforeAll(async () => {
  window.modhub = api; // common.jsx 在載入時就抓住 window.modhub
  StorageSettings = (await import('../StorageSettings.jsx')).default;
});
afterEach(cleanup);
const usage = { backups: 577 * 1048576, cache: 88 * 1048576, other: 1048576, online: true };

describe('儲存空間', () => {
  it('顯示大小；清除後說清出多少；管理備份', async () => {
    Object.assign(api, { storageUsage: vi.fn(async () => usage), storageClearCache: vi.fn(async () => ({ freed: 80 * 1048576, skipped: 0 })) });
    const manage = vi.fn();
    render(<StorageSettings onManageBackups={manage} />);
    await waitFor(() => expect(screen.getByText(/577/)).toBeTruthy());
    fireEvent.click(screen.getByText('管理備份'));
    expect(manage).toHaveBeenCalled();
    fireEvent.click(screen.getByText('清除快取'));
    await waitFor(() => expect(screen.getByText(/已清出 80/)).toBeTruthy());
    expect(api.storageUsage).toHaveBeenCalledTimes(2);
  });

  it('沒有網路時不能清', async () => {
    api.storageUsage = async () => ({ ...usage, online: false });
    render(<StorageSettings />);
    await waitFor(() => expect(screen.getByText(/連上網路後才能清/)).toBeTruthy());
    expect(screen.getByText('清除快取').disabled).toBe(true);
  });

  it('有圖鑑與養成快取時可分開清除，並可開啟資料夾', async () => {
    Object.assign(api, {
      storageUsage: vi.fn(async () => ({ ...usage, dataCache: 12 * 1048576, archives: 5 * 1048576, temp: 2 * 1048576 })),
      storageClearDataCache: vi.fn(async () => ({ freed: 12 * 1048576 })),
      storageOpenDir: vi.fn(),
    });
    render(<StorageSettings />);
    await screen.findByText('圖鑑與養成資料快取');
    expect(screen.getByText('MOD 封存')).toBeTruthy();
    expect(screen.getByText('下載暫存')).toBeTruthy();
    fireEvent.click(screen.getByText('清除資料快取'));
    await waitFor(() => expect(screen.getByText(/已清出 12/)).toBeTruthy());
    fireEvent.click(screen.getByText('開啟資料夾'));
    expect(api.storageOpenDir).toHaveBeenCalled();
  });
});

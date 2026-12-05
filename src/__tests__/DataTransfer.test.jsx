import React from 'react';
import { describe, it, expect, vi, beforeAll, afterEach } from 'vitest';
import { render, screen, fireEvent, cleanup, waitFor } from '@testing-library/react';

const summary = {
  settings: { count: 5, text: '5 項' },
  presets: { count: 2, text: '2 個組合' },
  manualMap: { count: 0, text: '0 筆' },
  tags: { count: 0, text: '0 個 MOD' },
  gacha: { count: 1, text: '1 個帳號、300 筆紀錄' },
  planner: { count: 3, text: '3 個養成目標' },
};
const api = {
  dataExport: vi.fn(async () => ({ file: 'C:\\ModHub.json', summary })),
  dataImportPick: vi.fn(async () => ({ file: 'C:\\ModHub.json', version: '0.3.1', exportedAt: '2026-12-01T00:00:00Z', summary })),
  dataImportApply: vi.fn(async (sections) => ({ done: sections, backupDir: 'C:\\bk' })),
};
let DataTransfer;
beforeAll(async () => {
  window.modhub = api;
  DataTransfer = (await import('../DataTransfer.jsx')).default;
});
afterEach(() => { cleanup(); vi.clearAllMocks(); });

describe('DataTransfer', () => {
  it('匯出後顯示檔案與內容摘要', async () => {
    render(<DataTransfer />);
    fireEvent.click(screen.getByText('匯出…'));
    expect(await screen.findByText(/已匯出到 C:\\ModHub\.json/)).toBeTruthy();
    expect(screen.getByText(/抽卡紀錄 1 個帳號、300 筆紀錄/)).toBeTruthy();
  });

  it('匯入：空的區塊不能勾，只送出勾選的項目', async () => {
    const onImported = vi.fn();
    render(<DataTransfer onImported={onImported} />);
    fireEvent.click(screen.getByText('匯入…'));
    const manual = await screen.findByLabelText(/角色手動對應/);
    expect(manual.disabled).toBe(true);
    expect(manual.checked).toBe(false);
    fireEvent.click(screen.getByLabelText(/^設定/));
    fireEvent.click(screen.getByText('匯入選取的項目'));
    await waitFor(() => expect(api.dataImportApply).toHaveBeenCalledWith(['presets', 'gacha', 'planner']));
    expect(await screen.findByText(/匯入完成（預設組合、抽卡紀錄、養成計畫）/)).toBeTruthy();
  });
});

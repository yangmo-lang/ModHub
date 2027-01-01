// 線上下載：載入更多失敗、換來源、安裝完成、詳細資料重試
import React from 'react';
import { describe, it, expect, vi, beforeAll, afterEach } from 'vitest';
import { render, screen, fireEvent, cleanup, waitFor, act } from '@testing-library/react';

const item = { source: 'gamebanana', id: '1', name: 'Swimsuit', author: 'Karma', updatedAt: 1000, likes: 3 };
let jobListener;
const api = {
  onlineList: vi.fn(),
  favKeys: vi.fn(async () => ({ mods: [], authors: [] })),
  onlineDetails: vi.fn(),
  onlineTranslate: vi.fn(async (_g, t) => t),
  onJobUpdate: vi.fn((cb) => { jobListener = cb; return () => {}; }),
};
let Online;
beforeAll(async () => {
  window.modhub = api;
  Online = (await import('../Online.jsx')).default;
});
afterEach(() => { cleanup(); vi.clearAllMocks(); });

const renderIt = () => render(<Online gameId="SRMI" characters={[]} showAdult setShowAdult={() => {}} showToast={() => {}} seed={null} />);
const one = async () => ({ items: [item], hasMore: true, total: 30 });

describe('線上下載的實際狀況', () => {
  it('「載入更多」失敗時，已經看到的列表還在，可以再按', async () => {
    api.onlineList.mockImplementation(async (_g, _s, o) => { if (o.page > 1) throw new Error('伺服器忙'); return one(); });
    renderIt();
    fireEvent.click(await screen.findByRole('button', { name: '載入更多' }));
    expect(await screen.findByText('載入更多失敗：伺服器忙')).toBeTruthy();
    expect(screen.getByText('Swimsuit')).toBeTruthy();
    expect(screen.getByRole('button', { name: '載入更多' })).toBeTruthy();
  });

  it('換來源時，上一個來源的結果不會留在新分頁下', async () => {
    api.onlineList.mockImplementation((_g, source) => (source === 'nexus' ? new Promise(() => {}) : one()));
    renderIt();
    await screen.findByText('Swimsuit');
    fireEvent.click(screen.getByRole('button', { name: 'Nexus Mods' }));
    await waitFor(() => expect(screen.queryByText('Swimsuit')).toBeNull());
    expect(screen.getByText('載入中…')).toBeTruthy();
  });

  it('下載清單裝好後，卡片直接標「已安裝」', async () => {
    api.onlineList.mockImplementation(one);
    renderIt();
    await screen.findByText('Swimsuit');
    act(() => jobListener({ status: 'done', gameId: 'SRMI', source: 'gamebanana', modId: '1', installedPath: 'C:\\Mods\\流螢\\Swimsuit', meta: { updatedAt: 1000 } }));
    expect(screen.getByText('已安裝')).toBeTruthy();
  });

  it('顯示掃毒結果；被隔離或還在掃的不能按下載', async () => {
    api.onlineList.mockImplementation(one);
    api.openExternal = vi.fn();
    const f = (id, scan, scanUrl = '') => ({ id, name: `檔${id}`, size: 1, date: 1, scan, scanUrl });
    api.onlineDetails.mockResolvedValue({ ...item, images: [], files: [f('1', 'clean', 'https://www.virustotal.com/gui/file/a'), f('2', 'quarantined'), f('3', 'pending'), f('4', 'unscanned'), f('5', ''), f('6', 'infected')] });
    renderIt();
    fireEvent.click(await screen.findByText('Swimsuit'));
    expect(await screen.findByText(/掃毒安全/)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: '看報告' })); // 沒有報告連結的不給按鈕
    expect(api.openExternal).toHaveBeenCalledWith('https://www.virustotal.com/gui/file/a');
    expect(screen.getByRole('button', { name: '已隔離' }).disabled).toBe(true);
    expect(screen.getByRole('button', { name: '掃毒中' }).disabled).toBe(true);
    expect(screen.getAllByRole('button', { name: '下載安裝' })).toHaveLength(4);
    expect(screen.getByText(/沒有掃過毒/)).toBeTruthy();
    expect(screen.getByText(/掃毒 infected/)).toBeTruthy();
  });

  it('詳細資料讀取失敗可以重試', async () => {
    api.onlineList.mockImplementation(one);
    api.onlineDetails.mockRejectedValueOnce(new Error('HTTP 500')).mockResolvedValue({ ...item, files: [], images: [] });
    renderIt();
    fireEvent.click(await screen.findByText('Swimsuit'));
    fireEvent.click(await screen.findByRole('button', { name: '重試' }));
    expect(await screen.findByText('沒有可下載的檔案')).toBeTruthy();
  });

  it('勾「隱藏已安裝」時自動補抓失敗就停，不會一直重抓；按「載入更多」可以再試', async () => {
    localStorage.setItem('modhub.hideInstalled', '1');
    globalThis.IS_REACT_ACT_ENVIRONMENT = false; // 包在 act 裡 effect 會等到最後才跑，看不出一直重抓
    try {
      api.onlineList.mockImplementation(async (_g, _s, o) => { if (o.page > 1) throw new Error('伺服器忙'); return one(); });
      renderIt();
      await screen.findByText('載入更多失敗：伺服器忙');
      await new Promise((r) => setTimeout(r, 200));
      expect(api.onlineList).toHaveBeenCalledTimes(2);
      fireEvent.click(screen.getByRole('button', { name: '載入更多' }));
      await new Promise((r) => setTimeout(r, 200));
      expect(api.onlineList).toHaveBeenCalledTimes(3);
    } finally {
      globalThis.IS_REACT_ACT_ENVIRONMENT = true;
      localStorage.removeItem('modhub.hideInstalled');
    }
  });
});

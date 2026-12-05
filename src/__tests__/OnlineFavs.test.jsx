import React from 'react';
import { describe, it, expect, vi, beforeAll, afterEach } from 'vitest';
import { render, screen, fireEvent, cleanup, waitFor, within } from '@testing-library/react';

const item = { source: 'gamebanana', id: '1', name: 'Swimsuit', author: 'Karma', authorId: '55', updatedAt: Date.now(), likes: 3 };
const api = {
  onlineList: vi.fn(async () => ({ items: [item], hasMore: false, total: 1 })),
  favKeys: vi.fn(async () => ({ mods: [], authors: [] })),
  favToggleMod: vi.fn(async () => true),
  favToggleAuthor: vi.fn(async () => true),
  favMods: vi.fn(async () => [{ ...item, gameId: 'SRMI', hasNew: true }]),
  favFeed: vi.fn(async () => ({ items: [{ ...item, id: '2', name: 'New One', isNew: true }], authors: [{ id: '55', name: 'Karma' }], errors: [] })),
  favMarkSeen: vi.fn(async () => {}),
  onlineDetails: vi.fn(async () => ({ ...item, files: [], images: [] })),
  onlineTranslate: vi.fn(async (_g, t) => t),
  authorPage: vi.fn(async (_g, _id, page) => (page === 1
    ? { items: [{ ...item, id: '7', name: 'Author Mod A' }], hasMore: true, total: 2, profile: { id: '55', name: 'Karma', avatar: '', roles: ['Modder', 'Super Moderator'], joinedAt: 0, url: 'https://gamebanana.com/members/55' } }
    : { items: [{ ...item, id: '8', name: 'Author Mod B' }], hasMore: false, total: 2, profile: null })),
  openExternal: vi.fn(async () => {}),
};
let Online;
beforeAll(async () => {
  window.modhub = api;
  Online = (await import('../Online.jsx')).default;
});
afterEach(() => { cleanup(); vi.clearAllMocks(); });

const renderIt = (showToast = vi.fn()) => render(<Online gameId="SRMI" characters={[]} showAdult setShowAdult={() => {}} showToast={showToast} seed={null} />);

describe('線上下載：收藏與追蹤作者', () => {
  it('卡片上的 ☆ 收藏', async () => {
    const toast = vi.fn();
    renderIt(toast);
    fireEvent.click(await screen.findByRole('button', { name: '收藏' }));
    await waitFor(() => expect(api.favToggleMod).toHaveBeenCalledWith('SRMI', expect.objectContaining({ id: '1' })));
    expect(toast).toHaveBeenCalledWith('已收藏「Swimsuit」');
  });

  it('收藏分頁標出有更新，看過後標為已看', async () => {
    renderIt();
    fireEvent.click(screen.getByRole('tab', { name: /收藏/ }));
    const card = (await screen.findByText('Swimsuit')).closest('article');
    expect(within(card).getByText('有更新')).toBeTruthy();
    await waitFor(() => expect(api.favMarkSeen).toHaveBeenCalledWith('SRMI', 'mods'));
  });

  it('追蹤作者分頁列出新作，可以取消追蹤', async () => {
    renderIt();
    fireEvent.click(screen.getByRole('tab', { name: '追蹤作者' }));
    expect(await screen.findByText('New One')).toBeTruthy();
    fireEvent.click(screen.getByLabelText('取消追蹤 Karma'));
    await waitFor(() => expect(api.favToggleAuthor).toHaveBeenCalledWith(expect.objectContaining({ id: '55' })));
  });

  it('詳細資料可以追蹤作者', async () => {
    renderIt();
    fireEvent.click(await screen.findByText('Swimsuit'));
    fireEvent.click(await screen.findByText('＋追蹤'));
    await waitFor(() => expect(api.favToggleAuthor).toHaveBeenCalledWith({ id: '55', name: 'Karma', avatar: undefined }));
  });

  it('點卡片上的作者打開作者頁：顯示身分與他發布的 MOD，可載入更多', async () => {
    renderIt();
    fireEvent.click(await screen.findByRole('button', { name: 'Karma' }));
    expect(api.onlineDetails).not.toHaveBeenCalled();
    expect(await screen.findByText('Author Mod A')).toBeTruthy();
    expect(api.authorPage).toHaveBeenCalledWith('SRMI', '55', 1);
    expect(screen.getByText('Super Moderator')).toBeTruthy();
    expect(screen.getByText(/共 2 個 MOD/)).toBeTruthy();
    fireEvent.click(screen.getByText('載入更多'));
    expect(await screen.findByText('Author Mod B')).toBeTruthy();
    expect(screen.getByText('Author Mod A')).toBeTruthy();
    fireEvent.click(screen.getByText('＋追蹤'));
    await waitFor(() => expect(api.favToggleAuthor).toHaveBeenCalledWith(expect.objectContaining({ id: '55', name: 'Karma' })));
    fireEvent.click(screen.getByText('在 GameBanana 開啟'));
    expect(api.openExternal).toHaveBeenCalledWith('https://gamebanana.com/members/55');
    fireEvent.click(screen.getByLabelText('返回'));
    expect(await screen.findByText('Swimsuit')).toBeTruthy();
  });

  it('詳細資料裡點作者也能打開作者頁', async () => {
    renderIt();
    fireEvent.click(await screen.findByText('Swimsuit'));
    const dlg = (await screen.findByText('＋追蹤')).closest('.modal');
    fireEvent.click(within(dlg).getByRole('button', { name: 'Karma' }));
    expect(await screen.findByText('Author Mod A')).toBeTruthy();
    expect(document.querySelector('.modal')).toBeNull();
  });

  it('作者資料抓不到時仍顯示名字和 MOD', async () => {
    api.authorPage.mockResolvedValueOnce({ items: [], hasMore: false, total: 0, profile: null });
    renderIt();
    fireEvent.click(await screen.findByRole('button', { name: 'Karma' }));
    expect(await screen.findByText('這位作者在這個遊戲還沒有發布 MOD')).toBeTruthy();
    expect(screen.getByRole('heading', { name: 'Karma' })).toBeTruthy();
  });

  it('Nexus 作者沒有 id，名字不能點', async () => {
    api.onlineList.mockResolvedValueOnce({ items: [{ ...item, source: 'nexus', authorId: '' }], hasMore: false, total: 1 });
    renderIt();
    await screen.findByText('Swimsuit');
    expect(screen.queryByRole('button', { name: 'Karma' })).toBeNull();
  });
});

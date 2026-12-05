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
});

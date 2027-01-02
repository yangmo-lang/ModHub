import React from 'react';
import { describe, it, expect, vi, beforeAll, afterEach } from 'vitest';
import { render, screen, fireEvent, cleanup, waitFor, within, act } from '@testing-library/react';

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
let resetFavCache;
beforeAll(async () => {
  window.modhub = api;
  ({ default: Online, resetFavCache } = await import('../Online.jsx'));
});
afterEach(() => { cleanup(); vi.clearAllMocks(); vi.restoreAllMocks(); resetFavCache(); });

const renderIt = (showToast = vi.fn()) => render(<Online gameId="SRMI" characters={[]} showAdult setShowAdult={() => {}} showToast={showToast} seed={null} />);

describe('線上下載：收藏與追蹤作者', () => {
  it('卡片上的 ☆ 收藏', async () => {
    const toast = vi.fn();
    renderIt(toast);
    fireEvent.click(await screen.findByRole('button', { name: '收藏' }));
    await waitFor(() => expect(api.favToggleMod).toHaveBeenCalledWith('SRMI', expect.objectContaining({ id: '1' })));
    expect(toast).toHaveBeenCalledWith('已收藏「Swimsuit」', 'info', null);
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

const fav = (id, extra = {}) => ({ ...item, id, name: `M${id}`, gameId: 'SRMI', hasNew: false, ...extra });
const names = () => [...document.querySelectorAll('.card-title')].map((e) => e.textContent);
const openFavs = () => fireEvent.click(screen.getByRole('tab', { name: /收藏/ }));
const checks = () => api.favMods.mock.calls.filter((c) => !c[1]).length;
/** 假後端：saved 是存檔內容；查更新要等 finish() 才回來 */
function backend(saved) {
  const b = { saved, finish: null };
  api.favMods.mockImplementation((_g, cachedOnly) => (cachedOnly ? Promise.resolve(b.saved) : new Promise((res) => {
    b.finish = (next) => act(async () => { b.saved = next; res(next); });
  })));
  return b;
}
const useDefault = () => api.favMods.mockImplementation(async () => [{ ...item, gameId: 'SRMI', hasNew: true }]);

describe('收藏頁：先顯示存檔、背景更新', () => {
  afterEach(useDefault);

  it('先畫出存好的清單，查完才把有更新的排到前面', async () => {
    const b = backend([fav('1'), fav('2'), fav('3', { installed: { updatedAt: 1 }, hasUpdate: false })]);
    renderIt();
    openFavs();
    expect(await screen.findByText('檢查更新中…')).toBeTruthy();
    expect(names()).toEqual(['M1', 'M2', 'M3']);
    expect(api.favMarkSeen).not.toHaveBeenCalled();
    await b.finish([fav('1'), fav('2', { hasNew: true }), fav('3', { installed: { updatedAt: 1 }, hasUpdate: true })]);
    expect(names()).toEqual(['M2', 'M3', 'M1']);
    expect(screen.getByRole('button', { name: '重新整理' })).toBeTruthy();
    expect(api.favMarkSeen).toHaveBeenCalledWith('SRMI', 'mods');
  });

  it('10 分鐘內切走再回來不重查、標記還在；超過就重查', async () => {
    let now = 1000000;
    vi.spyOn(Date, 'now').mockImplementation(() => now);
    const b = backend([fav('1')]);
    renderIt();
    openFavs();
    await screen.findByText('檢查更新中…');
    await b.finish([fav('1', { hasNew: true })]);
    b.saved = [fav('1')]; // 已記為看過，後端不再說它是新的
    now += 9 * 60000;
    fireEvent.click(screen.getByRole('tab', { name: '瀏覽' }));
    openFavs();
    expect(await screen.findByText('有更新')).toBeTruthy();
    expect(checks()).toBe(1);
    fireEvent.click(screen.getByRole('button', { name: '重新整理' }));
    await screen.findByText('檢查更新中…');
    await b.finish([fav('1')]);
    expect(screen.getByText('有更新')).toBeTruthy();
    expect(checks()).toBe(2);
    now += 11 * 60000;
    fireEvent.click(screen.getByRole('tab', { name: '瀏覽' }));
    openFavs();
    expect(await screen.findByText('檢查更新中…')).toBeTruthy();
    expect(screen.queryByText('有更新')).toBeNull();
    expect(checks()).toBe(3);
  });

  it('換遊戲後，上一款較慢回來的結果不會蓋進來', async () => {
    const finish = {};
    api.favMods.mockImplementation((g, cachedOnly) => (cachedOnly ? Promise.resolve([fav(g === 'SRMI' ? '1' : '2')]) : new Promise((res) => { finish[g] = res; })));
    const props = { characters: [], showAdult: true, setShowAdult: () => {}, showToast: () => {}, seed: null };
    const view = render(<Online gameId="SRMI" {...props} />);
    openFavs();
    await screen.findByText('M1');
    view.rerender(<Online gameId="ZZMI" {...props} />);
    await screen.findByText('M2');
    await act(async () => { finish.SRMI([fav('1', { hasNew: true })]); });
    expect(names()).toEqual(['M2']);
    expect(api.favMarkSeen).not.toHaveBeenCalled();
  });

  it('10 分鐘內取消收藏立即消失；關掉成人內容就藏起成人 MOD', async () => {
    api.favMods.mockImplementation(async () => [fav('1'), fav('2', { adult: true })]);
    api.favToggleMod.mockResolvedValueOnce(false);
    render(<Online gameId="SRMI" characters={[]} showAdult={false} setShowAdult={() => {}} showToast={() => {}} seed={null} />);
    openFavs();
    expect(await screen.findByText('（已隱藏 1 個成人內容）')).toBeTruthy();
    expect(names()).toEqual(['M1']);
    fireEvent.click(screen.getByRole('button', { name: '取消收藏' }));
    await waitFor(() => expect(names()).toEqual([]));
  });
});

describe('Nexus 免費會員按下載安裝', () => {
  const file = (id) => ({ id, name: `檔案${id}`, size: 1, date: 0 });
  const open = async (result, extra = {}) => {
    api.onlineDetails.mockResolvedValueOnce({ ...item, source: 'nexus', files: [file('a'), file('b')], images: [] });
    api.onlineDownload = vi.fn(async () => ({ needsBrowser: true, pageUrl: 'https://www.nexusmods.com/x', ...result }));
    render(<Online gameId="SRMI" characters={[]} showAdult setShowAdult={() => {}} showToast={extra.toast || (() => {})} seed={null} onOpenSettings={extra.settings} />);
    fireEvent.click(await screen.findByText('Swimsuit'));
    fireEvent.click((await screen.findAllByRole('button', { name: '下載安裝' }))[0]);
    await waitFor(() => expect(document.querySelector('.nexus-hint')).toBeTruthy());
    return document.querySelector('.nexus-hint');
  };

  it('金鑰與 nxm 都好了：直接開下載頁並提示', async () => {
    const toast = vi.fn();
    const hint = await open({ hasKey: true, nxmRegistered: true }, { toast, settings: vi.fn() });
    expect(api.openExternal).toHaveBeenCalledWith('https://www.nexusmods.com/x');
    expect(toast).toHaveBeenCalledWith('已開啟 Nexus 下載頁，請按「Mod Manager Download」');
    expect(within(hint).queryByRole('button', { name: '開啟設定' })).toBeNull();
    expect(hint.previousElementSibling.textContent).toContain('檔案a');
  });

  it('缺金鑰：說明在該列下面，可以直接開設定', async () => {
    const settings = vi.fn();
    const hint = await open({ hasKey: false, nxmRegistered: false }, { settings });
    expect(api.openExternal).not.toHaveBeenCalled();
    fireEvent.click(within(hint).getByRole('button', { name: '開啟設定' }));
    expect(settings).toHaveBeenCalledWith('Nexus Mods');
  });
});

describe('詳細資料看圖', () => {
  const images = Array.from({ length: 16 }, (_, i) => `https://x/${i}.jpg`);
  const main = () => document.querySelector('.gallery-main').getAttribute('src');

  it('全部縮圖、左右鍵與點主圖換圖、顯示第幾張；換 MOD 回到第 1 張', async () => {
    api.onlineList.mockResolvedValueOnce({ items: [item, { ...item, id: '9', name: 'Other' }], hasMore: false, total: 2 });
    api.onlineDetails.mockImplementation(async (_g, _s, id) => ({ ...item, id, files: [], images }));
    renderIt();
    fireEvent.click(await screen.findByText('Swimsuit'));
    expect(await screen.findByText('1 / 16')).toBeTruthy();
    const thumbs = document.querySelectorAll('.gallery-strip img');
    expect(thumbs.length).toBe(16);
    expect(thumbs[15].getAttribute('loading')).toBe('lazy');
    fireEvent.keyDown(document.body, { key: 'ArrowLeft' });
    expect(screen.getByText('16 / 16')).toBeTruthy();
    fireEvent.keyDown(document.body, { key: 'ArrowRight' });
    fireEvent.click(document.querySelector('.gallery-main'));
    expect(main()).toBe(images[1]);
    const other = document.body.appendChild(document.createElement('div'));
    other.setAttribute('aria-modal', 'true');
    fireEvent.keyDown(document.body, { key: 'ArrowRight' });
    expect(main()).toBe(images[1]);
    other.remove();
    const input = document.querySelector('.modal').appendChild(document.createElement('input'));
    fireEvent.keyDown(input, { key: 'ArrowRight' });
    expect(main()).toBe(images[1]);
    input.remove();
    fireEvent.click(screen.getByRole('button', { name: '關閉' }));
    fireEvent.click(screen.getByText('Other'));
    expect(await screen.findByText('1 / 16')).toBeTruthy();
    api.onlineDetails.mockImplementation(async () => ({ ...item, files: [], images: [] }));
  });

  it('追蹤作者：切遊戲後才回來的舊結果丟掉，也不算看過', async () => {
    let slow;
    api.favFeed.mockImplementationOnce(() => new Promise((ok) => { slow = ok; }))
      .mockImplementationOnce(async () => ({ items: [{ ...item, id: '8', name: '原神的' }], authors: [], errors: [] }));
    const page = (g) => <Online gameId={g} characters={[]} showAdult setShowAdult={() => {}} showToast={vi.fn()} seed={null} />;
    const { rerender } = render(page('SRMI'));
    fireEvent.click(screen.getByRole('tab', { name: '追蹤作者' }));
    rerender(page('GIMI'));
    expect(await screen.findByText('原神的')).toBeTruthy();
    await act(async () => { slow({ items: [{ ...item, id: '9', name: '星鐵的' }], authors: [], errors: [] }); });
    expect(screen.queryByText('星鐵的')).toBeNull();
    expect(screen.getByText('原神的')).toBeTruthy();
    expect(api.favMarkSeen.mock.calls).toEqual([['GIMI', 'authors']]);
  });

  it('追蹤作者：沒讀到的作者不算看過', async () => {
    api.favFeed.mockImplementationOnce(async () => ({ items: [], authors: [{ id: '55', name: 'Karma' }], errors: ['Karma：逾時'], failed: ['55'] }));
    renderIt();
    fireEvent.click(screen.getByRole('tab', { name: '追蹤作者' }));
    await waitFor(() => expect(api.favMarkSeen).toHaveBeenCalledWith('SRMI', { kind: 'authors', except: ['55'] }));
  });
});

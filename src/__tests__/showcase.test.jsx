import React from 'react';
import { describe, it, expect, vi, beforeAll, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, cleanup, within, act } from '@testing-library/react';

const api = {
  showcaseQuery: vi.fn(),
  showcaseRecent: vi.fn(),
  showcaseForget: vi.fn(async () => {}),
  openExternal: vi.fn(async () => {}),
  recordsGet: vi.fn(async () => null),
  onRecordsProgress: vi.fn(() => () => {}),
  gachaLoginStatus: vi.fn(async () => []),
  codexGet: vi.fn(async () => ({ sections: [] })),
};
let Showcase;
let Records;
let setRecordsTab;
beforeAll(async () => {
  window.modhub = api;
  Showcase = (await import('../Showcase.jsx')).default;
  Records = (await import('../Records.jsx')).default;
  ({ setRecordsTab } = await import('../lib/recordsTab.js'));
});

const relic = (x = {}) => ({ slot: '頭部', icon: '', level: 15, rarity: 5, setName: '冰套', main: { label: '生命值', value: '705' }, subs: [{ label: '暴擊率', value: '10.5%', rolls: 3 }, { label: '速度', value: '2', rolls: 1 }, { label: '攻擊力', value: '19' }], ...x });
const char = (id, name, x = {}) => ({ id, name, icon: '', image: '', level: 80, rarity: 5, element: '', badge: '2', weapon: { name: `${name}的武器`, icon: '', level: 80, refine: '疊影 1', rarity: 5 }, sets: [{ name: '冰套', icon: '', n: 4 }], relics: [relic()], ...x });
const result = (uid, name, characters = [char('1', '甲'), char('2', '乙', { relics: [] })]) => ({ gameId: 'SRMI', uid, name, level: 70, region: '亞服', fetchedAt: new Date(2026, 0, 2, 3, 4).getTime(), nextAt: 0, characters });

beforeEach(() => {
  api.showcaseQuery.mockImplementation(async (g, uid) => result(uid, '玩家甲'));
  api.showcaseRecent.mockResolvedValue([]);
});
afterEach(() => { cleanup(); vi.resetAllMocks(); api.recordsGet.mockResolvedValue(null); api.onRecordsProgress.mockReturnValue(() => {}); api.gachaLoginStatus.mockResolvedValue([]); api.codexGet.mockResolvedValue({ sections: [] }); });

const show = (props = {}) => render(<Showcase gameId="SRMI" showToast={() => {}} {...props} />);
const input = () => screen.getByRole('textbox', { name: 'UID' });
const search = async (uid) => {
  fireEvent.change(input(), { target: { value: uid } });
  await act(async () => { fireEvent.submit(input().closest('form')); });
};
const face = (name) => [...document.querySelectorAll('.sc-faces button')].find((b) => b.querySelector(':scope > span').textContent === name);

describe('展示櫃', () => {
  it('打開時不自動查詢；查詢後顯示第一位角色、裝備和強化次數', async () => {
    await act(async () => { show(); });
    expect(api.showcaseQuery).not.toHaveBeenCalled();
    await search('UID: 100000001');
    expect(api.showcaseQuery).toHaveBeenCalledWith('SRMI', '100000001');
    expect(screen.getByRole('heading', { name: '玩家甲' })).toBeTruthy();
    expect(screen.getByText('更新於 03:04')).toBeTruthy();
    expect(face('甲').getAttribute('aria-pressed')).toBe('true');
    expect(screen.getByText('甲的武器')).toBeTruthy();
    expect(screen.getByText('705')).toBeTruthy();
    expect(screen.getByTitle('強化 2 次').textContent).toBe('×2'); // rolls 含一開始就有的那一次
    expect(document.querySelectorAll('.sc-subs small')).toHaveLength(1);
  });

  it('貼上時只取 UID，後面的等級不會接上去', async () => {
    await act(async () => { show(); });
    fireEvent.paste(input(), { clipboardData: { getData: () => 'UID: 100000001 Lv.57' } });
    expect(input().value).toBe('100000001');
  });

  it('終末地：借用自己戰績裡同一位的立繪；沒有等級就不寫 Lv.', async () => {
    api.showcaseQuery.mockResolvedValue({ ...result('100000001', '', [char('1', 'Camille', { names: ['卡繆', '卡缪'] })]), level: 0 });
    await act(async () => { show({ gameId: 'EFMI', own: [{ name: '卡繆', image: 'https://x/a.png' }] }); });
    await search('100000001');
    expect(document.querySelector('.sc-card .team-pic').src).toBe('https://x/a.png');
    expect(document.querySelector('.sc-head').textContent).not.toContain('Lv.');
  });

  it('選另一位角色；沒有裝備', async () => {
    await act(async () => { show(); });
    await search('100000001');
    fireEvent.click(face('乙'));
    expect(face('乙').getAttribute('aria-pressed')).toBe('true');
    expect(screen.getByText('乙的武器')).toBeTruthy();
    expect(screen.getByText('沒有裝備')).toBeTruthy();
  });

  it('「我的」填入自己的 UID 並查詢', async () => {
    await act(async () => { show({ ownUid: '100000009' }); });
    await act(async () => { fireEvent.click(screen.getByText('我的')); });
    expect(api.showcaseQuery).toHaveBeenCalledWith('SRMI', '100000009');
    expect(input().value).toBe('100000009');
    expect(screen.queryByText('我的')).toBeNull();
  });

  it('最近查過：按了才查，可以移除', async () => {
    api.showcaseRecent.mockResolvedValueOnce([{ uid: '100000002', name: '朋友', fetchedAt: 0 }]);
    await act(async () => { show(); });
    expect(screen.queryByRole('heading')).toBeNull();
    api.showcaseRecent.mockResolvedValueOnce([{ uid: '100000002', name: '朋友', fetchedAt: 0 }]);
    await act(async () => { fireEvent.click(screen.getByTitle('100000002')); });
    expect(api.showcaseQuery).toHaveBeenCalledWith('SRMI', '100000002');
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: '移除 朋友' })); });
    expect(api.showcaseForget).toHaveBeenCalledWith('SRMI', '100000002');
    expect(screen.queryByText('朋友')).toBeNull();
  });

  it('查詢失敗時保留上一次的結果', async () => {
    await act(async () => { show(); });
    await search('100000001');
    api.showcaseQuery.mockRejectedValueOnce(new Error('查不到這個 UID'));
    await search('100000003');
    expect(screen.getByRole('alert').textContent).toContain('查不到這個 UID');
    expect(screen.getByRole('heading', { name: '玩家甲' })).toBeTruthy();
    expect(document.querySelector('.sc-stale')).toBeNull();
  });

  it('舊的查詢晚回來不會蓋掉新的', async () => {
    await act(async () => { show(); });
    let late;
    api.showcaseQuery.mockImplementationOnce(() => new Promise((res) => { late = res; }));
    await search('100000001');
    api.showcaseQuery.mockImplementationOnce(async () => result('100000002', '新的玩家'));
    await search('100000002');
    await act(async () => { late(result('100000001', '舊的玩家')); });
    expect(screen.getByRole('heading').textContent).toBe('新的玩家');
  });

  it('沒有公開展示的角色', async () => {
    api.showcaseQuery.mockResolvedValueOnce(result('100000001', '玩家甲', []));
    await act(async () => { show(); });
    await search('100000001');
    expect(screen.getByText('這位玩家沒有公開展示的角色')).toBeTruthy();
    expect(document.querySelector('.sc-faces')).toBeNull();
  });

  it('戰績沒有資料（沒登入）也能用；讀進資料時不會清掉查到的結果', async () => {
    let load;
    api.recordsGet.mockImplementationOnce(() => new Promise((res) => { load = res; }));
    setRecordsTab('chars');
    await act(async () => { render(<Records gameId="SRMI" gameName="星鐵" showToast={() => {}} />); });
    const tabs = document.querySelector('.rec-tabs');
    expect(document.querySelector('.gacha-intro')).toBeTruthy();
    await act(async () => { fireEvent.click(within(tabs).getByText('展示櫃')); });
    expect(document.querySelector('.gacha-intro')).toBeNull();
    await search('100000001');
    await act(async () => { load({ role: { uid: '100000009', name: '我' }, characters: [], challenges: [] }); });
    expect(screen.getByRole('heading', { name: '玩家甲' })).toBeTruthy();
    expect(screen.getByText('我的')).toBeTruthy();
    fireEvent.click(within(document.querySelector('.rec-tabs')).getByText('配隊'));
    expect(document.querySelector('.sc')).toBeNull();
    setRecordsTab('chars');
  });
});

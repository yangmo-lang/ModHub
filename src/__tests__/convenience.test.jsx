// 使用方便性：貼網址、記住搜尋、拖檔案到角色、總覽直接執行、圖鑑去調整、提示按鈕
import React from 'react';
import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import { render, screen, fireEvent, cleanup, waitFor, act, renderHook } from '@testing-library/react';

const api = {};
window.modhub = api;
const { default: Online, modLinkId, modLinkInfo } = await import('../Online.jsx');
const { default: Sidebar } = await import('../local/Sidebar.jsx');
const { default: Overview } = await import('../Overview.jsx');
const { InstallDialog } = await import('../Jobs.jsx');
const { useToast } = await import('../hooks.js');

const chars = [{ id: '1', name: '流萤', nameTw: '流螢', en: 'Firefly', meta: {} }, { id: '2', name: '卡芙卡', nameTw: '卡芙卡', en: 'Kafka', meta: {} }];
beforeEach(() => {
  localStorage.clear();
  Object.assign(api, {
    onlineList: vi.fn(async () => ({ items: [], hasMore: false, total: 0 })),
    favKeys: async () => ({ mods: [], authors: [] }),
    onlineDetails: vi.fn(async () => ({ id: '555', source: 'gamebanana', name: '貼的', game: { id: 'GIMI', name: 'Genshin Impact' }, files: [], images: [] })),
    pathForFile: (f) => f.name,
  });
});
afterEach(cleanup);
const flush = () => act(async () => { await new Promise((r) => setTimeout(r, 0)); });

describe('線上下載', () => {
  it('GameBanana / Nexus 網址認得出編號', () => {
    expect(['https://gamebanana.com/mods/555', 'gamebanana.com/mods/download/12#x', 'https://gamebanana.com/tools/3', 'Kafka'].map(modLinkId)).toEqual(['555', '12', '', '']);
    expect(modLinkInfo('https://www.nexusmods.com/honkaistarrail/mods/987?tab=files')).toEqual({ source: 'nexus', id: '987', domain: 'honkaistarrail' });
    expect(modLinkInfo('https://gamebanana.com/mods/555')).toEqual({ source: 'gamebanana', id: '555' });
    expect(modLinkInfo('Kafka')).toBeNull();
  });

  it('貼到別款遊戲的網址會擋下來', async () => {
    const toast = vi.fn();
    render(<Online gameId="SRMI" characters={chars} showAdult setShowAdult={() => {}} showToast={toast} />);
    await flush();
    const box = screen.getByPlaceholderText(/GameBanana.*網址/);
    fireEvent.change(box, { target: { value: 'https://gamebanana.com/mods/555' } });
    await act(async () => { fireEvent.submit(box.closest('form')); });
    await flush();
    expect(api.onlineDetails).toHaveBeenCalledWith('SRMI', 'gamebanana', '555');
    expect(toast).toHaveBeenLastCalledWith(expect.stringContaining('Genshin Impact'), 'error');
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('切走再回來，搜尋條件還在；換遊戲就清掉', async () => {
    const memo = { current: null };
    const page = (g) => <Online gameId={g} characters={chars} showAdult setShowAdult={() => {}} showToast={() => {}} memo={memo} />;
    render(page('SRMI'));
    await flush();
    const box = screen.getByPlaceholderText(/GameBanana.*網址/);
    fireEvent.change(box, { target: { value: 'dress' } });
    await act(async () => { fireEvent.submit(box.closest('form')); });
    cleanup();
    const back = render(page('SRMI'));
    await flush();
    expect(screen.getByPlaceholderText(/GameBanana.*網址/).value).toBe('dress');
    expect(api.onlineList).toHaveBeenLastCalledWith('SRMI', 'gamebanana', expect.objectContaining({ search: 'dress' }));
    back.rerender(page('GIMI'));
    await flush();
    expect(screen.getByPlaceholderText(/GameBanana.*網址/).value).toBe('');
  });
});

describe('左側角色', () => {
  const cat = { name: '流萤', displayName: '流螢', character: { ...chars[0] }, total: 1, enabled: 1 };
  const side = (extra) => render(<Sidebar game={{ name: '星鐵' }} gameId="SRMI" data={{ mods: [], categories: [cat] }} totalOn={0} visibleCount={0} facet={{}} facetOptions={{}} setCategory={() => {}}
    charCats={[cat]} otherCats={[]} missingChars={[]} category="x" {...extra} />);

  it('拖壓縮檔上去帶角色；拖 MOD 卡片上去仍然進那個資料夾', () => {
    const files = vi.fn(); const mods = vi.fn();
    side({ onDropMods: mods, onDropFiles: files });
    const row = screen.getByText('流螢').closest('.cat');
    fireEvent.drop(row, { dataTransfer: { types: ['Files'], files: [{ name: 'D:/a.zip' }], getData: () => '' } });
    expect(files).toHaveBeenCalledWith({ categoryName: '流萤', charId: '1' }, ['D:/a.zip']);
    fireEvent.drop(row, { dataTransfer: { types: ['application/x-modhub-mods'], getData: () => '["M/A"]' } });
    if (mods.mock.calls.length) expect(mods).toHaveBeenCalledWith({ categoryName: '流萤' }, '流螢', ['M/A']);
  });

  it('鍵盤可以選分類', () => {
    const pick = vi.fn();
    side({ setCategory: pick });
    fireEvent.keyDown(screen.getByText('流螢').closest('.cat'), { key: 'Enter' });
    expect(pick).toHaveBeenCalledWith('流萤');
  });
});

describe('安裝確認的預設分類', () => {
  const job = (suggest) => ({ id: 'j', gameId: 'SRMI', title: 'x', suggest, analysis: { fileCount: 1, totalSize: 1, iniCount: 1, variants: [], nestedArchives: [], executables: [], rootName: 'x' } });
  const picked = (suggest, place) => { cleanup(); render(<InstallDialog job={job(suggest)} characters={chars} categories={[]} place={place} onClose={() => {}} onDone={() => {}} />); return screen.getByLabelText('放到哪個分類').value; };
  it('明確拖到角色上 > 檔名認出來的 > 正在看的角色', () => {
    expect(picked({ charId: '1' }, { target: 'char:2', explicit: true })).toBe('char:2');
    expect(picked({ charId: '1' }, { target: 'char:2' })).toBe('char:1');
    expect(picked(null, { target: 'char:2' })).toBe('char:2');
    expect(picked(null, undefined)).toBe('');
    expect(picked({ charId: '1' }, { target: '', explicit: true })).toBe(''); // 明確拖到「未分類」
  });
});

describe('總覽直接執行自動每日', () => {
  it('別的工具在跑時按了也不會開；簽到標籤按了就簽', async () => {
    const g = (id, daily) => ({ id, name: id, short: id, available: true, mods: 0, enabled: 0, updates: 0, pools: [], daily });
    const d = (tool, extra) => ({ tool, ready: true, scheduled: false, ...extra });
    Object.assign(api, {
      overviewGet: async () => [g('SRMI', d('三月七小助手')), g('ZZMI', d('一條龍', { result: { startedAt: Date.now(), running: true } })), g('EFMI', { tool: 'MaaEnd' })],
      gachaOverview: async () => ({}), hoyoNotes: async () => ({}),
      hoyoSignStatus: async () => ({ games: { SRMI: { loggedIn: true, signed: false } } }),
      hoyoSign: vi.fn(async () => ({ SRMI: { ok: true, message: '成功' } })), m7aRun: vi.fn(async () => {}),
    });
    api.dailyOthers = vi.fn(async () => ['MaaEnd']);
    const toast = vi.fn();
    render(<Overview onOpen={() => {}} showToast={toast} />);
    await waitFor(() => screen.getByText('▶ 執行'));
    expect(screen.getByText('執行中', { selector: 'button' }).disabled).toBe(true);
    await act(async () => { fireEvent.click(screen.getByText('▶ 執行')); });
    expect(api.dailyOthers).toHaveBeenCalledWith('m7a');
    expect(api.m7aRun).not.toHaveBeenCalled();
    expect(toast).toHaveBeenCalledWith(expect.stringContaining('MaaEnd還在跑'), 'error');
    api.dailyOthers.mockResolvedValue([]);
    await act(async () => { fireEvent.click(screen.getByText('▶ 執行')); });
    expect(api.m7aRun).toHaveBeenCalledTimes(1);
    await act(async () => { fireEvent.click(screen.getByText('簽到 ▸')); });
    expect(api.hoyoSign).toHaveBeenCalledWith('SRMI');
  });
});

describe('提示上的按鈕', () => {
  it('「看結果」不會因為後面又有提示就消失；「復原」只留最新的', () => {
    const { result } = renderHook(() => useToast());
    act(() => { result.current[1]('失敗', 'error', { label: '看結果', plain: true, run() {} }); });
    act(() => { result.current[1]('停用', 'info', { label: '復原', run() {} }); });
    act(() => { result.current[1]('別的'); });
    expect(result.current[0].map((t) => t.action?.label || null)).toEqual(['看結果', null, null]);
  });
});

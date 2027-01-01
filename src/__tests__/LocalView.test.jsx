import React from 'react';
import { describe, it, expect, vi, beforeAll, afterEach } from 'vitest';
import { render, screen, fireEvent, cleanup, act as rtlAct } from '@testing-library/react';

// common.jsx 在載入時讀 window.modhub，所以先塞假的 API 再載入元件
const api = {
  setEnabledMany: vi.fn(async (_g, paths) => ({ done: paths.length, errors: [] })),
  trashMany: vi.fn(async () => ({ done: 0, errors: [], cancelled: true })),
  updatesStart: vi.fn(async () => ({ id: 'job' })),
  openPath: vi.fn(),
  renameMod: vi.fn(async () => ({ path: 'x', presets: 0 })),
  setModPreview: vi.fn(async () => 'x'),
  listScreenshots: vi.fn(async () => ({ dirs: ['D:\\Game\\ScreenShot'], files: [{ path: 'D:\\Game\\ScreenShot\\1.png', name: '1.png', mtime: Date.now() - 120000 }] })),
  overviewGet: vi.fn(async () => [{
    id: 'SRMI', name: '崩壞：星穹鐵道', short: '星鐵', logo: null, features: null, available: true,
    mods: 12, enabled: 5, uncategorized: 2, tracked: 3, updates: 1, updatesCheckedAt: Date.now(),
    pools: [{ type: '角色卡池', name: '3.8', end: Date.now() + 2 * 86400000, daysLeft: 2, upcoming: false, items: [{ name: '流螢' }] }],
    daily: { tool: '三月七小助手', scheduled: true, time: '05:30', lastKey: '' },
  }]),
  gachaOverview: vi.fn(async () => ({ SRMI: { account: { name: '開拓者' }, updatedAt: Date.now(), summary: { pools: [{ label: '角色活動躍遷', pity: 70, pityMax: 90, total: 100 }] } } })),
};
let LocalView;
let Overview;
beforeAll(async () => {
  window.modhub = api;
  LocalView = (await import('../local/LocalView.jsx')).default;
  Overview = (await import('../Overview.jsx')).default;
});
afterEach(() => { cleanup(); vi.clearAllMocks(); });

const mods = ['A', 'B', 'C'].map((n, i) => ({ id: n, path: n, name: n, folderName: n, category: '流萤', categoryTw: '流螢', enabled: i !== 1, iniCount: 1, mtime: 0 }));
const insights = { updates: new Map([['C', { hasUpdate: true, remoteVersion: '2.0', remoteUpdatedAt: 0 }]]), updateCount: 1, checking: null, checkUpdates: vi.fn(), conflicts: new Map(), conflictPairs: [], updatesCheckedAt: 0 };

function renderView(extra = {}) {
  const act = async (fn) => { await fn(); };
  const props = {
    gameId: 'SRMI', scanId: 'SRMI', isEff: false, data: { gameId: 'SRMI', mods, categories: [], modsDir: 'M' }, busy: false, visibleMods: mods,
    query: '', setQuery: vi.fn(), filter: 'all', setFilter: vi.fn(), rescan: vi.fn(), setShowPresets: vi.fn(), onShowSettings: vi.fn(),
    showToast: vi.fn(), act, setPicker: vi.fn(), setKeysFor: vi.fn(), setCategory: vi.fn(), toggle: vi.fn(), trash: vi.fn(), moveMod: vi.fn(), insights, ...extra,
  };
  return { props, ...render(<LocalView {...props} />) };
}

describe('LocalView 連結資料夾', () => {
  it('有連結資料夾時只在「全部」的最下面多一行', () => {
    const data = { gameId: 'SRMI', mods, categories: [], modsDir: 'M', links: ['Top', '流萤\\Linked'] };
    renderView({ data, category: '__all__' });
    expect(screen.getByText('另有 2 個連結資料夾，ModHub 不管理').title).toContain('Top');
    cleanup();
    renderView({ data, category: '流萤' });
    expect(screen.queryByText(/連結資料夾/)).toBeNull();
    cleanup();
    renderView({ category: '__all__' });
    expect(screen.queryByText(/連結資料夾/)).toBeNull();
  });
});

describe('LocalView 多選', () => {
  it('Shift 選一段後批次停用', async () => {
    const { props } = renderView();
    fireEvent.click(screen.getByLabelText('選取 A'));
    fireEvent.click(screen.getByText('C', { selector: '.card-title' }), { shiftKey: true });
    expect(screen.getByText('已選 3 個')).toBeTruthy();
    await rtlAct(async () => { fireEvent.click(screen.getByText('停用', { selector: '.bulk-bar button' })); });
    expect(api.setEnabledMany).toHaveBeenCalledWith('SRMI', ['A', 'B', 'C'], false);
    expect(props.showToast).toHaveBeenCalledWith(expect.stringContaining('已停用 3 個 MOD'));
  });

  it('選到有更新的 MOD 時出現「更新 1 個」，Esc 取消選取', async () => {
    renderView();
    fireEvent.click(screen.getByLabelText('選取 C'));
    await rtlAct(async () => { fireEvent.click(screen.getByText('更新 1 個')); });
    expect(api.updatesStart).toHaveBeenCalledWith('SRMI', 'C');
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(screen.queryByText(/已選/)).toBeNull();
  });

  it('「只啟用這個」停用同分類其他啟用中的 MOD', async () => {
    renderView();
    const buttons = screen.getAllByLabelText('只啟用這個');
    await rtlAct(async () => { fireEvent.click(buttons[0]); }); // A：停用 C
    expect(api.setEnabledMany).toHaveBeenCalledWith('SRMI', ['C'], false, expect.objectContaining({ label: '只啟用「A」' }));
  });

  it('有更新時篩選列出現「有更新 1」', () => {
    const { props } = renderView();
    fireEvent.click(screen.getByText('有更新 1'));
    expect(props.setFilter).toHaveBeenCalledWith('update');
  });
});

describe('LocalView 顯示方式', () => {
  it('切換清單模式並記住', () => {
    localStorage.removeItem('modhub.cardDensity');
    const { container } = renderView();
    expect(container.querySelector('.grid').classList.contains('density-large')).toBe(true);
    fireEvent.click(screen.getByLabelText('清單'));
    expect(container.querySelector('.grid').classList.contains('density-list')).toBe(true);
    expect(localStorage.getItem('modhub.cardDensity')).toBe('list');
  });

  it('MOD 很多時先畫 120 張', () => {
    const many = Array.from({ length: 300 }, (_, i) => ({ id: `m${i}`, path: `m${i}`, name: `M${i}`, folderName: `M${i}`, category: 'UI', categoryTw: 'UI', enabled: false, iniCount: 1, mtime: 0 }));
    const { container } = renderView({ visibleMods: many, data: { gameId: 'SRMI', mods: many, categories: [], modsDir: 'M' } });
    expect(container.querySelectorAll('.card').length).toBe(120);
    expect(screen.getByText(/還有 180 個/)).toBeTruthy();
  });

  it('往下看到後面時停用一個：已經畫出來的留著；換篩選才從頭', () => {
    let more;
    vi.stubGlobal('IntersectionObserver', class { constructor(cb) { more = () => cb([{ isIntersecting: true }]); } observe() {} disconnect() {} });
    const many = Array.from({ length: 400 }, (_, i) => ({ id: `m${i}`, path: `m${i}`, name: `M${i}`, folderName: `M${i}`, category: 'UI', categoryTw: 'UI', enabled: true, iniCount: 1, mtime: 0 }));
    const data = { gameId: 'SRMI', mods: many, categories: [], modsDir: 'M' };
    const { container, rerender, props } = renderView({ visibleMods: many, data, filter: 'enabled' });
    const count = () => container.querySelectorAll('.card').length;
    rtlAct(() => more());
    expect(count()).toBe(240);
    rerender(<LocalView {...props} visibleMods={many.slice(1)} />);
    expect(count()).toBe(240);
    rerender(<LocalView {...props} visibleMods={many.slice(1)} filter="all" />);
    expect(count()).toBe(120);
    vi.unstubAllGlobals();
  });
});

describe('Overview', () => {
  it('列出 MOD 數、可更新、卡池剩餘天數與保底，點了會切到對應分頁', async () => {
    const onOpen = vi.fn();
    render(<Overview onOpen={onOpen} />);
    expect(await screen.findByText('崩壞：星穹鐵道')).toBeTruthy();
    expect(screen.getByText('剩 2 天')).toBeTruthy();
    expect(screen.getByText('流螢')).toBeTruthy();
    expect(screen.getByText('70')).toBeTruthy();
    expect(screen.getByText(/三月七小助手：每天 05:30/)).toBeTruthy();
    fireEvent.click(screen.getByText('可更新').closest('button'));
    expect(onOpen).toHaveBeenCalledWith('SRMI', 'local', { filter: 'update', checkUpdates: false });
  });
});

describe('LocalView 鍵盤操作', () => {
  it('方向鍵移動焦點、空白鍵切換、Enter 開資料夾、Delete 刪除、F2 改名', async () => {
    const { props, container } = renderView();
    const focused = () => container.querySelector('.card.kb-focus .card-title')?.textContent;
    fireEvent.keyDown(window, { key: 'ArrowRight' });
    expect(focused()).toBe('A');
    fireEvent.keyDown(window, { key: 'ArrowRight' });
    expect(focused()).toBe('B');
    fireEvent.keyDown(window, { key: 'End' });
    expect(focused()).toBe('C');
    fireEvent.keyDown(window, { key: ' ' });
    expect(props.toggle).toHaveBeenCalledWith(mods[2]);
    fireEvent.keyDown(window, { key: 'Enter' });
    expect(api.openPath).toHaveBeenCalledWith('SRMI', 'C');
    fireEvent.keyDown(window, { key: 'Delete' });
    expect(props.trash).toHaveBeenCalledWith(mods[2]);
    fireEvent.keyDown(window, { key: 'F2' });
    expect(container.querySelector('.card.kb-focus input.rename, .card.kb-focus input')).toBeTruthy();
  });
  it('Shift + 方向鍵一路選取', () => {
    const { container } = renderView();
    fireEvent.keyDown(window, { key: 'ArrowRight' });
    fireEvent.keyDown(window, { key: 'ArrowRight', shiftKey: true });
    fireEvent.keyDown(window, { key: 'ArrowRight', shiftKey: true });
    expect(container.querySelectorAll('.card.selected')).toHaveLength(3);
  });
});

describe('換預覽圖：最近的截圖', () => {
  it('列出截圖，點一張就設成預覽圖；也能從檔案選', async () => {
    renderView();
    fireEvent.click(screen.getAllByLabelText('換預覽圖')[0]);
    const shot = await screen.findByText('2 分鐘前');
    expect(api.listScreenshots).toHaveBeenCalledWith('SRMI');
    await rtlAct(async () => { fireEvent.click(shot.closest('button')); });
    expect(api.setModPreview).toHaveBeenCalledWith('SRMI', 'A', { path: 'D:\\Game\\ScreenShot\\1.png' });
    fireEvent.click(screen.getAllByLabelText('換預覽圖')[1]);
    await screen.findByText('2 分鐘前');
    await rtlAct(async () => { fireEvent.click(screen.getByText('從檔案選…')); });
    expect(api.setModPreview).toHaveBeenLastCalledWith('SRMI', 'B', undefined);
  });
});

describe('LocalView 空白畫面', () => {
  it('還沒有 MOD 時帶去線上下載；找不到 Mods 時帶去設定', () => {
    const onOpenOnline = vi.fn();
    const { unmount } = renderView({ data: { gameId: 'SRMI', mods: [], categories: [], modsDir: 'M' }, visibleMods: [], onOpenOnline });
    expect(screen.getByText('這個遊戲還沒有 MOD')).toBeTruthy();
    fireEvent.click(screen.getByText('去線上下載'));
    expect(onOpenOnline).toHaveBeenCalled();
    unmount();
    const onShowWelcome = vi.fn();
    const { props } = renderView({ data: { gameId: 'SRMI', mods: [], categories: [], modsDir: 'M', missing: true }, visibleMods: [], onShowWelcome });
    fireEvent.click(screen.getByText('開啟設定'));
    expect(props.onShowSettings).toHaveBeenCalled();
    fireEvent.click(screen.getByText('自動尋找 XXMI…'));
    expect(onShowWelcome).toHaveBeenCalled();
  });
});


describe('LocalView 批次與只啟用的回饋', () => {
  it('換了篩選後，多選列提醒有幾個不在目前清單', () => {
    const { props, rerender } = renderView();
    fireEvent.click(screen.getByLabelText('選取 A'));
    fireEvent.click(screen.getByLabelText('選取 C'));
    rerender(<LocalView {...props} visibleMods={[mods[0]]} />);
    expect(screen.getByText('其中 1 個不在目前清單')).toBeTruthy();
  });

  it('「只啟用這個」有 MOD 停用失敗時，不顯示成功訊息', async () => {
    api.setEnabledMany.mockResolvedValueOnce({ done: 0, errors: ['C：被占用'] });
    const { props } = renderView();
    await rtlAct(async () => { fireEvent.click(screen.getAllByLabelText('只啟用這個')[0]); });
    expect(props.showToast).toHaveBeenCalledWith(expect.stringContaining('C：被占用'), 'error');
  });
});

describe('批次更新：Nexus 免費會員', () => {
  it('不會一口氣開一堆網頁，先問過', async () => {
    api.updatesStart.mockImplementation(async (_g, p) => ({ needsBrowser: true, pageUrl: `https://www.nexusmods.com/${p}` }));
    api.openExternal = vi.fn();
    const ask = vi.spyOn(window, 'confirm').mockReturnValue(false);
    const two = new Map([['A', { hasUpdate: true }], ['C', { hasUpdate: true }]]);
    const { props } = renderView({ insights: { ...insights, updates: two, updateCount: 2 } });
    fireEvent.click(screen.getByLabelText('選取 A'));
    fireEvent.click(screen.getByLabelText('選取 C'));
    await rtlAct(async () => { fireEvent.click(screen.getByText('更新 2 個')); });
    expect(ask).toHaveBeenCalledTimes(1);
    expect(api.openExternal).not.toHaveBeenCalled();
    expect(props.showToast).not.toHaveBeenCalled();
    ask.mockRestore();
  });
});

describe('LocalView 刪除與改名的說明', () => {
  it('選了好幾個時按 Delete 是刪除整批', async () => {
    const { props } = renderView();
    await rtlAct(async () => { fireEvent.keyDown(window, { key: 'ArrowRight' }); });
    await rtlAct(async () => { fireEvent.keyDown(window, { key: 'ArrowRight', shiftKey: true }); });
    await rtlAct(async () => { fireEvent.keyDown(window, { key: 'Delete' }); });
    expect(api.trashMany).toHaveBeenCalledWith('SRMI', ['A', 'B']);
    expect(props.trash).not.toHaveBeenCalled();
  });
});


describe('LocalView 右鍵選單', () => {
  it('卡片按右鍵彈出快速選單，點選可執行切換並關閉選單', () => {
    const { props } = renderView();
    const card = screen.getByText('A', { selector: '.card-title' }).closest('.card');
    fireEvent.contextMenu(card, { clientX: 120, clientY: 160 });
    const menu = screen.getByRole('menu');
    expect(menu).toBeTruthy();
    fireEvent.click(menu.querySelector('button'));
    expect(props.toggle).toHaveBeenCalledWith(mods[0]);
    expect(screen.queryByRole('menu')).toBeNull();
  });
});

describe('LocalView 大圖與跳到 MOD', () => {
  const list = ['A', 'B'].map((n) => ({ id: `M/c/${n}`, path: `M/c/${n}`, name: `${n} -Red`, folderName: n, category: '流萤', categoryTw: '流螢', enabled: true, preview: `M/c/${n}/p.png`, mtime: 0 }));
  const dataOf = (mods) => ({ gameId: 'SRMI', mods, categories: [], modsDir: 'M' });

  it('停用後資料夾改名，大圖跟著同一個 MOD', async () => {
    const { props, rerender } = renderView({ data: dataOf(list), visibleMods: list });
    fireEvent.contextMenu(screen.getByText('A -Red', { selector: '.card-title' }).closest('.card'));
    await rtlAct(async () => { fireEvent.click(screen.getByRole('menuitem', { name: '檢視大圖…' })); });
    const off = [{ ...list[0], id: 'M/c/DISABLED_A', path: 'M/c/DISABLED_A', enabled: false }, list[1]];
    rerender(<LocalView {...props} data={dataOf(off)} visibleMods={off} />);
    const box = document.querySelector('.lightbox');
    expect(box.textContent).toContain('啟用 MOD');
    expect(box.textContent).toContain('1/2'); // 上下一個還在
  });

  it('從小重疊清單點名稱：用全部篩選加上安全的名稱', async () => {
    const pair = { a: list[0], b: list[1], shared: 1, major: false };
    const { props } = renderView({ data: dataOf(list), visibleMods: list, insights: { ...insights, conflictPairs: [pair] } });
    expect(screen.queryByText('1 組小重疊')).toBeNull(); // 平常不佔工具列
    fireEvent.click(screen.getByRole('button', { name: '更多動作' }));
    fireEvent.click(screen.getByText('1 組小重疊'));
    fireEvent.click(screen.getByText(/只有小部分重疊/));
    fireEvent.click(screen.getByText('A -Red', { selector: '.cf-mod button' }));
    expect(props.setFilter).toHaveBeenCalledWith('all');
    expect(props.setQuery).toHaveBeenCalledWith('A Red');
  });
});

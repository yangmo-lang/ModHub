import React from 'react';
import { describe, it, expect, vi, beforeAll, afterEach } from 'vitest';
import { render, screen, fireEvent, cleanup, act } from '@testing-library/react';

let showCb = null;
const mods = [
  { id: 'a', path: 'M/流萤/A', name: 'A', folderName: 'A', category: '流萤', categoryTw: '流螢', enabled: true, keyCount: 0 },
  { id: 'b', path: 'M/流萤/B', name: 'B', folderName: 'DISABLED_B', category: '流萤', categoryTw: '流螢', enabled: false, keyCount: 0 },
];
const api = {
  getState: vi.fn(async () => ({ games: [{ id: 'SRMI', name: '星鐵', short: '星鐵' }], settings: { randomOnLaunch: { SRMI: { on: false, tag: '泳裝' } } } })),
  overlayGetHotkey: vi.fn(async () => ({ hotkey: 'Alt+M' })),
  onOverlayShow: vi.fn((cb) => { showCb = cb; return () => {}; }),
  onModsChanged: vi.fn(() => () => {}),
  overlaySetWide: vi.fn(async () => {}),
  overlayHide: vi.fn(),
  videoOpen: vi.fn(async () => {}),
  scan: vi.fn(async () => ({ mods, categories: [] })),
  presetList: vi.fn(async () => []),
  randomOutfit: vi.fn(async () => ({ categories: 1, enabled: 1, disabled: 1, errors: [], picked: ['B'] })),
  undoMod: vi.fn(async () => ({ label: '隨機換裝「流螢」', done: 2, errors: [] })),
  setEnabled: vi.fn(async () => 'M/流萤/B'),
  setEnabledMany: vi.fn(async () => ({ errors: [] })),
};
let Overlay;
beforeAll(async () => {
  window.modhub = api;
  Overlay = (await import('../Overlay.jsx')).default;
});
afterEach(() => { cleanup(); vi.clearAllMocks(); });

describe('Overlay 隨機換裝', () => {
  it('整個遊戲 / 單一角色隨機，用主畫面存的標籤，換完可以復原', async () => {
    render(<Overlay />);
    await act(async () => { await Promise.resolve(); });
    await act(async () => { showCb({ gameId: 'SRMI', detected: true }); });
    await screen.findByText('流螢');
    expect(screen.getByText('🎲 隨機換裝 #泳裝')).toBeTruthy();
    await act(async () => { fireEvent.click(screen.getByLabelText('流螢 隨機換一個')); });
    expect(api.randomOutfit).toHaveBeenCalledWith('SRMI', { tag: '泳裝', category: '流萤' });
    expect(await screen.findByText(/換成「B」/)).toBeTruthy();
    await act(async () => { fireEvent.click(screen.getByText('復原', { selector: '.ov-msg button' })); });
    expect(api.undoMod).toHaveBeenCalledWith('SRMI');
    expect(await screen.findByText(/已復原：隨機換裝「流螢」/)).toBeTruthy();
    await act(async () => { fireEvent.click(screen.getByText('🎲 隨機換裝 #泳裝')); });
    expect(api.randomOutfit).toHaveBeenLastCalledWith('SRMI', { tag: '泳裝', category: '' });
  });
});

describe('Overlay 終末地的 XXMI / EFF', () => {
  it('換到終末地時照主視窗選的打開；別款不受影響', async () => {
    localStorage.setItem('modhub.efmiLoader', 'eff');
    render(<Overlay />);
    await act(async () => { await Promise.resolve(); });
    await act(async () => { showCb({ gameId: 'SRMI', detected: true }); });
    expect(api.scan).toHaveBeenLastCalledWith('SRMI');
    await act(async () => { showCb({ gameId: 'EFMI', detected: true }); });
    expect(api.scan).toHaveBeenLastCalledWith('EFF');
    localStorage.removeItem('modhub.efmiLoader');
  });
});

describe('Overlay 復原', () => {
  it('復原失敗時說失敗，不能說已復原', async () => {
    api.undoMod.mockResolvedValueOnce({ label: '停用「HUD」', done: 0, errors: ['HUD：資料夾已經不在了'] });
    render(<Overlay />);
    await act(async () => { showCb({ gameId: 'SRMI', detected: true }); });
    await screen.findByText('流螢');
    await act(async () => { fireEvent.click(screen.getByText(/↶ 復原/)); });
    expect(await screen.findByText(/沒有復原：1 個失敗：HUD/)).toBeTruthy();
    expect(screen.queryByText(/已復原/)).toBeNull();
  });

  it('Esc 已經關掉視窗的那一下不會再把面板收起來', async () => {
    render(<Overlay />);
    await act(async () => {});
    const e = new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true });
    e.preventDefault();
    window.dispatchEvent(e);
    expect(api.overlayHide).not.toHaveBeenCalled();
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(api.overlayHide).toHaveBeenCalled();
  });
});

describe('Overlay 偵測遊戲的更正', () => {
  it('同一款只補上「遊戲中」，打到一半的搜尋留著；換了一款才重來', async () => {
    render(<Overlay />);
    await act(async () => { showCb({ gameId: 'SRMI', detected: false }); });
    const search = screen.getByPlaceholderText(/搜尋/);
    fireEvent.change(search, { target: { value: '流螢' } });
    await act(async () => { showCb({ gameId: 'SRMI', detected: true, correction: true }); });
    expect(search.value).toBe('流螢');
    await act(async () => { showCb({ gameId: 'EFMI', detected: true, correction: true }); });
    expect(screen.getByPlaceholderText(/搜尋/).value).toBe('');
  });

  it('偵測回來之前自己切到別款：不會被切走', async () => {
    const base = await api.getState();
    api.getState.mockResolvedValue({ ...base, games: [{ id: 'SRMI', name: '星鐵', short: '星鐵' }, { id: 'WWMI', name: '鳴潮', short: '鳴潮' }] });
    render(<Overlay />);
    await act(async () => { showCb({ gameId: 'SRMI', detected: false }); });
    await act(async () => { fireEvent.click(screen.getByText('鳴潮')); });
    const mine = [...document.querySelectorAll('button.active')].map((b) => b.textContent).join();
    await act(async () => { showCb({ gameId: 'EFMI', detected: true, correction: true }); });
    expect([...document.querySelectorAll('button.active')].map((b) => b.textContent).join()).toBe(mine);
    api.getState.mockResolvedValue(base);
  });
});

describe('Overlay 鍵盤操作', () => {
  const open = async () => {
    render(<Overlay />);
    await act(async () => { showCb({ gameId: 'SRMI', detected: true }); });
    await screen.findByText('流螢');
    return screen.getByPlaceholderText('搜尋角色或 MOD…');
  };
  const key = (el, k, more) => act(async () => { fireEvent.keyDown(el, { key: k, ...more }); });

  it('搜尋後按 Enter 切換第一個結果，提醒同角色啟用中並可一鍵只啟用這個', async () => {
    const input = await open();
    await act(async () => { fireEvent.change(input, { target: { value: 'b' } }); });
    await key(input, 'Enter', { isComposing: true });
    expect(api.setEnabledMany).not.toHaveBeenCalled();
    await key(input, 'Enter');
    expect(api.setEnabledMany).toHaveBeenCalledWith('SRMI', ['M/流萤/B'], true, expect.objectContaining({ label: '啟用「B」' }));
    expect(screen.getByText(/F10 重新載入才會生效。「流螢」還有 1 個啟用中（A）/)).toBeTruthy();
    await act(async () => { fireEvent.click(screen.getByText('只啟用這個', { selector: '.ov-msg button' })); });
    expect(api.setEnabledMany).toHaveBeenCalledWith('SRMI', ['M/流萤/A'], false, expect.objectContaining({ label: '只啟用「B」' }));
  });

  it('沒搜尋時用方向鍵選，Enter 切換；沒選就不動作', async () => {
    const input = await open();
    await key(input, 'Enter');
    expect(api.setEnabledMany).not.toHaveBeenCalled();
    await key(input, 'ArrowDown');
    await key(input, 'ArrowDown');
    await key(input, 'ArrowUp');
    await key(input, 'Enter');
    expect(api.setEnabledMany).toHaveBeenCalledWith('SRMI', ['M/流萤/A'], false, expect.anything());
  });
});

describe('Overlay 只啟用這個', () => {
  const open = async () => {
    render(<Overlay />);
    await act(async () => { showCb({ gameId: 'SRMI', detected: true }); });
    await screen.findByText('流螢');
  };
  const solo = [
    ['SRMI', ['M/流萤/A'], false, expect.objectContaining({ label: '只啟用「B」' })],
    ['SRMI', ['M/流萤/B'], true, expect.objectContaining({ label: '只啟用「B」' })],
  ];

  it.each(['grid', 'list'])('%s：停用卡片上的小按鈕直接換過去，不觸發卡片本身', async (view) => {
    localStorage.setItem('modhub.overlayView', view);
    await open();
    const btn = screen.getAllByText('只啟用這個');
    expect(btn).toHaveLength(1); // 只有停用的那張有
    await act(async () => { fireEvent.click(btn[0]); });
    expect(api.setEnabledMany.mock.calls).toEqual(solo);
    expect(api.setEnabledMany.mock.calls[0][3].group).toBe(api.setEnabledMany.mock.calls[1][3].group);
    localStorage.clear();
  });

  it.each([['grid', 'B'], ['list', 'B'], ['list', 'checkbox']])('%s 模式 Shift＋點 %s 走只啟用這個', async (view, what) => {
    localStorage.setItem('modhub.overlayView', view);
    await open();
    const el = what === 'checkbox' ? screen.getAllByRole('checkbox').at(-1) : screen.getByText('B', { selector: '.ov-card-name, .ov-name' });
    await act(async () => { fireEvent.click(el, { shiftKey: true }); });
    expect(api.setEnabledMany.mock.calls).toEqual(solo);
    localStorage.clear();
  });

  it('啟用後再按訊息裡的「只啟用這個」用同一個 group（復原一次就回去）；失敗要顯示', async () => {
    await open();
    await act(async () => { fireEvent.click(screen.getByText('B', { selector: '.ov-card-name' })); });
    await act(async () => { fireEvent.click(screen.getByText('只啟用這個', { selector: '.ov-msg button' })); });
    const [on, off] = api.setEnabledMany.mock.calls;
    expect(off[3].group).toBe(on[3].group);
    api.setEnabledMany.mockResolvedValueOnce({ errors: ['B：檔案被占用'] });
    await act(async () => { fireEvent.click(screen.getByText('B', { selector: '.ov-card-name' })); });
    expect(screen.getByText('B：檔案被占用')).toBeTruthy();
  });

  it('本來就只啟用這個：不給復原（按下去會撤掉更早的操作）；真的有換才給', async () => {
    await open();
    const undoButton = () => screen.queryByText('復原', { selector: '.ov-msg button' });
    await act(async () => { fireEvent.click(screen.getByText('A', { selector: '.ov-card-name' }), { shiftKey: true }); });
    expect(screen.getByText(/現在只啟用「A」/)).toBeTruthy();
    expect(api.setEnabledMany).not.toHaveBeenCalled();
    expect(undoButton()).toBeNull();
    await act(async () => { fireEvent.click(screen.getByText('B', { selector: '.ov-card-name' }), { shiftKey: true }); });
    expect(undoButton()).toBeTruthy();
  });
});

describe('Overlay 按鍵頁', () => {
  const bind = (i) => ({ file: 'mod.ini', section: `Key${i}`, line: i, keys: [{ text: `F${i}`, raw: `F${i}` }], back: [], vars: [], label: `功能${i}`, typeLabel: '切換', condition: '' });
  const withKeys = [
    { ...mods[0], keyCount: 10 },
    { ...mods[1], keyCount: 3 }, // 停用中：不列
    { id: 'c', path: 'M/三月七/C', name: 'C', folderName: 'C', category: '三月七', categoryTw: '三月七', enabled: true, keyCount: 1 },
    { id: 'd', path: 'M/姬子/D', name: 'D', folderName: 'D', category: '姬子', categoryTw: '姬子', enabled: true, keyCount: 1 },
  ];
  const open = async () => {
    render(<Overlay />);
    await act(async () => { showCb({ gameId: 'SRMI', detected: true }); });
    await screen.findByText('流螢');
    await act(async () => { fireEvent.click(screen.getByText('⌨ 按鍵')); });
  };

  it('列啟用中的 MOD 按鍵、超過 8 個收合、可搜尋、說明讀取中 / 失敗 / 沒按鍵', async () => {
    api.scan.mockResolvedValue({ mods: withKeys, categories: [] });
    let done;
    api.modKeys = vi.fn((_g, p) => {
      if (p === 'M/三月七/C') return Promise.reject(new Error('讀不到 ini'));
      if (p === 'M/姬子/D') return new Promise((r) => { done = r; });
      return Promise.resolve(Array.from({ length: 10 }, (_, i) => bind(i + 1)));
    });
    await open();
    expect(api.modKeys.mock.calls.map((c) => c[1]).sort()).toEqual(['M/三月七/C', 'M/姬子/D', 'M/流萤/A']);
    expect(screen.getByText('功能8')).toBeTruthy();
    expect(screen.queryByText('功能9')).toBeNull();
    await act(async () => { fireEvent.click(screen.getByText('再看 2 個按鍵')); });
    expect(screen.getByText('功能10')).toBeTruthy();
    expect(screen.getByText(/讀取按鍵失敗：.*讀不到 ini/)).toBeTruthy();
    expect(screen.getByText('讀取按鍵中…')).toBeTruthy();
    await act(async () => { done([]); });
    expect(screen.getByText('沒有讀到按鍵設定')).toBeTruthy();
    const input = screen.getByPlaceholderText('搜尋角色或 MOD…');
    await act(async () => { fireEvent.change(input, { target: { value: '流螢' } }); });
    expect(screen.queryByText('姬子')).toBeNull();
    expect(screen.getByText('功能1')).toBeTruthy();
    await act(async () => { fireEvent.keyDown(input, { key: 'Enter' }); });
    expect(api.setEnabledMany).not.toHaveBeenCalled();
    // Esc 回清單，不收面板
    await act(async () => { fireEvent.keyDown(input, { key: 'Escape' }); });
    expect(api.overlayHide).not.toHaveBeenCalled();
    expect(screen.queryByText('功能1')).toBeNull();
    expect(screen.getByText('A', { selector: '.ov-card-name' })).toBeTruthy();
    api.scan.mockResolvedValue({ mods, categories: [] });
  });

  it('沒有任何按鍵要說明；重新叫出面板回到清單', async () => {
    await open();
    expect(screen.getByText('啟用中的 MOD 都沒有設定按鍵')).toBeTruthy();
    await act(async () => { showCb({ gameId: 'SRMI', detected: true }); });
    expect(screen.queryByText('啟用中的 MOD 都沒有設定按鍵')).toBeNull();
    expect(screen.getByText('A', { selector: '.ov-card-name' })).toBeTruthy();
  });
});

describe('Overlay 攻略影片', () => {
  it('打開影片小視窗後收起面板；打不開就留著面板並說原因', async () => {
    render(<Overlay />);
    await act(async () => { showCb({ gameId: 'SRMI', detected: true }); });
    await screen.findByText('流螢');
    await act(async () => { fireEvent.click(screen.getByText('🎬 影片')); });
    expect(api.videoOpen).toHaveBeenCalledWith({ gameId: 'SRMI' });
    expect(api.overlayHide).toHaveBeenCalled();
    api.overlayHide.mockClear();
    api.videoOpen.mockRejectedValueOnce(new Error('開不了視窗'));
    await act(async () => { fireEvent.click(screen.getByText('🎬 影片')); });
    expect(screen.getByText('開不了視窗')).toBeTruthy();
    expect(api.overlayHide).not.toHaveBeenCalled();
  });
});

describe('Overlay 預設組合', () => {
  it('有失敗時不能說已套用或狀態相同', async () => {
    api.presetList.mockResolvedValue([{ id: 'p1', name: '日常', enabled: [] }]);
    api.presetApply = vi.fn(async () => ({ enabled: 0, disabled: 0, missing: [], errors: ['A：資料夾被占用'] }));
    render(<Overlay />);
    await act(async () => { showCb({ gameId: 'SRMI', detected: true }); });
    await act(async () => { fireEvent.click(await screen.findByText(/日常/)); });
    await act(async () => { fireEvent.click(screen.getByText('套用')); });
    expect(await screen.findByText(/「日常」沒有完全套用，1 個失敗：A：資料夾被占用/)).toBeTruthy();
    expect(screen.queryByText(/狀態相同|已套用/)).toBeNull();
    api.presetList.mockResolvedValue([]);
  });
});

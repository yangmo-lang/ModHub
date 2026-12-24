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
    expect(api.setEnabled).not.toHaveBeenCalled();
    await key(input, 'Enter');
    expect(api.setEnabled).toHaveBeenCalledWith('SRMI', 'M/流萤/B', true);
    expect(screen.getByText(/F10 重新載入才會生效。「流螢」還有 1 個啟用中（A）/)).toBeTruthy();
    await act(async () => { fireEvent.click(screen.getByText('只啟用這個')); });
    expect(api.setEnabledMany).toHaveBeenCalledWith('SRMI', ['M/流萤/A'], false, expect.objectContaining({ label: '只啟用「B」' }));
  });

  it('沒搜尋時用方向鍵選，Enter 切換；沒選就不動作', async () => {
    const input = await open();
    await key(input, 'Enter');
    expect(api.setEnabled).not.toHaveBeenCalled();
    await key(input, 'ArrowDown');
    await key(input, 'ArrowDown');
    await key(input, 'ArrowUp');
    await key(input, 'Enter');
    expect(api.setEnabled).toHaveBeenCalledWith('SRMI', 'M/流萤/A', false);
  });
});

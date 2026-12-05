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

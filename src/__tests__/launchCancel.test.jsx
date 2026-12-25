import React from 'react';
import { describe, it, expect, vi, beforeAll, beforeEach, afterEach } from 'vitest';
import { render, screen, cleanup, waitFor, fireEvent, act } from '@testing-library/react';

const mod = (g, name) => ({ id: `${g}\\K\\${name}`, path: `${g}\\K\\${name}`, name, folderName: name, category: 'K', categoryTw: 'K', enabled: true, iniCount: 1, mtime: 0 });
const problem = (g) => ({ conflicts: [], issues: [{ ...mod(g, 'A'), issues: [{ text: '缺少檔案：x.dds' }], more: 0 }], updates: [], total: 1 });
let gate; // 檢查什麼時候回來由測試決定
let random;
let undoTop;
const fixed = {
  getState: async () => ({
    settings: { lastGame: 'SRMI', onboarded: true, randomOnLaunch: { SRMI: { on: random, tag: '' } } },
    games: [{ id: 'SRMI', name: '星鐵全名', short: '星鐵', available: true }, { id: 'ZZMI', name: '絕區零全名', short: '絕區零', available: true }],
  }),
  scan: async (g) => ({ modsDir: 'R', mods: [mod(g, 'A')], charDb: {}, categories: [{ name: 'K', displayName: 'K', count: 1 }] }),
  listJobs: async () => [], xxmiAvailable: async () => true, saveSettings: vi.fn(async () => {}), gameRunning: vi.fn(async () => false),
  prelaunchCheck: vi.fn((g) => new Promise((r) => { gate = () => r(problem(g)); })),
  xxmiLaunch: vi.fn(async () => {}),
  randomOutfit: vi.fn(async () => { undoTop = { id: 7, label: '隨機換裝' }; return { categories: 1, enabled: 1, disabled: 1, errors: [], picked: ['A'] }; }),
  undoPeek: vi.fn(async () => undoTop),
  undoMod: vi.fn(async () => ({ label: '隨機換裝', done: 2, errors: [] })),
  updatesGet: async () => ({ checkedAt: 0, results: {} }), modConflicts: async () => ({ pairs: [], byMod: {} }),
};
let App;
beforeAll(async () => {
  window.modhub = new Proxy(fixed, { get: (t, k) => t[k] || (String(k).startsWith('on') ? () => () => {} : () => new Promise(() => {})) });
  App = (await import('../App.jsx')).default;
});
beforeEach(() => { localStorage.clear(); vi.clearAllMocks(); random = false; undoTop = null; });
afterEach(cleanup);

const start = async () => {
  render(<App />);
  fireEvent.click(await screen.findByText('▶ 啟動星鐵'));
  await waitFor(() => expect(fixed.prelaunchCheck).toHaveBeenCalledWith('SRMI'));
};
const toZzz = async () => {
  fireEvent.click([...document.querySelectorAll('nav button.game')].find((b) => /絕區零/.test(b.textContent + b.title)));
  await screen.findByText('▶ 啟動絕區零');
};
const finish = () => act(async () => { gate(); });

describe('啟動前檢查途中切到別款', () => {
  it('不跳視窗、哪一款都不啟動，並說明', async () => {
    await start();
    await toZzz();
    await finish();
    expect(await screen.findByText('已切到別款，沒有啟動')).toBeTruthy();
    expect(document.querySelector('.modal.prelaunch')).toBeNull();
    expect(fixed.xxmiLaunch).not.toHaveBeenCalled();
    expect(fixed.undoMod).not.toHaveBeenCalled();
    expect(screen.getByText('▶ 啟動絕區零').disabled).toBe(false);
  });

  it('還在問遊戲有沒有開的時候就切走，也不啟動', async () => {
    let answer;
    fixed.gameRunning.mockImplementationOnce(() => new Promise((r) => { answer = r; }));
    render(<App />);
    fireEvent.click(await screen.findByText('▶ 啟動星鐵'));
    await toZzz();
    await act(async () => { answer(false); });
    expect(await screen.findByText('已切到別款，沒有啟動')).toBeTruthy();
    expect(fixed.prelaunchCheck).not.toHaveBeenCalled();
    expect(fixed.xxmiLaunch).not.toHaveBeenCalled();
  });

  it('已經隨機換裝：改回原本的並講明', async () => {
    random = true;
    await start();
    await toZzz();
    await finish();
    expect(await screen.findByText('已切到別款，沒有啟動。剛剛的隨機換裝已經改回原本的')).toBeTruthy();
    expect(fixed.undoMod.mock.calls).toEqual([['SRMI']]);
  });

  it('換裝之後又做了別的操作：不能復原到別的東西', async () => {
    random = true;
    await start();
    await toZzz();
    undoTop = { id: 8, label: '停用「B」' };
    await finish();
    expect(await screen.findByText(/隨機換裝已經換好，沒有改回來/)).toBeTruthy();
    expect(fixed.undoMod).not.toHaveBeenCalled();
  });

  it('換裝沒有完全改回來：說有幾個、為什麼', async () => {
    random = true;
    fixed.undoMod.mockResolvedValueOnce({ label: '隨機換裝', done: 1, errors: ['A：檔案被占用'] });
    await start();
    await toZzz();
    await finish();
    expect(await screen.findByText(/隨機換裝有 1 個沒改回來：A：檔案被占用/)).toBeTruthy();
  });
});

describe('檢查視窗開著時畫面換到別款', () => {
  it('標題、仍然啟動、以後不要檢查都是檢查過的那一款', async () => {
    for (const name of ['仍然啟動', '以後不要檢查']) {
      vi.clearAllMocks();
      localStorage.clear(); // 上一輪停在絕區零
      await start();
      await finish();
      await screen.findByText('仍然啟動');
      await toZzz();
      expect(document.querySelector('.modal.prelaunch').textContent).toContain('啟動星鐵前的檢查');
      await act(async () => { fireEvent.click(screen.getByText(name)); });
      await waitFor(() => expect(fixed.xxmiLaunch).toHaveBeenCalledTimes(1));
      expect(fixed.xxmiLaunch.mock.calls[0][0]).toBe('SRMI');
      expect(await screen.findByText(/已交給 XXMI 啟動「星鐵全名」/)).toBeTruthy();
      cleanup();
    }
  });
});

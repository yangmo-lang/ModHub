import React from 'react';
import { describe, it, expect, beforeAll, afterEach, vi } from 'vitest';
import { render, screen, cleanup, waitFor } from '@testing-library/react';

const state = {
  settings: { lastGame: 'SRMI', onboarded: true },
  games: ['SRMI', 'ZZMI'].map((id) => ({ id, name: id, short: id, available: true })),
};
// 沒特別指定的 API：訂閱回傳取消函式，其他回傳一直沒結果的 promise（分頁停在載入中即可）
const fixed = {
  getState: async () => state,
  scan: async () => ({ categories: [], mods: [] }),
  listJobs: async () => [],
  xxmiAvailable: async () => false,
  saveSettings: async () => {},
};
let App;
beforeAll(async () => {
  window.modhub = new Proxy(fixed, {
    get: (t, k) => t[k] || (String(k).startsWith('on') ? () => () => {} : () => new Promise(() => {})),
  });
  App = (await import('../App.jsx')).default;
});
afterEach(() => { cleanup(); localStorage.clear(); window.location.hash = ''; vi.restoreAllMocks(); });

const activeTab = () => document.querySelector('.viewtabs button.active')?.textContent;
const activeGame = () => document.querySelector('nav button.game.active .game-id')?.textContent;
const save = (v) => localStorage.setItem('modhub.view', v);

describe('主視窗重新建立後回到原處', () => {
  it('網址帶 #restore：回到上次的遊戲與分頁', async () => {
    window.location.hash = '#restore';
    save(JSON.stringify({ gameId: 'ZZMI', view: 'planner' }));
    render(<App />);
    await screen.findByText('本機 MOD');
    await waitFor(() => expect(activeGame()).toBe('ZZMI'));
    expect(activeTab()).toBe('養成計算');
  });

  it('一般啟動也回到上次的分頁', async () => {
    save(JSON.stringify({ gameId: 'ZZMI', view: 'planner' }));
    render(<App />);
    await screen.findByText('本機 MOD');
    await waitFor(() => expect(activeGame()).toBe('ZZMI'));
    expect(activeTab()).toBe('養成計算');
  });

  it('一般啟動不自動打開要連網的線上下載', async () => {
    save(JSON.stringify({ gameId: 'ZZMI', view: 'online' }));
    render(<App />);
    await screen.findByText('本機 MOD');
    await waitFor(() => expect(activeGame()).toBe('ZZMI'));
    expect(activeTab()).toBe('本機 MOD');
  });

  it.each(['不是 JSON', 'null', JSON.stringify({ gameId: 'NOPE', view: 'toString' })])('忽略不合法的紀錄：%s', async (bad) => {
    window.location.hash = '#restore';
    save(bad);
    render(<App />);
    await screen.findByText('本機 MOD');
    await waitFor(() => expect(activeGame()).toBe('SRMI'));
    expect(activeTab()).toBe('本機 MOD');
  });
});

describe('重開時已經解壓好的下載', () => {
  it('直接跳出安裝確認', async () => {
    const job = { id: 'j1', gameId: 'ZZMI', status: 'ready', title: '測試造型', source: 'gamebanana', fileName: 'a.zip', suggest: {}, analysis: { files: [], variants: [], nestedArchives: [], executables: [], rootName: 'a' } };
    fixed.listJobs = async () => [job];
    render(<App />);
    expect(await screen.findByRole('dialog')).toBeTruthy();
    await waitFor(() => expect(activeGame()).toBe('ZZMI'));
    fixed.listJobs = async () => [];
  });
});

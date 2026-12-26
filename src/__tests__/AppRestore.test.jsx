import React from 'react';
import { describe, it, expect, beforeAll, afterEach, vi } from 'vitest';
import { render, screen, cleanup, waitFor, fireEvent, act } from '@testing-library/react';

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

describe('安裝確認什麼時候自己跳出來', () => {
  const job = (id, extra) => ({ id, gameId: 'ZZMI', status: 'ready', title: `造型${id}`, source: 'gamebanana', fileName: 'a.zip', suggest: null, analysis: { files: [], variants: [], nestedArchives: [], executables: [], iniCount: 1, rootName: 'a' }, ...extra });
  let push;
  const start = async (list = []) => {
    fixed.listJobs = async () => list;
    fixed.onJobUpdate = (cb) => { push = (j) => act(async () => { cb(j); await new Promise((r) => setTimeout(r, 5)); }); return () => {}; };
    render(<App />);
    await screen.findByText('本機 MOD');
    await waitFor(() => expect(activeGame()).toBeTruthy());
  };
  const dialog = () => screen.queryByRole('dialog', { name: '安裝 MOD' });
  afterEach(() => { fixed.listJobs = async () => []; delete fixed.onJobUpdate; });

  it('視窗重建：沒看過的直接跳；按過「稍後」就不再跳，也不切走遊戲', async () => {
    window.location.hash = '#restore';
    await start([job('j1')]);
    await waitFor(() => expect(dialog()).toBeTruthy());
    expect(activeGame()).toBe('ZZMI');
    fireEvent.click(screen.getByText('稍後'));
    cleanup();
    save(JSON.stringify({ gameId: 'SRMI', view: 'planner' }));
    await start([job('j1')]);
    await screen.findByText(/還沒安裝，在左邊的「下載」清單/);
    expect(dialog()).toBeNull();
    expect(activeGame()).toBe('SRMI');
  });

  it('一般重開：上次留下的只提示', async () => {
    await start([job('j1'), job('j2')]);
    await screen.findByText(/有 2 個下載好的 MOD 還沒安裝/);
    expect(dialog()).toBeNull();
  });

  it('剛解壓完會跳；開著別的對話框時只提示，不搶焦點', async () => {
    await start();
    await push(job('j1'));
    await waitFor(() => expect(dialog()).toBeTruthy());
    cleanup();
    localStorage.clear(); // 剛才切到了另一個遊戲
    await start();
    fireEvent.click(screen.getByText(/⚙ 設定/));
    await screen.findByRole('dialog', { name: '設定' });
    await push(job('j2'));
    expect(dialog()).toBeNull();
    expect(screen.getByText(/「造型j2」可以安裝了/)).toBeTruthy();
    expect(activeGame()).toBe('SRMI');
  });

  it('一次更新好幾個 MOD：不一個一個跳，但每次都有交代', async () => {
    await start([job('j1', { status: 'downloading', replacePath: 'A', analysis: null, createdAt: 1000 })]);
    await push(job('j2', { replacePath: 'B', createdAt: 2000 }));
    expect(await screen.findByText(/「造型j2」下載好了，還有 1 個更新在下載/)).toBeTruthy();
    expect(dialog()).toBeNull();
    await push(job('j1', { replacePath: 'A', createdAt: 1000 }));
    expect(await screen.findByText(/2 個更新都下載好了/)).toBeTruthy();
    expect(dialog()).toBeNull();
  });

  it('一起更新的另一個失敗時，先下載好的會接著跳出來', async () => {
    await start([job('j1', { status: 'downloading', replacePath: 'A', analysis: null, createdAt: 1000 })]);
    await push(job('j2', { replacePath: 'B', createdAt: 2000 }));
    expect(dialog()).toBeNull();
    await push(job('j1', { status: 'error', error: '下架', replacePath: 'A', analysis: null, createdAt: 1000 }));
    await waitFor(() => expect(dialog()).toBeTruthy());
  });

  it('剛剛才按「稍後」的更新，也不會擋住下一個', async () => {
    localStorage.setItem('modhub.installLater', '["old"]');
    await start([job('old', { replacePath: 'A', createdAt: 1000 })]);
    await push(job('j2', { replacePath: 'B', createdAt: 2000 }));
    await waitFor(() => expect(dialog()).toBeTruthy());
  });

  it('以前按過「稍後」留著的更新，不影響之後單獨更新別的 MOD', async () => {
    await start([job('old', { replacePath: 'A', createdAt: 0 })]);
    await push(job('j2', { replacePath: 'B', createdAt: 60 * 60000 }));
    await waitFor(() => expect(dialog()).toBeTruthy());
  });
});

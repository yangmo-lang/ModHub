import React from 'react';
import { describe, it, expect, vi, beforeAll, beforeEach, afterEach } from 'vitest';
import { render, screen, cleanup, waitFor, fireEvent } from '@testing-library/react';
import { SEEN_KEY, problemKeys, saveSeen, allSeen } from '../lib/prelaunchSeen.js';

const mod = (name, category, path = `R\\${category}\\${name}`) => ({ id: path, path, name, folderName: name, category, categoryTw: category, enabled: true, iniCount: 1, mtime: 0 });
const A = mod('A', 'Kafka');
const B = mod('B', 'Kafka');
const C = mod('C', 'Firefly');
const conflict = { a: A, b: B, shared: 5, major: true };
const issue = { ...A, issues: [{ text: '缺少檔案：x.dds' }], more: 0 };
const update = { ...C, remoteVersion: '2.0' };
let result = null;
const fixed = {
  getState: async () => ({ settings: { lastGame: 'SRMI', onboarded: true }, games: [{ id: 'SRMI', name: 'SRMI', short: '星鐵', available: true }] }),
  scan: async () => ({
    modsDir: 'R', mods: [A, B, C], charDb: {},
    categories: ['Kafka', 'Firefly'].map((name) => ({ name, displayName: name, count: 1 })),
  }),
  listJobs: async () => [],
  xxmiAvailable: async () => true,
  saveSettings: async () => {},
  gameRunning: async () => false,
  prelaunchCheck: async () => result,
  xxmiLaunch: vi.fn(async () => {}),
  updatesGet: async () => ({ checkedAt: 0, results: { [C.path]: { hasUpdate: true, remoteVersion: '2.0' } } }),
  modConflicts: async () => ({ pairs: [conflict], byMod: { [A.path]: [{ ...B, major: true }], [B.path]: [{ ...A, major: true }] } }),
  modHealth: async () => ({ mods: [], libraries: [], duplicates: [], totalSize: 0, categories: [] }),
};
let App;
beforeAll(async () => {
  window.modhub = new Proxy(fixed, {
    get: (t, k) => t[k] || (String(k).startsWith('on') ? () => () => {} : () => new Promise(() => {})),
  });
  App = (await import('../App.jsx')).default;
});
beforeEach(() => { localStorage.clear(); fixed.xxmiLaunch.mockClear(); });
afterEach(cleanup);

const found = (over) => {
  const r = { conflicts: [], issues: [], updates: [], ...over };
  return { ...r, total: r.conflicts.length + r.issues.length + r.updates.length };
};
const search = () => document.querySelector('input.search');
const launch = async () => fireEvent.click(await screen.findByText('▶ 啟動星鐵'));
/** 停在別的分類、搜尋框有字，再開啟動前檢查 */
async function open(over) {
  result = found(over);
  render(<App />);
  await screen.findByText('A', { selector: '.card-title' });
  fireEvent.click([...document.querySelectorAll('.cat')].find((e) => e.textContent.includes('Firefly')));
  fireEvent.change(search(), { target: { value: 'zzz' } });
  await launch();
  await screen.findByText('先處理');
}

describe('啟動前檢查「先處理」', () => {
  it('只有衝突：清掉分類與搜尋並打開衝突視窗', async () => {
    await open({ conflicts: [conflict] });
    fireEvent.click(screen.getByText('先處理'));
    expect(await screen.findByRole('dialog', { name: 'MOD 衝突' })).toBeTruthy();
    expect(screen.queryByText('目前沒有偵測到衝突')).toBeNull();
    expect(search().value).toBe('');
    expect(document.querySelectorAll('article.card').length).toBe(3);
  });

  it('有壞掉的 MOD：打開 MOD 檢查，切分頁回來不會再跳一次', async () => {
    await open({ conflicts: [conflict], issues: [issue] });
    fireEvent.click(screen.getByText('先處理'));
    await waitFor(() => expect(document.querySelector('.modal.health')).toBeTruthy());
    fireEvent.click(document.querySelector('.modal.health').parentElement);
    fireEvent.click(screen.getByText('養成計算'));
    // 養成頁載入完，本機 MOD 才真的卸載；馬上切回來測不到
    await waitFor(() => expect(document.querySelector('.planner')).toBeTruthy());
    expect(document.querySelectorAll('article.card').length).toBe(0);
    fireEvent.click(screen.getByText('本機 MOD'));
    await waitFor(() => expect(document.querySelectorAll('article.card').length).toBe(3));
    await new Promise((r) => setTimeout(r, 100));
    expect(document.querySelector('.modal.health')).toBeNull();
  });

  it('只有更新：篩「有更新」', async () => {
    await open({ updates: [update] });
    fireEvent.click(screen.getByText('先處理'));
    await waitFor(() => expect(document.querySelector('.seg-update.active')).toBeTruthy());
    expect([...document.querySelectorAll('.card-title')].map((e) => e.textContent)).toEqual(['C']);
  });

  it('勾了「先不提醒」下次直接啟動；有新問題照常跳出全部', async () => {
    await open({ issues: [issue] });
    fireEvent.click(screen.getByLabelText('這些問題先不提醒（有新的才跳）'));
    fireEvent.click(screen.getByText('仍然啟動'));
    await waitFor(() => expect(fixed.xxmiLaunch).toHaveBeenCalledTimes(1));
    cleanup();
    render(<App />);
    await launch();
    expect(await screen.findByText('略過 1 個先前選擇不提醒的問題')).toBeTruthy();
    await waitFor(() => expect(fixed.xxmiLaunch).toHaveBeenCalledTimes(2));
    cleanup();
    result = found({ issues: [issue], updates: [update] });
    render(<App />);
    await launch();
    await screen.findByText('先處理');
    expect(screen.getByText((_t, el) => el.tagName === 'LI' && el.textContent === 'A：缺少檔案：x.dds')).toBeTruthy();
    expect(screen.getByText('C → 2.0')).toBeTruthy();
  });

  it('沒勾就每次都提醒', async () => {
    await open({ issues: [issue] });
    fireEvent.click(screen.getByText('仍然啟動'));
    expect(localStorage.getItem(SEEN_KEY)).toBeNull();
  });
});

describe('prelaunchSeen', () => {
  const r = found({ conflicts: [conflict], issues: [issue], updates: [update] });

  it('停用前綴、大小寫、衝突兩邊順序不影響識別', () => {
    const same = found({
      conflicts: [{ a: B, b: { ...A, path: 'r\\kafka\\DISABLED_a' } }],
      issues: [{ ...issue, path: 'R\\Kafka\\DISABLED_A' }],
      updates: [update],
    });
    expect(problemKeys(same)).toEqual(problemKeys(r));
  });

  it('新版本號、沒列出的問題數量變了都算新的', () => {
    saveSeen('SRMI', problemKeys(r));
    expect(allSeen('SRMI', r)).toBe(true);
    expect(allSeen('ZZMI', r)).toBe(false);
    expect(allSeen('SRMI', found({ updates: [{ ...update, remoteVersion: '3.0' }] }))).toBe(false);
    saveSeen('SRMI', problemKeys(r));
    expect(allSeen('SRMI', found({ issues: [{ ...issue, more: 2 }] }))).toBe(false);
  });

  it('修好的問題會從清單拿掉，再出現要重新提醒', () => {
    saveSeen('SRMI', problemKeys(r));
    expect(allSeen('SRMI', found({ issues: [issue] }))).toBe(true);
    expect(allSeen('SRMI', r)).toBe(false);
    expect(allSeen('SRMI', found({}))).toBe(false);
    expect(localStorage.getItem(SEEN_KEY)).toBe('{}');
  });

  it('存的內容壞掉就照常提醒', () => {
    localStorage.setItem(SEEN_KEY, '不是 JSON');
    expect(allSeen('SRMI', r)).toBe(false);
  });
});

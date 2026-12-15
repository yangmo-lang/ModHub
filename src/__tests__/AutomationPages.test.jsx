// 三套自動每日分頁（星鐵三月七小助手、終末地 MaaEnd、絕區零 OneDragon）：
// 用主程序真正的 status() 產生狀態（工具沒安裝的情況），確認畫面能顯示、按鈕狀態正確
import React from 'react';
import { createRequire } from 'node:module';
import { describe, it, expect, vi, beforeAll, afterAll, afterEach } from 'vitest';
import { render, screen, cleanup, fireEvent } from '@testing-library/react';

const require = createRequire(import.meta.url);
const stops = [];
/** 用假的 ipcMain 註冊主程序模組，拿到 IPC 處理函式 */
function backend(file, settings) {
  const handlers = {};
  const ctx = {
    getSettings: () => settings, saveSettings: () => {}, emit: () => {}, xxmiRoot: () => '', zzzUids: () => [],
    shell: { openPath: async () => '' }, startElevated: async () => {},
  };
  const api = require(file).register({ handle: (ch, fn) => { handlers[ch] = fn; } }, ctx);
  if (api?.stop) stops.push(api.stop);
  return (ch, ...a) => handlers[ch]({}, ...a);
}

const fixed = {};
const api = new Proxy(fixed, {
  get: (t, k) => {
    if (k in t) return t[k];
    if (typeof k === 'string' && /^on[A-Z]/.test(k)) return () => () => {};
    return async () => ({});
  },
});

let M7aDaily; let MaaEndDaily; let AutoDaily;
beforeAll(async () => {
  const m7a = backend('../../electron/m7a-main.cjs', { m7aRoot: '/nope/m7a' });
  const me = backend('../../electron/maaend-main.cjs', { meRoot: '/nope/maaend' });
  const od = backend('../../electron/onedragon-main.cjs', { odRoot: '/nope/od' });
  Object.assign(fixed, {
    m7aStatus: vi.fn(async () => m7a('m7a:status')),
    meStatus: vi.fn(async () => me('me:status')),
    odStatus: vi.fn(async () => od('od:status')),
    m7aRun: vi.fn(async () => ({})),
    elevStatus: vi.fn(async () => ({ supported: false, tasks: [] })),
    saveSettings: vi.fn(async () => ({})),
  });
  window.modhub = api;
  M7aDaily = (await import('../M7aDaily.jsx')).default;
  MaaEndDaily = (await import('../MaaEndDaily.jsx')).default;
  AutoDaily = (await import('../AutoDaily.jsx')).default;
});
afterEach(() => cleanup());
afterAll(() => { for (const stop of stops) stop(); });

describe('自動每日分頁（工具沒安裝）', () => {
  it('三月七小助手：顯示說明，執行按鈕不能按', async () => {
    render(<M7aDaily showToast={() => {}} />);
    const btn = await screen.findByRole('button', { name: /執行三月七小助手/ });
    expect(btn.disabled).toBe(true);
    expect(screen.getByText(/March7thAssistant（GPL-3.0）|GPL-3.0/, { exact: false })).toBeTruthy();
  });

  it('MaaEnd：沒有實例時不能執行', async () => {
    render(<MaaEndDaily showToast={() => {}} />);
    const btn = await screen.findByRole('button', { name: /執行 MaaEnd/ });
    expect(btn.disabled).toBe(true);
  });

  it('OneDragon：顯示設定區塊，改資料夾會存設定', async () => {
    render(<AutoDaily showToast={() => {}} />);
    const input = await screen.findByPlaceholderText(/OneDragon 資料夾/);
    fireEvent.change(input, { target: { value: ' D:\\OD ' } });
    fireEvent.blur(input);
    expect(fixed.saveSettings).toHaveBeenCalledWith({ odRoot: 'D:\\OD' });
  });
});

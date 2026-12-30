import React from 'react';
import { describe, it, expect, vi, beforeAll, afterEach } from 'vitest';
import { render, screen, fireEvent, cleanup, act } from '@testing-library/react';

const MAP = { url: 'https://www.zmdmap.com/', name: '終末地互動地圖', site: 'zmdmap.com' };
const api = { mapsList: vi.fn(async () => ({ EFMI: MAP })), openExternal: vi.fn(async () => {}) };
let MapView;
beforeAll(async () => {
  window.modhub = api;
  MapView = (await import('../MapView.jsx')).default;
});
afterEach(() => { cleanup(); vi.clearAllMocks(); vi.useRealTimers(); hide(false); });

let hidden = false;
const hide = (v) => { hidden = v; };
Object.defineProperty(document, 'hidden', { configurable: true, get: () => hidden });
const setHidden = (v) => act(async () => { hide(v); document.dispatchEvent(new Event('visibilitychange')); });
const open = async (compact) => {
  const r = render(<MapView gameId="EFMI" compact={compact} />);
  await act(async () => {});
  return { ...r, web: () => r.container.querySelector('webview') };
};
const emit = (wv, type, props) => act(async () => { wv.dispatchEvent(Object.assign(new Event(type), props)); });

describe('內嵌地圖', () => {
  it('網頁當掉：講出來，可以重新載入；正常結束不算', async () => {
    const { web } = await open();
    web().reload = vi.fn();
    await emit(web(), 'render-process-gone', { details: { reason: 'clean-exit' } });
    expect(screen.queryByRole('alert')).toBeNull();
    await emit(web(), 'render-process-gone', { details: { reason: 'crashed' } });
    expect(screen.getByRole('alert').textContent).toContain('網頁當掉了');
    expect(screen.queryByText('載入中…')).toBeNull();
    fireEvent.click(screen.getByText('重新載入'));
    expect(web().reload).toHaveBeenCalled();
    await emit(web(), 'did-start-loading');
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('面板收起 10 分鐘就放掉網頁，再叫出時回到原本那一頁；換頁時不會重新載入', async () => {
    vi.useFakeTimers();
    const { web } = await open(true);
    const first = web();
    await emit(first, 'did-navigate', { url: 'https://www.zmdmap.com/map/2' });
    await emit(first, 'did-navigate-in-page', { url: 'https://ads.example/', isMainFrame: false });
    expect(web()).toBe(first);
    await setHidden(true);
    await act(async () => { vi.advanceTimersByTime(9 * 60000); });
    await setHidden(false);
    await act(async () => { vi.advanceTimersByTime(9 * 60000); });
    expect(web()).toBe(first);
    expect(first.getAttribute('src')).toBe(MAP.url);
    await setHidden(true);
    await act(async () => { vi.advanceTimersByTime(10 * 60000); });
    expect(web()).toBeNull();
    await setHidden(false);
    expect(web().getAttribute('src')).toBe('https://www.zmdmap.com/map/2');
  });

  it('主視窗的地圖不放掉', async () => {
    vi.useFakeTimers();
    const { web } = await open(false);
    await setHidden(true);
    await act(async () => { vi.advanceTimersByTime(60 * 60000); });
    expect(web()).not.toBeNull();
  });

  it('瀏覽器打不開：面板裡自己顯示原因（主視窗有共用的提示）', async () => {
    api.openExternal.mockRejectedValue(new Error("Error invoking remote method 'shell:openExternal': Error: 不允許開啟這個網址"));
    await open(true);
    await act(async () => { fireEvent.click(screen.getByText('在瀏覽器開啟')); });
    expect(screen.getByRole('alert').textContent).toBe('不允許開啟這個網址');
    cleanup();
    await open(false);
    await act(async () => { fireEvent.click(screen.getByText('在瀏覽器開啟')); });
    expect(screen.queryByRole('alert')).toBeNull();
  });
});

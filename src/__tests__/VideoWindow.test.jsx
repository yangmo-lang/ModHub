import React from 'react';
import { describe, it, expect, vi, beforeAll, afterEach } from 'vitest';
import { render, screen, fireEvent, cleanup, act } from '@testing-library/react';

const cbs = {};
const state = {
  opacity: 0.9, locked: false, only: false, playing: false, hotkeyErrors: {},
  hotkeys: { toggle: 'Alt+V', play: 'Alt+P', back: 'Alt+[', forward: 'Alt+]', lock: 'Alt+;' },
  sites: [
    { id: 'youtube', name: 'YouTube', home: 'https://www.youtube.com/', search: 'https://www.youtube.com/results?search_query={q}' },
    { id: 'bilibili', name: 'Bilibili', home: 'https://www.bilibili.com/', search: 'https://search.bilibili.com/all?keyword={q}' },
  ],
};
const on = (name) => vi.fn((cb) => { cbs[name] = cb; return () => {}; });
const api = {
  getState: vi.fn(async () => ({ settings: {} })),
  videoState: vi.fn(async () => state),
  onVideoState: on('state'), onVideoShow: on('show'), onVideoHover: on('hover'), onVideoNote: on('note'),
  videoHide: vi.fn(), videoClose: vi.fn(), videoSize: vi.fn(), videoSet: vi.fn(),
  videoLock: vi.fn(async () => {}), videoType: vi.fn(),
  videoControl: vi.fn(async () => ({ ok: true })),
  openExternal: vi.fn(),
};
const yt = (q) => `https://www.youtube.com/results?search_query=${encodeURIComponent(q)}`;
const bili = (q) => `https://search.bilibili.com/all?keyword=${encodeURIComponent(q)}`;
let VideoWindow;
beforeAll(async () => {
  window.modhub = api;
  VideoWindow = (await import('../VideoWindow.jsx')).default;
});
afterEach(() => {
  cleanup(); vi.clearAllMocks(); vi.useRealTimers(); localStorage.clear();
});

/** 打開並回傳 webview（jsdom 沒有它的方法，補上假的） */
const open = async (gameId = 'SRMI') => {
  const r = render(<VideoWindow />);
  await act(async () => {});
  await act(async () => { cbs.show({ gameId }); });
  const wv = r.container.querySelector('webview');
  Object.assign(wv, { loadURL: vi.fn(async () => {}), canGoBack: () => true, goBack: vi.fn() });
  await act(async () => { wv.dispatchEvent(new Event('dom-ready')); });
  return { ...r, wv };
};
const emit = (wv, type, props) => act(async () => { wv.dispatchEvent(Object.assign(new Event(type), props)); });
const push = (patch) => act(async () => { cbs.state({ ...state, ...patch }); });
const input = () => screen.getByLabelText('搜尋攻略影片，或貼上網址');
const enter = async (text, more) => {
  await act(async () => { fireEvent.change(input(), { target: { value: text } }); });
  await act(async () => { fireEvent.keyDown(input(), { key: 'Enter', ...more }); });
};

describe('攻略影片視窗', () => {
  it('第一次打開搜尋這款遊戲的攻略，用自己的分區', async () => {
    const { wv } = await open();
    expect(wv.getAttribute('src')).toBe(yt('崩壞：星穹鐵道 攻略'));
    expect(wv.getAttribute('partition')).toBe('persist:modhub-video');
    expect(window.__vwReady).toBe(true);
  });

  it('打開上次看的影片；看別的影片會記起來，搜尋頁不記', async () => {
    localStorage.setItem('modhub.video', JSON.stringify({ SRMI: { site: 'bilibili', url: 'https://www.bilibili.com/video/BV1xx411c7mD' } }));
    const { wv } = await open();
    expect(wv.getAttribute('src')).toBe('https://www.bilibili.com/video/BV1xx411c7mD');
    await emit(wv, 'did-navigate-in-page', { url: 'https://www.bilibili.com/video/BV2xx411c7mD', isMainFrame: true });
    await emit(wv, 'did-navigate', { url: bili('x') });
    expect(JSON.parse(localStorage.getItem('modhub.video')).SRMI).toEqual({ site: 'bilibili', url: 'https://www.bilibili.com/video/BV2xx411c7mD' });
  });

  it('切換網站、搜尋、貼網址都走 loadURL，不換掉 webview；選字中的 Enter 不算', async () => {
    const { wv, container } = await open('ZZMI');
    await act(async () => { fireEvent.click(screen.getByText('Bilibili')); });
    expect(wv.loadURL).toHaveBeenLastCalledWith(bili('绝区零 攻略'));
    await enter('星見雅', { isComposing: true });
    expect(wv.loadURL).toHaveBeenCalledTimes(1);
    await enter('星見雅');
    expect(wv.loadURL).toHaveBeenLastCalledWith(bili('星見雅'));
    await enter('youtu.be/abc');
    expect(wv.loadURL).toHaveBeenLastCalledWith('https://youtu.be/abc');
    await enter('https://example.com');
    expect(screen.getByText('只能看 YouTube 和 Bilibili')).toBeTruthy();
    expect(wv.loadURL).toHaveBeenCalledTimes(3);
    await push({ only: true });
    await push({ locked: true });
    expect(container.querySelector('webview')).toBe(wv);
    expect(wv.getAttribute('src')).toBe(yt('絕區零 攻略'));
  });

  it('換了遊戲不打斷正在看的，按小按鈕才換', async () => {
    const { wv } = await open();
    await act(async () => { cbs.show({ gameId: 'GIMI' }); });
    expect(wv.loadURL).not.toHaveBeenCalled();
    await act(async () => { fireEvent.click(screen.getByText('看原神的攻略')); });
    expect(wv.loadURL).toHaveBeenLastCalledWith(yt('原神 攻略'));
    expect(screen.queryByText('看原神的攻略')).toBeNull();
  });

  it('選單：點別的地方、焦點移到網頁就收起，點選單裡面不收', async () => {
    const { container, wv } = await open();
    const more = () => act(async () => { fireEvent.click(screen.getByLabelText('更多')); });
    const menu = () => container.querySelector('.vw-menu');
    await more();
    await act(async () => { fireEvent.pointerDown(screen.getByText('快捷鍵一覽')); });
    expect(menu()).toBeTruthy();
    await act(async () => { fireEvent.pointerDown(input()); });
    expect(menu()).toBeNull();
    await more();
    await act(async () => { fireEvent.blur(window); });
    expect(menu()).toBeNull();
    await act(async () => { fireEvent.pointerDown(screen.getByLabelText('更多')); });
    await more();
    expect(menu()).toBeTruthy();
    expect(container.querySelector('webview')).toBe(wv);
  });

  it('播放控制：失敗要說原因；選單裡的透明度、大小、鎖定、瀏覽器開啟', async () => {
    await open();
    await act(async () => { fireEvent.click(screen.getByLabelText('播放／暫停')); });
    expect(api.videoControl).toHaveBeenLastCalledWith('play');
    api.videoControl.mockResolvedValueOnce({ ok: false, message: '這一頁沒有影片' });
    await act(async () => { fireEvent.click(screen.getByLabelText('退 5 秒')); });
    expect(screen.getByText('這一頁沒有影片')).toBeTruthy();
    const more = () => act(async () => { fireEvent.click(screen.getByLabelText('更多')); });
    await more();
    await act(async () => { fireEvent.change(screen.getByRole('slider'), { target: { value: '50' } }); });
    expect(api.videoSet).toHaveBeenCalledWith({ opacity: 0.5 });
    fireEvent.click(screen.getByText('大'));
    expect(api.videoSize).toHaveBeenCalledWith('l');
    await act(async () => { fireEvent.click(screen.getByText('在瀏覽器開啟')); });
    expect(api.openExternal).toHaveBeenCalledWith(yt('崩壞：星穹鐵道 攻略'));
    api.videoLock.mockRejectedValueOnce(new Error('快捷鍵沒註冊成功'));
    await more();
    await act(async () => { fireEvent.click(screen.getByText(/鎖定（滑鼠穿過）/)); });
    expect(api.videoLock).toHaveBeenCalledWith(true);
    expect(screen.getByText('快捷鍵沒註冊成功')).toBeTruthy();
  });

  it('只看影片：工具列露出 2 秒後收起，滑鼠到上緣才出現；快捷鍵失敗的原因也看得到', async () => {
    const { container } = await open();
    vi.useFakeTimers();
    const chrome = container.querySelector('.vw-chrome');
    const away = () => chrome.classList.contains('away');
    expect(away()).toBe(false);
    await push({ only: true });
    expect(away()).toBe(false);
    expect(screen.getByText('Alt+P')).toBeTruthy();
    await act(async () => { vi.advanceTimersByTime(2000); });
    expect(away()).toBe(true);
    await act(async () => { cbs.hover({ top: true }); });
    expect(away()).toBe(false);
    await act(async () => { cbs.hover({ top: false }); });
    expect(away()).toBe(true);
    await act(async () => { cbs.note({ message: '廣告播放中不能快轉' }); });
    expect(away()).toBe(false);
    expect(screen.getByText('廣告播放中不能快轉')).toBeTruthy();
  });

  it('暫停和關閉時記住看到哪裡；沒註冊成功的快捷鍵不顯示成能用', async () => {
    const { container } = await open();
    const wv = container.querySelector('webview');
    const url = 'https://www.youtube.com/watch?v=abc';
    wv.executeJavaScript = vi.fn(async () => [url, 194.7, 600]);
    await act(async () => { fireEvent(wv, new Event('dom-ready')); });
    await push({ playing: true });
    await push({ playing: false });
    expect(JSON.parse(localStorage.getItem('modhub.video')).SRMI.url).toBe(`${url}&t=194`);
    wv.executeJavaScript.mockResolvedValue([url, 300, 600]);
    await push({ hotkeyErrors: { play: '可能已被其他程式佔用' } });
    expect(screen.getByLabelText('播放／暫停').title).toBe('播放／暫停');
    await act(async () => { fireEvent.click(screen.getByLabelText('關閉')); });
    expect(JSON.parse(localStorage.getItem('modhub.video')).SRMI.url).toBe(`${url}&t=300`);
    expect(api.videoClose).toHaveBeenCalled();
  });

  it('收起 10 分鐘後放掉網頁，叫回來從原本的影片接著播；彈幕開關只在 B 站出現', async () => {
    const { container } = await open();
    const url = 'https://www.bilibili.com/video/BV1xx411c7mD/';
    const wv = container.querySelector('webview');
    wv.executeJavaScript = vi.fn(async () => [url, 90, 600]);
    await act(async () => { fireEvent.click(screen.getByLabelText('更多')); });
    expect(screen.queryByText(/顯示彈幕/)).toBeNull();
    await act(async () => { wv.dispatchEvent(Object.assign(new Event('did-navigate'), { url })); });
    await act(async () => { fireEvent.click(screen.getByRole('checkbox')); });
    expect(api.videoSet).toHaveBeenCalledWith({ danmaku: true });
    vi.useFakeTimers();
    await push({ visible: false });
    await act(async () => { await vi.advanceTimersByTimeAsync(9 * 60000); });
    expect(container.querySelector('webview')).toBe(wv);
    await act(async () => { await vi.advanceTimersByTimeAsync(61000); });
    expect(container.querySelector('webview')).toBeNull();
    await push({ visible: true });
    expect(container.querySelector('webview').getAttribute('src')).toBe(`${url}?t=90`);
  });

  it('鎖定：沒有工具列，提示 3 秒後消失', async () => {
    const { container } = await open();
    vi.useFakeTimers();
    await push({ locked: true });
    expect(container.querySelector('.vw-bar')).toBeNull();
    expect(screen.getByRole('status').textContent).toBe('已鎖定，按 Alt+; 解除');
    await act(async () => { vi.advanceTimersByTime(3000); });
    expect(screen.queryByRole('status')).toBeNull();
  });

  it('載入失敗可以重試', async () => {
    const { wv } = await open();
    await emit(wv, 'did-fail-load', { isMainFrame: true, errorCode: -105, errorDescription: 'ERR_NAME', validatedURL: 'https://youtu.be/a' });
    expect(screen.getByText(/網頁載入失敗/)).toBeTruthy();
    await act(async () => { fireEvent.click(screen.getByText('重試')); });
    expect(wv.loadURL).toHaveBeenLastCalledWith('https://youtu.be/a');
    expect(screen.queryByText(/網頁載入失敗/)).toBeNull();
  });

  it('還沒載完就當掉（不會再有 dom-ready）：重試也能直接載入', async () => {
    const { container } = render(<VideoWindow />);
    await act(async () => {});
    await act(async () => { cbs.show({ gameId: 'SRMI' }); });
    const wv = container.querySelector('webview');
    wv.loadURL = vi.fn(() => Promise.resolve());
    await emit(wv, 'render-process-gone', { details: { reason: 'oom' } });
    await act(async () => { fireEvent.click(screen.getByText('重試')); });
    expect(wv.loadURL).toHaveBeenCalledTimes(1);
  });

  it('影片網頁當掉：講出來，重試回到剛才看到的地方', async () => {
    const url = 'https://www.youtube.com/watch?v=abc';
    const { wv } = await open();
    await emit(wv, 'did-navigate', { url });
    localStorage.setItem('modhub.video', JSON.stringify({ SRMI: { site: 'youtube', url: `${url}&t=90` } }));
    await emit(wv, 'render-process-gone', { details: { reason: 'oom' } });
    expect(screen.getByText(/影片網頁當掉了/)).toBeTruthy();
    await act(async () => { fireEvent.click(screen.getByText('重試')); });
    expect(wv.loadURL).toHaveBeenLastCalledWith(`${url}&t=90`);
    expect(screen.queryByText(/影片網頁當掉了/)).toBeNull();
  });
});

import React from 'react';
import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import { render, screen, fireEvent, cleanup, act } from '@testing-library/react';

let stageCb;
let progressCb;
const api = {
  xStatus: vi.fn(() => Promise.resolve({ found: 'C:\\X', n: 1 })),
  onXProgress: vi.fn((cb) => { progressCb = cb; return () => {}; }),
  onXStage: vi.fn((cb) => { stageCb = cb; return () => {}; }),
  xRun: vi.fn(() => Promise.reject(new Error('主視窗會提示'))),
  xDownload: vi.fn(() => Promise.resolve({ path: 'D:\\dl\\x.zip' })),
  saveSettings: vi.fn(() => Promise.resolve()),
};
window.modhub = api;
const { default: useAutomationTool } = await import('../useAutomationTool.js');

const TOOL = { status: 'xStatus', onProgress: 'onXProgress', onStage: 'onXStage', run: 'xRun', download: 'xDownload', downloadedMsg: (p) => `好了 ${p}` };
function Probe() {
  const t = useAutomationTool(TOOL);
  if (!t.st) return <span>loading</span>;
  return (
    <div>
      <span data-testid="found">{t.st.found}</span>
      <span data-testid="msg">{t.msg}</span>
      <span data-testid="stage">{t.stage || ''}</span>
      <span data-testid="pt">{t.progressText}</span>
      <button disabled={t.starting} onClick={t.run}>run</button>
      <button onClick={t.download}>dl</button>
      <button onClick={() => t.save({ n: 2 })}>save</button>
    </div>
  );
}

beforeEach(() => vi.clearAllMocks());
afterEach(cleanup);

describe('useAutomationTool', () => {
  it('讀狀態、階段事件、執行時按鈕停用', async () => {
    render(<Probe />);
    expect((await screen.findByTestId('found')).textContent).toBe('C:\\X');
    act(() => stageCb({ stage: 'waiting' }));
    expect(screen.getByTestId('stage').textContent).toBe('waiting');
    expect(screen.getByText('run').disabled).toBe(true);
    act(() => stageCb(null));
    await act(async () => { fireEvent.click(screen.getByText('run')); });
    expect(api.xRun).toHaveBeenCalled();
  });

  it('下載完成顯示訊息；存設定後重讀狀態', async () => {
    render(<Probe />);
    await screen.findByTestId('found');
    await act(async () => { fireEvent.click(screen.getByText('dl')); });
    expect(screen.getByTestId('msg').textContent).toBe('好了 D:\\dl\\x.zip');
    await act(async () => { fireEvent.click(screen.getByText('save')); });
    expect(api.saveSettings).toHaveBeenCalledWith({ n: 2 });
    expect(api.xStatus.mock.calls.length).toBeGreaterThanOrEqual(2);
  });

  it('下載進度文字', async () => {
    let resolve;
    api.xDownload.mockImplementationOnce(() => new Promise((r) => { resolve = r; }));
    render(<Probe />);
    await screen.findByTestId('found');
    act(() => { fireEvent.click(screen.getByText('dl')); });
    act(() => progressCb({ received: 50, total: 200 }));
    expect(screen.getByTestId('pt').textContent).toBe('下載中 25%');
    await act(async () => resolve({ cancelled: true }));
    expect(screen.getByTestId('pt').textContent).toBe('');
  });
});

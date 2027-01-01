import React from 'react';
import { describe, it, expect, vi, beforeAll, afterEach } from 'vitest';
import { render, screen, fireEvent, cleanup, act } from '@testing-library/react';

const JOB = { id: 'j1', source: 'cn', target: 'asia', status: 'running', progress: '藍圖正在審核…', outputCode: '', error: '', name: '谷地電池', hasPreview: false, createdAt: 1796462954000 };
const api = {
  bpConvStatus: vi.fn(async () => ({ asia: { total: 9, available: 8, frozen: 1 } })),
  bpConvHistory: vi.fn(async () => []),
  bpConvSubmit: vi.fn(async () => JOB),
  bpConvJob: vi.fn(async () => ({ ...JOB, status: 'succeeded', progress: '已取得藍圖碼', outputCode: 'EFO01zzz' })),
  bpConvStartPreview: vi.fn(async () => 'p1'),
  bpConvPreview: vi.fn(async () => ({ status: 'ready', blueprint: { name: '谷地電池', desc: '', width: 20, depth: 12, nodes: 3 } })),
  bpConvJobPreview: vi.fn(),
  bpConvRecent: vi.fn(async () => []),
  bpConvForget: vi.fn(async () => true),
  openExternal: vi.fn(),
};
let BlueprintConvert, checkInput;
beforeAll(async () => {
  window.modhub = api;
  ({ default: BlueprintConvert, checkInput } = await import('../BlueprintConvert.jsx'));
});
afterEach(() => { cleanup(); vi.clearAllMocks(); vi.useRealTimers(); localStorage.clear(); });

describe('BlueprintConvert', () => {
  it('檢查藍圖碼開頭與伺服器', () => {
    expect(checkInput('cn', 'asia', 'EF01abc')).toBe('');
    expect(checkInput('cn', 'cn', 'EF01abc')).toMatch(/不同/);
    expect(checkInput('cn', 'asia', '')).toMatch(/貼上/);
    expect(checkInput('asia', 'cn', 'EF01abc')).toMatch(/EFO01 開頭/);
  });

  it('貼上亞服的碼自動改來源；送出後追蹤到完成並顯示新藍圖碼', async () => {
    render(<BlueprintConvert showToast={() => {}} />);
    expect(await screen.findByText(/亞服轉換帳號：可用 8 \/ 9 個，凍結 1 個/)).toBeTruthy();
    const input = screen.getByLabelText('國服藍圖碼');
    fireEvent.change(input, { target: { value: 'EFO01abc' } });
    expect(screen.getByLabelText('來源伺服器').value).toBe('asia');
    expect(screen.getByLabelText('目標伺服器').value).toBe('cn');
    fireEvent.change(input, { target: { value: 'EF01abc' } });
    expect(screen.getByLabelText('來源伺服器').value).toBe('cn');

    vi.useFakeTimers({ shouldAdvanceTime: true });
    fireEvent.click(screen.getByText('轉換'));
    expect(await screen.findByText('藍圖正在審核…')).toBeTruthy();
    expect(api.bpConvSubmit).toHaveBeenCalledWith({ source: 'cn', target: 'asia', code: 'EF01abc' });
    await act(async () => { await vi.advanceTimersByTimeAsync(3100); });
    expect(await screen.findByText('EFO01zzz')).toBeTruthy();
    expect(api.bpConvJob).toHaveBeenCalledWith('j1');
  });

  it('預覽顯示名稱與大小，格式錯誤不送出', async () => {
    render(<BlueprintConvert showToast={() => {}} prefill={{ code: 'EF01abc', source: 'cn' }} />);
    fireEvent.click(screen.getByText('預覽'));
    expect(await screen.findByText(/20 × 12 · 3 個設施/)).toBeTruthy();
    expect(screen.getByText('轉換到亞服')).toBeTruthy();
    fireEvent.change(screen.getByLabelText('國服藍圖碼'), { target: { value: 'EF01 a' } });
    fireEvent.click(screen.getByText('轉換'));
    expect(screen.getByText(/格式不對/)).toBeTruthy();
    expect(api.bpConvSubmit).not.toHaveBeenCalled();
  });
});

describe('BlueprintConvert 貼上整段文字', () => {
  const paste = (text) => fireEvent.paste(screen.getByLabelText(/藍圖碼$/), { clipboardData: { getData: () => text } });
  const A = 'EFO013Eo0Oo42ua450579';
  const B = 'EFO01abcDEF123456';
  afterEach(async () => { (await import('../lib/convertQueue.js')).convertQueue.clear(); });

  it('只有一個碼：只放進那個碼並自動改來源', () => {
    render(<BlueprintConvert showToast={() => {}} />);
    paste(`分享码${A} 请复制`);
    expect(screen.getByLabelText(/藍圖碼$/).value).toBe(A);
    expect(screen.getByLabelText('來源伺服器').value).toBe('asia');
    expect(screen.queryByText(/排隊轉換 /)).toBeNull();
  });

  it('多個碼：排隊（混到另一邊的略過），開始後停用單一轉換', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const toast = vi.fn();
    render(<BlueprintConvert showToast={toast} />);
    paste(`[甲]${A}\n[乙]${B}\nEF013Eo0Oo42ua450579`);
    expect(screen.getByText('排隊轉換 亞服 → 國服')).toBeTruthy();
    expect(screen.getByText('甲')).toBeTruthy();
    expect(toast).toHaveBeenCalledWith(expect.stringMatching(/略過 1 個/), 'error');
    fireEvent.change(screen.getByLabelText('來源伺服器'), { target: { value: 'eu' } });
    expect(screen.getByText('排隊轉換 歐美服 → 國服')).toBeTruthy();
    await act(async () => { fireEvent.click(screen.getByText('開始轉換（2）')); });
    expect(api.bpConvSubmit).toHaveBeenCalledWith({ source: 'eu', target: 'cn', code: A, queued: true });
    expect(screen.getByText('轉換').disabled).toBe(true);
    fireEvent.click(screen.getByText('停止'));
    await act(async () => { await vi.advanceTimersByTimeAsync(3100); });
    expect(api.bpConvSubmit).toHaveBeenCalledTimes(1);
    expect(screen.getByText('完成 1／2')).toBeTruthy();
    expect(toast).toHaveBeenCalledWith('已停止');
  });
});

describe('BlueprintConvert 追蹤與紀錄', () => {
  const OLD = { ...JOB, id: 'old', status: 'succeeded', progress: '完成', outputCode: 'EFO01old', name: '舊藍圖' };

  it('改了藍圖碼，舊的預覽收掉（不能拿舊碼去轉換）', async () => {
    render(<BlueprintConvert showToast={() => {}} prefill={{ code: 'EF01abc', source: 'cn' }} />);
    fireEvent.click(screen.getByText('預覽'));
    expect(await screen.findByText('轉換到亞服')).toBeTruthy();
    fireEvent.change(screen.getByLabelText('國服藍圖碼'), { target: { value: 'EF01other' } });
    expect(screen.queryByText('轉換到亞服')).toBeNull();
  });

  it('追蹤中查看舊紀錄，畫面不會被搶回去；完成時照樣通知', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    api.bpConvHistory.mockResolvedValue([JOB, OLD]);
    const toast = vi.fn();
    render(<BlueprintConvert showToast={toast} />);
    fireEvent.click(await screen.findByText('查看'));
    await act(async () => { await vi.advanceTimersByTimeAsync(3100); });
    expect(api.bpConvJob).toHaveBeenCalledWith('j1');
    expect(screen.queryByText('EFO01zzz')).toBeNull();
    expect(screen.getAllByText('EFO01old').length).toBe(2); // 卡片與紀錄各一
    expect(toast).toHaveBeenCalledWith(expect.stringMatching(/轉換完成/));
    api.bpConvHistory.mockResolvedValue([]);
  });

  it('只看失敗時清除失敗：回到全部，成功的紀錄還看得到', async () => {
    const ok = { ...JOB, id: 'ok', status: 'succeeded', name: '成功那筆', outputCode: 'EFO01ok' };
    const bad = { ...JOB, id: 'bad', status: 'failed', name: '失敗那筆' };
    api.bpConvHistory.mockResolvedValueOnce([ok, bad]).mockResolvedValueOnce([ok]);
    render(<BlueprintConvert showToast={() => {}} />);
    fireEvent.click(await screen.findByText('失敗 1'));
    expect(screen.queryByText(/成功那筆/)).toBeNull();
    fireEvent.click(screen.getByText(/清除失敗/));
    expect(await screen.findByText(/成功那筆/)).toBeTruthy();
    expect(screen.queryByText(/失敗那筆/)).toBeNull();
  });

  it('移除追蹤中的紀錄後不再查進度', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    api.bpConvHistory.mockResolvedValueOnce([JOB]);
    render(<BlueprintConvert showToast={() => {}} />);
    fireEvent.click(await screen.findByText('移除'));
    await act(async () => { await vi.advanceTimersByTimeAsync(10000); });
    expect(api.bpConvJob).not.toHaveBeenCalled();
    expect(screen.queryByText('藍圖正在審核…')).toBeNull();
  });
});

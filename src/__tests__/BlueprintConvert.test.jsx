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
    const input = screen.getByPlaceholderText(/國服藍圖碼/);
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
    fireEvent.change(screen.getByPlaceholderText(/國服藍圖碼/), { target: { value: 'EF01 a' } });
    fireEvent.click(screen.getByText('轉換'));
    expect(screen.getByText(/格式不對/)).toBeTruthy();
    expect(api.bpConvSubmit).not.toHaveBeenCalled();
  });
});

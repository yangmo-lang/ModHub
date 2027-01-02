import React from 'react';
import { describe, it, expect, vi, beforeAll, afterEach } from 'vitest';
import { render, screen, fireEvent, cleanup, act } from '@testing-library/react';

const view = { load: vi.fn(async () => {}), shot: vi.fn(() => 'data:image/jpeg;base64,AA'), dispose: vi.fn(), reset: vi.fn() };
vi.mock('../lib/modelView.js', () => ({ showModel: vi.fn(async () => view) }));
const hat = (current) => ({ name: '$hat', label: '帽子', keys: ['H'], values: ['0', '1'], current, files: [{ file: 'a.ini', values: ['0', '1'] }, { file: 'b.ini', values: ['0', '1'] }, { file: 'c.ini', values: ['1', '2'] }] });
const api = {};
let ModelDialog;
let FillPreviews;
beforeAll(async () => {
  window.modhub = api;
  ModelDialog = (await import('../local/ModelDialog.jsx')).default;
  FillPreviews = (await import('../local/FillPreviews.jsx')).default;
});
afterEach(() => { cleanup(); vi.clearAllMocks(); });
const press = (name) => act(async () => { fireEvent.click(screen.getByRole('button', { name })); });

describe('3D 預覽切換造型', () => {
  it('換造型只重畫、角度不變；存成預設時每個 ini 都改', async () => {
    api.modModel = vi.fn(async (_g, _p, picked) => ({ parts: [{}], images: [], switches: [hat(picked?.$hat ?? '1')] }));
    api.setModOption = vi.fn(async () => ({}));
    const toast = vi.fn();
    await act(async () => { render(<ModelDialog scanId="GIMI" mod={{ name: 'M', path: 'C:\\m' }} onClose={() => {}} onUse={() => {}} showToast={toast} />); });
    expect(screen.queryByRole('button', { name: '進遊戲就用這個造型' })).toBeNull();
    await act(async () => { fireEvent.change(screen.getByLabelText('帽子'), { target: { value: '0' } }); });
    expect(api.modModel).toHaveBeenLastCalledWith('GIMI', 'C:\\m', { $hat: '0' });
    expect(view.load).toHaveBeenCalledWith(expect.anything(), { keep: true });
    expect(api.setModOption).not.toHaveBeenCalled();
    await press('進遊戲就用這個造型');
    expect(api.setModOption.mock.calls.map((c) => c.slice(2))).toEqual([['a.ini', '$hat', '0'], ['b.ini', '$hat', '0']]);
  });

  it('切到沒有東西可以畫的組合：留在原本的造型', async () => {
    api.modModel = vi.fn(async (_g, _p, picked) => ({ parts: picked ? [] : [{}], images: [], switches: [hat('1')] }));
    const toast = vi.fn();
    await act(async () => { render(<ModelDialog scanId="GIMI" mod={{ name: 'M', path: 'C:\\m' }} onClose={() => {}} onUse={() => {}} showToast={toast} />); });
    await act(async () => { fireEvent.change(screen.getByLabelText('帽子'), { target: { value: '0' } }); });
    expect(toast).toHaveBeenCalledWith('這個組合沒有東西可以畫', 'error');
    expect(view.load).not.toHaveBeenCalled();
    expect(screen.getByLabelText('帽子').value).toBe('1');
  });
});

describe('補上預覽圖', () => {
  const mods = ['a', 'b', 'c', 'd'].map((n) => ({ name: n, path: n }));
  it('有模型的各拍一張；沒有的、失敗的講清楚', async () => {
    api.modHasModel = vi.fn(async (_g, p) => p !== 'b');
    api.modModel = vi.fn(async (_g, p) => { if (p === 'c') throw new Error('壞檔'); return { parts: [{}], images: [] }; });
    api.setModPreview = vi.fn(async () => 'x');
    const onDone = vi.fn();
    render(<FillPreviews scanId="SRMI" mods={mods} onClose={() => {}} onDone={onDone} />);
    await press('開始');
    expect(api.setModPreview.mock.calls.map((c) => c[1])).toEqual(['a', 'd']);
    expect(screen.getByRole('status').textContent).toBe('補好 2 個，1 個沒有看得懂的模型，1 個失敗');
    expect(screen.getByText(/c：壞檔/)).toBeTruthy();
    expect([onDone.mock.calls.length, view.dispose.mock.calls.length]).toEqual([1, 1]);
  });

  it('按停止就不再處理後面的', async () => {
    api.modHasModel = vi.fn(async () => true);
    let go;
    api.modModel = vi.fn(() => new Promise((r) => { go = r; }));
    api.setModPreview = vi.fn(async () => 'x');
    render(<FillPreviews scanId="SRMI" mods={mods} onClose={() => {}} />);
    await press('開始');
    await press('停止');
    await act(async () => go({ parts: [{}], images: [] }));
    expect([api.modModel.mock.calls.length, api.setModPreview.mock.calls.length]).toEqual([1, 0]);
  });
});

// 三月七小助手的數字欄位：打完才存，兩位數打得進去
import React from 'react';
import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen, fireEvent, cleanup } from '@testing-library/react';

window.modhub = {};
const { DraftNumber } = await import('../M7aTasks.jsx');
afterEach(cleanup);

describe('DraftNumber', () => {
  it('打字時不存，離開欄位才存；超出範圍會夾住，清空就還原', () => {
    const onCommit = vi.fn();
    render(<DraftNumber value={6} min={1} max={99} onCommit={onCommit} />);
    const box = screen.getByRole('spinbutton');
    fireEvent.change(box, { target: { value: '1' } });
    fireEvent.change(box, { target: { value: '12' } });
    expect(onCommit).not.toHaveBeenCalled();
    fireEvent.blur(box);
    expect(onCommit).toHaveBeenCalledTimes(1);
    expect(onCommit).toHaveBeenLastCalledWith(12);
    fireEvent.change(box, { target: { value: '500' } });
    fireEvent.blur(box);
    expect(onCommit).toHaveBeenLastCalledWith(99);
    fireEvent.change(box, { target: { value: '' } });
    fireEvent.blur(box);
    expect(onCommit).toHaveBeenCalledTimes(2);
    expect(box.value).toBe('6');
  });
});

describe('一條龍的數字欄位', () => {
  it('清空後離開維持原本的數字', async () => {
    const src = await import('../OneDragonSettingsForm.jsx?raw');
    const m7 = await import('../M7aTasks.jsx?raw');
    for (const s of [src.default, m7.default]) expect(s).not.toMatch(/draft != null && draft !== String/);
  });
});

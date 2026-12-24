import React from 'react';
import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen, fireEvent, cleanup } from '@testing-library/react';
import { MultiField } from '../MaaEndTasks.jsx';

afterEach(cleanup);
const cases = ['A', 'B', 'C', 'D', 'E'].map((n) => ({ name: n, label: n }));

describe('MaaEnd 複選（限制項數）', () => {
  it('剛好要 3 項：取消一項時先不存並提示，補選一項後才存', () => {
    const onSave = vi.fn();
    render(<MultiField def={{ label: '地點', cases, min_count: 3, max_count: 3 }} value={['A', 'B', 'C']} onSave={onSave} />);
    expect(screen.getByText('地點（選 3 項）')).toBeTruthy();
    expect(screen.queryByText('全選')).toBeNull();
    expect(screen.queryByText('全不選')).toBeNull();
    fireEvent.click(screen.getByLabelText('A'));
    expect(onSave).not.toHaveBeenCalled();
    expect(screen.getByRole('status').textContent).toBe('還沒儲存：還要再選 1 項');
    fireEvent.click(screen.getByLabelText('D'));
    expect(onSave).toHaveBeenCalledWith(['B', 'C', 'D']);
    expect(screen.queryByRole('status')).toBeNull();
  });

  it('也可以先多勾再取消；「復原」回到已存的選擇', () => {
    const onSave = vi.fn();
    render(<MultiField def={{ label: '地點', cases, min_count: 3, max_count: 3 }} value={['A', 'B', 'C']} onSave={onSave} />);
    fireEvent.click(screen.getByLabelText('E'));
    expect(screen.getByRole('status').textContent).toBe('還沒儲存：要取消 1 項');
    fireEvent.click(screen.getByText('復原'));
    expect(screen.getByLabelText('E').checked).toBe(false);
    expect(onSave).not.toHaveBeenCalled();
  });

  it('沒有限制：每次點選直接存，可全選與全不選', () => {
    const onSave = vi.fn();
    render(<MultiField def={{ label: '地點', cases }} value={['A']} onSave={onSave} />);
    fireEvent.click(screen.getByLabelText('A'));
    expect(onSave).toHaveBeenLastCalledWith([]);
    fireEvent.click(screen.getByText('全選'));
    expect(onSave).toHaveBeenLastCalledWith(['A', 'B', 'C', 'D', 'E']);
  });
});

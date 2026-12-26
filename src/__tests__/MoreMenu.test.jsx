import React from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import MoreMenu from '../MoreMenu.jsx';

afterEach(cleanup);

describe('「⋯」選單', () => {
  it('打開、方向鍵移動、按了就關；Esc 關掉並回到按鈕；點外面也關', () => {
    const go = vi.fn();
    render(<div><MoreMenu label="更多動作" items={[{ label: '甲', onClick: go }, false, { label: '乙', disabled: true, onClick: go }, { label: '丙', onClick: go }]} /><p>外面</p></div>);
    const btn = screen.getByLabelText('更多動作');
    fireEvent.click(btn);
    expect(document.activeElement.textContent).toBe('甲');
    fireEvent.keyDown(document.activeElement, { key: 'ArrowDown' });
    expect(document.activeElement.textContent).toBe('丙');
    fireEvent.keyDown(document.activeElement, { key: 'ArrowDown' });
    expect(document.activeElement.textContent).toBe('甲');
    fireEvent.keyDown(document.activeElement, { key: 'Escape' });
    expect(screen.queryByRole('menu')).toBeNull();
    expect(document.activeElement).toBe(btn);
    fireEvent.click(btn);
    fireEvent.click(screen.getByText('丙'));
    expect(go).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole('menu')).toBeNull();
    fireEvent.click(btn);
    fireEvent.mouseDown(screen.getByText('外面'));
    expect(screen.queryByRole('menu')).toBeNull();
  });
  it('沒有項目就不顯示', () => {
    const { container } = render(<MoreMenu items={[false, null]} />);
    expect(container.textContent).toBe('');
  });
});

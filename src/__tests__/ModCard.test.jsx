import React from 'react';
import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen, fireEvent, cleanup } from '@testing-library/react';
import ModCard from '../ModCard.jsx';

afterEach(cleanup);

const m = { id: 'p', path: 'p', name: 'Swimsuit', folderName: 'Swimsuit', category: '流萤', categoryTw: '流螢', enabled: true, iniCount: 2, mtime: 0, keyCount: 0 };
const noop = () => {};
const base = { m, busy: false, onToggle: noop, onOpen: noop, onTrash: noop, onKeys: noop };

describe('ModCard', () => {
  it('Ctrl + 點卡片是選取，不切換啟用', () => {
    const onSelect = vi.fn();
    const onToggle = vi.fn();
    const { container } = render(<ModCard {...base} onSelect={onSelect} onToggle={onToggle} />);
    fireEvent.click(container.querySelector('.card-title'), { ctrlKey: true });
    expect(onSelect).toHaveBeenCalledWith({ shift: false });
    expect(onToggle).not.toHaveBeenCalled();
    fireEvent.click(container.querySelector('.card-title'));
    expect(onSelect).toHaveBeenCalledTimes(1); // 沒在多選時，一般點擊不選取
  });

  it('多選中：一般點擊就是選取，勾選框反映狀態', () => {
    const onSelect = vi.fn();
    const { container } = render(<ModCard {...base} selecting selected onSelect={onSelect} />);
    expect(container.querySelector('.card').classList.contains('selected')).toBe(true);
    expect(screen.getByLabelText('選取 Swimsuit').checked).toBe(true);
    fireEvent.click(container.querySelector('.card-meta'), { shiftKey: true });
    expect(onSelect).toHaveBeenCalledWith({ shift: true });
  });

  it('有更新時顯示標籤與更新按鈕', () => {
    const onUpdate = vi.fn();
    render(<ModCard {...base} update={{ hasUpdate: true, remoteVersion: '1.2', remoteUpdatedAt: 0 }} onUpdate={onUpdate} />);
    expect(screen.getByText(/有更新 1\.2/)).toBeTruthy();
    fireEvent.click(screen.getByLabelText('更新'));
    expect(onUpdate).toHaveBeenCalled();
  });

  it('沒有更新、沒有衝突、沒有 onSolo 時不顯示這些按鈕', () => {
    render(<ModCard {...base} update={{ hasUpdate: false }} conflicts={[]} />);
    expect(screen.queryByLabelText('更新')).toBeNull();
    expect(screen.queryByLabelText('只啟用這個')).toBeNull();
    expect(screen.queryByText(/衝突/)).toBeNull();
  });

  it('衝突標籤列出另一個 MOD', () => {
    render(<ModCard {...base} conflicts={[{ path: 'q', name: 'Bikini', category: '流萤', shared: 3 }]} onSolo={noop} />);
    const chip = screen.getByText('⚠ 衝突 1');
    expect(chip.getAttribute('title')).toMatch(/Bikini（流萤）/);
    expect(screen.getByLabelText('只啟用這個')).toBeTruthy();
  });
});

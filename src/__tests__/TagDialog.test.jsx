import React from 'react';
import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen, fireEvent, cleanup } from '@testing-library/react';
import TagDialog from '../local/TagDialog.jsx';
import { filterMods } from '../lib/localMods.js';

afterEach(cleanup);

describe('TagDialog', () => {
  it('單一 MOD：Enter 加標籤、× 移除、存備註', () => {
    const onSave = vi.fn();
    render(<TagDialog mods={[{ name: 'A', tags: ['常駐'], note: '' }]} allTags={[{ tag: '泳裝', count: 2 }]} onSave={onSave} onClose={() => {}} />);
    const input = screen.getByLabelText('新增標籤');
    fireEvent.change(input, { target: { value: '#夏日' } });
    fireEvent.keyDown(input, { key: 'Enter' });
    fireEvent.click(screen.getByText('#泳裝'));
    fireEvent.click(screen.getByLabelText('移除 常駐'));
    fireEvent.change(screen.getByPlaceholderText(/配 XX 武器/), { target: { value: '好看' } });
    fireEvent.click(screen.getByText('儲存'));
    expect(onSave).toHaveBeenCalledWith({ tags: ['夏日', '泳裝'], note: '好看' });
  });

  it('多個 MOD：加上與移除', () => {
    const onSave = vi.fn();
    render(<TagDialog mods={[{ name: 'A', tags: ['舊'] }, { name: 'B', tags: [] }]} onSave={onSave} onClose={() => {}} />);
    fireEvent.change(screen.getByLabelText('新增標籤'), { target: { value: '新' } });
    fireEvent.click(screen.getByRole('button', { name: /#舊/ }));
    fireEvent.click(screen.getByText('儲存'));
    expect(onSave).toHaveBeenCalledWith({ add: ['新'], remove: ['舊'] });
  });
});

describe('搜尋標籤與備註', () => {
  it('#標籤 與備註文字都搜得到', () => {
    const mods = [
      { name: 'A', category: 'c', tags: ['泳裝'], note: '' },
      { name: 'B', category: 'c', tags: [], note: '配武器用' },
    ];
    expect(filterMods(mods, { q: '#泳裝' }).map((m) => m.name)).toEqual(['A']);
    expect(filterMods(mods, { q: '武器' }).map((m) => m.name)).toEqual(['B']);
  });
});

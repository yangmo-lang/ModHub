import React from 'react';
import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen, fireEvent, cleanup } from '@testing-library/react';
import Sidebar from '../local/Sidebar.jsx';
import ModCard from '../ModCard.jsx';
import { MOD_MIME, dragPaths } from '../lib/dragMods.js';
import { EMPTY_FACET } from '../lib/localMods.js';

afterEach(cleanup);

// jsdom 沒有 DataTransfer：做一個最小的
function dt(data = {}) {
  const store = { ...data };
  return {
    get types() { return Object.keys(store); },
    setData: (k, v) => { store[k] = v; },
    getData: (k) => store[k] || '',
    dropEffect: 'none',
    effectAllowed: 'all',
  };
}

const cat = (name, extra = {}) => ({ name, displayName: name, enabled: 0, total: 1, ...extra });
const sidebarProps = (onDropMods) => ({
  game: { name: '星鐵' }, gameId: 'SRMI', data: { mods: [], categories: [] }, totalOn: 0, visibleCount: 0,
  sort: 'release', setSort() {}, facet: EMPTY_FACET, setFacet() {}, facetOptions: { rarity: [], element: [], role: [] },
  category: '*', setCategory() {}, charCats: [cat('流萤')], otherCats: [cat('未分類', { virtual: true })],
  missingChars: [{ id: '1310', nameTw: '黃泉', name: '黄泉' }], showMissing: true, setShowMissing() {}, createCat() {},
  onEditCategory() {}, onDropMods,
});

describe('拖曳 MOD 到分類', () => {
  it('已選取的卡片一起拖，沒選取的只拖自己', () => {
    const mods = [{ id: 'a', path: 'A' }, { id: 'b', path: 'B' }];
    expect(dragPaths(mods[0], new Set(['a', 'b']), mods)).toEqual(['A', 'B']);
    expect(dragPaths(mods[0], new Set(['b']), [mods[1]])).toEqual(['A']);
  });

  it('卡片可拖曳，放到分類或尚未建立的角色上就移動', () => {
    const onDropMods = vi.fn();
    render(<Sidebar {...sidebarProps(onDropMods)} />);
    const row = screen.getByText('流萤').closest('.cat');
    const data = dt({ [MOD_MIME]: JSON.stringify(['A', 'B']) });
    fireEvent.dragOver(row, { dataTransfer: data });
    expect(row.className).toContain('drop-over');
    fireEvent.drop(row, { dataTransfer: data });
    expect(onDropMods).toHaveBeenCalledWith({ categoryName: '流萤' }, '流萤', ['A', 'B']);
    fireEvent.drop(screen.getByText('黃泉').closest('.cat'), { dataTransfer: data });
    expect(onDropMods).toHaveBeenLastCalledWith({ charId: '1310' }, '黃泉', ['A', 'B']);
    // 虛擬分類、拖的是檔案（不是 MOD）都不接
    fireEvent.drop(screen.getByText('未分類').closest('.cat'), { dataTransfer: data });
    fireEvent.drop(row, { dataTransfer: dt({ Files: '' }) });
    expect(onDropMods).toHaveBeenCalledTimes(2);
  });

  it('ModCard 有 onDragStart 才能拖', () => {
    const m = { id: 'p', path: 'p', name: 'X', category: 'c', categoryTw: 'c', enabled: true, iniCount: 1, mtime: 0 };
    const base = { m, busy: false, onToggle() {}, onOpen() {}, onTrash() {} };
    const { container, rerender } = render(<ModCard {...base} />);
    expect(container.querySelector('.card').getAttribute('draggable')).toBe('false');
    const onDragStart = vi.fn();
    rerender(<ModCard {...base} onDragStart={onDragStart} />);
    expect(container.querySelector('.card').getAttribute('draggable')).toBe('true');
    fireEvent.dragStart(container.querySelector('.card'), { dataTransfer: dt() });
    expect(onDragStart).toHaveBeenCalled();
  });
});

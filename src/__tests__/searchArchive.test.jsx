import React, { useState } from 'react';
import { describe, it, expect, vi, beforeAll, afterEach } from 'vitest';
import { render, screen, fireEvent, cleanup } from '@testing-library/react';

const api = {
  archiveCandidates: vi.fn(async () => [1, 2].map((n) => ({ path: `p${n}`, name: `M${n}`, category: 'UI', size: 1024 * 1024, since: 0 }))),
  archiveList: vi.fn(async () => []),
};
let LocalView;
let ArchivePanel;
beforeAll(async () => {
  window.modhub = api;
  LocalView = (await import('../local/LocalView.jsx')).default;
  ArchivePanel = (await import('../local/ArchivePanel.jsx')).default;
});
afterEach(() => { cleanup(); vi.clearAllMocks(); });

const insights = { updates: new Map(), updateCount: 0, checking: null, checkUpdates: vi.fn(), conflicts: new Map(), conflictPairs: [] };
const mods = [{ id: 'A', path: 'A', name: 'A', folderName: 'A', category: 'UI', enabled: true, iniCount: 1, mtime: 0 }];
const spies = { setFilter: vi.fn(), setCategory: vi.fn(), onClearFacet: vi.fn() };

function View({ query: start = '', ...extra }) {
  const [query, setQuery] = useState(start);
  return (
    <LocalView gameId="SRMI" scanId="SRMI" data={{ gameId: 'SRMI', mods, categories: [], modsDir: 'M' }} visibleMods={[]}
      query={query} setQuery={setQuery} filter="all" rescan={vi.fn()} insights={insights} findOnline={{ name: '流螢', open: vi.fn() }}
      {...spies} {...extra} />
  );
}
const input = () => document.querySelector('input.search');

describe('本機 MOD 搜尋框', () => {
  it('Esc 清掉文字；組字中與空白時不攔', () => {
    render(<View query="abc" />);
    // fireEvent 回傳 false 代表有 preventDefault
    expect(fireEvent.keyDown(input(), { key: 'Escape', isComposing: true })).toBe(true);
    expect(fireEvent.keyDown(input(), { key: 'Escape', keyCode: 229 })).toBe(true);
    expect(input().value).toBe('abc');
    expect(fireEvent.keyDown(input(), { key: 'Escape' })).toBe(false);
    expect(input().value).toBe('');
    expect(fireEvent.keyDown(input(), { key: 'Escape' })).toBe(true);
  });

  it('✕ 清除並把焦點留在搜尋框', () => {
    render(<View query="abc" />);
    fireEvent.click(screen.getByLabelText('清除搜尋'));
    expect(input().value).toBe('');
    expect(document.activeElement).toBe(input());
    expect(screen.queryByLabelText('清除搜尋')).toBeNull();
  });

  it('空狀態一次清掉搜尋、篩選、分類、屬性', () => {
    render(<View query="abc" category="UI" />);
    fireEvent.click(screen.getByText('清除搜尋與篩選'));
    expect(input().value).toBe('');
    expect(spies.setFilter).toHaveBeenCalledWith('all');
    expect(spies.setCategory).toHaveBeenCalledWith('__all__');
    expect(spies.onClearFacet).toHaveBeenCalled();
  });

  it('沒有任何條件時不顯示清除按鈕；線上找的按鈕保留', () => {
    render(<View />);
    expect(screen.queryByText('清除搜尋與篩選')).toBeNull();
    expect(screen.getByText('去線上找「流螢」的 MOD')).toBeTruthy();
  });
});

describe('封存全選', () => {
  it('預設不勾，全選後可再取消', async () => {
    render(<ArchivePanel scanId="SRMI" />);
    const all = await screen.findByText(/^全選（2 個・/);
    const boxes = () => screen.getAllByRole('checkbox').map((b) => b.checked);
    expect(boxes()).toEqual([false, false]);
    fireEvent.click(all);
    expect(boxes()).toEqual([true, true]);
    fireEvent.click(screen.getByText('取消全選'));
    expect(boxes()).toEqual([false, false]);
  });
});

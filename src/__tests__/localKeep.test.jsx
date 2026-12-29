import React from 'react';
import { describe, it, expect, vi, beforeAll, afterEach } from 'vitest';
import { render, screen, cleanup, fireEvent } from '@testing-library/react';

let LocalView;
beforeAll(async () => {
  window.modhub = { openPath: vi.fn() };
  LocalView = (await import('../local/LocalView.jsx')).default;
});
afterEach(cleanup);

const mk = (g, names) => names.map((n) => ({ id: `${g}/${n}`, path: `${g}/${n}`, name: n, folderName: n, category: '流萤', categoryTw: '流螢', enabled: true, iniCount: 1, mtime: 0 }));
const insights = { updates: new Map(), updateCount: 0, checking: null, checkUpdates: vi.fn(), conflicts: new Map(), conflictPairs: [], updatesCheckedAt: 0 };
const EMPTY = { categories: [], mods: [] };
const noop = () => {};
/** 和 App 一樣用 scanId 當 key */
const view = (memo, g, data, more) => (
  <LocalView key={g} memo={memo} gameId={g} scanId={g} isEff={false} data={data} busy={false} visibleMods={data.mods} query="" setQuery={noop} filter="all" setFilter={noop}
    rescan={noop} setShowPresets={noop} onShowSettings={noop} showToast={noop} act={(fn) => fn()} setPicker={noop} setKeysFor={noop} setCategory={noop}
    toggle={noop} trash={noop} moveMod={noop} insights={insights} category="__all__" {...more} />
);
const loaded = (g, names) => ({ gameId: g, scanId: g, categories: [], modsDir: 'M', mods: mk(g, names) });
const pick = (n) => fireEvent.click(screen.getByText(n).closest('article').querySelector('.sel-box input'));

describe('本機 MOD 記得選了哪些', () => {
  it('切分頁回來還在，已經不見的拿掉', () => {
    const memo = new Map();
    const a = render(view(memo, 'SRMI', loaded('SRMI', ['A', 'B', 'C'])));
    pick('A'); pick('B');
    expect(screen.getByText('已選 2 個')).toBeTruthy();
    a.unmount();
    render(view(memo, 'SRMI', loaded('SRMI', ['B', 'C'])));
    expect(screen.getByText('已選 1 個')).toBeTruthy();
  });
  it('每個遊戲各記各的；換遊戲時清單先空著也不會弄丟', () => {
    const memo = new Map();
    const { rerender } = render(view(memo, 'SRMI', loaded('SRMI', ['A', 'B'])));
    pick('A');
    rerender(view(memo, 'ZZMI', loaded('SRMI', ['A', 'B']))); // 剛切過去，資料還是上一款的
    rerender(view(memo, 'ZZMI', EMPTY));
    rerender(view(memo, 'ZZMI', loaded('ZZMI', ['X'])));
    expect(screen.queryByText(/^已選/)).toBeNull();
    rerender(view(memo, 'SRMI', EMPTY));
    expect(screen.queryByText(/^已選/)).toBeNull();
    rerender(view(memo, 'SRMI', loaded('SRMI', ['A', 'B'])));
    expect(screen.getByText('已選 1 個')).toBeTruthy();
  });
});

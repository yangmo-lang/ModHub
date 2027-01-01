import React from 'react';
import fs from 'node:fs';
import { afterEach, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, renderHook, screen } from '@testing-library/react';
import { api } from '../common.jsx';
import ModCard from '../ModCard.jsx';
import LocalView from '../local/LocalView.jsx';
import { useToast } from '../hooks.js';

vi.mock('../common.jsx', async (orig) => ({ ...(await orig()), api: {} }));
afterEach(cleanup);

const mod = (name, enabled = true) => ({ id: name, path: name, name, folderName: name, category: '流螢', categoryTw: '流螢', enabled, iniCount: 1, mtime: 0, keyCount: 0 });
const view = (patch = {}) => {
  Object.assign(api, { openPath: vi.fn(), listScreenshots: vi.fn(async () => ({ dirs: [], files: [] })), archiveList: vi.fn(async () => []) });
  const mods = patch.visibleMods || [mod('A'), mod('B')];
  const props = {
    gameId: 'SRMI', scanId: 'SRMI', isEff: false, data: { gameId: 'SRMI', mods, categories: [], modsDir: 'M' }, busy: false, visibleMods: mods,
    query: '', setQuery: vi.fn(), filter: 'all', setFilter: vi.fn(), rescan: vi.fn(), showToast: vi.fn(), act: vi.fn(), toggle: vi.fn(), trash: vi.fn(),
    insights: { updates: new Map(), updateCount: 0, checking: null, checkUpdates: vi.fn(), conflicts: new Map(), conflictPairs: [], updatesCheckedAt: 0 }, onShowSettings: vi.fn(), onShowWelcome: vi.fn(), ...patch,
  };
  return { props, ...render(<LocalView {...props} />) };
};

it('連續開關 MOD 的提示只留最新一則；別的提示和錯誤照樣留著', () => {
  const { result } = renderHook(() => useToast());
  const show = (...a) => act(() => result.current[1](...a));
  show('已啟用：A', 'info', null, 'toggle');
  show('下載失敗', 'error');
  show('已啟用：B', 'info', null, 'toggle');
  expect(result.current[0].map((t) => t.msg)).toEqual(['下載失敗', '已啟用：B']);
  const css = fs.readFileSync('src/styles/base.css', 'utf8');
  expect(css).toMatch(/\.toasts \.toast \{[^}]*pointer-events: none/);
  expect(css).toMatch(/\.toasts \.toast button[^{]*\{ pointer-events: auto/);
});

it('點過的卡片就是空白鍵、刪除鍵的對象，但不會變成多選', () => {
  const { props, container } = view();
  fireEvent.click(screen.getByText('B'));
  expect(container.querySelector('.kb-focus .card-title').textContent).toBe('B');
  expect(container.querySelector('.card.selected')).toBeNull();
  fireEvent.keyDown(window, { key: ' ' });
  expect(props.toggle).toHaveBeenCalledWith(expect.objectContaining({ id: 'B' }));
  fireEvent.keyDown(window, { key: 'Delete' });
  expect(props.trash).toHaveBeenCalledWith(expect.objectContaining({ id: 'B' }));
});

it('XXMI 已經選對、只是還沒開過這款：給「開啟 XXMI」，不叫人去改設定', () => {
  const onOpenXxmi = vi.fn();
  const data = { gameId: 'SRMI', mods: [], categories: [], modsDir: 'M', missing: true };
  const { props } = view({ data, visibleMods: [], xxmiOk: true, onOpenXxmi, gameName: '星鐵' });
  expect(screen.getByText('XXMI 還沒開過星鐵')).toBeTruthy();
  fireEvent.click(screen.getByText('開啟 XXMI'));
  expect(onOpenXxmi).toHaveBeenCalled();
  fireEvent.click(screen.getByText('重新掃描', { selector: '.guide button' }));
  expect(props.rescan).toHaveBeenCalled();
  cleanup();
  view({ data, visibleMods: [], xxmiOk: false, onOpenXxmi });
  expect(screen.getByText('找不到 Mods 資料夾')).toBeTruthy();
});

it('搜尋的角色還沒有 MOD：有搜尋字時也給「去線上找」', () => {
  const open = vi.fn();
  view({ data: { gameId: 'SRMI', mods: [mod('A')], categories: [], modsDir: 'M' }, visibleMods: [], query: '流螢', findOnline: { name: '流螢', open } });
  fireEvent.click(screen.getByText('去線上找「流螢」的 MOD'));
  expect(open).toHaveBeenCalled();
});

it('卡片帶著角色名，清單模式才看得出是誰的', () => {
  const { container } = render(<ModCard m={mod('Black Dress')} busy={false} />);
  expect(container.querySelector('.card-cat').textContent).toContain('流螢');
});

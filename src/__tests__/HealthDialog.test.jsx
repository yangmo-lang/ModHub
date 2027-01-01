import React from 'react';
import { describe, it, expect, vi, beforeAll, afterEach } from 'vitest';
import { render, screen, fireEvent, cleanup } from '@testing-library/react';

const mod = (p, extra = {}) => ({ path: p, name: p, category: 'cat', categoryTw: '分類', enabled: true, size: 1024, files: 2, issues: [], ...extra });
const api = {
  onModHealthProgress: vi.fn(() => () => {}),
  setEnabledMany: vi.fn(async () => ({ done: 1, errors: [] })),
  modHealth: vi.fn(async () => ({
    mods: [
      mod('A', { level: 'warn', issues: [{ kind: 'missing', level: 'warn', text: '缺少檔案：Body.dds', file: 'mod.ini', line: 3 }, { kind: 'library', level: 'warn', library: 'rabbitfx', text: '需要「rabbitfx」（單項）' }, { kind: 'missing', level: 'info', text: '缺少檔案：Old.dds（沒有用到）' }], size: 5 * 1024 * 1024 }),
      mod('B', { level: 'info', issues: [{ kind: 'syntax', level: 'info', text: '多出來的 endif' }] }), mod('C', { enabled: false }),
    ],
    libraries: [{ name: 'rabbitfx', provider: { path: 'C', name: 'C' }, users: ['A', 'B'] }, { name: 'efmittl', provider: null, users: ['A'] }],
    duplicates: [{ kind: 'variant', reason: '不同配色', paths: ['B', 'C'] }],
    totalSize: 5 * 1024 * 1024 + 2048,
    categories: [{ category: 'cat', categoryTw: '分類', size: 5 * 1024 * 1024 + 2048, count: 3 }],
  })),
  archiveCandidates: vi.fn(async () => [{ path: 'M/cat/DISABLED_Old', name: 'Old', category: 'cat', categoryTw: '分類', size: 300 * 1024 * 1024, since: Date.now() - 90 * 86400000, sinceKnown: true }]),
  archiveList: vi.fn(async () => [{ id: 'SRMI/DISABLED_Prev-1.7z', name: 'Prev', category: 'cat', archiveSize: 1024, size: 4096, archivedAt: Date.now() }]),
  archiveMods: vi.fn(async (_g, paths) => ({ done: paths.length, errors: [], saved: 200 * 1024 * 1024 })),
  archiveRestore: vi.fn(async () => ({ path: 'x', name: 'Prev' })),
  archiveRemove: vi.fn(async () => {}),
};
let HealthDialog;
beforeAll(async () => {
  window.modhub = api;
  HealthDialog = (await import('../local/HealthDialog.jsx')).default;
});
afterEach(() => { cleanup(); vi.clearAllMocks(); });

const props = () => ({ scanId: 'SRMI', onClose: vi.fn(), onShow: vi.fn(), onOpen: vi.fn(), onDisable: vi.fn(), onTrash: vi.fn() });

describe('HealthDialog', () => {
  it('列出問題，按停用交給清單的動作', async () => {
    const p = props();
    render(<HealthDialog {...p} />);
    expect(await screen.findByText(/缺少檔案：Body\.dds/)).toBeTruthy();
    expect(screen.getByRole('tab', { name: '問題 1' })).toBeTruthy();
    // 不影響使用的收起來，不算進問題數
    expect(screen.queryByText(/Old\.dds/)).toBeNull();
    expect(screen.queryByText('多出來的 endif')).toBeNull();
    fireEvent.click(screen.getByText(/不影響使用的小問題（1 個 MOD）/));
    expect(screen.getByText('多出來的 endif')).toBeTruthy();
    fireEvent.click(screen.getAllByText('停用')[0]);
    expect(p.onDisable).toHaveBeenCalledWith(expect.objectContaining({ path: 'A' }));
  });

  it('缺少前置 MOD：集中列出，停用中的可以直接啟用', async () => {
    const p = { ...props(), onEnable: vi.fn() };
    render(<HealthDialog {...p} />);
    expect(await screen.findByText(/2 個啟用中的 MOD 需要「rabbitfx」.*停用中/)).toBeTruthy();
    expect(screen.getByText(/需要「efmittl」.*沒有安裝/)).toBeTruthy();
    expect(screen.queryByText(/（單項）/)).toBeNull(); // 上面列過就不在 MOD 底下重複
    fireEvent.click(screen.getByText('啟用「C」'));
    expect(p.onEnable).toHaveBeenCalledWith(expect.objectContaining({ path: 'C' }));
  });

  it('重複與空間分頁', async () => {
    render(<HealthDialog {...props()} />);
    fireEvent.click(await screen.findByRole('tab', { name: '重複 1' }));
    expect(screen.getByText('不同配色')).toBeTruthy();
    expect(screen.getByText(/目前沒有同時啟用/)).toBeTruthy();
    expect(screen.getAllByText('停用')).toHaveLength(1); // C 已停用，不出現停用按鈕
    fireEvent.click(screen.getByRole('tab', { name: /^空間/ }));
    expect(screen.getByText(/共 3 個 MOD/)).toBeTruthy();
    expect(screen.getByText(/5\.0 MB · 2 個檔案/)).toBeTruthy();
  });

  it('封存：列出候選與已封存，可以封存、還原', async () => {
    const p = { ...props(), showToast: vi.fn(), onArchived: vi.fn() };
    render(<HealthDialog {...p} />);
    await screen.findByText(/問題 1/);
    // 空間分頁提示停用中的 MOD 可以封存
    fireEvent.click(screen.getByRole('tab', { name: /空間/ }));
    fireEvent.click(screen.getByText('封存久沒用的 →'));
    expect(await screen.findByText('Old')).toBeTruthy();
    expect(api.archiveCandidates).toHaveBeenCalledWith('SRMI', 30);
    expect(screen.getByText('Prev')).toBeTruthy();
    fireEvent.click(screen.getByText('封存', { selector: '.archive-row button' }));
    await vi.waitFor(() => expect(p.onArchived).toHaveBeenCalled());
    expect(api.archiveMods).toHaveBeenCalledWith('SRMI', ['M/cat/DISABLED_Old']);
    expect(p.showToast).toHaveBeenCalledWith(expect.stringContaining('已封存 1 個'));
    fireEvent.click(await screen.findByText('還原'));
    await vi.waitFor(() => expect(api.archiveRestore).toHaveBeenCalledWith('SRMI', 'SRMI/DISABLED_Prev-1.7z'));
  });
});


describe('HealthDialog 重複啟用', () => {
  it('只留最新：看修改與安裝時間，不是清單順序', async () => {
    api.modHealth.mockResolvedValueOnce({
      mods: [mod('Old', { mtime: 1000 }), mod('New', { mtime: 500, origin: { installedAt: 9000 } })],
      libraries: [], duplicates: [{ kind: 'same', reason: '內容完全相同', paths: ['Old', 'New'] }], totalSize: 1, categories: [],
    });
    // showToast 沒給的話 ?.() 連動作都不會執行
    const st = vi.fn();
    render(<HealthDialog {...props()} showToast={st} />);
    fireEvent.click(await screen.findByRole('tab', { name: '重複 1' }));
    fireEvent.click(screen.getByRole('button', { name: /只留最新/ }));
    await vi.waitFor(() => expect(api.setEnabledMany).toHaveBeenCalledWith('SRMI', ['Old'], false, expect.anything()));
  });
});

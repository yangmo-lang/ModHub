// 本機 MOD 與總覽：不能把沒做完的說成做完、清單過期時不能再按、照畫面上的名字要找得到
import React from 'react';
import { describe, it, expect, vi, beforeAll, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, waitFor, cleanup, act } from '@testing-library/react';
import { initI18n, addNames } from '../i18n/index.js';
import { filterMods } from '../lib/localMods.js';

let api = {};
const C = {};
beforeAll(async () => {
  // 沒有指定的一律不回應，畫面停在載入中就好
  window.modhub = new Proxy({}, { get: (_t, k) => api[k] || (String(k).startsWith('on') ? () => () => {} : () => new Promise(() => {})) });
  for (const [k, load] of Object.entries({
    App: () => import('../App.jsx'), Overview: () => import('../Overview.jsx'), Health: () => import('../local/HealthDialog.jsx'), ModCard: () => import('../ModCard.jsx'),
    Archive: () => import('../local/ArchivePanel.jsx'), Sidebar: () => import('../local/Sidebar.jsx'), LocalView: () => import('../local/LocalView.jsx'), Tags: () => import('../local/TagDialog.jsx'),
  })) C[k] = (await load()).default;
}, 30000);
beforeEach(() => { api = {}; });
afterEach(async () => { cleanup(); vi.useRealTimers(); await initI18n('zh-TW'); });

const mod = (p, extra = {}) => ({ id: p, path: p, name: p, folderName: p, category: 'c', categoryTw: 'c', enabled: true, iniCount: 0, mtime: 0, ...extra });

it('Ctrl+K 套用組合：有 MOD 失敗要說出來', async () => {
  api = {
    getState: async () => ({ settings: { lastGame: 'SRMI', onboarded: true }, games: [{ id: 'SRMI', name: 'SRMI', short: 'SRMI', available: true }] }),
    scan: async () => ({ categories: [{ name: 'c', total: 1, enabled: 1 }], modsDir: 'M', mods: [mod('A')] }), listJobs: async () => [], saveSettings: async () => {},
    presetList: async () => [{ id: 'p', name: '日常', count: 2, keys: [] }],
    presetApply: async () => ({ enabled: 1, disabled: 0, missing: [], errors: ['c/A：被其他程式使用'] }),
  };
  const { container } = render(<C.App />);
  await waitFor(() => expect(container.querySelector('.card')).toBeTruthy());
  fireEvent.keyDown(window, { key: 'k', ctrlKey: true });
  fireEvent.click(await screen.findByText('套用組合：日常'));
  const toast = await screen.findByText(/已套用「日常」，但有 1 個 MOD 失敗：c\/A：被其他程式使用/);
  expect(toast.className).toContain('error');
});

describe('總覽', () => {
  const game = (id) => ({ id, name: id, short: id, available: true, mods: 3, enabled: 1, updates: 0, tracked: 3, pools: [] });
  const check = async (ids, updatesCheck) => {
    api = { overviewGet: vi.fn(async () => ids.map(game)), gachaOverview: async () => ({}), updatesCheck };
    const toast = vi.fn();
    render(<C.Overview onOpen={() => {}} showToast={toast} />);
    fireEvent.click(await screen.findByText(/檢查全部更新/));
    await waitFor(() => expect(toast).toHaveBeenCalled());
    return toast.mock.calls[0];
  };
  const some = async () => ({ results: { a: { hasUpdate: false }, b: { hasUpdate: false, offline: true, error: 'HTTP 429' }, c: { hasUpdate: false, error: '404' } } });

  it('有沒查到的，不說「都是最新版」', async () => {
    expect(await check(['SRMI'], some)).toEqual(['已檢查 1 款遊戲：1 個查不到（可能已下架），1 個連不上，請稍後再查', 'error']);
  });
  it('一款部分沒查到、另一款整個失敗：兩件事都講', async () => {
    const [msg] = await check(['SRMI', 'ZZMI'], (g) => (g === 'SRMI' ? some() : Promise.reject(new Error('x'))));
    expect(msg).toBe('已檢查 1/2 款遊戲：1 個查不到（可能已下架），1 個連不上，請稍後再查（ZZMI檢查失敗）');
  });
  it('全部失敗：顯示真正的原因，不是一律叫人檢查網路', async () => {
    expect((await check(['SRMI'], async () => { throw new Error('查詢太頻繁'); }))[0]).toBe('檢查更新失敗：查詢太頻繁');
  });
  it('都查到了照舊', async () => {
    expect((await check(['SRMI'], async () => ({ results: { a: { hasUpdate: false } } })))[0]).toMatch(/都是最新版/);
  });

  it.each([['凌晨 4 點', [2026, 11, 10, 3, 58]], ['午夜', [2026, 11, 10, 23, 58]]])('一直開著跨過%s：重讀一次；隱藏時與卸載後不做', async (_n, at) => {
    vi.useFakeTimers({ now: new Date(...at) });
    api = { overviewGet: vi.fn(async () => [game('SRMI')]), gachaOverview: async () => ({}) };
    const r = render(<C.Overview onOpen={() => {}} showToast={() => {}} />);
    await act(async () => {});
    await act(async () => { vi.advanceTimersByTime(60000); });
    expect(api.overviewGet).toHaveBeenCalledTimes(1);
    const hidden = vi.spyOn(document, 'hidden', 'get').mockReturnValue(true);
    await act(async () => { vi.advanceTimersByTime(3 * 60000); });
    expect(api.overviewGet).toHaveBeenCalledTimes(1);
    hidden.mockRestore();
    await act(async () => { vi.advanceTimersByTime(60000); });
    expect(api.overviewGet).toHaveBeenCalledTimes(2);
    await act(async () => { vi.advanceTimersByTime(5 * 60000); });
    expect(api.overviewGet).toHaveBeenCalledTimes(2);
    r.unmount();
    vi.advanceTimersByTime(24 * 3600000);
    expect(api.overviewGet).toHaveBeenCalledTimes(2);
  });
});

describe('MOD 檢查', () => {
  const bad = (p, enabled, more) => ({ path: p, name: p, category: 'c', enabled, size: 1, files: 1, level: 'bad', issues: [{ kind: 'empty', level: 'bad', text: '空的' }], ...more });
  const result = (mods, more) => ({ mods, libraries: [], duplicates: [], totalSize: 1, categories: [], ...more });
  const props = () => ({ scanId: 'S', onClose() {}, onShow() {}, onOpen() {}, onDisable: vi.fn(), onEnable: vi.fn(), onTrash: vi.fn() });
  const buttons = (name) => screen.getAllByRole('button', { name });

  it('停用後重查完之前，那一列不能再按；別列還可以', async () => {
    let done;
    api = { modHealth: vi.fn().mockResolvedValueOnce(result([bad('A', true), bad('B', true)])).mockReturnValueOnce(new Promise((r) => { done = r; })) };
    const p = props();
    const r = render(<C.Health {...p} refreshKey={0} />);
    await screen.findByText('A');
    fireEvent.click(buttons('停用')[0]);
    expect(p.onDisable).toHaveBeenCalledWith(expect.objectContaining({ path: 'A' }));
    r.rerender(<C.Health {...p} refreshKey={1} />);
    expect(buttons('停用').map((b) => b.disabled)).toEqual([true, false]);
    expect(buttons('刪除').map((b) => b.disabled)).toEqual([true, false]);
    expect(screen.getByRole('button', { name: /一鍵停用全部/ }).disabled).toBe(true);
    await act(async () => done(result([bad('B', true), bad('DISABLED_A', false)])));
    expect(buttons('停用').map((b) => b.disabled)).toEqual([false]);
    expect(buttons('刪除').every((b) => !b.disabled)).toBe(true);
  });

  it('勾著「只看啟用中」而啟用中的都處理完：勾選框還在，可以取消', async () => {
    api = { modHealth: vi.fn().mockResolvedValueOnce(result([bad('A', true), bad('B', false)])).mockResolvedValueOnce(result([bad('B', false)])) };
    const p = props();
    const r = render(<C.Health {...p} refreshKey={0} />);
    fireEvent.click(await screen.findByLabelText('只看啟用中'));
    r.rerender(<C.Health {...p} refreshKey={1} />);
    await screen.findByText(/啟用中的 MOD 沒有發現問題/);
    fireEvent.click(screen.getByLabelText('只看啟用中'));
    expect(screen.getByText('B')).toBeTruthy();
  });

  it('前置 MOD 在停用的分類裡：不給沒有用的「啟用」，說明怎麼處理', async () => {
    api = { modHealth: async () => result([bad('L', false, { parentDisabled: true })], { libraries: [{ name: 'lib', provider: { path: 'L', name: 'L', parentDisabled: true }, users: ['A'] }] }) };
    render(<C.Health {...props()} />);
    expect(await screen.findByText(/它所在的分類資料夾停用中/)).toBeTruthy();
    expect(screen.queryByText('啟用「L」')).toBeNull();
    expect(screen.getByText(/・分類停用中/)).toBeTruthy();
  });
});

describe('分類停用中', () => {
  const off = mod('B', { parentDisabled: true });
  it('篩選：不算已啟用', () => {
    expect(filterMods([mod('A'), off], { filter: 'on' }).map((m) => m.name)).toEqual(['A']);
    expect(filterMods([mod('A'), off], { filter: 'off' }).map((m) => m.name)).toEqual(['B']);
  });
  it('卡片有標示，開關仍是 MOD 自己的狀態', () => {
    const { container } = render(<C.ModCard m={off} />);
    expect(screen.getByText('分類停用中')).toBeTruthy();
    expect(container.querySelector('.switch input').checked).toBe(true);
    cleanup();
    render(<C.ModCard m={mod('A')} />);
    expect(screen.queryByText('分類停用中')).toBeNull();
  });
});

describe('照畫面上翻譯過的名字搜尋', () => {
  const side = (name) => ({ name, displayName: '流螢', enabled: 0, total: 1, character: { id: name, en: '', meta: {} } });
  it('封存與衝突：英文介面打 firefly', async () => {
    await initI18n('en'); addNames([['流螢', 'Firefly']]);
    api = { archiveCandidates: async () => [{ path: 'p', name: 'Skin', category: '流萤', categoryTw: '流螢', size: 1, since: 1 }], archiveList: async () => [] };
    const { container } = render(<C.Archive scanId="S" />);
    await screen.findByText('Skin');
    fireEvent.change(container.querySelector('input.search'), { target: { value: 'firefly' } });
    expect(screen.getByText('Skin')).toBeTruthy();
    fireEvent.change(container.querySelector('input.search'), { target: { value: 'kafka' } });
    expect(screen.queryByText('Skin')).toBeNull();
    cleanup();

    const pair = (n, category) => ({ a: { path: `${n}1`, name: `${n}1`, category }, b: { path: `${n}2`, name: `${n}2`, category }, shared: 1, major: true });
    const pairs = [pair('x', '流萤'), ...['q', 'r', 's'].map((n) => pair(n, 'UI'))];
    const r = render(<C.LocalView gameId="SRMI" scanId="SRMI" data={{ gameId: 'SRMI', mods: [mod('A')], categories: [{ name: '流萤', displayName: '流螢' }], modsDir: 'M' }} visibleMods={[]} query="" filter="all"
      insights={{ updates: new Map(), conflicts: new Map(), conflictPairs: pairs }} fixRequest={{ n: 1, gameId: 'SRMI', open: 'conflicts' }} />);
    fireEvent.change(r.container.querySelector('.conflicts input.search'), { target: { value: 'firefly' } });
    expect(r.container.querySelectorAll('.cf-row')).toHaveLength(1);
  });
  it('側欄：簡中介面照畫面打「流萤」', async () => {
    await initI18n('zh-CN');
    const cats = [side('Firefly'), ...Array.from({ length: 9 }, (_, i) => ({ ...side(`X${i}`), displayName: `X${i}` }))];
    const { container } = render(<C.Sidebar game={{}} gameId="SRMI" data={{ mods: [] }} charCats={cats} otherCats={[]} missingChars={[]} facet={{}} facetOptions={{}} setCategory={() => {}} />);
    fireEvent.change(container.querySelector('input.search'), { target: { value: '流萤' } });
    expect([...container.querySelectorAll('.cat-text b')].map((b) => b.textContent)).toEqual(['流萤']);
  });
});

describe('標籤上限', () => {
  const open = (mods) => {
    const onSave = vi.fn();
    const { container } = render(<C.Tags mods={mods} onSave={onSave} onClose={() => {}} />);
    const type = (value) => { const i = container.querySelector('.tag-edit input'); fireEvent.change(i, { target: { value } }); fireEvent.keyDown(i, { key: 'Enter' }); return i; };
    return { onSave, type };
  };
  const twelve = Array.from({ length: 12 }, (_, i) => `t${i}`);
  it('太長或超過 12 個：說明原因、留著打的字，按儲存也不會默默丟掉', () => {
    const { onSave, type } = open([{ name: 'A', tags: twelve }]);
    expect(type('第十三個').value).toBe('第十三個');
    expect(screen.getByRole('alert').textContent).toBe('一個 MOD 最多 12 個標籤');
    fireEvent.click(screen.getByText('儲存'));
    expect(onSave).not.toHaveBeenCalled();
    type('a very long english tag');
    expect(screen.getByRole('alert').textContent).toMatch(/標籤最多 20 個字/);
  });
  it('多個 MOD：有的已經滿了就說有幾個；移除一個後可以加', () => {
    const { onSave, type } = open([{ name: 'A', tags: twelve }, { name: 'B', tags: [] }]);
    type('新');
    expect(screen.getByRole('alert').textContent).toMatch(/有 1 個 MOD 加上後會超過 12 個標籤/);
    fireEvent.click(screen.getByRole('button', { name: /#t0/ }));
    type('新');
    fireEvent.click(screen.getByText('儲存'));
    expect(onSave).toHaveBeenCalledWith({ add: ['新'], remove: ['t0'] });
  });
});

// 功能互相撞到的情況：換遊戲、大圖、快捷鍵、拖曳
import React from 'react';
import { it, expect, beforeAll, afterEach, vi } from 'vitest';
import { render, screen, cleanup, waitFor, fireEvent, act } from '@testing-library/react';
const mk = (id, cat, en) => ({ id, path: `M\\${cat}\\${id}`, name: id, folderName: id, category: cat, categoryTw: cat, enabled: en, preview: `p/${id}.png`, previews: [`p/${id}.png`], mtime: 1, iniCount: 1, keyCount: 0, controlCount: 0, tags: [], note: '' });
const data = { categories: [{ name: 'Firefly', displayName: '流螢', total: 2, enabled: 0, character: { id: 'c1', nameTw: '流螢', en: 'Firefly', meta: {} } }], mods: [mk('Alpha', 'Firefly', false), mk('Beta', 'Firefly', false)], modsDir: 'M', allCharacters: [{ id: 'c1', nameTw: '流螢', name: '流螢', en: 'Firefly', meta: {} }], allTags: [], missingCharacters: [] };
const calls = [];
const rec = (n, r) => async (...a) => { calls.push([n, ...a]); return r; };
const cbs = new Set(); const jobCb = (j) => [...cbs].forEach((f) => f(j));
const gbItem = { id: '77', source: 'gamebanana', name: 'SR-Mod', thumb: '', updatedAt: 1, likes: 1, url: 'u' };
const fixed = {
  getState: async () => ({ settings: { lastGame: 'SRMI', onboarded: true, showAdult: true }, games: ['SRMI', 'ZZMI'].map((id) => ({ id, name: id, short: id, available: true, modsDir: 'M' })) }),
  scan: async (g) => (g === 'SRMI' ? data : { categories: [], mods: [], modsDir: 'Z', allCharacters: [] }),
  listJobs: async () => [], xxmiAvailable: async () => false, saveSettings: async () => {},
  setEnabled: rec('setEnabled'), setModPreview: rec('setModPreview', 'x'), undoPeek: async () => null,
  listScreenshots: async () => ({ files: [], dirs: [] }), pathForFile: (f) => `C:\\${f.name}`,
  onJobUpdate: (cb) => { cbs.add(cb); return () => cbs.delete(cb); },
  onlineList: async (g) => ({ items: g === 'SRMI' ? [gbItem] : [], hasMore: false, total: 1, page: 1 }),
  onlineDetails: async () => ({ ...gbItem, game: { id: 'SRMI' }, files: [{ id: 'f1', name: 'sr.zip', size: 1, date: 1 }], images: [] }),
  onlineDownload: rec('onlineDownload', {}), favKeys: async () => ({ mods: [], authors: [] }),
  codexGet: async () => ({ gameId: 'SRMI', source: 'nanoka.cc', fetchedAt: 1, siteUrl: '', preview: { groups: [], pools: [], activities: [], news: [] }, sections: [{ kind: 'character', label: '角色', items: [{ kind: 'character', id: 'c1', name: '流螢', zh: '', en: 'Firefly', rarity: 5 }] }] }),
  codexDetail: async () => ({}),
};
let App;
beforeAll(async () => {
  Element.prototype.scrollIntoView = () => {};
  window.confirm = vi.fn(() => true);
  window.modhub = new Proxy(fixed, { get: (t, k) => t[k] || (String(k).startsWith('on') ? () => () => {} : () => new Promise(() => {})) });
  App = (await import('../App.jsx')).default;
});
afterEach(() => { cleanup(); localStorage.clear(); calls.length = 0; window.confirm.mockClear(); });
const wait = (n = 50) => act(async () => { await new Promise((r) => setTimeout(r, n)); });
const start = async () => { render(<App />); await waitFor(() => expect(document.querySelectorAll('.grid .card').length).toBe(2)); await wait(); };
const key = (k, o = {}, el = document.activeElement || document.body) => fireEvent.keyDown(el, { key: k, ...o });
const activeGame = () => document.querySelector('nav button.game.active .game-id')?.textContent;


it('看著詳細資料時被切到別的遊戲：詳細資料關掉，不會下載到另一款', async () => {
  await start();
  fireEvent.click(screen.getByRole('button', { name: '線上下載' }));
  fireEvent.click(await screen.findByText('SR-Mod'));
  await screen.findByText('下載安裝');
  await act(async () => { jobCb({ id: 'z', gameId: 'ZZMI', status: 'ready', title: 'zz', source: 'gamebanana', fileName: 'a.zip', suggest: null, analysis: { files: [], variants: [], nestedArchives: [], executables: [], iniCount: 1, rootName: 'a' } }); });
  fireEvent.click(await screen.findByText('稍後'));
  await wait();
  expect(activeGame()).toContain('ZZMI');
  expect(screen.queryByText('下載安裝')).toBeNull();
});

it('大圖開著時，貼上與空白鍵不會動到背後的卡片', async () => {
  await start();
  key('ArrowRight', {}, document.body);
  key('v', {}, document.body);
  await screen.findByRole('dialog');
  key('ArrowDown'); // 大圖換到 Beta，背後的焦點還在 Alpha
  await wait();
  const d = screen.getByRole('dialog');
  const ev = new Event('paste', { bubbles: true, cancelable: true });
  ev.clipboardData = { items: [{ type: 'image/png', getAsFile: () => new File(['x'], 'a.png', { type: 'image/png' }) }] };
  await act(async () => { d.dispatchEvent(ev); });
  document.activeElement.blur(); // 按鈕停用後焦點會掉到 body
  key(' ', {}, document.body);
  key('Delete', {}, document.body);
  await wait(100);
  // 空白鍵切換的是大圖正在看的那一個
  expect(calls.map((c) => [c[0], c[2]])).toEqual([['setEnabled', 'M\\Firefly\\Beta']]);
});

it('圖鑑 → 本機 MOD：之前的搜尋會清掉', async () => {
  await start();
  fireEvent.change(screen.getByPlaceholderText('搜尋角色或 MOD'), { target: { value: 'zzz' } });
  fireEvent.click(screen.getByText('圖鑑 / 前瞻'));
  fireEvent.click(await screen.findByText('角色（1）'));
  fireEvent.click(document.querySelector('.codex-grid button, .codex-grid [role=button], .codex-grid > *'));
  fireEvent.click(await screen.findByText(/^本機 MOD（/));
  await waitFor(() => expect(document.querySelectorAll('.grid .card').length).toBe(2));
});

it('換預覽圖拖曳經過背景再放下：「放到卡片上」的提示不會留著', async () => {
  await start();
  fireEvent.click(screen.getAllByLabelText('換預覽圖')[0]);
  const m = await screen.findByRole('dialog');
  const dt = { types: ['Files'], items: [{ type: 'image/png' }], files: [new File(['x'], 'a.png', { type: 'image/png' })] };
  fireEvent.dragOver(m.parentElement, { dataTransfer: dt });
  fireEvent.dragOver(m, { dataTransfer: dt });
  fireEvent.drop(m, { dataTransfer: dt });
  await wait(100);
  expect(document.querySelector('.drop-hint')).toBeNull();
  expect(calls[0][0]).toBe('setModPreview');
});

it('對話框裡正在填東西時 Ctrl+K 不開面板；關掉後照常', async () => {
  await start();
  fireEvent.click(screen.getAllByLabelText('標籤與備註')[0]);
  fireEvent.change(await screen.findByLabelText('備註'), { target: { value: '很長的備註' } });
  key('k', { ctrlKey: true });
  await wait();
  expect(screen.queryByLabelText('搜尋指令')).toBeNull();
  expect(screen.getByLabelText('備註').value).toBe('很長的備註');
});

it('按 Esc 關掉對話框時，多選留著（真的瀏覽器裡，對話框會先從頁面上消失）', async () => {
  await start();
  fireEvent.click(screen.getByLabelText('選取 Alpha'));
  fireEvent.click(screen.getByLabelText('選取 Beta'));
  const gone = document.createElement('div');
  gone.className = 'modal';
  document.body.append(gone);
  gone.addEventListener('keydown', () => gone.remove());
  key('Escape', {}, gone);
  await wait();
  expect(document.querySelectorAll('.card.selected').length).toBe(2);
});

it('右鍵選單按 Esc 只關選單，選取留著；再按一次才取消選取', async () => {
  await start();
  fireEvent.click(screen.getByLabelText('選取 Alpha'));
  fireEvent.click(screen.getByLabelText('選取 Beta'));
  fireEvent.contextMenu(document.querySelector('.grid .card'));
  await wait();
  key('Escape', {}, document.body);
  await wait();
  expect(document.querySelector('.ctx-menu')).toBeNull();
  expect(document.querySelectorAll('.card.selected').length).toBe(2);
  key('Escape', {}, document.body);
  await wait();
  expect(document.querySelectorAll('.card.selected').length).toBe(0);
});

// 日常操作的小問題：簽到設定、圖鑑加入養成、養成欄位、線上列表的位置、檢查全部更新
import React from 'react';
import { afterEach, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';

const api = {};
window.modhub = api;
const { HoyoBar, useHoyoDaily } = await import('../HoyoDaily.jsx');
const { default: Planner } = await import('../Planner.jsx');
const { default: Codex } = await import('../Codex.jsx');
const { default: Online } = await import('../Online.jsx');
const { default: Overview } = await import('../Overview.jsx');
const { setJobsList } = await import('../lib/jobsStore.js');
afterEach(() => { cleanup(); setJobsList([]); localStorage.clear(); for (const k of Object.keys(api)) delete api[k]; });
const tick = (ms = 20) => act(async () => { await new Promise((r) => setTimeout(r, ms)); });

it('每日簽到：不用等連線就照存檔顯示，勾選不會蓋掉原本的時間，改了馬上反映', async () => {
  let settings = { signScheduleEnabled: false, signScheduleTime: '07:30' };
  Object.assign(api, { hoyoNotes: async () => ({}), hoyoSignStatus: () => new Promise(() => {}), getState: async () => ({ settings }), saveSettings: vi.fn(async (p) => { settings = { ...settings, ...p }; }) });
  const Bar = () => { const h = useHoyoDaily(); return <HoyoBar sign={h.sign} onChanged={h.reload} showToast={() => {}} />; };
  const { container } = render(<Bar />);
  const box = () => container.querySelector('input[type=checkbox]');
  const time = () => container.querySelector('input[type=time]');
  expect(box().disabled).toBe(true);
  await tick();
  expect([box().checked, time().value]).toEqual([false, '07:30']);
  fireEvent.click(box());
  expect(box().checked).toBe(true);
  fireEvent.change(time(), { target: { value: '08:30' } });
  await tick();
  expect([settings.signScheduleEnabled, settings.signScheduleTime, time().value]).toEqual([true, '08:30', '08:30']);
  api.saveSettings = async () => { throw new Error('存不了'); };
  fireEvent.click(box());
  await tick();
  expect(box().checked).toBe(true); // 沒存成就退回
});

const entry = (key, id, level = 1) => ({ key, kind: 'character', id, cur: { level, stage: 0, skills: {}, nodes: [] }, tgt: { level: 80, stage: 6, skills: {}, nodes: [] } });

it('圖鑑加入養成：星鐵也從戰績查到的等級開始', async () => {
  const item = { id: '1001', kind: 'character', name: '三月七', zh: '三月七', en: 'March', rarity: 4 };
  Object.assign(api, {
    codexGet: async () => ({ gameId: 'SRMI', fetchedAt: 1, source: 'x', sections: [{ kind: 'character', label: '角色', items: [item] }], preview: { groups: [], pools: [], activities: [], news: [] } }),
    codexDetail: async () => ({}), plannerGet: async () => ({ entries: [], inventory: {} }), plannerDefault: async () => entry('k', '1001'), plannerSave: vi.fn(async () => true),
    recordsGet: async () => ({ characters: [{ id: '1001', name: '三月七', level: 80 }] }),
  });
  render(<Codex gameId="SRMI" gameName="x" categories={[]} />);
  fireEvent.click(await screen.findByText('角色（1）'));
  fireEvent.click(screen.getByText('三月七'));
  await tick();
  fireEvent.click(screen.getByText('＋ 加入養成'));
  await tick();
  expect(api.plannerSave.mock.calls[0][1].entries[0].cur.level).toBe(80);
});

it('養成：等級清空後離開維持原值；材料篩選不帶到下一款遊戲', async () => {
  const mat = { id: 'm', name: '材料甲', need: 5, short: 5, have: 0, usedBy: [], rarity: 3 };
  Object.assign(api, {
    plannerGet: async () => ({ entries: [entry('k1', '1001', 70)], inventory: {} }), plannerSave: async () => true, plannerEntities: async () => [{ kind: 'character', id: '1001', name: '甲' }],
    plannerModel: async () => ({ kind: 'character', id: '1001', name: '甲', maxLevel: 80, stages: [{ stage: 1, level: 20 }], skills: [], nodes: [] }),
    plannerCalc: async (_g, p) => ({ materials: [mat], exp: [], perEntry: p.entries.map((e) => ({ key: e.key, cfg: e, exp: {}, short: {}, materials: [] })), expItemIds: [], notes: [], failed: [] }),
    onPlannerProgress: () => () => {}, gachaLoginStatus: async () => [],
  });
  const ui = (g) => <Planner gameId={g} gameName={g} showToast={() => {}} />;
  const { rerender, container } = render(ui('GIMI'));
  await screen.findByText('材料甲');
  fireEvent.click(screen.getByLabelText('只看今日開放'));
  rerender(ui('SRMI'));
  await tick(300);
  rerender(ui('GIMI'));
  await screen.findByLabelText('只看今日開放');
  expect(screen.getByLabelText('只看今日開放').checked).toBe(false);
  await vi.waitFor(() => expect(container.querySelector('.ed-table input').value).toBe('70'));
  const num = container.querySelector('.ed-table input');
  fireEvent.change(num, { target: { value: '' } });
  fireEvent.blur(num);
  expect(num.value).toBe('70');
});

it('線上：看完作者回來還在原本的位置；「待安裝」直接打開下載清單', async () => {
  setJobsList([{ id: 'j', gameId: 'SRMI', source: 'gamebanana', modId: '1', fileId: 'f', status: 'ready' }]);
  const mod = { id: '1', source: 'gamebanana', name: 'Mod1', author: 'Au', authorId: '9', updatedAt: 1, files: [{ id: 'f', name: 'a.zip', size: 1 }], description: '' };
  Object.assign(api, { onlineList: async () => ({ items: [mod], hasMore: false, total: 1 }), onlineDetails: async () => mod, onlineDownload: async () => ({ existing: true }), favKeys: async () => ({ mods: [], authors: [] }), authorPage: async () => ({ items: [], profile: null }), onJobUpdate: () => () => {} });
  const openJobs = vi.fn();
  const { container } = render(<Online gameId="SRMI" characters={[]} showAdult setShowAdult={() => {}} showToast={() => {}} onOpenJobs={openJobs} />);
  await screen.findByText('Mod1');
  container.querySelector('.online-body').scrollTop = 900;
  fireEvent.click(screen.getByText('Au'));
  await tick();
  fireEvent.click(screen.getByText('← 返回'));
  await tick();
  expect(container.querySelector('.online-body').scrollTop).toBe(900);
  fireEvent.click(screen.getByText('Mod1'));
  await tick();
  fireEvent.click(screen.getByText('待安裝（看清單）'));
  await tick();
  expect(openJobs).toHaveBeenCalledTimes(1);
  expect(document.querySelector('.modal-bg')).toBeNull();
});

it('檢查全部更新：切到別頁也查完並通知，回來再按不會重跑', async () => {
  const gates = [];
  const games = ['SRMI', 'GIMI'].map((id) => ({ id, name: id, short: id, available: true, tracked: 2, mods: 1, enabled: 1, updates: 0, pools: [], uncategorized: 0, features: ['local'] }));
  Object.assign(api, { overviewGet: vi.fn(async () => games), gachaOverview: async () => ({}), hoyoSignStatus: async () => ({ games: {} }), updatesCheck: vi.fn(() => new Promise((r) => { gates.push(r); })) });
  const toast = vi.fn();
  const { unmount } = render(<Overview onOpen={() => {}} showToast={toast} />);
  fireEvent.click(await screen.findByText('⇩ 檢查全部更新'));
  await tick();
  unmount();
  render(<Overview onOpen={() => {}} showToast={toast} />);
  fireEvent.click(await screen.findByText('⇩ 檢查全部更新'));
  expect(api.updatesCheck).toHaveBeenCalledTimes(1);
  const reads = () => api.overviewGet.mock.calls.length;
  const before = reads();
  for (let i = 0; i < 2; i++) { await act(async () => gates[i]({ results: {} })); await tick(); }
  expect(api.updatesCheck).toHaveBeenCalledTimes(2);
  expect(toast.mock.calls.at(-1)[0]).toMatch(/已檢查 2 款遊戲/);
  expect(reads()).toBeGreaterThan(before); // 回來後的畫面也更新
});

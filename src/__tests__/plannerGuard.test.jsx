import React from 'react';
import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import { render, screen, fireEvent, cleanup, waitFor, act } from '@testing-library/react';
import { readPlan, savePlan } from '../lib/plannerSave.js';

const api = {};
window.modhub = api;
const { default: Planner } = await import('../Planner.jsx');

const side = (level) => ({ level, stage: 0, skills: {}, nodes: [] });
const entry = (key, id, more) => ({ key, kind: 'character', id, cur: side(1), tgt: side(80), ...more });
const calc = (plan) => ({
  exp: [], expItemIds: [], notes: [], failed: [], materials: [],
  perEntry: plan.entries.map((e) => ({ key: e.key, cfg: e, exp: {}, materials: [{ id: 'gem', name: '寶石', count: 10 }], off: !!e.off, short: {}, shortExp: {} })),
});
const tick = (ms) => act(async () => { await new Promise((r) => setTimeout(r, ms)); });
let store;
let toasts;
let hold; // 打開後，plannerCalc 要等測試放行
const showToast = (msg, kind, action) => toasts.push({ msg, kind, action });
const view = (g = 'SRMI') => <Planner gameId={g} gameName={g} showToast={showToast} />;
/** 打開並等自動存檔與計算都停下來 */
const open = async (g) => {
  const v = render(view(g));
  await waitFor(() => screen.getByText('養好了'));
  await tick(350);
  toasts.length = 0;
  return v;
};
beforeEach(() => {
  toasts = [];
  hold = null;
  store = {
    SRMI: { entries: [entry('k1', '1'), entry('k2', '2')], inventory: { gem: 15 } },
    ZZMI: { entries: [entry('z1', '9')], inventory: { gem: 99 } },
  };
  Object.assign(api, {
    plannerGet: vi.fn(async (g) => structuredClone(store[g])),
    plannerSave: vi.fn(async (g, p) => { store[g] = structuredClone(p); return true; }),
    plannerEntities: vi.fn(async () => [{ kind: 'character', id: '1', name: '甲' }, { kind: 'character', id: '2', name: '乙' }]),
    plannerModel: vi.fn(async (_g, kind, id) => ({ kind, id, name: id, maxLevel: 80, stages: [], skills: [], nodes: [] })),
    plannerCalc: vi.fn(async (_g, plan) => { if (hold) await hold.promise; return calc(plan); }),
    onPlannerProgress: () => () => {},
  });
});
afterEach(cleanup);
const block = () => { let go; const promise = new Promise((r) => { go = r; }); hold = { promise, go: async () => { hold = null; await act(async () => { go(); }); } }; return hold; };

describe('「養好了」的保護', () => {
  it('計算還沒回來就連點，只扣一次', async () => {
    await open();
    const h = block();
    fireEvent.click(screen.getByText('養好了'));
    fireEvent.click(screen.getByText('養好了'));
    await h.go();
    await tick(350);
    expect(store.SRMI.inventory.gem).toBe(5);
    expect(toasts).toHaveLength(1);
  });

  it('暫不計入的目標也要算進來才知道花費，存的設定不變', async () => {
    store.SRMI.entries[0].off = true;
    await open();
    api.plannerCalc.mockClear();
    fireEvent.click(screen.getByText('養好了'));
    expect(api.plannerCalc.mock.calls[0][1].entries[0]).toMatchObject({ key: 'k1', off: false });
    await tick(350);
    expect(store.SRMI.entries[0].off).toBe(true);
  });

  it('等計算時目標改了：不記錄，請使用者再按', async () => {
    await open();
    const h = block();
    fireEvent.click(screen.getByText('養好了'));
    fireEvent.click(screen.getByText('目標改回目前'));
    await h.go();
    await tick(350);
    expect(toasts.map((t) => t.msg)).toContain('目標剛剛有改動，請再按一次「養好了」');
    expect(store.SRMI.inventory.gem).toBe(15);
  });

  it('等計算時切到別款：說明沒有記錄，兩款都不動', async () => {
    const v = await open();
    const h = block();
    fireEvent.click(screen.getByText('養好了'));
    v.rerender(view('ZZMI'));
    await h.go();
    await tick(350);
    expect(toasts.map((t) => t.msg)).toContain('畫面已經切走，「養好了」沒有記錄');
    expect(store.SRMI.inventory.gem).toBe(15);
    expect(store.ZZMI.inventory.gem).toBe(99);
  });
});

describe('養成的提示', () => {
  it('按了但什麼都沒變，不跳出復原', async () => {
    store.SRMI.entries[0].tgt = side(1);
    await open();
    fireEvent.click(screen.getByText('目標改回目前'));
    expect(toasts).toEqual([]);
    fireEvent.click(screen.getByText('目標全滿'));
    expect(toasts).toHaveLength(1);
  });

  it('讀不到存檔：說明，而且不會把空的存回去', async () => {
    api.plannerGet = vi.fn(async () => { throw new Error('檔案被占用'); });
    render(view());
    await tick(400);
    expect(toasts[0]).toMatchObject({ kind: 'error' });
    expect(toasts[0].msg).toContain('養成目標讀取失敗：檔案被占用');
    expect(api.plannerSave).not.toHaveBeenCalled();
  });
});

describe('養成自動存檔失敗', () => {
  const full = async () => { throw new Error('磁碟空間不足'); };
  const works = async (g, p) => { store[g] = structuredClone(p); };
  const remove = () => fireEvent.click(screen.getAllByTitle('移除')[0]);
  const keys = () => store.SRMI.entries.map((e) => e.key);

  it('要提示；離開這一頁時再存一次', async () => {
    const v = await open();
    api.plannerSave.mockImplementation(full);
    remove();
    await tick(350);
    expect(toasts.at(-1)).toMatchObject({ kind: 'error' });
    expect(toasts.at(-1).msg).toContain('養成計畫沒有存到：磁碟空間不足');
    expect(keys()).toEqual(['k1', 'k2']);
    api.plannerSave.mockImplementation(works);
    v.unmount();
    await tick(10);
    expect(keys()).toEqual(['k2']);
  });

  it('離開時也存不進去：回來看得到剛剛的修改，並且存回去', async () => {
    const v = await open();
    api.plannerSave.mockImplementation(full);
    remove();
    v.unmount();
    await tick(10);
    expect(toasts.at(-1).msg).toContain('沒有存到');
    api.plannerSave.mockImplementation(works);
    render(view());
    await waitFor(() => expect(keys()).toEqual(['k2']));
    expect(screen.getAllByTitle('移除')).toHaveLength(1);
  });

  it('切到別款後才失敗，不會把這一款的存到別款', async () => {
    const v = await open();
    api.plannerSave.mockImplementation(async (g, p) => { if (g === 'SRMI') await full(); store[g] = structuredClone(p); });
    remove();
    v.rerender(view('ZZMI'));
    await tick(400);
    expect(store.ZZMI.entries.map((e) => e.key)).toEqual(['z1']);
    api.plannerSave.mockImplementation(works);
    v.rerender(view());
    await waitFor(() => expect(keys()).toEqual(['k2']));
  });

  it('期間在圖鑑或戰績加的目標要留著，這裡刪掉的不會跑回來', async () => {
    await readPlan(api, 'SRMI');
    api.plannerSave.mockImplementation(full);
    await expect(savePlan(api, 'SRMI', { entries: [entry('k2', '2')], inventory: { gem: 1 } })).rejects.toThrow('磁碟空間不足');
    store.SRMI.entries.push(entry('k3', '3'));
    const p = await readPlan(api, 'SRMI');
    expect([p.entries.map((e) => e.key), p.inventory.gem]).toEqual([['k2', 'k3'], 1]);
    api.plannerSave.mockImplementation(works);
    await savePlan(api, 'SRMI', p);
    store.SRMI.inventory.gem = 7; // 存成功後就以存檔為準
    expect((await readPlan(api, 'SRMI')).inventory.gem).toBe(7);
  });
});

describe('換遊戲時晚到的資料', () => {
  it('上一款的養成資料晚到，不會蓋掉這一款同編號的', async () => {
    store.SRMI.entries = [entry('k1', '1221')];
    store.ZZMI.entries = [entry('z1', '1221')];
    let late;
    api.plannerModel = vi.fn((g, kind, id) => {
      const model = { kind, id, name: `${g} 的角色`, maxLevel: 80, stages: [], skills: [], nodes: [] };
      return g === 'SRMI' ? new Promise((r) => { late = () => r(model); }) : Promise.resolve(model);
    });
    const v = render(view('SRMI'));
    await waitFor(() => expect(late).toBeTruthy());
    v.rerender(view('ZZMI'));
    await waitFor(() => expect(screen.getAllByText('ZZMI 的角色').length).toBeGreaterThan(0));
    await act(async () => { late(); });
    expect(screen.queryByText('SRMI 的角色')).toBeNull();
    expect(screen.getAllByText('ZZMI 的角色').length).toBeGreaterThan(0);
  });
});

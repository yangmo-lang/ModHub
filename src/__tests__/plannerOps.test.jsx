import React from 'react';
import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import { render, screen, fireEvent, cleanup, waitFor, act } from '@testing-library/react';
import { completeEntry, currencyShare, entryMaterials, restoreEntry, singleView, targetCosts } from '../lib/plannerOps.js';

const api = {};
window.modhub = api;
const { default: Planner } = await import('../Planner.jsx');

const side = (level, extra = {}) => ({ level, stage: 0, skills: {}, nodes: [], ...extra });
const entry = (key, id) => ({ key, kind: 'character', id, cur: side(1), tgt: side(80, { stage: 6 }) });

const books = [{ id: 'big', name: '大書', exp: 1000, cost: 100 }, { id: 'small', name: '小書', exp: 100, cost: 10 }];
const result = {
  expItemIds: ['big', 'small'],
  materials: [
    { id: 'gem', name: '寶石', need: 30, have: 12, short: 18, rarity: 3, uses: ['cstage'], usedBy: [{ key: 'k1', count: 10 }, { key: 'k2', count: 20 }] },
    { id: 'gold', name: '信用點', need: 500, have: 0, short: 500, rarity: 2, uses: ['gold'], usedBy: [] },
  ],
  exp: [{ pool: 'p', label: '角色經驗', items: books, need: 3000, shortExp: 2500 }],
  perEntry: [
    { key: 'k1', materials: [{ id: 'gem', count: 10 }], exp: { p: 1005 }, short: {}, shortExp: {} },
    { key: 'k2', materials: [{ id: 'gem', count: 20 }], exp: { p: 1995 }, short: { gem: 18, gold: 199 }, shortExp: { p: 1250 } },
  ],
};

describe('養成純函式', () => {
  it('貨幣花費按清單累計分攤，加總等於總額', () => {
    expect(currencyShare(result, 'k1')).toBe(101);
    expect(currencyShare(result, 'k2')).toBe(199);
    expect(targetCosts(result, 'k2', 'gold')).toEqual({ gem: 20, gold: 199 });
  });

  it('單一目標：需要、缺口、經驗都換成這個目標的', () => {
    const v = singleView(result, 'k2', 'gold');
    expect(v.materials.map((m) => [m.id, m.need, m.short])).toEqual([['gem', 20, 18], ['gold', 199, 199]]);
    expect(v.materials[0].usedBy).toEqual([{ key: 'k2', count: 20 }]);
    expect(v.exp[0]).toMatchObject({ need: 1995, shortExp: 1250 });
    expect(v.exp[0].buy.map((b) => [b.id, b.count])).toEqual([['big', 1], ['small', 3]]);
    expect(singleView(result, 'nope', 'gold')).toBeNull();
  });

  it('養好了扣到 0 為止，沒填的不動；復原是把扣掉的加回去', () => {
    const plan = { entries: [entry('k1', '1'), entry('k2', '2')], inventory: { gem: 4, other: 9 } };
    const done = completeEntry(plan, 'k1', side(80), { gem: 10, gold: 5 });
    expect(done.plan.inventory).toEqual({ gem: 0, other: 9 });
    expect(done.refund).toEqual({ gem: 4 });
    expect(done.plan.entries[0].cur.level).toBe(80);
    // 之後又撿到 2 個、也改了別的目標：都要保留
    const later = { entries: [done.plan.entries[0], { ...done.plan.entries[1], off: true }], inventory: { gem: 2, other: 1 } };
    const back = restoreEntry(later, { entry: plan.entries[0], index: 0, refund: done.refund, restore: (e, old) => ({ ...e, cur: old.cur }) });
    expect(back.inventory).toEqual({ gem: 6, other: 1 });
    expect(back.entries[0].cur.level).toBe(1);
    expect(back.entries[1].off).toBe(true);
  });

  it('移除的目標插回原位置', () => {
    const plan = { entries: [entry('k1', '1'), entry('k3', '3')], inventory: {} };
    expect(restoreEntry(plan, { entry: entry('k2', '2'), index: 1 }).entries.map((e) => e.key)).toEqual(['k1', 'k2', 'k3']);
  });
});

const calc = (plan) => ({
  exp: [], expItemIds: [], notes: [], failed: [],
  materials: [{ id: 'gem', name: '寶石', need: 10 * plan.entries.length, have: 0, short: 0, rarity: 3, usedBy: plan.entries.map((e) => ({ key: e.key, count: 10 })) }],
  perEntry: plan.entries.map((e) => ({ key: e.key, cfg: e, exp: {}, materials: [{ id: 'gem', name: '寶石', count: 10 }], off: !!e.off, short: {}, shortExp: {} })),
});
const last = () => api.plannerSave.mock.calls.at(-1)[1];
let store;
let toasts;
const showToast = (msg, kind, action) => toasts.push({ msg, kind, action });
const undoLast = () => act(async () => { await toasts.filter((t) => t.action).at(-1).action.run(); });
const open = async () => {
  const view = render(<Planner gameId="SRMI" gameName="星鐵" showToast={showToast} />);
  await waitFor(() => screen.getByText('養好了'));
  await waitFor(() => screen.getByText('全部目標'));
  return view;
};

beforeEach(() => {
  toasts = [];
  store = {
    SRMI: { entries: [entry('k1', '1001'), entry('k2', '1002')], inventory: { gem: 15 } },
    ZZMI: { entries: [entry('z1', '2001')], inventory: { gem: 99 } },
  };
  Object.assign(api, {
    plannerGet: vi.fn(async (g) => structuredClone(store[g])),
    plannerSave: vi.fn(async (g, p) => { store[g] = structuredClone(p); return true; }),
    plannerEntities: vi.fn(async () => [{ kind: 'character', id: '1001', name: '三月七' }, { kind: 'character', id: '1002', name: '丹恆' }]),
    plannerModel: vi.fn(async (_g, kind, id) => ({ kind, id, name: id, maxLevel: 80, stages: [], skills: [], nodes: [] })),
    plannerCalc: vi.fn(async (_g, plan) => calc(plan)),
    onPlannerProgress: () => () => {},
  });
});
afterEach(cleanup);

describe('養成操作', () => {
  it('右側可以只看選取的目標；暫不計入就回到全部', async () => {
    await open();
    fireEvent.click(screen.getByText('全部'));
    expect(screen.getByText('需要 20', { exact: false })).toBeTruthy();
    fireEvent.click(screen.getByText('只看 三月七'));
    await waitFor(() => screen.getByText('缺口已扣掉排前面的目標用掉的。'));
    expect(screen.queryByText('需要 20', { exact: false })).toBeNull();
    fireEvent.click(screen.getByLabelText('計入 三月七'));
    await waitFor(() => expect(screen.getByText('只看 三月七').disabled).toBe(true));
    expect(screen.queryByText('缺口已扣掉排前面的目標用掉的。')).toBeNull();
  });

  it('只有一個目標時不顯示切換', async () => {
    store.SRMI.entries.pop();
    render(<Planner gameId="SRMI" gameName="星鐵" showToast={showToast} />);
    await waitFor(() => screen.getByText('養好了'));
    await waitFor(() => screen.getByText('寶石'));
    expect(screen.queryByText('全部目標')).toBeNull();
  });

  it('養好了：改目前值、扣背包；復原兩者都回來', async () => {
    await open();
    fireEvent.click(screen.getByText('養好了'));
    await waitFor(() => expect(store.SRMI.inventory.gem).toBe(5));
    expect(store.SRMI.entries[0].cur.level).toBe(80);
    expect(toasts.at(-1).msg).toContain('背包已扣掉');
    await undoLast();
    await waitFor(() => expect(last().inventory.gem).toBe(15));
    expect(last().entries[0].cur.level).toBe(1);
  });

  it('切到別款遊戲後按復原，只寫回原本那一款', async () => {
    const view = await open();
    fireEvent.click(screen.getByText('養好了'));
    await waitFor(() => expect(store.SRMI.inventory.gem).toBe(5));
    view.rerender(<Planner gameId="ZZMI" gameName="絕區零" showToast={showToast} />);
    // 等絕區零的計畫真的載入、存過一次：還沒載入時本來就不會寫錯，測不出來
    await waitFor(() => expect(api.plannerSave.mock.calls.some(([g]) => g === 'ZZMI')).toBe(true));
    await undoLast();
    await new Promise((r) => setTimeout(r, 350)); // 寫錯的話，自動存檔會存進絕區零
    await waitFor(() => expect(store.SRMI.inventory.gem).toBe(15));
    expect(store.SRMI.entries[0].cur.level).toBe(1);
    expect(store.ZZMI.entries.map((e) => e.key)).toEqual(['z1']);
    expect(store.ZZMI.inventory.gem).toBe(99);
  });

  it('移除可以復原回原位置；讀不到存檔時不寫入', async () => {
    const view = await open();
    fireEvent.click(screen.getAllByTitle('移除')[0]);
    await waitFor(() => expect(store.SRMI.entries.map((e) => e.key)).toEqual(['k2']));
    await undoLast();
    await waitFor(() => expect(store.SRMI.entries.map((e) => e.key)).toEqual(['k1', 'k2']));

    fireEvent.click(screen.getAllByTitle('移除')[0]);
    await waitFor(() => expect(store.SRMI.entries).toHaveLength(1));
    view.unmount();
    api.plannerGet = vi.fn(async () => { throw new Error('忙碌中'); });
    api.plannerSave.mockClear();
    await undoLast();
    expect(api.plannerSave).not.toHaveBeenCalled();
    expect(toasts.at(-1).msg).toContain('復原失敗');
  });

  it('目標改回目前、目標全滿都能復原', async () => {
    await open();
    fireEvent.click(screen.getByText('目標改回目前'));
    await waitFor(() => expect(store.SRMI.entries[0].tgt.level).toBe(1));
    await undoLast();
    await waitFor(() => expect(store.SRMI.entries[0].tgt).toMatchObject({ level: 80, stage: 6 }));
    fireEvent.click(screen.getByText('目標全滿'));
    await waitFor(() => expect(store.SRMI.entries[0].tgt.stage).toBe(0));
    await undoLast();
    await waitFor(() => expect(store.SRMI.entries[0].tgt.stage).toBe(6));
  });
});

describe('已有全清', () => {
  it('復原只把清掉的節點加回來', async () => {
    store.SRMI.entries[0] = { ...entry('k1', '1001'), cur: side(1, { nodes: ['n1'] }), tgt: side(80, { stage: 6, nodes: ['n1'] }) };
    api.plannerModel = vi.fn(async (_g, kind, id) => ({ kind, id, name: id, maxLevel: 80, stages: [], skills: [], nodes: [{ id: 'n1', name: '節點一', group: '行跡' }] }));
    await open();
    fireEvent.click(screen.getByText('已有全清'));
    await waitFor(() => expect(store.SRMI.entries[0].cur.nodes).toEqual([]));
    await undoLast();
    await waitFor(() => expect(store.SRMI.entries[0].cur.nodes).toEqual(['n1']));
  });
});

describe('這個目標需要', () => {
  it('需要量含使用經驗道具的貨幣，不會比缺口少；扣背包的數字不變', () => {
    expect(entryMaterials(result, 'k2', 'gold').map((m) => [m.id, m.count])).toEqual([['gem', 20], ['gold', 199]]);
    const own = { ...result, perEntry: result.perEntry.map((e) => (e.key === 'k2' ? { ...e, materials: [...e.materials, { id: 'gold', count: 50 }] } : e)) };
    expect(entryMaterials(own, 'k2', 'gold').find((m) => m.id === 'gold').count).toBe(249);
    expect(targetCosts(own, 'k2', 'gold').gold).toBe(249);
  });
});

describe('切走再回來', () => {
  const calc = async (_g, plan) => ({ materials: [], exp: [], expItemIds: [], notes: [], failed: [], perEntry: plan.entries.map((e) => ({ key: e.key, cfg: e, exp: {}, materials: [], short: {}, shortExp: {} })) });
  it('停在同一個目標和「只看」；目標不見了就選第一個', async () => {
    let entries = [entry('p1', '1'), entry('p2', '2')];
    Object.assign(api, {
      plannerGet: vi.fn(async () => ({ entries, inventory: {} })), plannerSave: vi.fn(async () => true), plannerCalc: vi.fn(calc),
      plannerEntities: vi.fn(async () => [{ kind: 'character', id: '1', name: '甲' }, { kind: 'character', id: '2', name: '乙' }]),
      plannerModel: vi.fn(async () => ({ error: 'x' })), onPlannerProgress: () => () => {},
    });
    const open = async () => { const r = render(<Planner gameId="SRMI" gameName="星鐵" showToast={() => {}} />); await screen.findByText(/^只看/); return r; };
    const active = () => document.querySelector('.pl-entry.active').textContent;
    const a = await open();
    fireEvent.click(document.querySelectorAll('.pl-entry')[1]);
    fireEvent.click(await screen.findByText('只看 乙'));
    a.unmount();
    const b = await open();
    expect(active()).toContain('乙');
    expect(screen.getByText('只看 乙').className).toContain('active');
    b.unmount();
    entries = [entry('p1', '1'), entry('p3', '2')];
    await open();
    expect(active()).toContain('甲');
    expect(screen.getByText('只看 甲').className).not.toContain('active');
  });
});

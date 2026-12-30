import React from 'react';
import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import { render, screen, fireEvent, cleanup, waitFor, act, within } from '@testing-library/react';
import { farmPayload } from '../lib/farmPayload.js';

const api = {};
window.modhub = api;
const { default: Planner } = await import('../Planner.jsx');
const { FromPlanner } = await import('../FarmLink.jsx');

const mat = (id, need, short, uses, rarity = 2) => ({ id, name: `料${id}`, need, short, uses, rarity, usedBy: [] });
const entry = (id, off) => ({ key: `k-${id}`, kind: 'character', id, off, cur: { level: 1 }, tgt: { level: 90 } });
const RESULT = (entries) => ({
  materials: [mat('110112', 40, 24, ['skill']), mat('2', 500, 500, ['gold']), mat('exp1', 3, 3, [])],
  exp: [{ pool: 'p', label: '經驗', need: 1000, shortExp: 200, items: [], buy: [] }],
  expItemIds: ['exp1'],
  notes: [],
  failed: [],
  perEntry: entries.map((e) => ({ key: e.key, cfg: e, off: Boolean(e.off), exp: { p: 500 }, shortExp: {}, short: { 110112: 12 }, materials: [{ id: '110112', name: 'x', count: 20 }] })),
});
const ROWS = [{ key: 'r1', label: '收容艙段', sub: '擬造花萼', materials: [{ id: '110112', name: '料110112', amount: 24 }], times: 3 }];
const state = (over = {}) => ({
  tool: '三月七小助手', ok: true, reason: '', instance: '帳號一', rows: ROWS,
  manual: Array.from({ length: 9 }, (_, i) => ({ id: `m${i}`, name: `手動${i}`, amount: 1, why: '刷不到' })),
  status: 'off', kept: 2, canUndo: false, ...over,
});

describe('farmPayload', () => {
  const entries = [entry('a'), entry('b'), entry('c', true)];
  const result = RESULT(entries);
  const make = (scope, farm) => farmPayload({ gameId: 'SRMI', scope, view: result, result, farm, nameOf: (e) => `名${e.id}` });
  it('材料帶估算次數（含自己改的來源），經驗道具與暫不計入的目標不算', () => {
    const p = make('all');
    expect(p.materials.map((m) => m.id)).toEqual(['110112', '2']);
    expect(p.materials[0]).toEqual({ id: '110112', name: '料110112', need: 40, short: 24, runs: 2, cost: 10 });
    expect(p.materials[1].runs).toBe(0);
    expect(p.exp).toEqual([{ pool: 'p', need: 1000, shortExp: 200, runs: 0, cost: 0 }]);
    expect(p.entries).toEqual([{ kind: 'character', id: 'a', name: '名a' }, { kind: 'character', id: 'b', name: '名b' }]);
    expect(make('all', { sources: { 110112: { cost: 20, drop: 6 } } }).materials[0]).toMatchObject({ runs: 4, cost: 20 });
    expect(make('k-b').entries.map((e) => e.id)).toEqual(['b']);
    expect(farmPayload({ gameId: 'SRMI', view: null, result })).toBeNull();
  });
});

describe('資源彙總上的連結', () => {
  let plans;
  let toasts;
  let current;
  const showToast = (msg, kind, action) => toasts.push({ msg, kind, action });
  beforeEach(() => {
    plans = { SRMI: { entries: [entry('a'), entry('b')], inventory: {} }, EFMI: { entries: [entry('a')], inventory: { 2: 1 } }, WWMI: { entries: [entry('a')], inventory: {} } };
    toasts = [];
    current = state();
    Object.assign(api, {
      plannerGet: vi.fn(async (g) => structuredClone(plans[g])),
      plannerSave: vi.fn(async () => true),
      plannerEntities: vi.fn(async () => [{ kind: 'character', id: 'a', name: '甲' }, { kind: 'character', id: 'b', name: '乙' }]),
      plannerModel: vi.fn(async () => ({ error: 'x' })),
      plannerCalc: vi.fn(async (_g, plan) => RESULT(plan.entries)),
      onPlannerProgress: () => () => {},
      recordsGet: vi.fn(async () => null),
      farmPreview: vi.fn(async () => current),
      farmApply: vi.fn(async (_g, p) => { current = state({ status: 'same', canUndo: true, scope: p.scope }); return current; }),
      farmUndo: vi.fn(async () => { current = state(); return current; }),
    });
  });
  afterEach(cleanup);

  const show = (gameId = 'SRMI', props = {}) => render(<Planner gameId={gameId} gameName="星鐵" showToast={showToast} {...props} />);
  const openButton = () => screen.findByText('🎯 帶到自動每日');
  const dialog = () => screen.getByRole('dialog');
  const applyButton = () => within(dialog()).getByText('套用');
  const openDialog = async () => {
    fireEvent.click(await openButton());
    await waitFor(() => expect(applyButton().disabled).toBe(false));
  };

  it('對話框列出要刷的與要自己刷的；套用、查看、復原', async () => {
    const onOpenDaily = vi.fn();
    show('SRMI', { onOpenDaily });
    await openDialog();
    const d = dialog();
    for (const text of ['三月七小助手 · 帳號一', '收容艙段', '約 3 次', '料110112 ×24', '會用開拓力', '你原本的 2 項體力計畫會保留，排在後面', '還沒有背包資料，次數會偏多，先按同步比較準']) expect(d.textContent).toContain(text);
    expect(d.textContent).not.toContain('手動8');
    fireEvent.click(within(d).getByText('還有 3 種'));
    expect(d.textContent).toContain('手動8');

    fireEvent.click(applyButton());
    await screen.findByText('✓ 自動每日正在刷這份計畫');
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(api.farmApply.mock.calls[0][0]).toBe('SRMI');
    expect(api.farmApply.mock.calls[0][1]).toMatchObject({ scope: 'all', entries: [{ name: '甲' }, { name: '乙' }] });
    fireEvent.click(screen.getByText('查看'));
    expect(onOpenDaily).toHaveBeenCalled();

    const toast = toasts.find((t) => t.msg === '自動每日會先刷這些材料');
    expect(toast.action.label).toBe('復原');
    await act(() => toast.action.run());
    expect(api.farmUndo).toHaveBeenCalledWith('SRMI');
    await openButton();
  });

  it('範圍：預設跟著彙總，可以換；套用別的範圍後狀態跟套用的比', async () => {
    show();
    await openDialog();
    const toggle = () => [...dialog().querySelectorAll('.fl-scope button')];
    expect(toggle().map((b) => [b.textContent, b.className])).toEqual([['全部目標', 'active'], ['只刷 甲', '']]);
    fireEvent.click(toggle()[1]);
    await waitFor(() => expect(applyButton().disabled).toBe(false));
    expect(api.farmPreview.mock.calls.at(-1)[1]).toMatchObject({ scope: 'k-a', entries: [{ id: 'a' }] });
    expect(api.farmPreview.mock.calls.at(-1)[1].materials).toEqual([{ id: '110112', name: '料110112', need: 20, short: 12, runs: 1, cost: 10 }]);
    fireEvent.click(applyButton());
    await screen.findByText('✓ 自動每日正在刷這份計畫');
    await waitFor(() => expect(api.farmPreview.mock.calls.at(-1)[1].scope).toBe('k-a'), { timeout: 2000 });
  });

  it('計畫改過：更新也要先看對話框；套用失敗留在對話框', async () => {
    current = state({ status: 'changed' });
    api.farmApply = vi.fn(async () => { throw new Error("Error invoking remote method 'farm:apply': Error: 三月七小助手開著"); });
    show('SRMI');
    await screen.findByText('計畫改過了');
    fireEvent.click(screen.getByText('更新'));
    await waitFor(() => expect(applyButton().disabled).toBe(false));
    expect(api.farmApply).not.toHaveBeenCalled();
    fireEvent.click(applyButton());
    await within(dialog()).findByText('三月七小助手開著');
    expect(applyButton().disabled).toBe(false);
    expect(toasts).toEqual([]);
    fireEvent.click(within(dialog()).getByText('取消'));
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('沒有可以刷的不能套用', async () => {
    current = state({ rows: [] });
    show();
    fireEvent.click(await openButton());
    await within(dialog()).findByText('沒有可以自動刷的材料。');
    expect(applyButton().disabled).toBe(true);
  });

  it('終末地：MaaEnd 自己看庫存', async () => {
    current = state({ tool: 'MaaEnd', kept: 0 });
    show('EFMI');
    await openDialog();
    expect(dialog().textContent).toContain('MaaEnd 會自己看遊戲裡的庫存，刷到上面的數量為止');
    expect(dialog().textContent).toContain('會用理智');
    expect(dialog().textContent).not.toContain('體力計畫');
    expect(dialog().querySelector('.fl-scope')).toBeNull();
  });

  it('終末地的武器：基質一起加進目標，復原也一起拿掉；原本隨機刷就不預選', async () => {
    const w = (id) => ({ ...entry(id), kind: 'weapon' });
    plans.EFMI.entries = [entry('a'), w('wpn_1'), w('wpn_2'), w('wpn_3')];
    api.plannerEntities = vi.fn(async () => [{ kind: 'character', id: 'a', name: '甲' }, ...['wpn_1', 'wpn_2', 'wpn_3'].map((id) => ({ kind: 'weapon', id, name: `劍${id.at(-1)}` }))]);
    let me = { found: true, supported: true, enabled: false, mode: 'Random', available: ['wpn_1', 'wpn_2'], selected: ['wpn_2'] };
    api.meEssence = vi.fn(async () => me);
    api.meChangeEssence = vi.fn(async () => me);
    show('EFMI');
    await openDialog();
    const box = await within(dialog()).findByLabelText('武器的基質也一起刷：劍1');
    expect(box.checked).toBe(true);
    fireEvent.click(applyButton());
    await waitFor(() => expect(api.meChangeEssence).toHaveBeenCalledWith({ add: ['wpn_1'] }));
    await waitFor(() => expect(toasts).toHaveLength(1));
    await act(() => toasts[0].action.run());
    expect(api.meChangeEssence).toHaveBeenLastCalledWith({ remove: ['wpn_1'] });
    cleanup();

    me = { ...me, enabled: true };
    api.meChangeEssence.mockClear();
    show('EFMI');
    await openDialog();
    expect((await within(dialog()).findByLabelText(/武器的基質/)).checked).toBe(false);
    fireEvent.click(applyButton());
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(api.meChangeEssence).not.toHaveBeenCalled();

    // 沒有材料缺口（rows 空）時，只要有勾選基質目標仍可套用，復原不呼叫 farmUndo
    cleanup();
    current = state({ rows: [] });
    me = { found: true, supported: true, enabled: false, mode: 'Target', selected: [], available: ['wpn_1'] };
    toasts = [];
    api.farmApply.mockClear();
    api.farmUndo.mockClear();
    api.meChangeEssence.mockClear();
    show('EFMI');
    await openDialog();
    expect((await within(dialog()).findByLabelText(/武器的基質/)).checked).toBe(true);
    fireEvent.click(applyButton());
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(api.farmApply).not.toHaveBeenCalled();
    expect(api.meChangeEssence).toHaveBeenCalledWith({ add: ['wpn_1'] });
    expect(toasts[0].msg).toBe('已加入基質目標');
    await act(() => toasts[0].action.run());
    expect(api.farmUndo).not.toHaveBeenCalled();
    expect(api.meChangeEssence).toHaveBeenLastCalledWith({ remove: ['wpn_1'] });
    delete api.meEssence;
  });

  it('沒裝工具或別的遊戲不顯示；其他原因顯示一行小字', async () => {
    current = state({ ok: false, missing: true, reason: '找不到三月七小助手（March7th Assistant.exe）。請到「自動每日」指定資料夾，或先下載' });
    show();
    await waitFor(() => expect(api.farmPreview).toHaveBeenCalled());
    expect(document.querySelector('.fl-line')).toBeNull();
    cleanup();
    current = state({ ok: false, reason: '版本太舊，請更新' });
    show();
    await screen.findByText('版本太舊，請更新');
    expect(screen.queryByText('🎯 帶到自動每日')).toBeNull();
    cleanup();
    api.farmPreview.mockClear();
    show('WWMI');
    await screen.findByText('料110112');
    expect(api.farmPreview).not.toHaveBeenCalled();
  });

  it('換遊戲後才回來的舊答案不顯示', async () => {
    let late;
    api.farmPreview = vi.fn((g) => (g === 'SRMI' ? new Promise((r) => { late = r; }) : Promise.resolve(state({ status: 'changed' }))));
    const view = show();
    await waitFor(() => expect(late).toBeTruthy());
    view.rerender(<Planner gameId="EFMI" gameName="終末地" showToast={showToast} />);
    await screen.findByText('計畫改過了');
    await act(async () => late(state({ status: 'same' })));
    expect(screen.queryByText('✓ 自動每日正在刷這份計畫')).toBeNull();
  });

  it('對話框開著時計畫變了：新清單回來前不能套用', async () => {
    const view = show();
    await openDialog();
    api.farmPreview = vi.fn(() => new Promise(() => {}));
    fireEvent.click([...dialog().querySelectorAll('.fl-scope button')][1]);
    expect(applyButton().disabled).toBe(true);
    view.unmount();
  });

  it('自動每日頁的入口', () => {
    const go = vi.fn();
    render(<FromPlanner onClick={go} />);
    fireEvent.click(screen.getByText('從養成計算帶入要刷的材料'));
    expect(go).toHaveBeenCalled();
    cleanup();
    expect(render(<FromPlanner />).container.textContent).toBe('');
  });
});

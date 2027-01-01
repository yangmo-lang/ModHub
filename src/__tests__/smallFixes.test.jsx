import React from 'react';
import { describe, it, expect, vi, beforeAll, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, cleanup, waitFor, act } from '@testing-library/react';
import { minimalPlaces } from '../lib/essence.js';
import { addSaved, loadSaved, removeSaved, updateSaved } from '../lib/blueprintSaved.js';

const api = {};
let Codex, Planner, Blueprint, openCodexSection;
beforeAll(async () => {
  window.modhub = api;
  Codex = (await import('../Codex.jsx')).default;
  Planner = (await import('../Planner.jsx')).default;
  Blueprint = (await import('../Blueprint.jsx')).default;
  ({ openCodexSection } = await import('../lib/codexSection.js'));
});
let toasts;
const showToast = (msg, kind, action) => toasts.push({ msg, kind, action });
const undoLast = () => act(async () => { await toasts.filter((t) => t.action).at(-1).action.run(); });
beforeEach(() => { toasts = []; for (const k of Object.keys(api)) delete api[k]; });
afterEach(() => { cleanup(); localStorage.clear(); });

const cards = () => [...document.querySelectorAll('.codex-card .codex-name')].map((n) => n.textContent.trim());
const codex = (sections) => ({ fetchedAt: 0, source: 'skland', siteUrl: '', preview: { groups: [], pools: [], activities: [], news: [], note: '' }, sections });

describe('圖鑑', () => {
  it('角色分頁的「只看有本機 MOD」會過濾', async () => {
    api.codexGet = vi.fn(async () => codex([{ kind: 'character', label: '角色', items: [{ id: 'c1', kind: 'character', name: '甲' }, { id: 'c2', kind: 'character', name: '乙' }] }]));
    openCodexSection('character');
    render(<Codex gameId="SRMI" gameName="星鐵" categories={[{ name: 'b', total: 2, character: { id: 'c2' } }]} />);
    await waitFor(() => expect(cards()).toEqual(['甲', '乙']));
    fireEvent.click(screen.getByLabelText('只看有本機 MOD'));
    await waitFor(() => expect(cards()).toEqual(['乙']));
  });

  it('剛加入養成的武器，不必重新聚焦就出現在「養成中的武器」', async () => {
    let plan = { entries: [], inventory: {} };
    Object.assign(api, {
      codexGet: vi.fn(async () => codex([{ kind: 'weapon', label: '武器', items: [{ id: '1', kind: 'weapon', name: '甲劍', zh: '甲剑' }] }])),
      codexDetail: vi.fn(async () => ({})),
      essenceGet: vi.fn(async () => ({ slots: [[{ id: 1, tc: '力量' }], [], []], places: [{ tc: '樞紐區' }], weapons: [{ id: 'wpn_a', cn: '甲剑', tc: '甲劍', terms: [1], places: [0] }] })),
      meEssence: vi.fn(async () => ({ found: true, supported: true, selected: [], available: ['wpn_a'], before: [] })),
      plannerGet: vi.fn(async () => structuredClone(plan)),
      plannerSave: vi.fn(async (_g, p) => { plan = p; }),
      plannerEntities: vi.fn(async () => [{ kind: 'weapon', id: 'wpn_a', name: '甲劍' }]),
      plannerDefault: vi.fn(async () => ({ key: 'k1', kind: 'weapon', id: 'wpn_a', cur: {}, tgt: {} })),
    });
    openCodexSection('weapon');
    render(<Codex gameId="EFMI" gameName="終末地" categories={[]} />);
    await screen.findByText('🎯 基質目標');
    expect(screen.queryByText('＋ 養成中的武器')).toBeNull();
    fireEvent.click(document.querySelector('.codex-card'));
    fireEvent.click(await screen.findByText('＋ 加入養成'));
    expect(await screen.findByText('＋ 養成中的武器')).toBeTruthy();
  });
});

describe('養成的背包', () => {
  let store;
  const side = { level: 1, stage: 0, skills: {}, nodes: [] };
  const entry = (key, id) => ({ key, kind: 'character', id, cur: side, tgt: { ...side, level: 80 } });
  const calc = (plan) => ({
    exp: [], expItemIds: [], notes: [], failed: [],
    materials: [{ id: 'gem', name: '寶石', need: 10, have: 12, short: 8, rarity: 3, usedBy: [] }],
    perEntry: plan.entries.map((e) => ({ key: e.key, cfg: e, exp: {}, materials: [{ id: 'gem', name: '寶石', count: 10 }], short: {}, shortExp: {} })),
  });
  beforeEach(() => {
    store = { SRMI: { entries: [entry('k1', '1001')], inventory: { gem: 12 } }, ZZMI: { entries: [entry('z1', '2001')], inventory: { gem: 99 } } };
    Object.assign(api, {
      plannerGet: vi.fn(async (g) => structuredClone(store[g])),
      plannerSave: vi.fn(async (g, p) => { store[g] = structuredClone(p); return true; }),
      plannerEntities: vi.fn(async () => []),
      plannerModel: vi.fn(async (_g, kind, id) => ({ kind, id, name: id, maxLevel: 80, stages: [], skills: [], nodes: [] })),
      plannerCalc: vi.fn(async (_g, plan) => calc(plan)),
      onPlannerProgress: () => () => {},
    });
  });
  const open = async () => {
    const view = render(<Planner gameId="SRMI" gameName="星鐵" showToast={showToast} />);
    await screen.findByText('✓ 補滿');
    return view;
  };
  const toZZ = async (view) => {
    view.rerender(<Planner gameId="ZZMI" gameName="絕區零" showToast={showToast} />);
    await waitFor(() => expect(api.plannerSave.mock.calls.some(([g]) => g === 'ZZMI')).toBe(true));
  };
  for (const button of ['清空背包', '✓ 補滿']) {
    it(`「${button}」換遊戲後復原，只寫回原本那一款`, async () => {
      const view = await open();
      fireEvent.click(screen.getByText(button));
      await waitFor(() => expect(store.SRMI.inventory.gem).not.toBe(12));
      await toZZ(view);
      await undoLast();
      await new Promise((r) => setTimeout(r, 350));
      await waitFor(() => expect(store.SRMI.inventory.gem).toBe(12));
      expect(store.ZZMI.inventory).toEqual({ gem: 99 });
    });
  }

  it('補滿是加上缺口，不會把持有數改少；連按不重複加', async () => {
    await open();
    fireEvent.click(screen.getByText('✓ 補滿'));
    fireEvent.click(screen.getByText('✓ 補滿'));
    await waitFor(() => expect(store.SRMI.inventory.gem).toBe(20));
    expect(toasts.at(-1).msg).toBe('已補滿「寶石」（20）');
  });

  it('剛改過持有數、還沒重算就按補滿：補到剛好夠，不會多補', async () => {
    await open();
    const box = screen.getByPlaceholderText('持有');
    fireEvent.change(box, { target: { value: '15' } });
    fireEvent.blur(box);
    fireEvent.click(screen.getByText('✓ 補滿'));
    await waitFor(() => expect(store.SRMI.inventory.gem).toBe(20));
  });

  it('千分位、全形數字、全形加號認得；看不懂的不蓋掉原值', async () => {
    await open();
    const box = screen.getByPlaceholderText('持有');
    const type = async (text, want) => {
      fireEvent.change(box, { target: { value: text } });
      fireEvent.blur(box);
      await waitFor(() => { expect(store.SRMI.inventory.gem).toBe(want); expect(box.value).toBe(String(want)); });
    };
    await type('1,234', 1234);
    await type('１２', 12);
    await type('＋５', 17);
    await type('abc', 17);
  });
});

describe('藍圖收藏只有一份', () => {
  const A = 'EFO01aaaaaaaaaa';
  const B = 'EFO01bbbbbbbbbb';
  beforeEach(() => {
    api.blueprintGet = vi.fn(async () => ({ title: 't', fetchedAt: 0, source: { page: '', repo: '', file: '', license: { url: '', name: '' } }, regions: [{ key: 'asia', title: '亞服', entries: [{ code: A, label: '甲' }, { code: B, label: '乙' }] }] }));
  });
  const star = (name) => screen.getByLabelText(`收藏 ${name}`);

  it('★ 跟著收藏清單走；舊 ★ 搬進去一次，移除後不會回來', async () => {
    localStorage.setItem('modhub.blueprint.favs', JSON.stringify([A]));
    render(<Blueprint showToast={showToast} />);
    await waitFor(() => expect(star('甲').textContent).toBe('★'));
    expect(loadSaved().map((x) => x.code)).toEqual([A]);
    act(() => { removeSaved(A); });
    expect(star('甲').textContent).toBe('☆');
    expect(localStorage.getItem('modhub.blueprint.favs')).toBe('[]');
    act(() => { addSaved({ code: B }); });
    expect(star('乙').textContent).toBe('★');
  });

  it('取消有備註的收藏可以復原', async () => {
    addSaved({ code: A, label: '甲' });
    updateSaved(A, { note: '放在主基地' });
    render(<Blueprint showToast={showToast} />);
    await waitFor(() => star('甲'));
    fireEvent.click(star('甲'));
    expect(loadSaved()).toEqual([]);
    await undoLast();
    expect(loadSaved()[0]).toMatchObject({ code: A, note: '放在主基地' });
    expect(star('甲').textContent).toBe('★');
  });

  it('收藏滿 200 個時按 ★ 要說', async () => {
    localStorage.setItem('modhub.blueprint.saved', JSON.stringify(Array.from({ length: 200 }, (_, i) => ({ code: `EF01x${i}` }))));
    render(<Blueprint showToast={showToast} />);
    await waitFor(() => star('甲'));
    fireEvent.click(star('甲'));
    expect(star('甲').textContent).toBe('☆');
    expect(toasts.at(-1)).toMatchObject({ msg: '個人收藏已滿（最多 200 個）', kind: 'error' });
  });
});

describe('最少覆蓋地點', () => {
  const w = (...ids) => ids.map((id) => ({ id }));
  const byPlace = new Map([['p0', []], ['p1', w(1, 2, 3, 4)], ['p2', w(1, 2, 5)], ['p3', w(3, 4, 6)]]);

  it('貪婪要 3 個的情況只選 2 個；沒目標的地點不選', () => {
    expect(minimalPlaces(['p0', 'p1', 'p2', 'p3'], byPlace)).toEqual(['p2', 'p3']);
    expect(minimalPlaces(['p0'], byPlace)).toEqual([]);
  });

  it('同樣數量取排前面的；超過 20 個地點仍覆蓋全部', () => {
    expect(minimalPlaces(['a', 'b'], new Map([['a', w(1)], ['b', w(1)]]))).toEqual(['a']);
    const ids = Array.from({ length: 25 }, (_, i) => `q${i}`);
    expect(minimalPlaces(ids, new Map(ids.map((id, i) => [id, w(i)])))).toEqual(ids);
  });
});

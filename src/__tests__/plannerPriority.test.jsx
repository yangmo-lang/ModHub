import React from 'react';
import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import { render, screen, fireEvent, cleanup, waitFor } from '@testing-library/react';
import { estimate, expMaterials } from '../lib/farm.js';

const api = {};
window.modhub = api;
const { default: Planner } = await import('../Planner.jsx');
const { default: Codex } = await import('../Codex.jsx');

const entry = (key, id) => ({ key, kind: 'character', id, cur: { level: 1, stage: 0, skills: {}, nodes: [] }, tgt: { level: 80, stage: 6, skills: {}, nodes: [] } });
const calc = (plan) => ({
  materials: [], exp: [], expItemIds: [], notes: [], failed: [],
  perEntry: plan.entries.map((e, i) => ({ key: e.key, cfg: e, exp: {}, materials: [], off: !!e.off, short: !e.off && i ? { gem: 3 } : {}, shortExp: {} })),
});
const last = () => api.plannerSave.mock.calls.at(-1)?.[1];

beforeEach(() => {
  Object.assign(api, {
    plannerGet: vi.fn(async () => ({ entries: [entry('k1', '1001'), entry('k2', '1002')], inventory: {} })),
    plannerSave: vi.fn(async () => true),
    plannerEntities: vi.fn(async () => [{ kind: 'character', id: '1001', name: '三月七' }, { kind: 'character', id: '1002', name: '丹恆' }, { kind: 'character', id: '1003', name: '姬子' }]),
    plannerModel: vi.fn(async () => ({ error: 'x' })),
    plannerCalc: vi.fn(async (_g, plan) => calc(plan)),
    plannerDefault: vi.fn(async (_g, kind, id) => entry(`new-${id}`, id)),
    onPlannerProgress: () => () => {},
  });
});
afterEach(cleanup);

describe('養成目標', () => {
  it('選角視窗加完不關，可以連續加', async () => {
    render(<Planner gameId="SRMI" gameName="星鐵" showToast={() => {}} />);
    await waitFor(() => expect(screen.getByText('＋ 角色').disabled).toBe(false));
    fireEvent.click(screen.getByText('＋ 角色'));
    const dialog = screen.getByRole('dialog');
    const pick = (name) => fireEvent.click([...dialog.querySelectorAll('.pick')].find((b) => b.textContent.includes(name)));
    pick('姬子');
    await waitFor(() => screen.getByText('已加入 1 個，可以繼續選'));
    pick('三月七');
    await waitFor(() => screen.getByText('已加入 2 個，可以繼續選'));
    expect(screen.getByRole('dialog')).toBeTruthy();
    fireEvent.click(screen.getByText('完成'));
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('加角色時用戰績查到的等級開始；讀不到戰績就從預設開始', async () => {
    const add = async () => {
      const { unmount } = render(<Planner gameId="SRMI" gameName="星鐵" showToast={() => {}} />);
      await waitFor(() => expect(screen.getByText('＋ 角色').disabled).toBe(false));
      fireEvent.click(screen.getByText('＋ 角色'));
      fireEvent.click([...screen.getByRole('dialog').querySelectorAll('.pick')].find((b) => b.textContent.includes('姬子')));
      await waitFor(() => screen.getByText('已加入 1 個，可以繼續選'));
      await waitFor(() => expect(last()?.entries.at(-1).id).toBe('1003'));
      const { level } = last().entries.at(-1).cur;
      unmount();
      return level;
    };
    api.recordsGet = vi.fn(async () => ({ characters: [{ id: '1001', level: 70 }, { id: '1003', level: 60 }] }));
    expect(await add()).toBe(60);
    api.plannerSave.mockClear();
    api.recordsGet = vi.fn(async () => { throw new Error('x'); });
    expect(await add()).toBe(1);
    delete api.recordsGet;
  });

  it('上下移動改優先順序，取消勾選存成暫不計入', async () => {
    render(<Planner gameId="SRMI" gameName="星鐵" showToast={() => {}} />);
    await waitFor(() => screen.getByText('缺 1 種材料'));
    fireEvent.click(screen.getAllByTitle('往下')[0]);
    await waitFor(() => expect(last().entries.map((e) => e.key)).toEqual(['k2', 'k1']));
    fireEvent.click(screen.getByLabelText('計入 丹恆'));
    await waitFor(() => expect(last().entries[0].off).toBe(true));
    await waitFor(() => screen.getByText('暫不計入'));
  });
});

describe('圖鑑背景更新', () => {
  it('先顯示舊資料，更新完換上新的', async () => {
    const make = (name) => ({ gameId: 'SRMI', source: 'nanoka.cc', fetchedAt: 1, sections: [{ kind: 'character', label: name, items: [] }], preview: { note: '', groups: [], pools: [], activities: [], news: [] } });
    let done;
    api.codexGet = vi.fn((_g, force) => (force ? new Promise((r) => { done = r; }) : Promise.resolve({ ...make('舊'), revalidating: true })));
    render(<Codex gameId="SRMI" gameName="星鐵" categories={[]} onShowLocal={() => {}} onFindMods={() => {}} />);
    await waitFor(() => screen.getByText('舊（0）'));
    expect(screen.getByText('更新中…')).toBeTruthy();
    done(make('新'));
    await waitFor(() => screen.getByText('新（0）'));
  });
});

describe('天數的經驗道具', () => {
  const mats = expMaterials([{ pool: 'hsrChar', label: '角色經驗', shortExp: 1000000 }]);
  it('沒填掉落資料就不算', () => {
    expect(estimate('SRMI', mats).stamina).toBe(0);
  });
  it('自訂每次 10 體力拿 2 萬經驗：50 次共 500', () => {
    const r = estimate('SRMI', mats, { sources: { 'exp:hsrChar': { cost: 10, drop: 20000 } } });
    expect(r.stamina).toBe(500);
  });
});

it('圖鑑的卡池：已結束的排最後', async () => {
  const H = 3600000;
  const pool = (name, from, to) => ({ type: '角色卡池', name, start: Date.now() + from * H, end: Date.now() + to * H, items: [] });
  api.codexGet = vi.fn(async () => ({ gameId: 'SRMI', source: 'nanoka.cc', fetchedAt: 1, sections: [], preview: { note: '', groups: [], pools: [pool('舊池', -90, -9), pool('現在', -5, 50), pool('下一期', 50, 90)], activities: [], news: [] } }));
  render(<Codex gameId="ZZMI" gameName="絕區零" categories={[]} onShowLocal={() => {}} onFindMods={() => {}} />);
  await screen.findByText('現在');
  expect([...document.querySelectorAll('.pool-head b')].map((b) => b.textContent)).toEqual(['現在', '下一期', '舊池']);
});

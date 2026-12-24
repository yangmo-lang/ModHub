import React from 'react';
import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import { render, screen, fireEvent, cleanup, waitFor, act } from '@testing-library/react';

const api = {};
window.modhub = api;
const { default: Planner } = await import('../Planner.jsx');
const { default: Codex } = await import('../Codex.jsx');
const { default: FarmDays } = await import('../FarmDays.jsx');
const { filterEntries } = await import('../Blueprint.jsx');

const entry = (key, id) => ({ key, kind: 'character', id, cur: { level: 1, stage: 0, skills: {}, nodes: [] }, tgt: { level: 80, stage: 6, skills: {}, nodes: [] } });
const emptyCalc = { materials: [], exp: [], perEntry: [], expItemIds: [], notes: [], failed: [] };

beforeEach(() => {
  Object.assign(api, {
    plannerGet: vi.fn(async () => ({ entries: [entry('k1', '1001')], inventory: {} })),
    plannerSave: vi.fn(async () => true),
    plannerEntities: vi.fn(async () => [{ kind: 'character', id: '1001', name: '三月七' }]),
    plannerModel: vi.fn(async () => { throw new Error('離線'); }),
    plannerCalc: vi.fn(async () => ({ ...emptyCalc, failed: [{ key: 'k1', kind: 'character', id: '1001', error: '連線逾時' }] })),
    plannerDefault: vi.fn(async () => entry('k2', '1002')),
    plannerHoyoSync: vi.fn(),
    onPlannerProgress: () => () => {},
  });
});
afterEach(cleanup);

describe('養成計算', () => {
  it('有目標讀不到時明講沒算進去，可以重試', async () => {
    render(<Planner gameId="SRMI" gameName="星鐵" showToast={() => {}} />);
    await waitFor(() => expect(screen.getByRole('alert').textContent).toContain('三月七 的資料讀不到'));
    const before = api.plannerModel.mock.calls.length;
    fireEvent.click(screen.getAllByText('重試')[0]);
    await waitFor(() => expect(api.plannerModel.mock.calls.length).toBeGreaterThan(before));
  });

  it('改完馬上離開分頁，修改還是會存下來', async () => {
    const view = render(<Planner gameId="SRMI" gameName="星鐵" showToast={() => {}} />);
    await waitFor(() => expect(api.plannerSave).toHaveBeenCalled());
    api.plannerSave.mockClear();
    fireEvent.click(screen.getByTitle('移除'));
    view.unmount();
    expect(api.plannerSave).toHaveBeenCalledWith('SRMI', expect.objectContaining({ entries: [] }));
  });

  it('同步途中切到別的遊戲，結果只寫回原本的遊戲', async () => {
    let done;
    api.plannerHoyoSync = vi.fn(() => new Promise((r) => { done = r; }));
    api.plannerGet = vi.fn(async (g) => ({ entries: [entry(`k-${g}`, '1001')], inventory: {} }));
    const view = render(<Planner gameId="SRMI" gameName="星鐵" showToast={() => {}} />);
    await waitFor(() => expect(screen.getByText('↻ 從 HoYoLAB 同步').disabled).toBe(false));
    fireEvent.click(screen.getByText('↻ 從 HoYoLAB 同步'));
    view.rerender(<Planner gameId="ZZMI" gameName="絕區零" showToast={() => {}} />);
    await act(async () => { done({ results: [], inventory: { mat: 5 } }); });
    await waitFor(() => expect(api.plannerSave).toHaveBeenCalledWith('SRMI', expect.objectContaining({ inventory: { mat: 5 } })));
    expect(api.plannerSave.mock.calls.filter(([g, p]) => g === 'ZZMI' && p.inventory.mat)).toEqual([]);
  });

  it('同步途中離開再回來，結果套用到新的這一頁，之後的修改不會蓋回舊資料', async () => {
    let done;
    api.plannerHoyoSync = vi.fn(() => new Promise((r) => { done = r; }));
    const first = render(<Planner gameId="SRMI" gameName="星鐵" showToast={() => {}} />);
    await waitFor(() => expect(screen.getByText('↻ 從 HoYoLAB 同步').disabled).toBe(false));
    fireEvent.click(screen.getByText('↻ 從 HoYoLAB 同步'));
    first.unmount();
    render(<Planner gameId="SRMI" gameName="星鐵" showToast={() => {}} />);
    await waitFor(() => screen.getByTitle('移除'));
    await act(async () => { done({ results: [], inventory: { mat: 5 } }); });
    fireEvent.click(screen.getByTitle('移除'));
    await waitFor(() => expect(api.plannerSave).toHaveBeenLastCalledWith('SRMI', expect.objectContaining({ entries: [], inventory: { mat: 5 } })));
  });
});

describe('圖鑑', () => {
  const item = { id: '1002', kind: 'character', name: '丹恆', zh: '丹恒', en: 'Dan Heng' };
  const codex = { gameId: 'SRMI', source: 'nanoka.cc', fetchedAt: 1, stale: true, error: '連線逾時', sections: [{ kind: 'character', label: '角色', items: [item] }], preview: { note: '', groups: [], pools: [], activities: [], news: [] } };

  it('離線時標明是舊資料；詳細資料可以直接加入養成', async () => {
    api.codexGet = vi.fn(async () => codex);
    api.codexDetail = vi.fn(async () => ({}));
    api.plannerGet = vi.fn(async () => ({ entries: [], inventory: {}, farm: { perDay: 300 } }));
    render(<Codex gameId="SRMI" gameName="星鐵" categories={[]} onShowLocal={() => {}} onFindMods={() => {}} />);
    await waitFor(() => screen.getByText(/讀不到最新資料/));
    fireEvent.click(screen.getByText('角色（1）'));
    fireEvent.click(screen.getByText('丹恆'));
    fireEvent.click(screen.getByText('＋ 加入養成'));
    await waitFor(() => screen.getByText(/已加入養成計算/));
    expect(api.plannerSave).toHaveBeenCalledWith('SRMI', { entries: [entry('k2', '1002')], inventory: {}, farm: { perDay: 300 } });
  });
});

describe('天數與藍圖', () => {
  it('沒有內建掉落資料的遊戲顯示「—」而不是 0', () => {
    render(<FarmDays gameId="WWMI" materials={[{ id: 'a', name: '材料', short: 3, uses: ['skill'] }]} onChange={() => {}} />);
    expect(screen.getAllByText('—')).toHaveLength(2);
    expect(screen.getByText(/沒有內建掉落資料/)).toBeTruthy();
  });

  it('藍圖可以搜名稱、分類、只看收藏，空的分段不顯示', () => {
    const list = [{ type: 'section', title: '電池' }, { type: 'code', label: '低容', code: 'A1' }, { type: 'section', title: '裝備' }, { type: 'code', label: '零件', code: 'B2' }];
    expect(filterEntries(list, '電池', new Set(), false).map((e) => e.code || e.title)).toEqual(['電池', 'A1']);
    expect(filterEntries(list, '零件', new Set(), false).map((e) => e.code || e.title)).toEqual(['裝備', 'B2']);
    expect(filterEntries(list, '', new Set(['B2']), true).map((e) => e.code || e.title)).toEqual(['裝備', 'B2']);
  });
});

describe('藍圖轉換進度', () => {
  it('查進度偶爾失敗會自動重試，之後照常完成', async () => {
    vi.useFakeTimers();
    try {
      const { default: BlueprintConvert } = await import('../BlueprintConvert.jsx');
      const job = { id: 'j1', source: 'cn', target: 'asia', status: 'running', progress: '處理中', createdAt: 1 };
      Object.assign(api, {
        bpConvStatus: vi.fn(async () => null),
        bpConvHistory: vi.fn(async () => [job]),
        bpConvJob: vi.fn().mockRejectedValueOnce(new Error('連不上轉換服務')).mockResolvedValue({ ...job, status: 'succeeded', outputCode: 'EFO01OK' }),
      });
      const toast = vi.fn();
      render(<BlueprintConvert showToast={toast} />);
      await act(async () => { await vi.advanceTimersByTimeAsync(3000); });
      expect(screen.getByText(/自動重試中/)).toBeTruthy();
      await act(async () => { await vi.advanceTimersByTimeAsync(6000); });
      expect(toast).toHaveBeenCalledWith(expect.stringContaining('轉換完成'));
    } finally {
      vi.useRealTimers();
    }
  });
});

describe('改等級時的突破階段', () => {
  it('調低等級會跟著降突破，調高會補上；剛好在突破等級時保留原本的', async () => {
    const { stageForLevel } = await import('../Planner.jsx');
    const stages = [20, 30, 40, 50, 60, 70].map((level, i) => ({ stage: i + 1, level }));
    expect(stageForLevel(stages, 60, 6)).toBe(5);
    expect(stageForLevel(stages, 60, 4)).toBe(4);
    expect(stageForLevel(stages, 65, 0)).toBe(5);
    expect(stageForLevel(stages, 1, 5)).toBe(0);
    expect(stageForLevel(stages, 80, 6)).toBe(6);
  });
});

describe('養成：同步與突破階段', () => {
  const model = { game: 'ZZMI', kind: 'character', id: '1001', name: '艾蓮', maxLevel: 80, skills: [], nodes: [], stages: [20, 30, 40, 50, 60, 70].map((level, i) => ({ stage: i + 1, level, materials: [] })) };
  const full = () => ({ key: 'k1', kind: 'character', id: '1001', cur: { level: 1, stage: 0, skills: {}, nodes: [] }, tgt: { level: 80, stage: 6, skills: {}, nodes: [] } });
  beforeEach(() => {
    api.plannerGet = vi.fn(async () => ({ entries: [full()], inventory: {} }));
    api.plannerModel = vi.fn(async () => model);
    api.plannerCalc = vi.fn(async (_g, plan) => ({ ...emptyCalc, perEntry: plan.entries.map((e) => ({ key: e.key, cfg: e, materials: [], exp: {}, short: {}, shortExp: {} })) }));
  });

  it('往下選突破階段時等級跟著降，不是選了沒反應', async () => {
    render(<Planner gameId="ZZMI" gameName="絕區零" showToast={() => {}} />);
    await waitFor(() => expect(screen.getAllByRole('combobox').length).toBeGreaterThan(1));
    fireEvent.change(screen.getAllByRole('combobox')[1], { target: { value: '2' } });
    await waitFor(() => expect(api.plannerSave.mock.calls.at(-1)?.[1].entries[0].tgt).toMatchObject({ stage: 2, level: 40 }));
  });

  it('同步途中改的目標不會被同步結果蓋掉', async () => {
    let done;
    api.plannerHoyoSync = vi.fn(() => new Promise((r) => { done = r; }));
    render(<Planner gameId="ZZMI" gameName="絕區零" showToast={() => {}} />);
    await waitFor(() => expect(screen.getAllByRole('combobox').length).toBeGreaterThan(1));
    fireEvent.click(screen.getByText('↻ 從 HoYoLAB 同步'));
    fireEvent.change(screen.getAllByRole('combobox')[1], { target: { value: '3' } });
    await act(async () => { done({ results: [{ key: 'k1', status: 'ok', cfg: { ...full(), cur: { level: 30, stage: 2, skills: {}, nodes: [] } } }], inventory: {} }); });
    await waitFor(() => expect(api.plannerSave.mock.calls.at(-1)?.[1].entries[0]).toMatchObject({ cur: { level: 30 }, tgt: { stage: 3, level: 50 } }));
  });
});

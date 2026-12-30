import React from 'react';
import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import { render, screen, fireEvent, cleanup, waitFor } from '@testing-library/react';
import { matchCharacter, matchCodexItem, ownedIds } from '../lib/plannerAdd.js';

const api = {};
window.modhub = api;
const { default: Planner } = await import('../Planner.jsx');
const { default: Codex } = await import('../Codex.jsx');

const ENT = [
  { kind: 'character', id: 'chr_0001_a', name: '甲', en: 'Aa', rarity: 6 },
  { kind: 'character', id: 'chr_0028_wulfa', name: '洛西', en: 'Rossi', rarity: 6 },
  { kind: 'character', id: 'chr_0002_endminm', name: '管理員', en: 'Endministrator', rarity: 6 },
  { kind: 'character', id: 'chr_0003_endminf', name: '管理員', en: 'Endministrator', rarity: 6 },
  { kind: 'weapon', id: 'wpn_sword_0021', name: '宏願', rarity: 6 },
  { kind: 'weapon', id: 'wpn_sword_0021_ink', name: '宏願', rarity: 6 },
  { kind: 'weapon', id: 'wpn_funnel_0003', name: '螢光雷羽', rarity: 4 },
];
const KNOWN = [{ id: 'x1', name: '甲', level: 70 }, { id: 'x2', name: '管理員', level: 80 }];

describe('對應', () => {
  it('圖鑑項目對到養成資料', () => {
    const id = (kind, name, rarity = 6) => matchCodexItem({ kind, name, rarity }, ENT)?.id;
    expect(id('character', '洛茜')).toBe('chr_0028_wulfa');
    expect(id('character', '管理員 (男)')).toBe('chr_0002_endminm');
    expect(id('character', '管理員 (女)')).toBe('chr_0003_endminf');
    expect(id('weapon', ' 宏願')).toBe('wpn_sword_0021');
    expect(id('weapon', '熒光雷羽', 4)).toBe('wpn_funnel_0003');
    expect(id('weapon', '甲')).toBeUndefined();
    expect(matchCodexItem({ kind: 'character', name: '' }, ENT)).toBeNull();
  });

  it('擁有的角色：主角的每一種都算，沒有戰績就不判斷', () => {
    expect([...ownedIds('EFMI', { characters: KNOWN }, ENT)]).toEqual(['chr_0001_a', 'chr_0002_endminm', 'chr_0003_endminf']);
    expect(ownedIds('EFMI', { characters: [] }, ENT)).toBeNull();
    expect(ownedIds('EFMI', null, ENT)).toBeNull();
    // 只讀到前幾個角色：不能說其他的沒有
    expect(ownedIds('EFMI', { characters: KNOWN, rosterPartial: true }, ENT)).toBeNull();
    // 國服戰績是簡體；洛茜 / 洛西是同一位
    const tw = [{ kind: 'character', id: 'c1', name: '陳千語', cn: '陈千语' }, ENT[1]];
    expect([...ownedIds('EFMI', { characters: [{ id: 'z', name: '陈千语' }, { id: 'y', name: '洛茜' }] }, tw)]).toEqual(['c1', 'chr_0028_wulfa']);
    expect(matchCharacter('EFMI', { id: 'z', name: '陈千语' }, tw)?.id).toBe('c1');
    const c = (...ids) => ids.map((id) => ({ kind: 'character', id, name: id }));
    expect([...ownedIds('GIMI', { characters: [{ id: 10000005 }] }, c('10000005-火', '10000005-水', '10000006'))]).toEqual(['10000005-火', '10000005-水']);
    expect([...ownedIds('SRMI', { characters: [{ id: '8002' }] }, c('8001', '8006', '1001'))]).toEqual(['8001', '8006']);
  });
});

describe('畫面', () => {
  beforeEach(() => {
    Object.assign(api, {
      plannerGet: vi.fn(async () => ({ entries: [], inventory: {} })),
      plannerSave: vi.fn(async () => true),
      plannerEntities: vi.fn(async () => ENT),
      plannerModel: vi.fn(async () => ({ error: 'x' })),
      plannerCalc: vi.fn(async () => ({ materials: [], exp: [], expItemIds: [], notes: [], failed: [], perEntry: [] })),
      plannerDefault: vi.fn(async (_g, kind, id) => ({ key: `new-${id}`, kind, id, cur: { level: 1 }, tgt: { level: 90 } })),
      onPlannerProgress: () => () => {},
      recordsGet: vi.fn(async () => ({ characters: KNOWN })),
      codexDetail: vi.fn(async () => null),
      essenceGet: vi.fn(async () => { throw new Error('x'); }),
      meEssence: vi.fn(async () => ({ found: false })),
      codexGet: vi.fn(async () => ({
        gameId: 'EFMI', source: 'x', siteUrl: '', fetchedAt: 1, preview: { groups: [], pools: [], activities: [], news: [], note: '' },
        sections: [{ kind: 'character', label: '幹員', items: [{ id: '9', kind: 'character', name: '洛茜', zh: '洛茜', en: '', rarity: 6 }, { id: '8', kind: 'character', name: '甲', zh: '甲', en: '', rarity: 6 }, { id: '7', kind: 'character', name: '新人', zh: '新人', en: '', rarity: 6 }] }],
      })),
    });
  });
  afterEach(cleanup);
  const picks = () => [...screen.getByRole('dialog').querySelectorAll('.pick')];

  it('選角視窗標出未擁有、可以只看未擁有，照樣能加', async () => {
    render(<Planner gameId="EFMI" gameName="終末地" showToast={() => {}} />);
    await waitFor(() => expect(screen.getByText('＋ 角色').disabled).toBe(false));
    fireEvent.click(screen.getByText('＋ 角色'));
    await waitFor(() => expect(picks().filter((b) => b.textContent.includes('未擁有')).map((b) => b.title)).toEqual(['Rossi']));
    fireEvent.change(screen.getByLabelText('擁有狀態'), { target: { value: 'no' } });
    expect(picks()).toHaveLength(1);
    fireEvent.click(picks()[0]);
    await waitFor(() => expect(api.plannerSave.mock.calls.at(-1)?.[1].entries[0].id).toBe('chr_0028_wulfa'));
  });

  it('武器：官方資料標出未擁有，加入時帶現在的等級和突破', async () => {
    api.plannerEntities = vi.fn(async () => ENT.map((e) => (e.kind === 'weapon' ? { ...e, owned: e.id === 'wpn_funnel_0003', ...(e.id === 'wpn_funnel_0003' && { now: { level: 60, stage: 3 } }) } : e)));
    render(<Planner gameId="EFMI" gameName="終末地" showToast={() => {}} />);
    await waitFor(() => expect(screen.getByText('＋ 武器').disabled).toBe(false));
    fireEvent.click(screen.getByText('＋ 武器'));
    expect(picks().map((b) => b.textContent.includes('未擁有'))).toEqual([true, true, false]);
    fireEvent.change(screen.getByLabelText('擁有狀態'), { target: { value: 'yes' } });
    expect(picks()).toHaveLength(1);
    fireEvent.click(picks()[0]);
    await waitFor(() => expect(api.plannerSave.mock.calls.at(-1)?.[1].entries[0]).toMatchObject({ id: 'wpn_funnel_0003', cur: { level: 60, stage: 3 } }));
  });

  it('沒查過戰績就沒有擁有篩選', async () => {
    api.recordsGet = vi.fn(async () => null);
    render(<Planner gameId="EFMI" gameName="終末地" showToast={() => {}} />);
    await waitFor(() => expect(screen.getByText('＋ 角色').disabled).toBe(false));
    fireEvent.click(screen.getByText('＋ 角色'));
    await waitFor(() => expect(api.recordsGet).toHaveBeenCalled());
    expect(screen.queryByLabelText('擁有狀態')).toBeNull();
    expect(screen.queryByText('未擁有')).toBeNull();
  });

  const add = async (name) => {
    render(<Codex gameId="EFMI" gameName="終末地" categories={[]} onShowLocal={() => {}} onFindMods={() => {}} onOpenPlanner={() => {}} />);
    fireEvent.click(await screen.findByText('幹員（3）'));
    fireEvent.click(await screen.findByTitle(name));
    fireEvent.click(await screen.findByText('＋ 加入養成'));
  };
  it('圖鑑可以把終末地角色加入養成：沒有的從 1 級，有的從現在的等級', async () => {
    await add('洛茜');
    await screen.findByText(/已加入養成計算/);
    expect(api.plannerSave.mock.calls[0][1].entries[0]).toMatchObject({ id: 'chr_0028_wulfa', cur: { level: 1 } });
    cleanup();
    await add('甲');
    await waitFor(() => expect(api.plannerSave).toHaveBeenCalledTimes(2));
    expect(api.plannerSave.mock.calls[1][1].entries[0]).toMatchObject({ id: 'chr_0001_a', cur: { level: 70 } });
  });
  it('養成資料還沒有的角色：說明，不寫入', async () => {
    await add('新人');
    await screen.findByText('養成資料裡還沒有這一個');
    expect(api.plannerSave).not.toHaveBeenCalled();
  });
});

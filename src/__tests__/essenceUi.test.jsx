import React from 'react';
import { describe, it, expect, vi, beforeAll, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, cleanup, waitFor, within } from '@testing-library/react';

const api = {};
let Codex, MaaEndTasks, openCodexSection;
beforeAll(async () => {
  window.modhub = api;
  Codex = (await import('../Codex.jsx')).default;
  MaaEndTasks = (await import('../MaaEndTasks.jsx')).default;
  ({ openCodexSection } = await import('../lib/codexSection.js'));
});

const DATA = {
  slots: [[{ id: 1, tc: '力量' }, { id: 5, tc: '敏捷' }], [{ id: 2, tc: '攻擊' }], [{ id: 3, tc: '壓制' }]],
  places: [{ tc: '樞紐區' }],
  weapons: [
    { id: 'wpn_a', cn: '甲剑', tc: '甲劍', rarity: 6, terms: [1, 2, 3], places: [0] },
    { id: 'wpn_b', cn: '乙剑', tc: '乙劍', rarity: 5, terms: [1, 2, 3], places: [] },
    { id: 'wpn_c', cn: '丙剑', tc: '丙劍', rarity: 5, terms: [5, 2, 3], places: [] },
  ],
};
const item = (id, name, zh) => ({ id, kind: 'weapon', name, zh, rarity: 6 });
const CODEX = {
  fetchedAt: 0, source: 'skland', siteUrl: '', preview: { groups: [], pools: [], activities: [], news: [], note: '前瞻說明' },
  sections: [{ kind: 'weapon', label: '武器', items: [item('1', '甲劍 ', '甲剑'), item('2', '乙劍', '乙剑'), item('3', '丙劍', '丙剑')] }],
};
const state = (patch) => ({ found: true, supported: true, enabled: true, mode: 'Any', selected: [], available: ['wpn_a', 'wpn_b', 'wpn_c'], before: [], ...patch });

let me;
beforeEach(() => {
  me = state();
  Object.assign(api, {
    codexGet: vi.fn(async () => CODEX),
    codexDetail: vi.fn(async () => ({})),
    essenceGet: vi.fn(async () => DATA),
    meEssence: vi.fn(async () => me),
    meChangeEssence: vi.fn(async ({ add = [], remove = [] }) => { me = { ...me, selected: [...me.selected.filter((x) => !remove.includes(x)), ...add], mode: 'Selected' }; return me; }),
    meEssenceEnabled: vi.fn(async (on) => { me = { ...me, enabled: on }; return me; }),
    recordsGet: vi.fn(async () => ({ characters: [{ weapon: { name: '丙剑' } }] })),
  });
});
afterEach(cleanup);

const openWeapons = () => {
  openCodexSection('weapon');
  return render(<Codex gameId="EFMI" gameName="終末地" categories={[]} />);
};
const cards = () => [...document.querySelectorAll('.codex-card .codex-name')].map((n) => n.textContent.trim());

describe('圖鑑的基質詞條', () => {
  it('卡片列出三個詞條；可用詞條篩選和搜尋', async () => {
    openWeapons();
    await waitFor(() => expect(document.querySelector('.es-line')?.textContent).toBe('力量・攻擊・壓制'));
    fireEvent.change(screen.getByLabelText('詞條'), { target: { value: '5' } });
    expect(cards()).toEqual(['丙劍']);
    fireEvent.change(screen.getByLabelText('詞條'), { target: { value: '' } });
    fireEvent.change(screen.getByPlaceholderText(/詞條/), { target: { value: '力量' } });
    expect(cards()).toEqual(['甲劍', '乙劍']);
    fireEvent.change(screen.getByPlaceholderText(/詞條/), { target: { value: '' } });
  });

  it('詳細資料加入目標；上方列出、勾每日、可移除', async () => {
    me = state({ before: ['協議空間'] });
    openWeapons();
    await screen.findByText('🎯 基質目標');
    expect(screen.getByText('「協議空間」也會用理智，而且排在前面')).toBeTruthy();
    fireEvent.click(await screen.findByText('甲劍'));
    const dlg = within(screen.getByRole('dialog'));
    expect(dlg.getByText('樞紐區')).toBeTruthy();
    expect(dlg.getByText('乙劍')).toBeTruthy();
    fireEvent.click(dlg.getByText('🎯 加入基質目標'));
    await waitFor(() => expect(dlg.getByText('✓ 已是基質目標')).toBeTruthy());
    expect(api.meChangeEssence).toHaveBeenCalledWith({ add: ['wpn_a'] });
    expect(dlg.getByRole('status').textContent).toBe('基質刷取改成只刷選的武器');
    fireEvent.click(dlg.getByText('關閉'));
    expect(document.querySelector('.es-badge')).toBeTruthy();
    fireEvent.click(screen.getByLabelText('每日刷取'));
    await waitFor(() => expect(api.meEssenceEnabled).toHaveBeenCalledWith(false));
    await waitFor(() => expect(screen.getByLabelText('移除 甲劍').disabled).toBe(false));
    fireEvent.click(screen.getByLabelText('移除 甲劍'));
    await waitFor(() => expect(api.meChangeEssence).toHaveBeenLastCalledWith({ remove: ['wpn_a'] }));
  });

  it('全部移除；會棄置其他基質時提醒；回到視窗時重讀', async () => {
    me = state({ selected: ['wpn_a', 'wpn_b', 'wpn_c'], mode: 'Target', discardOthers: true });
    openWeapons();
    await screen.findByText(/標成棄置/);
    me = { ...me, selected: ['wpn_a', 'wpn_b', 'wpn_c', 'wpn_x'], discardOthers: false };
    fireEvent.focus(window);
    await screen.findByLabelText('移除 wpn_x');
    expect(screen.queryByText(/標成棄置/)).toBeNull();
    fireEvent.click(screen.getByText('全部移除'));
    await waitFor(() => expect(api.meChangeEssence).toHaveBeenCalledWith({ remove: ['wpn_a', 'wpn_b', 'wpn_c', 'wpn_x'] }));
  });

  it('加入我角色的武器；沒有新的就說一聲', async () => {
    openWeapons();
    fireEvent.click(await screen.findByText('＋ 我角色的武器'));
    await waitFor(() => expect(screen.getByRole('status').textContent).toContain('已加入 1 把'));
    expect(api.meChangeEssence).toHaveBeenCalledWith({ add: ['wpn_c'] });
    fireEvent.click(screen.getByText('＋ 我角色的武器'));
    expect(screen.getByRole('status').textContent).toBe('沒有新的可加入');
    cleanup();
    me = state({ available: ['wpn_a'] }); // MaaEnd 刷不了的不加
    api.meChangeEssence.mockClear();
    openWeapons();
    fireEvent.click(await screen.findByText('＋ 我角色的武器'));
    expect(screen.getByRole('status').textContent).toBe('沒有新的可加入');
    expect(api.meChangeEssence).not.toHaveBeenCalled();
  });

  it('自選地點：列出每個地點刷得到的目標；選了刷不到的會提醒；可以改回自動', async () => {
    api.essenceGet = vi.fn(async () => ({ ...DATA, places: [{ id: 'p1', tc: '甲地' }, { id: 'p2', tc: '乙地' }], weapons: DATA.weapons.map((w) => ({ ...w, places: { wpn_a: [0, 1], wpn_b: [1], wpn_c: [] }[w.id] })) }));
    me = state({ selected: ['wpn_a', 'wpn_b'], mode: 'Target', places: [] });
    api.meEssencePlaces = vi.fn(async (ids) => { me = { ...me, places: ids }; return me; });
    openWeapons();
    fireEvent.click(await screen.findByText(/地點：自動/));
    const dlg = within(screen.getByRole('dialog'));
    expect(dlg.getAllByRole('checkbox').map((c) => c.closest('label').textContent)).toEqual(['乙地甲劍、乙劍', '甲地甲劍']);
    fireEvent.click(dlg.getByLabelText(/甲地/));
    fireEvent.click(dlg.getByText('套用'));
    await waitFor(() => expect(api.meEssencePlaces).toHaveBeenCalledWith(['p1']));
    await screen.findByText('選的地點刷不到：乙劍');
    fireEvent.click(screen.getByText(/📍/));
    fireEvent.click(within(screen.getByRole('dialog')).getByText('改回自動'));
    fireEvent.click(within(screen.getByRole('dialog')).getByText('套用'));
    await waitFor(() => expect(api.meEssencePlaces).toHaveBeenLastCalledWith([]));
    await screen.findByText(/地點：自動/);
  });

  it('四星武器也能加，並說明 MaaEnd 會把它當成五星', async () => {
    api.essenceGet = vi.fn(async () => ({ ...DATA, weapons: DATA.weapons.map((w) => (w.id === 'wpn_c' ? { ...w, rarity: 4 } : w)) }));
    me = state({ extra: { four: ['wpn_c'], early: ['wpn_b'] } });
    openWeapons();
    await screen.findByText('🎯 基質目標');
    fireEvent.click(await screen.findByText('丙劍'));
    expect(within(screen.getByRole('dialog')).getByText(/把這把當成五星/)).toBeTruthy();
    fireEvent.click(within(screen.getByRole('dialog')).getByText('關閉'));
    fireEvent.click(screen.getByText('乙劍'));
    expect(within(screen.getByRole('dialog')).getByText(/可以提早囤基質/)).toBeTruthy();
    fireEvent.click(within(screen.getByRole('dialog')).getByText('關閉'));
    fireEvent.click(screen.getByText('＋ 我角色的武器')); // 角色拿著的四星也一起加
    await waitFor(() => expect(api.meChangeEssence).toHaveBeenCalledWith({ add: ['wpn_c'] }));
  });

  it('點詞條：關掉對話框並用它篩選；MaaEnd 沒設定就沒有目標列和按鈕', async () => {
    me = { found: false };
    openWeapons();
    await waitFor(() => expect(document.querySelector('.es-line')).toBeTruthy());
    fireEvent.click(screen.getByText('丙劍'));
    expect(screen.queryByText('🎯 加入基質目標')).toBeNull();
    fireEvent.click(within(screen.getByRole('dialog')).getByText('敏捷'));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(cards()).toEqual(['丙劍']);
    expect(screen.queryByText('🎯 基質目標')).toBeNull();
    fireEvent.change(screen.getByLabelText('詞條'), { target: { value: '' } });
  });

  it('詞條讀不到：圖鑑照常顯示，可以重試', async () => {
    api.essenceGet = vi.fn().mockRejectedValueOnce(new Error('離線')).mockResolvedValue(DATA);
    openWeapons();
    await screen.findByText('詞條資料讀不到');
    expect(cards()).toHaveLength(3);
    fireEvent.click(screen.getByText('重試'));
    await waitFor(() => expect(document.querySelector('.es-line')).toBeTruthy());
  });
});

describe('自動每日的基質任務', () => {
  it('只有 AutoEssence 有「從圖鑑選武器」', async () => {
    const task = (id, name) => ({ id, name, label: name, enabled: true, known: true, option: [], values: {} });
    api.meTasks = vi.fn(async () => ({ tasks: [task('a', 'AutoEssence'), task('b', 'Other')], available: [], options: {}, groups: [] }));
    api.meRunning = vi.fn(async () => false);
    const pick = vi.fn();
    render(<MaaEndTasks instanceId="i" instanceName="主要" onPickWeapons={pick} />);
    fireEvent.click(await screen.findByText('從圖鑑選武器'));
    expect(screen.getAllByText('從圖鑑選武器')).toHaveLength(1);
    expect(pick).toHaveBeenCalled();
  });
});

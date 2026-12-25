import React from 'react';
import { describe, it, expect, vi, beforeAll, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, cleanup, within } from '@testing-library/react';
import { undertrained } from '../lib/undertrained.js';
import { setRecordsTab } from '../lib/recordsTab.js';

const char = (id, name, level, weapon) => ({ id, name, icon: '', level, rank: '0 影', rarity: 'S', ...(weapon != null && { weapon: { name: '音擎', level: weapon, refine: '精煉 1' } }) });
const member = (id, level = 60) => ({ id, name: id, level });
const ch = (period, ...teams) => ({ key: 'shiyu', title: '式輿防衛戰', period, hasData: true, summary: [], begin: '', end: '', floors: [{ name: '第一防線', teams: teams.map((members) => ({ members })) }] });
const data = (challenges, characters) => ({ gameId: 'ZZMI', fetchedAt: 1, role: { uid: '1' }, roles: [], stats: [], warnings: [], challenges, characters });
const pick = (list) => list.map((x) => [x.c.name, x.times, x.level, x.weapon]);

describe('上場過但沒練滿', () => {
  it('只列本期與上期上場過、等級或武器不到上限的；出場多的在前', () => {
    const d = data(
      [ch('本期', [member('1', 50), member('2')], [member('3')]), ch('上期', [member('3'), member('1', 40)], [member('6', 5)]), ch('上上期', [member('4', 10)])],
      [char('1', '甲', 50, 60), char('2', '乙', 60, 60), char('3', '丙', 60, 40), char('4', '丁', 10, 10), char('5', '沒上場', 1, 1), char('6', '只上一次', 5, 5)],
    );
    expect(pick(undertrained('ZZMI', d))).toEqual([['丙', 2, 0, 20], ['甲', 2, 10, 0], ['只上一次', 1, 55, 55]]);
  });

  it('試用角色、沒有自己的那一隻、沒挑戰的那一期、沒有武器資料都不算', () => {
    const d = data(
      [ch('本期', [member('1', 60), member('9', 30), member('2', 60), member('7', 60)]), { ...ch('上期', [member('3', 20)]), hasData: false }],
      [char('1', '試用的', 20, 20), char('2', '沒武器', 60), char('7', '武器等級讀不到', 60, 0), char('3', '沒挑戰', 20, 20)],
    );
    expect(undertrained('ZZMI', d)).toEqual([]);
  });

  it('上限各款不同；沒有挑戰的終末地不算', () => {
    const at = (g, level) => undertrained(g, data([ch('本期', [member('1', 1)])], [char('1', '甲', level, level)])).length;
    expect([at('SRMI', 80), at('SRMI', 79), at('GIMI', 90), at('GIMI', 80), at('ZZMI', 60), at('EFMI', 1)]).toEqual([0, 1, 0, 1, 0, 0]);
  });
});

let current;
const api = {
  recordsGet: async () => current, onRecordsProgress: () => () => {}, gachaLoginStatus: async () => [],
  plannerGet: vi.fn(async () => ({ entries: [], inventory: {} })), plannerSave: vi.fn(async () => true),
  plannerEntities: async () => [{ kind: 'character', id: '1', name: '甲' }],
  plannerDefault: async (_g, _k, id) => ({ key: `character:${id}`, kind: 'character', id, cur: { level: 1 }, tgt: { level: 60 } }),
};
let Records;
beforeAll(async () => { window.modhub = api; Records = (await import('../Records.jsx')).default; });
beforeEach(() => setRecordsTab('challenges'));
afterEach(() => { cleanup(); vi.clearAllMocks(); setRecordsTab('chars'); });

describe('戰績挑戰頁', () => {
  it('寫差多少，可以直接加入養成', async () => {
    current = data([ch('本期', [member('1', 50)])], [char('1', '甲', 50, 40)]);
    const onOpenPlanner = vi.fn();
    render(<Records gameId="ZZMI" gameName="絕區零" showToast={() => {}} onOpenPlanner={onOpenPlanner} />);
    const box = await screen.findByRole('region', { name: '上場過但沒練滿' });
    expect(within(box).getByText('等級 50，差 10 級；武器 40，差 20 級')).toBeTruthy();
    const add = await vi.waitFor(() => { const b = within(box).getByRole('button', { name: '加入養成：甲' }); expect(b.disabled).toBe(false); return b; });
    fireEvent.click(add);
    await vi.waitFor(() => expect(onOpenPlanner).toHaveBeenCalledWith('character:1'));
    expect(api.plannerSave.mock.calls[0][1].entries[0].cur.level).toBe(50);
  });

  it('都練滿就不顯示，也不去讀養成資料', async () => {
    current = data([ch('本期', [member('1')])], [char('1', '甲', 60, 60)]);
    render(<Records gameId="ZZMI" gameName="絕區零" showToast={() => {}} onOpenPlanner={() => {}} />);
    await screen.findByText('第一防線');
    expect(screen.queryByText(/沒練滿/)).toBeNull();
    expect(api.plannerGet).not.toHaveBeenCalled();
  });

  it('超過 6 個先收合', async () => {
    const ids = Array.from({ length: 8 }, (_, i) => String(i + 1));
    current = data([ch('本期', ids.map((i) => member(i, 10)))], ids.map((i) => char(i, `角${i}`, 10, 10)));
    render(<Records gameId="ZZMI" gameName="絕區零" showToast={() => {}} onOpenPlanner={() => {}} />);
    const box = await screen.findByRole('region', { name: '上場過但沒練滿' });
    expect(box.querySelectorAll('.rec-under-row').length).toBe(6);
    fireEvent.click(within(box).getByText('再看 2 個'));
    expect(box.querySelectorAll('.rec-under-row').length).toBe(8);
  });
});

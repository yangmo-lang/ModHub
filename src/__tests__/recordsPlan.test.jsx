import React from 'react';
import { describe, it, expect, vi, beforeAll, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, cleanup } from '@testing-library/react';
import { matchCharacter, withProgress, addCharacterToPlan } from '../lib/plannerAdd.js';
import { setRecordsTab } from '../lib/recordsTab.js';

const member = (id, name, level, rarity = 5) => ({ id, name, icon: '', level, rank: '0 魂', rarity });
const DATA = {
  gameId: 'SRMI', fetchedAt: 1,
  role: { uid: '800000001', name: '開拓者' }, roles: [], stats: [], challenges: [], warnings: [],
  characters: [member('1212', '鏡流', 80), member('1102', '希兒', 60), member('1001', '三月七', 20, 4), member('9999', '新角色', 70, 4)],
};
const ENTITIES = [
  { kind: 'character', id: '1212', name: '鏡流' },
  { kind: 'character', id: '1102', name: '希兒' },
  { kind: 'character', id: '1001', name: '三月七' },
  { kind: 'weapon', id: '9999', name: '某光錐' },
];
const DEFAULT = (id) => ({
  key: `character:${id}:k`, game: 'SRMI', kind: 'character', id,
  cur: { level: 1, stage: 0, skills: { s: 1 }, nodes: [] }, tgt: { level: 80, stage: 6, skills: { s: 10 }, nodes: [] },
});
let stored;
const api = {
  recordsGet: vi.fn(async () => DATA),
  onRecordsProgress: vi.fn(() => () => {}),
  gachaLoginStatus: vi.fn(async () => []),
  plannerGet: vi.fn(async () => structuredClone(stored)),
  plannerSave: vi.fn(async (_g, plan) => { stored = plan; return true; }),
  plannerEntities: vi.fn(async () => ENTITIES),
  plannerDefault: vi.fn(async (_g, _k, id) => DEFAULT(id)),
};
let Records;
beforeAll(async () => {
  window.modhub = api;
  Records = (await import('../Records.jsx')).default;
});
beforeEach(() => {
  setRecordsTab('chars');
  stored = { entries: [{ key: 'old', kind: 'character', id: '1102' }], inventory: { 2: 5 } };
});
afterEach(() => { cleanup(); vi.clearAllMocks(); localStorage.clear(); });

const show = (props = {}) => render(<Records gameId="SRMI" gameName="星鐵" showToast={() => {}} onOpenPlanner={() => {}} {...props} />);
const button = (name) => screen.getByRole('button', { name: new RegExp(`：${name}$`) });
const ready = () => vi.waitFor(() => expect(button('鏡流').disabled).toBe(false));
const names = (c) => [...c.querySelectorAll('.rec-char b')].map((b) => b.textContent);

describe('戰績角色清單', () => {
  it('排序：預設照稀有度，改成等級低到高後記住', async () => {
    const first = show();
    await screen.findByText('鏡流');
    expect(names(first.container)).toEqual(['鏡流', '希兒', '三月七', '新角色']);
    fireEvent.change(screen.getByLabelText('排序'), { target: { value: 'level' } });
    expect(names(first.container)).toEqual(['三月七', '希兒', '新角色', '鏡流']);
    expect(localStorage.getItem('modhub.recordsSort')).toBe('level');
    first.unmount();
    const again = show();
    await screen.findByText('鏡流');
    expect(names(again.container)).toEqual(['三月七', '希兒', '新角色', '鏡流']);
  });

  it('加入養成：帶入目前等級、保留原本內容，連按只加一筆', async () => {
    const onOpenPlanner = vi.fn();
    show({ onOpenPlanner });
    await ready();
    fireEvent.click(button('鏡流'));
    fireEvent.click(button('鏡流'));
    await vi.waitFor(() => expect(onOpenPlanner).toHaveBeenCalledWith('character:1212:k'));
    expect(api.plannerSave).toHaveBeenCalledTimes(1);
    expect(stored.inventory).toEqual({ 2: 5 });
    expect(stored.entries.map((e) => e.id)).toEqual(['1102', '1212']);
    expect(stored.entries[1]).toEqual({ ...DEFAULT('1212'), cur: { ...DEFAULT('1212').cur, level: 80 } });
  });

  it('已在清單的顯示「已在養成」並跳過去；對不到的停用並說明', async () => {
    const onOpenPlanner = vi.fn();
    show({ onOpenPlanner });
    await ready();
    expect(button('希兒').textContent).toBe('已在養成');
    fireEvent.click(button('希兒'));
    expect(onOpenPlanner).toHaveBeenCalledWith('old');
    expect(button('新角色').disabled).toBe(true);
    expect(button('新角色').title).toMatch(/對不到/);
    expect(api.plannerSave).not.toHaveBeenCalled();
  });

  it('養成清單讀不到：停用按鈕，什麼都不存', async () => {
    api.plannerGet.mockRejectedValueOnce(new Error('檔案被鎖住'));
    show();
    await screen.findByText('鏡流');
    await vi.waitFor(() => expect(button('鏡流').title).toMatch(/檔案被鎖住/));
    expect(button('鏡流').disabled).toBe(true);
    expect(api.plannerSave).not.toHaveBeenCalled();
  });

  it('按下去時讀不到存檔：提示失敗，不存空的計畫', async () => {
    const showToast = vi.fn();
    const onOpenPlanner = vi.fn();
    show({ showToast, onOpenPlanner });
    await ready();
    api.plannerGet.mockRejectedValueOnce(new Error('讀取失敗'));
    fireEvent.click(button('鏡流'));
    await vi.waitFor(() => expect(showToast).toHaveBeenCalledWith(expect.stringContaining('讀取失敗'), 'error'));
    expect(api.plannerSave).not.toHaveBeenCalled();
    expect(onOpenPlanner).not.toHaveBeenCalled();
  });
});

describe('戰績角色對到養成資料', () => {
  const ent = (id, name, element) => ({ kind: 'character', id, name, element });
  it('原神旅行者用屬性分；分不出來就不猜', () => {
    const list = [ent('10000005-2', '旅行者・風', '風'), ent('10000005-4', '旅行者・岩', '岩'), ent('10000002', '神里綾華', '冰')];
    expect(matchCharacter('GIMI', { id: '10000005', element: '岩' }, list).id).toBe('10000005-4');
    expect(matchCharacter('GIMI', { id: '10000005', element: '' }, list)).toBeNull();
    expect(matchCharacter('GIMI', { id: '10000002' }, list).id).toBe('10000002');
  });
  it('終末地 id 對不到時比名字；其他遊戲不比名字', () => {
    const list = [ent('chr_0001', '管理員')];
    expect(matchCharacter('EFMI', { id: 'abc123', name: '管理員' }, list).id).toBe('chr_0001');
    expect(matchCharacter('EFMI', { id: 'abc123', name: '沒有這個' }, list)).toBeNull();
    expect(matchCharacter('ZZMI', { id: '1', name: '管理員' }, list)).toBeNull();
  });
  it('帶入進度：終末地含突破階段；沒有等級就用預設', () => {
    const cfg = DEFAULT('x');
    expect(withProgress(cfg, { level: 40, stage: '突破 2' }).cur).toMatchObject({ level: 40, stage: 2, skills: { s: 1 } });
    expect(withProgress(cfg, { level: 0 })).toBe(cfg);
  });
  it('下載預設值期間清單有變，不會被舊的蓋掉', async () => {
    let plan = { entries: [], inventory: {} };
    const fake = {
      plannerGet: async () => structuredClone(plan),
      plannerDefault: async () => { plan = { entries: [{ key: 'w', kind: 'weapon', id: '1' }], inventory: {} }; return DEFAULT('1212'); },
      plannerSave: async (_g, p) => { plan = p; },
    };
    await addCharacterToPlan(fake, 'SRMI', '1212', { level: 1 });
    expect(plan.entries.map((e) => e.key)).toEqual(['w', 'character:1212:k']);
  });
});

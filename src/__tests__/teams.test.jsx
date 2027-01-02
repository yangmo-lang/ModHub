import React from 'react';
import { describe, it, expect, vi, beforeAll, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, cleanup, within, act, waitFor } from '@testing-library/react';
import { MAX_TEAMS, challengeTeams, loadTeams, mergeTeams, nextTeamName, saveTeams, teamsLeft, toggleMember } from '../lib/teams.js';

const api = {
  codexGet: vi.fn(async () => ({ sections: [{ items: [{ id: '54001', kind: 'bangboo', name: '鯊牙布', icon: 'https://x/b.png' }] }] })),
  recordsGet: vi.fn(async () => null),
  onRecordsProgress: vi.fn(() => () => {}),
  gachaLoginStatus: vi.fn(async () => []),
  recordsReleaseBanner: vi.fn(async () => true),
  recordsRenderBanner: vi.fn(async () => ({ url: 'modimg://banner/?v=1', width: 1600, height: 900, count: 2, missing: 0 })),
  recordsSaveBanner: vi.fn(async () => 'C:\\a.png'),
  recordsCopyBanner: vi.fn(async () => true),
};
let Teams;
let Records;
beforeAll(async () => {
  window.modhub = api;
  Teams = (await import('../Teams.jsx')).default;
  Records = (await import('../Records.jsx')).default;
});
beforeEach(() => localStorage.clear());
afterEach(() => { cleanup(); vi.clearAllMocks(); localStorage.clear(); });

const ch = (id, name, x = {}) => ({ id, name, icon: '', level: 80, rarity: 5, sets: [], ...x });
const CHARS = [
  ch('1', '甲', { weapon: { name: '長劍', icon: '', level: 80, refine: '精煉 1' }, sets: [{ name: '冰套', icon: '', n: 4 }] }),
  ch('2', '乙'), ch('3', '丙'), ch('4', '丁'), ch('5', '戊'),
];
const data = (x = {}) => ({ characters: CHARS, challenges: [], ...x });
const show = (props = {}) => render(<Teams gameId="SRMI" data={data()} showToast={() => {}} onExport={() => {}} {...props} />);
const dialog = () => screen.getByRole('dialog');
const pick = (name) => [...dialog().querySelectorAll('.team-pick button')].find((b) => b.querySelector(':scope > span:last-of-type').textContent === name);
const store = (teams, game = 'SRMI') => saveTeams(game, teams);
const team = (id, name, members, buddy = null) => ({ id, name, members, buddy });

describe('lib/teams', () => {
  it('讀回時丟掉壞掉的資料、限制人數、去重複', () => {
    localStorage.setItem('modhub.teams.ZZMI', '{壞掉');
    expect(loadTeams('ZZMI')).toEqual([]);
    localStorage.setItem('modhub.teams.ZZMI', '{"a":1}');
    expect(loadTeams('ZZMI')).toEqual([]);
    localStorage.setItem('modhub.teams.ZZMI', JSON.stringify([
      null, 5, { id: 'x', name: 1, members: ['1'] }, { id: 'y', name: '空', members: [3] },
      { id: 'a', name: '好', members: ['1', '1', '2', '3', '4'], buddy: { id: 'b', name: 7 } },
      { id: 'a', name: '重複', members: ['1'] },
    ]));
    expect(loadTeams('ZZMI')).toEqual([team('a', '好', ['1', '2', '3'])]);
    store(Array.from({ length: MAX_TEAMS + 3 }, (_, i) => team(`t${i}`, '隊', ['1'])));
    expect(loadTeams('SRMI')).toHaveLength(MAX_TEAMS);
  });

  it('名字、點選成員', () => {
    expect(nextTeamName([])).toBe('配隊 1');
    expect(nextTeamName([{ name: '配隊 1' }, { name: '配隊 3' }])).toBe('配隊 2');
    expect(toggleMember(['1'], '2', 2)).toEqual(['1', '2']);
    expect(toggleMember(['1', '2'], '1', 2)).toEqual(['2']);
    const full = ['1', '2'];
    expect(toggleMember(full, '3', 2)).toBe(full);
  });

  it('匯入合併：保留這台電腦的，只補沒有的，最多 20 隊', () => {
    const T = (id, name) => ({ id, name, members: ['1'], buddy: null });
    expect(mergeTeams([T('a', '我的')], [T('a', '舊的'), T('b', '新的')]).map((x) => x.name)).toEqual(['我的', '新的']);
    expect(mergeTeams([T('a', '我的')], Array.from({ length: 30 }, (_, i) => T(`x${i}`, 'x')))).toHaveLength(MAX_TEAMS);
    const many = Array.from({ length: 22 }, (_, i) => T(`x${i}`, 'x'));
    expect(teamsLeft(mergeTeams([T('a', '我的')], many), many)).toBe(3);
  });

  it('挑戰隊伍：本期在前、去重複、跳過借來的和太少人的', () => {
    const floor = (name, ...teams) => ({ name, teams: teams.map((ids) => ({ members: ids.map((i) => (typeof i === 'string' ? { id: i, level: 80 } : i)) })) });
    const list = challengeTeams([
      { title: '舊', period: '上期', floors: [floor('一', ['3', '4'])] },
      { title: '危局', period: '本期', floors: [floor('王', ['1', '2'], ['2', '1'], ['5', { id: '4', level: 90 }], ['1', '99'])] },
    ], CHARS, 4);
    expect(list).toEqual([{ label: '危局 · 王', members: ['1', '2'], buddy: '' }, { label: '舊 · 一', members: ['3', '4'], buddy: '' }]);
    const zzz = challengeTeams([{ title: '式輿', period: '本期', floors: [{ name: '一', teams: [{ label: '上半 · 邦布 鯊牙布', members: [{ id: '1', level: 1 }, { id: '2', level: 1 }] }] }] }], [{ id: '1', level: 60 }, { id: '2', level: 60 }], 3);
    expect(zzz[0].buddy).toBe('鯊牙布');
  });
});

describe('配隊頁', () => {
  it('新增、編輯、刪除後復原', () => {
    show();
    fireEvent.click(screen.getByText('＋ 新增配隊'));
    expect(screen.getByText('儲存').disabled).toBe(true);
    fireEvent.click(pick('甲'));
    fireEvent.click(pick('乙'));
    expect(pick('甲').getAttribute('aria-pressed')).toBe('true');
    fireEvent.click(screen.getByText('儲存'));
    const card = () => screen.getByRole('region', { name: '配隊 1' });
    expect(within(card()).getByText('長劍')).toBeTruthy();
    expect(within(card()).getByText('冰套')).toBeTruthy();
    expect(within(card()).getByText('×4')).toBeTruthy();
    expect(loadTeams('SRMI')[0].members).toEqual(['1', '2']);

    fireEvent.click(within(card()).getByText('編輯'));
    fireEvent.change(screen.getByLabelText('隊伍名稱'), { target: { value: '主力' } });
    fireEvent.click(screen.getByLabelText('移出隊伍：乙'));
    fireEvent.click(screen.getByText('儲存'));
    expect(loadTeams('SRMI')).toEqual([expect.objectContaining({ name: '主力', members: ['1'] })]);

    fireEvent.click(screen.getByText('刪除'));
    expect(loadTeams('SRMI')).toEqual([]);
    expect(screen.getByRole('status').textContent).toContain('已刪除「主力」');
    fireEvent.click(screen.getByText('復原'));
    expect(screen.getByRole('region', { name: '主力' })).toBeTruthy();
    expect(screen.queryByRole('status')).toBeNull();
    expect(loadTeams('SRMI')).toHaveLength(1);
  });

  it('帶入挑戰用過的隊伍；編輯時不顯示', () => {
    const challenges = [{ title: '危局', period: '本期', floors: [{ name: '王', teams: [{ members: [{ id: '3', level: 80 }, { id: '4', level: 80 }] }] }] }];
    show({ data: data({ challenges }) });
    fireEvent.click(screen.getByText('＋ 新增配隊'));
    fireEvent.click(screen.getByText('危局 · 王').closest('button'));
    fireEvent.click(screen.getByText('儲存'));
    expect(loadTeams('SRMI')[0].members).toEqual(['3', '4']);
    fireEvent.click(screen.getByText('編輯'));
    expect(screen.queryByText('帶入挑戰用過的隊伍')).toBeNull();
  });

  it('絕區零最多三人，可以放邦布，匯出帶邦布', async () => {
    const onExport = vi.fn();
    show({ gameId: 'ZZMI', onExport });
    fireEvent.click(screen.getByText('＋ 新增配隊'));
    for (const n of ['甲', '乙', '丙']) fireEvent.click(pick(n));
    expect(pick('丁').disabled).toBe(true);
    expect(pick('甲').disabled).toBe(false);
    fireEvent.change(await screen.findByLabelText('邦布'), { target: { value: '54001' } });
    fireEvent.click(screen.getByText('儲存'));
    expect(screen.getByText('鯊牙布')).toBeTruthy();
    fireEvent.click(screen.getByText('🖼 配隊圖'));
    expect(onExport).toHaveBeenCalledWith([{ name: '配隊 1', members: ['1', '2', '3'], buddy: { name: '鯊牙布', icon: 'https://x/b.png' } }]);
  });

  it('有詞條的角色：點立繪（或鍵盤）看詞條', () => {
    store([team('a', '一隊', ['1', '2'])]);
    const onRelics = vi.fn();
    show({ data: data({ characters: CHARS.map((c) => (c.id === '1' ? { ...c, hasRelics: true } : c)) }), onRelics });
    const art = screen.getByTitle('看詞條');
    expect(art.getAttribute('role')).toBe('button');
    fireEvent.click(art);
    fireEvent.keyDown(art, { key: 'Enter' });
    expect(onRelics).toHaveBeenCalledTimes(2);
    expect(onRelics.mock.calls[0][0].id).toBe('1');
    expect(document.querySelectorAll('.team-art[role="button"]')).toHaveLength(1);
  });

  it('帳號沒有的角色顯示空卡；沒有套裝資料時提示重查', () => {
    store([team('a', '別人的', ['1', '99'])]);
    show();
    expect(screen.getByText('這個帳號沒有')).toBeTruthy();
    expect(screen.queryByText('重新查詢戰績後會顯示套裝')).toBeNull();
    cleanup();
    show({ data: data({ characters: CHARS.map(({ sets, ...c }) => c) }) });
    expect(screen.getByText('重新查詢戰績後會顯示套裝')).toBeTruthy();
  });

  it('戰績頁：配隊圖預覽只畫一次，不出現角色圖的選項', async () => {
    store([team('a', '一隊', ['1']), team('b', '二隊', ['2'])]);
    api.recordsGet.mockResolvedValueOnce({ gameId: 'SRMI', role: { uid: '1' }, characters: CHARS, challenges: [] });
    const toast = vi.fn();
    render(<Records gameId="SRMI" gameName="星鐵" showToast={toast} />);
    fireEvent.click(await screen.findByText('配隊'));
    fireEvent.click(within(await screen.findByRole('region', { name: '二隊' })).getByText('🖼 圖片'));
    expect(await screen.findByAltText('配隊圖')).toBeTruthy();
    expect(screen.getByText('配隊圖預覽')).toBeTruthy();
    expect(screen.getByText('1 隊 · 1600×900')).toBeTruthy();
    expect(screen.queryByText('抽卡資源')).toBeNull();
    expect(screen.queryByLabelText(/依稀有度分段/)).toBeNull();
    expect(api.recordsRenderBanner).toHaveBeenCalledTimes(1);
    expect(api.recordsRenderBanner).toHaveBeenCalledWith('SRMI', null, { showName: true, showUid: true, teams: [{ name: '二隊', members: ['2'], buddy: null }] });
    expect(screen.queryByPlaceholderText('自己取一個')).toBeNull(); // 一隊的標題就是隊名
    fireEvent.click(screen.getByText('💾 儲存圖片'));
    await vi.waitFor(() => expect(toast).toHaveBeenCalledWith('已儲存配隊圖：C:\\a.png'));
    expect(api.recordsRenderBanner).toHaveBeenCalledTimes(1);
  });

  it('多隊的圖可以自己取標題，套用才重新產圖，下次沿用', async () => {
    store([team('a', '一隊', ['1']), team('b', '二隊', ['2'])]);
    api.recordsGet.mockResolvedValueOnce({ gameId: 'SRMI', role: { uid: '1' }, characters: CHARS, challenges: [] });
    render(<Records gameId="SRMI" gameName="星鐵" showToast={vi.fn()} />);
    fireEvent.click(await screen.findByText('配隊'));
    fireEvent.click(screen.getByText('🖼 配隊圖'));
    await screen.findByAltText('配隊圖');
    const box = screen.getByPlaceholderText('自己取一個');
    api.recordsRenderBanner.mockClear();
    fireEvent.change(box, { target: { value: '我的隊伍' } });
    expect(api.recordsRenderBanner).not.toHaveBeenCalled();
    fireEvent.blur(box); // 離開欄位不重產，不然接著按「儲存」會按不到
    expect(api.recordsRenderBanner).not.toHaveBeenCalled();
    fireEvent.click(screen.getByText('套用'));
    await vi.waitFor(() => expect(api.recordsRenderBanner).toHaveBeenCalledTimes(1));
    expect(api.recordsRenderBanner.mock.calls[0][2].title).toBe('我的隊伍');
    expect(JSON.parse(localStorage.getItem('modhub.recordsBanner')).teamTitle).toEqual({ SRMI: '我的隊伍' });
  });
});

describe('批次刪除與挑戰隊伍', () => {
  it('刪除後又複製了別隊，復原只把刪掉的放回去', async () => {
    store([team('a', '一隊', ['1']), team('b', '二隊', ['2'])]);
    const toast = vi.fn();
    show({ showToast: toast });
    fireEvent.click(screen.getByText('☑ 選擇多隊'));
    fireEvent.click(screen.getByLabelText('勾選匯出：一隊'));
    fireEvent.click(screen.getByText('刪除所選'));
    fireEvent.click(screen.getByRole('button', { name: '複製' }));
    act(() => toast.mock.calls.at(-1)[2].run());
    expect(loadTeams('SRMI').map((x) => x.name)).toEqual(['一隊', '二隊', '二隊 副本']);
    expect(screen.getByLabelText('二隊 副本')).toBeTruthy();
  });

  it('絕區零：存為配隊帶邦布、不放進隊名；按「前往配隊」會切過去', async () => {
    const toast = vi.fn();
    const challenges = [{ key: 'shiyu', title: '式輿防衛戰', period: '本期', name: '', begin: '', end: '', hasData: true, summary: [], floors: [{ name: '第 7 防線', result: '', detail: '', time: '', teams: [{ label: '上半 · 邦布 鯊牙布', members: [{ id: '1', level: 60 }, { id: '2', level: 60 }] }] }] }];
    api.recordsGet.mockResolvedValue({ ...data({ challenges }), role: { uid: '1', name: 'x' }, roles: [], stats: [], fetchedAt: 1 });
    render(<Records gameId="ZZMI" showToast={toast} />);
    fireEvent.click(await screen.findByText(/^挑戰/));
    fireEvent.click(await screen.findByText('＋ 存為配隊'));
    await waitFor(() => expect(loadTeams('ZZMI')).toHaveLength(1));
    expect(loadTeams('ZZMI')[0]).toMatchObject({ name: '式輿防衛戰 第 7 防線', members: ['1', '2'], buddy: { id: '54001', name: '鯊牙布' } });
    const action = toast.mock.calls.at(-1)[2];
    expect(action.plain).toBe(true);
    act(() => action.run());
    expect(await screen.findByLabelText('式輿防衛戰 第 7 防線')).toBeTruthy();
  });
});

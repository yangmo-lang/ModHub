// 一條龍任務清單與副本計畫：OneDragon 那邊改過的不能被畫面上的舊資料蓋掉
import React from 'react';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, cleanup, fireEvent, waitFor, act } from '@testing-library/react';

let file; // 假的 OneDragon 設定檔
let result;
let n = 0;
const copy = (x) => structuredClone(x);
const cfg = () => ({ plan_list: copy(file.plans), compendium: [
  { category: '实战模拟室', types: [{ name: '基础材料', drop: '', missions: ['调查专项', '镀剂专项'], drops: {} }, { name: '代理人方案培养', drop: '', missions: ['代理人方案培养'], drops: {} }] },
  { category: '合成电池', types: [] },
], labels: { 代理人方案培养: '特訓目標', 合成电池: '合成電池' }, choices: { card_num: [['默认数量', '預設數量']], level: [], notorious_hunt_buff_num: [] }, teams: [], autoBattle: [] });
window.modhub = {
  onDailyResult: (cb) => { result = cb; return () => {}; },
  odTasks: vi.fn(async () => ({ found: true, exists: true, idx: 1, instances: [{ idx: 1, name: '01' }], tasks: copy(file.tasks) })),
  odSetTasks: vi.fn(async (_i, list) => { file.tasks = list.map((t) => ({ ...file.tasks.find((x) => x.id === t.id), ...t })); return { tasks: copy(file.tasks) }; }),
  odAppConfig: vi.fn(async () => cfg()),
  odSetAppConfig: vi.fn(async (_i, _a, { plan_list }) => {
    file.plans = plan_list.map((p) => { const old = file.plans.find((x) => x.plan_id === p.plan_id); return { ...old, ...p, plan_id: p.plan_id || `new${n++}`, run_times: p.run_times ?? old?.run_times ?? 0 }; });
    return cfg();
  }),
};
const { default: OneDragonTasks } = await import('../OneDragonTasks.jsx');
const { ChargePlanEditor } = await import('../AutoDaily.jsx');
const api = window.modhub;
const plan = (id, run_times = 0) => ({ plan_id: id, category_name: '实战模拟室', mission_type_name: '基础材料', mission_name: '调查专项', plan_times: 5, run_times, card_num: '默认数量', predefined_team_idx: -1, auto_battle_config: '全配队通用' });
const sent = () => api.odSetAppConfig.mock.calls.at(-1)[2].plan_list;

beforeEach(() => {
  file = { tasks: [{ id: 'email', name: '郵件', enabled: true }, { id: 'coffee', name: '咖啡店', enabled: false }], plans: [plan('a')] };
  vi.clearAllMocks();
});
afterEach(() => cleanup());

describe('一條龍任務清單', () => {
  it('切回視窗、一條龍跑完會重讀；別的工具跑完不會', async () => {
    render(<OneDragonTasks />);
    await screen.findByLabelText('郵件');
    file.tasks[1].enabled = true;
    fireEvent.focus(window);
    await waitFor(() => expect(screen.getByLabelText('咖啡店').checked).toBe(true));
    file.tasks[0].enabled = false;
    act(() => result({ tool: 'me' }));
    expect(api.odTasks).toHaveBeenCalledTimes(2);
    act(() => result({ tool: 'od' }));
    await waitFor(() => expect(screen.getByLabelText('郵件').checked).toBe(false));
  });

  it('畫面是舊的也只改按到的那一項', async () => {
    render(<OneDragonTasks />);
    const email = await screen.findByLabelText('郵件');
    file.tasks = [{ id: 'coffee', name: '咖啡店', enabled: true }, { id: 'email', name: '郵件', enabled: true }];
    fireEvent.click(email);
    await waitFor(() => expect(api.odSetTasks).toHaveBeenCalledWith(1, [{ id: 'coffee', enabled: true }, { id: 'email', enabled: false }]));
  });

  it('支援搜尋、只看已啟用、全選 / 全不選與移到最前', async () => {
    file.tasks = [
      { id: 'email', name: '郵件', enabled: true },
      { id: 'coffee', name: '咖啡店', enabled: false },
      { id: 'charge', name: '體力計畫', enabled: true },
    ];
    render(<OneDragonTasks />);
    await screen.findByLabelText('郵件');
    // 只看已啟用
    fireEvent.click(screen.getByLabelText('只看已啟用'));
    expect(screen.queryByLabelText('咖啡店')).toBeNull();
    expect(screen.getByLabelText('郵件')).toBeTruthy();
    fireEvent.click(screen.getByLabelText('只看已啟用'));
    // 搜尋
    fireEvent.change(screen.getByPlaceholderText('搜尋任務…'), { target: { value: '咖啡' } });
    expect(screen.queryByLabelText('郵件')).toBeNull();
    expect(screen.getByLabelText('咖啡店')).toBeTruthy();
    fireEvent.change(screen.getByPlaceholderText('搜尋任務…'), { target: { value: '' } });
    // 全選
    fireEvent.click(screen.getByText('全選'));
    await waitFor(() => expect(api.odSetTasks).toHaveBeenCalledWith(1, [
      { id: 'email', enabled: true },
      { id: 'coffee', enabled: true },
      { id: 'charge', enabled: true },
    ]));
    // 移到最前（最後一項）
    const topBtns = screen.getAllByRole('button', { name: '移到最前' });
    fireEvent.click(topBtns[2]);
    await waitFor(() => expect(api.odSetTasks).toHaveBeenLastCalledWith(1, [
      { id: 'charge', enabled: true },
      { id: 'email', enabled: true },
      { id: 'coffee', enabled: true },
    ]));
  });
});

describe('副本計畫', () => {
  const times = () => screen.getByLabelText('次數', { selector: '.od-plan:not(.add) input' });
  const open = async () => { render(<ChargePlanEditor idx={1} />); await waitFor(() => times()); };

  it('次數沒改、清空：不存；改了才存，而且不動 OneDragon 記的已完成次數和新增的計畫', async () => {
    await open();
    file.plans = [plan('a', 4), plan('b', 1)];
    fireEvent.blur(times());
    fireEvent.change(times(), { target: { value: '' } });
    fireEvent.blur(times());
    expect(times().value).toBe('5');
    expect(api.odSetAppConfig).not.toHaveBeenCalled();
    fireEvent.change(times(), { target: { value: '8' } });
    fireEvent.blur(times());
    await waitFor(() => expect(api.odSetAppConfig).toHaveBeenCalledTimes(1));
    expect(sent().map((p) => [p.plan_id, p.plan_times, p.run_times])).toEqual([['a', 8, undefined], ['b', 5, undefined]]);
    expect(file.plans.map((p) => p.run_times)).toEqual([4, 1]);
  });

  it('＋ 連按、接著按別的計畫、馬上離開，都不會漏存', async () => {
    file.plans = [plan('a'), plan('b')];
    const slow = (ms) => new Promise((r) => { setTimeout(r, ms); });
    const set = api.odSetAppConfig.getMockImplementation();
    api.odSetAppConfig.mockImplementation(async (...a) => { await slow(150); return set(...a); }); // 查程序清單要一下子
    try {
      render(<ChargePlanEditor idx={1} />);
      const plus = () => screen.getAllByLabelText('增加 1 次');
      await waitFor(() => plus());
      fireEvent.click(plus()[0]);
      await act(() => slow(320)); // a 正在寫
      fireEvent.click(plus()[1]);
      fireEvent.click(plus()[0]);
      await act(() => slow(200)); // 第一筆回來了，畫面不能跳回去
      expect(screen.getAllByText('0/7')).toHaveLength(1);
      cleanup(); // 還沒到 300ms 就離開
      await waitFor(() => expect(file.plans.map((p) => p.plan_times)).toEqual([7, 6]));
    } finally { api.odSetAppConfig.mockImplementation(set); }
  });

  it('前一筆還在寫的時候繼續按：數字不會跳回去，最後存的是看到的', async () => {
    const slow = (ms) => new Promise((r) => { setTimeout(r, ms); });
    const set = api.odSetAppConfig.getMockImplementation();
    api.odSetAppConfig.mockImplementation(async (...a) => { await slow(600); return set(...a); });
    try {
      await open();
      const shown = [];
      for (let i = 0; i < 3; i++) { fireEvent.click(screen.getByLabelText('增加 1 次')); await act(() => slow(i < 2 ? 450 : 0)); shown.push(Number(times().value)); }
      expect(shown).toEqual([6, 7, 8]);
      await waitFor(() => expect(file.plans[0].plan_times).toBe(8), { timeout: 4000 });
      await waitFor(() => expect(Number(times().value)).toBe(8));
    } finally { api.odSetAppConfig.mockImplementation(set); }
  });

  it('自己改已完成次數才會送', async () => {
    await open();
    fireEvent.click(screen.getByTitle(/編隊、自動戰鬥/));
    const done = screen.getByLabelText(/已完成/);
    fireEvent.change(done, { target: { value: '2' } });
    fireEvent.blur(done);
    await waitFor(() => expect(sent()[0].run_times).toBe(2));
  });

  it('打字打到一半切回視窗：不蓋掉，離開欄位後才重讀', async () => {
    await open();
    times().focus();
    fireEvent.change(times(), { target: { value: '7' } });
    file.plans = [plan('a', 3)];
    fireEvent.focus(window);
    expect(api.odAppConfig).toHaveBeenCalledTimes(1);
    expect(times().value).toBe('7');
    fireEvent.change(times(), { target: { value: '5' } });
    act(() => times().blur());
    await waitFor(() => expect(api.odAppConfig).toHaveBeenCalledTimes(2));
    expect(api.odSetAppConfig).not.toHaveBeenCalled();
  });

  it('存不進去：說明原因並還原欄位', async () => {
    await open();
    api.odSetAppConfig.mockRejectedValueOnce(new Error('OneDragon 正在執行'));
    fireEvent.change(times(), { target: { value: '9' } });
    fireEvent.blur(times());
    expect(await screen.findByText(/OneDragon 正在執行/)).toBeTruthy();
    await waitFor(() => expect(times().value).toBe('5'));
  });

  it('可以新增合成電池與特訓目標', async () => {
    await open();
    const pick = (v) => fireEvent.change(screen.getByDisplayValue('選分類…'), { target: { value: v } });
    pick('合成电池');
    fireEvent.click(screen.getByText('新增'));
    await waitFor(() => expect(sent().at(-1)).toMatchObject({ category_name: '合成电池', mission_type_name: '', mission_name: null, plan_times: 1 }));
    await waitFor(() => expect(screen.getByDisplayValue('合成電池').disabled).toBe(false));
    fireEvent.change(screen.getByDisplayValue('合成電池'), { target: { value: '实战模拟室' } });
    fireEvent.change(screen.getByDisplayValue('選類型…'), { target: { value: '代理人方案培养' } });
    await waitFor(() => expect(screen.getByText('新增').disabled).toBe(false));
    fireEvent.click(screen.getByText('新增'));
    await waitFor(() => expect(sent().at(-1)).toMatchObject({ mission_type_name: '代理人方案培养', mission_name: '代理人方案培养' }));
  });
});

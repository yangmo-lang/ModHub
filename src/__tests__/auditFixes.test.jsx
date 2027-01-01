// 一輪檢查修正的項目：離開數字欄位不吃掉下一次點擊、篩選鈕不見後卡住、切回視窗重讀、抽卡與天數的算法
import React from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';

window.modhub = {};
const { api } = await import('../common.jsx');
const { default: M7aTasks } = await import('../M7aTasks.jsx');
const { default: BlueprintSaved } = await import('../BlueprintSaved.jsx');
const { default: BlueprintImport } = await import('../BlueprintImport.jsx');
const { default: RedeemDialog } = await import('../RedeemDialog.jsx');
const { addSaved, loadSaved, removeSaved } = await import('../lib/blueprintSaved.js');
const { MODELS, plan, simulate, worstCase } = await import('../lib/gachaOdds.js');
const { startFromGroup } = await import('../GachaPlanner.jsx');
const { estimate, guessSource } = await import('../lib/farm.js');
const { whenText } = await import('../useDailyToasts.js');

afterEach(() => { cleanup(); localStorage.clear(); vi.restoreAllMocks(); });
const flush = () => act(async () => { await new Promise((r) => setTimeout(r)); });

describe('每日任務設定', () => {
  it('改完次數直接按另一個計畫的＋：兩個都存到，而且照順序', async () => {
    let file = { power_plan: [['a', 'x', 2], ['b', 'y', 3]], on: false };
    const view = () => ({
      exists: true, running: false, values: { power_plan: file.power_plan }, globalFields: [{ key: 'power_plan', type: 'powerPlan', label: '計畫' }],
      tasks: [{ id: 't', name: '任務', enableKey: 'on', enabled: file.on, fields: [] }], instanceTypes: [], catalog: {},
    });
    const waits = [];
    const calls = [];
    Object.assign(window.modhub, {
      m7aTasks: async () => view(), m7aRunning: async () => false,
      m7aSetSettings: vi.fn((p) => { calls.push(p); return new Promise((r) => { waits.push(() => { file = { ...file, ...p }; r(view()); }); }); }),
    });
    Object.assign(api, window.modhub);
    render(<M7aTasks />);
    await flush();
    const box = screen.getAllByRole('spinbutton')[0];
    fireEvent.change(box, { target: { value: '12' } });
    fireEvent.blur(box);
    await flush();
    const plus = screen.getAllByLabelText('增加 1 次')[1];
    expect(plus.disabled).toBe(false);
    fireEvent.click(plus);
    expect(plus.disabled).toBe(true); // 一般的存檔還是馬上鎖住，避免連點
    waits.shift()(); await flush();
    waits.shift()(); await flush();
    expect(calls.map((c) => c.power_plan.map((r) => r[2]))).toEqual([[12, 3], [12, 4]]);
    expect(screen.getByLabelText('任務').disabled).toBe(false);
  });
});

it('MaaEnd 同一個選項有好幾格：連著改兩格都要存到，存檔中也不鎖住正在填的那格', async () => {
  let saved = { A: '100', B: '100' };
  const def = { type: 'input', label: '上限', dflt: { type: 'input', values: {} }, inputs: [{ name: 'A', label: '甲', pipeline_type: 'int' }, { name: 'B', label: '乙', pipeline_type: 'int' }] };
  const view = () => ({ running: false, options: { O: def }, groups: [], available: [], tasks: [{ id: '1', name: 'X', label: '任務', enabled: true, options: ['O'], option: ['O'], values: { O: { type: 'input', values: saved } } }] });
  const waits = [];
  const sent = [];
  let fail = false;
  Object.assign(api, { meTasks: async () => view(), meRunning: async () => false, meSetOption: (_i, _t, _k, v) => { sent.push(v.values); return new Promise((ok, no) => { waits.push(() => { if (fail) { no(new Error('存不進去')); return; } saved = v.values; ok(view()); }); }); } });
  const { default: MaaEndTasks } = await import('../MaaEndTasks.jsx');
  render(<MaaEndTasks instanceId="i" />);
  await flush();
  fireEvent.click(document.querySelector('.od-move button[aria-expanded], .od-move button'));
  const [a, b] = ['甲', '乙'].map((n) => screen.getByLabelText(n));
  fireEvent.change(a, { target: { value: '250' } });
  fireEvent.blur(a);
  await flush();
  expect(b.disabled).toBe(false);
  fireEvent.change(b, { target: { value: '3' } });
  fireEvent.blur(b);
  fail = true;
  await flush(); waits.shift()(); await flush();
  fail = false;
  waits.shift()(); await flush();
  expect(sent.at(-1)).toEqual({ A: '250', B: '3' });
  expect(saved).toEqual({ A: '250', B: '3' });
  expect(screen.getByText('存不進去')).toBeTruthy(); // 前一筆的錯誤不會被後一筆清掉
});

describe('藍圖', () => {
  const A = 'EF01AAAAAAAAAAAAAA';
  const B = 'EF01BBBBBBBBBBBBBB';
  it('篩選中的標籤沒有人用了就取消篩選；名稱欄按 Enter 儲存、Esc 取消', async () => {
    addSaved({ code: A, label: '甲', tag: '基地' });
    addSaved({ code: B, label: '乙' });
    render(<BlueprintSaved showToast={() => {}} onConvert={() => {}} />);
    fireEvent.click(screen.getByRole('button', { name: /^基地/ }));
    expect(screen.queryByText('乙')).toBeNull();
    act(() => { removeSaved(A); });
    expect(screen.getByText('乙')).toBeTruthy();
    fireEvent.click(screen.getByText('編輯'));
    fireEvent.change(screen.getByLabelText('藍圖名稱'), { target: { value: '丙' } });
    fireEvent.keyDown(screen.getByLabelText('藍圖名稱'), { key: 'Enter' });
    expect(loadSaved()[0].label).toBe('丙');
    fireEvent.click(screen.getByText('編輯'));
    fireEvent.keyDown(screen.getByLabelText('藍圖名稱'), { key: 'Escape' });
    expect(screen.queryByLabelText('藍圖名稱')).toBeNull();
  });

  it('匯入遊戲：照提示開過 MaaEnd 再回來，警告會消失', async () => {
    let ready = false;
    api.onMeImport = () => () => {};
    api.meImportState = async () => ({ ready, running: false, reason: '請先打開 MaaEnd' });
    render(<BlueprintImport showToast={() => {}} />);
    await flush();
    expect(screen.getByText('請先打開 MaaEnd')).toBeTruthy();
    ready = true;
    fireEvent(window, new Event('focus'));
    await flush();
    expect(screen.queryByText('請先打開 MaaEnd')).toBeNull();
  });
});

it('兌換碼：連不上時講連不上並可以重試，不叫人重新登入', async () => {
  let fail = true;
  Object.assign(api, { hoyoRoles: async () => { if (fail) throw new Error('連不上 HoYoLAB'); return [{ uid: '1', name: '甲' }]; }, hoyoCodesFetch: async () => null, hoyoCodesUsed: async () => ({}), onHoyoRedeemProgress: () => () => {} });
  render(<RedeemDialog initialGame="SRMI" onClose={() => {}} />);
  await flush();
  expect(screen.queryByText(/還沒登入/)).toBeNull();
  fail = false;
  fireEvent.click(screen.getByText('重試'));
  await flush();
  expect(screen.getByText(/甲 · 1/)).toBeTruthy();
});

describe('原神武器池：上一期歪的', () => {
  const now = Date.UTC(2027, 0, 2);
  const group = (days, current) => ({ key: 'gi:302', pityNow: 0, banners: [{ current, entries: [{ type: 'top', isUp: false, time: now - days * 86400000 }] }] });
  it('換期後只保證是 UP，不保證是想要的那把；同一期才是大保底', () => {
    expect(startFromGroup(group(60, false), now)).toMatchObject({ guaranteed: false, carried: true });
    expect(startFromGroup(group(3, true), now)).toEqual({ pity: 0, guaranteed: true, bannerPaid: 0, gotUp: false });
    const r = plan('giWeapon', { pity: 0, carried: true }, { pulls: 80 });
    expect(r.chance).toBeGreaterThan(0.5);
    expect(r.chance).toBeLessThan(0.7);
    expect(r.worst).toBe(160);
    expect(simulate(MODELS.giWeapon, { carried: true }, 1, 160)[160]).toBeCloseTo(1, 6);
  });
  it('終末地本期已付費填到上限：機率和「最壞情況」一致', () => {
    const s = { bannerPaid: 120 };
    expect([worstCase(MODELS.efChar, s), simulate(MODELS.efChar, s, 1, 1)[1]]).toEqual([1, 1]);
  });
});

describe('原神天數', () => {
  it('武器秘境材料每個星級都算；週本每週前 3 次半價', () => {
    for (const rarity of [2, 3, 4, 5]) expect(guessSource('GIMI', { id: '114001', rarity, uses: ['wstage'] })).toBe('weapon');
    expect(guessSource('GIMI', { id: '112001', rarity: 2, uses: ['wstage'] })).toBe('none');
    const weekly = (id) => ({ id, name: id, rarity: 5, uses: ['skill'], short: 0.9 });
    const cost = (n) => estimate('GIMI', Array.from({ length: n }, (_, i) => weekly(`w${i}`)), {}).stamina;
    expect([cost(1), cost(3), cost(4)]).toEqual([30, 90, 150]);
    expect(estimate('GIMI', [{ ...weekly('a'), short: 2.7 }], {}).stamina).toBe(90);
  });
});

it('補看的通知不是今天的要寫日期', () => {
  const now = new Date(2027, 0, 2, 9).getTime();
  expect(whenText(new Date(2026, 11, 30, 4, 52).getTime(), now)).toMatch(/^12\/30 04:52 $/);
  expect(whenText(new Date(2027, 0, 2, 4, 52).getTime(), now)).toMatch(/^04:52 $/);
});

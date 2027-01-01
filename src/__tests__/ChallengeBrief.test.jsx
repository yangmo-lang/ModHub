import React from 'react';
import { describe, it, expect, vi, beforeAll, afterEach } from 'vitest';
import { render, screen, fireEvent, cleanup } from '@testing-library/react';
import { getRecordsTab, setRecordsTab } from '../lib/recordsTab.js';

const DAY = 86400000;
const item = (key, title, more) => ({ key, title, end: Date.now() + 5 * DAY, daysLeft: 5, state: 'todo', highlight: '', ...more });
const game = (challenges) => ({ id: 'SRMI', name: '崩壞：星穹鐵道', short: '星鐵', available: true, mods: 0, enabled: 0, uncategorized: 0, updates: 0, features: null, pools: [], daily: null, challenges });
const DATA = { gameId: 'SRMI', fetchedAt: Date.now(), role: { uid: '800000001' }, roles: [], stats: [], characters: [], warnings: [], challenges: [{ key: 'moc', title: '忘卻之庭', period: '本期', name: '永恆的長夜', begin: '', end: '', hasData: false, summary: [], floors: [] }] };
const api = {
  overviewGet: vi.fn(),
  gachaOverview: vi.fn(async () => ({})),
  recordsGet: vi.fn(async () => DATA),
  gachaLoginStatus: vi.fn(async () => []),
};
let Overview; let ChallengeBrief; let Records;
beforeAll(async () => {
  window.modhub = api;
  Overview = (await import('../Overview.jsx')).default;
  ChallengeBrief = (await import('../ChallengeBrief.jsx')).default;
  Records = (await import('../Records.jsx')).default;
});
afterEach(() => { cleanup(); vi.clearAllMocks(); setRecordsTab('chars'); });

describe('總覽的挑戰', () => {
  it('已打、沒打、已換期的文字與剩餘時間', () => {
    render(<ChallengeBrief onOpen={() => {}} brief={{ fetchedAt: Date.now() - 2 * DAY, items: [
      item('moc', '忘卻之庭', { state: 'done', highlight: '星數 33' }),
      item('pf', '虛構敘事', { daysLeft: 1, hoursLeft: 7 }),
      item('as', '末日幻影', { state: 'ended', daysLeft: 0 }),
    ] }} />);
    expect(screen.getByText('已打 · 星數 33')).toBeTruthy();
    expect(screen.getByText('查詢時還沒打')).toBeTruthy();
    expect(screen.getByText('已換期，還沒查新的一期')).toBeTruthy();
    expect(screen.getByText('剩 5 天').className).not.toMatch(/soon/);
    expect(screen.getByText('剩 7 小時').className).toMatch(/soon/);
    expect(screen.queryByText('剩 0 天')).toBeNull();
    expect(screen.getByText('2 天前查的')).toBeTruthy();
    expect(screen.getByText('到「看戰績」按「重新查詢」')).toBeTruthy();
  });

  it('查詢不久、沒有換期就不催；超過 7 天才提示', () => {
    const brief = (age) => ({ fetchedAt: Date.now() - age, items: [item('moc', '忘卻之庭')] });
    const r = render(<ChallengeBrief onOpen={() => {}} brief={brief(DAY)} />);
    expect(screen.queryByText('到「看戰績」按「重新查詢」')).toBeNull();
    r.rerender(<ChallengeBrief onOpen={() => {}} brief={brief(8 * DAY)} />);
    expect(screen.getByText('到「看戰績」按「重新查詢」')).toBeTruthy();
  });

  it('點「看戰績」要求停在挑戰紀錄', async () => {
    api.overviewGet.mockResolvedValue([game({ fetchedAt: Date.now(), items: [item('moc', '忘卻之庭')] })]);
    const onOpen = vi.fn();
    render(<Overview onOpen={onOpen} showToast={() => {}} />);
    await screen.findByText('忘卻之庭');
    fireEvent.click(screen.getByText('看戰績'));
    expect(onOpen).toHaveBeenCalledWith('SRMI', 'records', { recordsTab: 'challenges' });
  });

  it('沒有資料時不顯示', async () => {
    api.overviewGet.mockResolvedValue([game(null)]);
    render(<Overview onOpen={() => {}} showToast={() => {}} />);
    await screen.findByText('崩壞：星穹鐵道');
    expect(screen.queryByText('挑戰')).toBeNull();
  });

  it('指定子分頁後，戰績分頁直接停在挑戰紀錄', async () => {
    setRecordsTab('challenges');
    render(<Records gameId="SRMI" gameName="崩壞：星穹鐵道" showToast={() => {}} />);
    expect(await screen.findByText('永恆的長夜')).toBeTruthy();
    expect(screen.getByRole('button', { name: '挑戰紀錄' }).className).toBe('active');
    expect(getRecordsTab()).toBe('challenges');
  });
});

it('快到期只提醒還沒打的', () => {
  render(<ChallengeBrief onOpen={() => {}} brief={{ fetchedAt: Date.now(), items: [item('moc', '忘卻之庭', { state: 'done', daysLeft: 1, hoursLeft: 20 }), item('pf', '虛構敘事', { daysLeft: 2 })] }} />);
  expect(screen.getByText('剩 20 小時').className).not.toMatch(/soon/);
  expect(screen.getByText('剩 2 天').className).toMatch(/soon/);
});

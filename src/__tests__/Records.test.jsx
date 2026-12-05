import React from 'react';
import { describe, it, expect, vi, beforeAll, afterEach } from 'vitest';
import { render, screen, fireEvent, cleanup } from '@testing-library/react';

const member = (id, name, rarity = 5) => ({ id, name, icon: '', level: 80, rank: '0 魂', rarity });
const DATA = {
  gameId: 'SRMI', fetchedAt: Date.now(),
  role: { uid: '800000001', name: '開拓者', server: 'Asia', level: 70 },
  roles: [{ uid: '800000001', name: '開拓者', server: 'Asia' }],
  stats: [{ label: '活躍天數', value: '300' }],
  characters: [
    { ...member('1212', '鏡流'), weapon: { name: '此身為劍', level: 80, refine: '疊影 1' } },
    { ...member('1001', '三月七', 4), rank: '6 魂', weapon: null },
  ],
  challenges: [
    { key: 'moc', title: '忘卻之庭', period: '本期', name: '永恆的長夜', begin: '2026/11/20 04:00', end: '2026/12/31 04:00', hasData: true, summary: [{ label: '星數', value: '33' }],
      floors: [{ name: '混沌回憶 12', result: '★★★', detail: '6 輪', time: '2026/11/21 20:00', teams: [{ label: '上半', members: [member('1212', '鏡流')] }] }] },
    { key: 'moc', title: '忘卻之庭', period: '上期', name: '', begin: '', end: '', hasData: false, summary: [], floors: [] },
  ],
  warnings: [],
};
const api = {
  recordsGet: vi.fn(async () => null),
  recordsRefresh: vi.fn(async () => DATA),
  onRecordsProgress: vi.fn(() => () => {}),
  gachaLoginStatus: vi.fn(async () => [{ provider: 'hoyolab-sr', label: 'HoYoLAB', loggedIn: true, roles: [{ uid: '800000001', name: '開拓者' }] }]),
  gachaLogin: vi.fn(),
  gachaLogout: vi.fn(),
};
let Records;
beforeAll(async () => {
  window.modhub = api;
  Records = (await import('../Records.jsx')).default;
});
afterEach(() => { cleanup(); vi.clearAllMocks(); });

describe('Records', () => {
  it('還沒查過時顯示說明；登入後按查詢顯示角色與挑戰', async () => {
    render(<Records gameId="SRMI" gameName="崩壞：星穹鐵道" showToast={() => {}} />);
    expect(await screen.findByText('崩壞：星穹鐵道戰績')).toBeTruthy();
    const btn = await screen.findByText('查詢戰績');
    await vi.waitFor(() => expect(btn.disabled).toBe(false));
    fireEvent.click(btn);
    expect(await screen.findByText('鏡流')).toBeTruthy();
    expect(screen.getByText(/此身為劍/)).toBeTruthy();
    expect(api.recordsRefresh).toHaveBeenCalledWith('SRMI', {});
    fireEvent.change(screen.getByPlaceholderText(/搜尋角色/), { target: { value: '三月' } });
    expect(screen.queryByText('鏡流')).toBeNull();
    fireEvent.click(screen.getByText('挑戰紀錄'));
    expect(screen.getByText('永恆的長夜')).toBeTruthy();
    expect(screen.getByText('★★★')).toBeTruthy();
    fireEvent.click(screen.getByText('忘卻之庭 · 上期'));
    expect(screen.getByText('這一期沒有挑戰紀錄')).toBeTruthy();
  });

  it('有存過的資料直接顯示；查詢失敗顯示原因與設定提示', async () => {
    api.recordsGet.mockResolvedValueOnce(DATA);
    api.recordsRefresh.mockRejectedValueOnce(new Error("Error invoking remote method 'records:refresh': Error: 戰績概況：戰績沒有公開（10102）"));
    render(<Records gameId="SRMI" gameName="星鐵" showToast={() => {}} />);
    expect(await screen.findByText('開拓者')).toBeTruthy();
    const btn = screen.getByText('↻ 重新查詢');
    await vi.waitFor(() => expect(btn.disabled).toBe(false));
    fireEvent.click(btn);
    expect(await screen.findByText(/戰績沒有公開/)).toBeTruthy();
    expect(screen.getByText(/在戰績上展示/)).toBeTruthy();
  });

  it('沒登入時查詢按鈕不能按', async () => {
    api.gachaLoginStatus.mockResolvedValueOnce([{ provider: 'gryphline', label: '鷹角通行證（國際服）', loggedIn: false }]);
    render(<Records gameId="EFMI" gameName="明日方舟：終末地" showToast={() => {}} />);
    expect(await screen.findByText('未登入')).toBeTruthy();
    expect(screen.getByText('查詢戰績').disabled).toBe(true);
  });
});

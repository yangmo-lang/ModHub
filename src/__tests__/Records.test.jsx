import React from 'react';
import { describe, it, expect, vi, beforeAll, afterEach } from 'vitest';
import { render, screen, fireEvent, cleanup, within, waitFor } from '@testing-library/react';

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
  recordsReleaseBanner: vi.fn(async () => true),
  recordsRenderBanner: vi.fn(async () => ({ url: 'modimg://banner/?v=1', width: 3200, height: 1200, count: 2 })),
  recordsSaveBanner: vi.fn(async () => 'C:\\a.png'),
  recordsCopyBanner: vi.fn(async () => true),
  gachaLogin: vi.fn(),
  gachaLogout: vi.fn(),
};
let Records;
beforeAll(async () => {
  window.modhub = api;
  Records = (await import('../Records.jsx')).default;
});
afterEach(() => { cleanup(); vi.clearAllMocks(); localStorage.clear(); });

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
    expect(screen.getByLabelText('3/3 星')).toBeTruthy();
    fireEvent.click(screen.getByText('上期').closest('button'));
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
    expect(screen.getByText('改好後再按上方的「重新查詢」。')).toBeTruthy();
  });

  it('沒登入時查詢按鈕不能按', async () => {
    api.gachaLoginStatus.mockResolvedValueOnce([{ provider: 'gryphline', label: '鷹角通行證（國際服）', loggedIn: false }]);
    render(<Records gameId="EFMI" gameName="明日方舟：終末地" showToast={() => {}} />);
    expect(await screen.findByText('未登入')).toBeTruthy();
    expect(screen.getByText('查詢戰績').disabled).toBe(true);
  });

  it('角色圖：先預覽，再儲存或複製；搜尋時只用搜尋結果', async () => {
    api.recordsGet.mockResolvedValueOnce(DATA);
    const toast = vi.fn();
    render(<Records gameId="SRMI" gameName="星鐵" showToast={toast} />);
    fireEvent.click(await screen.findByText(/^角色（|^角色狀況/)); // 前一個測試停在挑戰紀錄，子分頁會記住
    expect(await screen.findByText('鏡流')).toBeTruthy();
    fireEvent.change(screen.getByPlaceholderText(/搜尋角色/), { target: { value: '鏡' } });
    fireEvent.click(screen.getByText(/角色圖/));
    expect(await screen.findByText('角色圖預覽')).toBeTruthy();
    await waitFor(() => expect(api.recordsRenderBanner).toHaveBeenCalled());
    expect(api.recordsRenderBanner).toHaveBeenCalledWith('SRMI', ['1212'], { group: true, showName: true, showUid: true });
    expect(await screen.findByAltText('角色圖')).toBeTruthy();
    expect(screen.getByText(/3200×1200/)).toBeTruthy();
    fireEvent.click(screen.getByText('💾 儲存圖片'));
    await vi.waitFor(() => expect(api.recordsSaveBanner).toHaveBeenCalled());
    fireEvent.click(screen.getByText('📋 複製圖片'));
    await vi.waitFor(() => expect(api.recordsCopyBanner).toHaveBeenCalled());
    expect(document.querySelector('.rec-banner-view img').getAttribute('src')).toBe('modimg://banner/?v=1');
    expect(api.recordsReleaseBanner).not.toHaveBeenCalled();
    fireEvent.click(screen.getByText('關閉'));
    expect(api.recordsReleaseBanner).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByText(/角色圖/, { selector: 'button' }));
    fireEvent.click(screen.getByLabelText(/依稀有度分段/));
    await vi.waitFor(() => expect(api.recordsRenderBanner).toHaveBeenLastCalledWith('SRMI', ['1212'], { group: false, showName: true, showUid: true }));
    fireEvent.click(screen.getByLabelText(/顯示 UID/));
    await vi.waitFor(() => expect(api.recordsRenderBanner).toHaveBeenLastCalledWith('SRMI', ['1212'], { group: false, showName: true, showUid: false }));
    expect(JSON.parse(localStorage.getItem('modhub.recordsBanner')).showUid).toBe(false);
    fireEvent.click(screen.getByText('關閉'));
    expect(screen.queryByText('角色圖預覽')).toBeNull();
  });
});

describe('Records 歷史', () => {
  it('每期一列、顯示和前一期的差異，點一列展開', async () => {
    api.recordsHistory = vi.fn(async () => [{ key: 'moc', title: '忘卻之庭', entries: [
      { id: 'moc|b', key: 'moc', title: '忘卻之庭', name: '第二期', begin: '2026/12/01 04:00', end: '2026/12/15 04:00', hasData: true, summary: [{ label: '星數', value: '36' }], floors: [], diff: { 星數: 3 } },
      { id: 'moc|a', key: 'moc', title: '忘卻之庭', name: '第一期', begin: '2026/11/15 04:00', end: '2026/12/01 04:00', hasData: true, summary: [{ label: '星數', value: '33' }], floors: DATA.challenges[0].floors, diff: null },
    ] }]);
    const { History } = await import('../Records.jsx');
    render(<History gameId="SRMI" uid="800000001" charMap={new Map()} />);
    expect(await screen.findByText('▲3')).toBeTruthy();
    expect(screen.getByText('2 期')).toBeTruthy();
    fireEvent.click(screen.getByText('第一期'));
    expect(await screen.findByText('混沌回憶 12')).toBeTruthy();
  });

  it('挑戰紀錄：同一個挑戰只有一個分頁，切本期／上期時留在同一個；沒有隊伍的關卡收成小格', async () => {
    const floor = (name, teams, x = {}) => ({ name, result: '★★☆', detail: '3 輪', time: '2026/12/02 20:00', teams, ...x });
    const team = (label, ...m) => ({ label, members: m });
    const ch = (key, title, period, value, floors) => ({ key, title, period, name: '', begin: '2026/12/01 04:00', end: '2026/12/15 04:00', hasData: true, summary: [{ label: '星數', value }], floors });
    api.recordsGet.mockResolvedValueOnce({ ...DATA, characters: [{ ...member('1212', '鏡流'), badge: '0' }, { ...member('1001', '三月七', 4), badge: '6+5', weapon: { name: '記一位星神的隕落', icon: 'https://x/w.png', level: 70, refine: '疊影 5', rarity: 5 } }], challenges: [
      ch('moc', '忘卻之庭', '本期', '34', [floor('其十二', [team('上半', member('1212', '鏡流')), team(' · 邦布 鯊牙布', { ...member('1001', '', 4), level: 70 }, { ...member('1001', '三月七', 4), level: 90 })]), floor('其一', [])]),
      ch('pf', '虛構敘事', '本期', '12', []), ch('moc', '忘卻之庭', '上期', '36', []), ch('pf', '虛構敘事', '上期', '9', []),
    ] });
    const { container } = render(<Records gameId="SRMI" gameName="星鐵" showToast={() => {}} />);
    fireEvent.click(await screen.findByText('挑戰紀錄'));
    const tabs = () => [...container.querySelectorAll('.rec-ch-tab')].map((x) => `${x.textContent}${x.classList.contains('active') ? '*' : ''}`);
    expect(tabs()).toEqual(['忘卻之庭星數 34*', '虛構敘事星數 12']);
    expect(container.querySelectorAll('.rec-floor')).toHaveLength(1);
    expect(container.querySelector('.rec-lite').textContent).toContain('其一');
    expect(screen.getByText('邦布 鯊牙布')).toBeTruthy(); // 舊紀錄開頭的分隔點拿掉
    expect([...container.querySelectorAll('.rec-member-name')].map((x) => x.textContent)).toEqual(['鏡流', '三月七', '三月七']); // 官方沒給名字時用角色清單的
    // 滿級和 0 命不標，沒滿級的才寫等級
    expect([...container.querySelectorAll('.rec-member .rec-face')].map((x) => x.querySelector('small')?.textContent || '')).toEqual(['', '70', '']);
    expect([...container.querySelectorAll('.rec-member .rec-badge')].map((x) => x.textContent)).toEqual(['6+5']);
    // 武器用目前裝備的；等級比自己高的是借來的角色，不顯示自己的命座和武器
    const weapons = [...container.querySelectorAll('.rec-member-weapon')];
    expect(weapons.map((x) => [x.textContent, x.title])).toEqual([['疊影 5Lv.70', '目前裝備：記一位星神的隕落 · Lv.70 · 疊影 5']]);
    expect(screen.getByText('武器是角色目前裝備的，不一定是挑戰當時用的')).toBeTruthy();
    fireEvent.click(screen.getByText('虛構敘事'));
    fireEvent.click(screen.getByText('上期'));
    expect(tabs()).toEqual(['忘卻之庭星數 36', '虛構敘事星數 9*']);
  });

  it('角色圖：可以選封面角色，每款遊戲各自記住', async () => {
    localStorage.removeItem('modhub.recordsBanner');
    const characters = ['甲', '乙', '丙', '丁'].map((name, k) => ({ ...DATA.characters[0], id: String(k + 1), name }));
    api.recordsGet.mockResolvedValueOnce({ ...DATA, characters });
    render(<Records gameId="SRMI" gameName="星鐵" showToast={() => {}} />);
    fireEvent.click(await screen.findByText(/^角色（|^角色狀況/));
    fireEvent.click(await screen.findByText(/🖼 角色圖/));
    const pick = await screen.findByLabelText('封面角色');
    await vi.waitFor(() => expect(pick.disabled).toBe(false));
    fireEvent.change(pick, { target: { value: '3' } });
    await vi.waitFor(() => expect(api.recordsRenderBanner).toHaveBeenLastCalledWith('SRMI', null, expect.objectContaining({ hero: { SRMI: '3' } })));
    expect(pick.value).toBe('3');
    expect(JSON.parse(localStorage.getItem('modhub.recordsBanner')).hero).toEqual({ SRMI: '3' });
    await vi.waitFor(() => expect(pick.disabled).toBe(false));
    fireEvent.change(pick, { target: { value: '' } });
    await vi.waitFor(() => expect(api.recordsRenderBanner).toHaveBeenLastCalledWith('SRMI', null, expect.objectContaining({ hero: { SRMI: '' } })));
  });

  it('角色圖：填抽卡資源，按套用才重新產圖，下次打開還在', async () => {
    localStorage.clear();
    api.recordsGet.mockResolvedValue(DATA);
    const view = render(<Records gameId="SRMI" gameName="星鐵" showToast={() => {}} />);
    fireEvent.click(await screen.findByText(/🖼 角色圖/));
    const cur = await screen.findByLabelText('星瓊');
    const apply = within(cur.closest('form')).getByText('套用');
    await screen.findByAltText('角色圖');
    expect(api.recordsRenderBanner.mock.lastCall[2]).not.toHaveProperty('res');
    expect(apply.disabled).toBe(true);
    const before = api.recordsRenderBanner.mock.calls.length;
    fireEvent.change(cur, { target: { value: '1600' } });
    fireEvent.change(screen.getByLabelText('星軌專票'), { target: { value: '5' } });
    expect(api.recordsRenderBanner.mock.calls.length).toBe(before);
    fireEvent.click(apply);
    await vi.waitFor(() => expect(api.recordsRenderBanner.mock.lastCall[2].res).toEqual([{ label: '星瓊', value: 1600 }, { label: '星軌專票', value: 5 }, { label: '可抽', value: 15, pulls: true }]));
    view.unmount();
    render(<Records gameId="SRMI" gameName="星鐵" showToast={() => {}} />);
    fireEvent.click(await screen.findByText(/🖼 角色圖/));
    expect((await screen.findByLabelText('星瓊')).value).toBe('1600');
    api.recordsGet.mockReset();
  });

  it('查詢途中切走再回來：接上進行中的查詢，不會重查，結果會出現', async () => {
    api.recordsGet.mockResolvedValue(null);
    let done;
    api.recordsRefresh.mockReset();
    api.recordsRefresh.mockReturnValueOnce(new Promise((r) => { done = r; }));
    const first = render(<Records gameId="SRMI" gameName="星鐵" showToast={() => {}} />);
    const btn = await screen.findByText('查詢戰績');
    await vi.waitFor(() => expect(btn.disabled).toBe(false));
    fireEvent.click(btn);
    first.unmount();
    render(<Records gameId="SRMI" gameName="星鐵" showToast={() => {}} />);
    await vi.waitFor(() => expect(screen.queryByText('查詢戰績')?.disabled ?? true).toBe(true));
    done(DATA);
    expect(await screen.findByText('開拓者')).toBeTruthy();
    expect(api.recordsRefresh).toHaveBeenCalledTimes(1);
    api.recordsGet.mockReset();
  });
});

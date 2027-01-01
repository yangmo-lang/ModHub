import React from 'react';
import { describe, it, expect, vi, beforeAll, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, cleanup, within, act } from '@testing-library/react';

const api = {
  showcaseQuery: vi.fn(),
  showcaseRecent: vi.fn(),
  showcaseSaved: vi.fn(async () => null),
  showcaseKeep: vi.fn(async () => []),
  recordsReleaseBanner: vi.fn(async () => true),
  recordsRenderBanner: vi.fn(async () => ({ url: 'modimg://banner/?v=1', width: 900, height: 1200, missing: 0 })),
  recordsSaveBanner: vi.fn(async () => 'C:\\a.png'),
  plannerGet: vi.fn(async () => ({ entries: [] })),
  plannerEntities: vi.fn(async () => []),
  plannerDefault: vi.fn(),
  plannerSave: vi.fn(),
  showcaseForget: vi.fn(async () => {}),
  openExternal: vi.fn(async () => {}),
  recordsGet: vi.fn(async () => null),
  onRecordsProgress: vi.fn(() => () => {}),
  gachaLoginStatus: vi.fn(async () => []),
  codexGet: vi.fn(async () => ({ sections: [] })),
};
let Showcase;
let Records;
let setRecordsTab;
beforeAll(async () => {
  window.modhub = api;
  Showcase = (await import('../Showcase.jsx')).default;
  Records = (await import('../Records.jsx')).default;
  ({ setRecordsTab } = await import('../lib/recordsTab.js'));
});

const relic = (x = {}) => ({ slot: '頭部', icon: '', level: 15, rarity: 5, setName: '冰套', main: { label: '生命值', value: '705' }, subs: [{ label: '暴擊率', value: '10.5%', rolls: 3 }, { label: '速度', value: '2', rolls: 1 }, { label: '攻擊力', value: '19' }], ...x });
const char = (id, name, x = {}) => ({ id, name, icon: '', image: '', level: 80, rarity: 5, element: '', badge: '2', weapon: { name: `${name}的武器`, icon: '', level: 80, refine: '疊影 1', rarity: 5 }, sets: [{ name: '冰套', icon: '', n: 4 }], relics: [relic()], ...x });
const result = (uid, name, characters = [char('1', '甲'), char('2', '乙', { relics: [] })]) => ({ gameId: 'SRMI', uid, name, level: 70, region: '亞服', fetchedAt: new Date(2026, 0, 2, 3, 4).getTime(), nextAt: 0, characters });

beforeEach(() => {
  api.showcaseQuery.mockImplementation(async (g, uid) => result(uid, '玩家甲'));
  api.showcaseRecent.mockResolvedValue([]);
  api.showcaseSaved.mockResolvedValue(null);
  api.showcaseKeep.mockResolvedValue([]);
  api.recordsRenderBanner.mockResolvedValue({ url: 'modimg://banner/?v=1', width: 900, height: 1200, missing: 0 });
  api.recordsSaveBanner.mockResolvedValue('C:\\a.png');
  api.plannerGet.mockResolvedValue({ entries: [] });
  api.plannerEntities.mockResolvedValue([{ kind: 'character', id: '1', name: '甲' }]);
});
afterEach(() => { cleanup(); vi.resetAllMocks(); api.recordsGet.mockResolvedValue(null); api.onRecordsProgress.mockReturnValue(() => {}); api.gachaLoginStatus.mockResolvedValue([]); api.codexGet.mockResolvedValue({ sections: [] }); });

const show = (props = {}) => render(<Showcase gameId="SRMI" showToast={() => {}} {...props} />);
const input = () => screen.getByRole('textbox', { name: 'UID' });
const search = async (uid) => {
  fireEvent.change(input(), { target: { value: uid } });
  await act(async () => { fireEvent.submit(input().closest('form')); });
};
const face = (name) => [...document.querySelectorAll('.sc-faces button')].find((b) => b.querySelector(':scope > span').textContent === name);

describe('展示櫃', () => {
  it('打開時不自動查詢；查詢後顯示第一位角色、裝備和強化次數', async () => {
    await act(async () => { show(); });
    expect(api.showcaseQuery).not.toHaveBeenCalled();
    await search('UID: 100000001');
    expect(api.showcaseQuery).toHaveBeenCalledWith('SRMI', '100000001');
    expect(screen.getByRole('heading', { name: '玩家甲' })).toBeTruthy();
    expect(screen.getByText('更新於 1/2 03:04')).toBeTruthy();
    expect(face('甲').getAttribute('aria-pressed')).toBe('true');
    expect(screen.getByText('甲的武器')).toBeTruthy();
    expect(screen.getByText('705')).toBeTruthy();
    expect(screen.getByTitle('強化 2 次').textContent).toBe('×2'); // rolls 含一開始就有的那一次
    expect(document.querySelectorAll('.sc-subs small')).toHaveLength(1);
  });

  it('貼上時只取 UID，後面的等級不會接上去', async () => {
    await act(async () => { show(); });
    fireEvent.paste(input(), { clipboardData: { getData: () => 'UID: 100000001 Lv.57' } });
    expect(input().value).toBe('100000001');
  });

  it('終末地：借用自己戰績裡同一位的立繪；沒有等級就不寫 Lv.', async () => {
    api.showcaseQuery.mockResolvedValue({ ...result('100000001', '', [char('1', 'Camille', { names: ['卡繆', '卡缪'] })]), level: 0 });
    await act(async () => { show({ gameId: 'EFMI', own: [{ name: '卡繆', image: 'https://x/a.png' }] }); });
    await search('100000001');
    expect(document.querySelector('.sc-card .team-pic').src).toBe('https://x/a.png');
    expect(document.querySelector('.sc-head').textContent).not.toContain('Lv.');
  });

  it('選另一位角色；沒有裝備', async () => {
    await act(async () => { show(); });
    await search('100000001');
    fireEvent.click(face('乙'));
    expect(face('乙').getAttribute('aria-pressed')).toBe('true');
    expect(screen.getByText('乙的武器')).toBeTruthy();
    expect(screen.getByText('沒有裝備')).toBeTruthy();
  });

  it('「我的」填入自己的 UID 並查詢', async () => {
    await act(async () => { show({ ownUid: '100000009' }); });
    await act(async () => { fireEvent.click(screen.getByText('我的')); });
    expect(api.showcaseQuery).toHaveBeenCalledWith('SRMI', '100000009');
    expect(input().value).toBe('100000009');
    expect(screen.queryByText('我的')).toBeNull();
  });

  it('最近查過：按了才查，可以移除', async () => {
    api.showcaseRecent.mockResolvedValueOnce([{ uid: '100000002', name: '朋友', fetchedAt: 0 }]);
    await act(async () => { show(); });
    expect(screen.queryByRole('heading')).toBeNull();
    api.showcaseRecent.mockResolvedValueOnce([{ uid: '100000002', name: '朋友', fetchedAt: 0 }]);
    await act(async () => { fireEvent.click(screen.getByTitle('100000002')); });
    expect(api.showcaseQuery).toHaveBeenCalledWith('SRMI', '100000002');
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: '移除 朋友' })); });
    expect(api.showcaseForget).toHaveBeenCalledWith('SRMI', '100000002');
    expect(screen.queryByText('朋友')).toBeNull();
  });

  it('查詢失敗時保留上一次的結果', async () => {
    await act(async () => { show(); });
    await search('100000001');
    api.showcaseQuery.mockRejectedValueOnce(new Error('查不到這個 UID'));
    await search('100000003');
    expect(screen.getByRole('alert').textContent).toContain('查不到這個 UID');
    expect(screen.getByRole('heading', { name: '玩家甲' })).toBeTruthy();
    expect(document.querySelector('.sc-stale')).toBeNull();
  });

  it('舊的查詢晚回來不會蓋掉新的', async () => {
    await act(async () => { show(); });
    let late;
    api.showcaseQuery.mockImplementationOnce(() => new Promise((res) => { late = res; }));
    await search('100000001');
    api.showcaseQuery.mockImplementationOnce(async () => result('100000002', '新的玩家'));
    await search('100000002');
    await act(async () => { late(result('100000001', '舊的玩家')); });
    expect(screen.getByRole('heading').textContent).toBe('新的玩家');
  });

  it('沒有公開展示的角色', async () => {
    api.showcaseQuery.mockResolvedValueOnce(result('100000001', '玩家甲', []));
    await act(async () => { show(); });
    await search('100000001');
    expect(screen.getByText('這位玩家沒有公開展示的角色')).toBeTruthy();
    expect(document.querySelector('.sc-faces')).toBeNull();
  });

  it('戰績沒有資料（沒登入）也能用；讀進資料時不會清掉查到的結果', async () => {
    let load;
    api.recordsGet.mockImplementationOnce(() => new Promise((res) => { load = res; }));
    setRecordsTab('chars');
    await act(async () => { render(<Records gameId="SRMI" gameName="星鐵" showToast={() => {}} />); });
    const tabs = document.querySelector('.rec-tabs');
    expect(document.querySelector('.gacha-intro')).toBeTruthy();
    await act(async () => { fireEvent.click(within(tabs).getByText('展示櫃')); });
    expect(document.querySelector('.gacha-intro')).toBeNull();
    await search('100000001');
    await act(async () => { load({ role: { uid: '100000009', name: '我' }, characters: [], challenges: [] }); });
    expect(screen.getByRole('heading', { name: '玩家甲' })).toBeTruthy();
    expect(screen.getByText('我的')).toBeTruthy();
    fireEvent.click(within(document.querySelector('.rec-tabs')).getByText('配隊'));
    expect(document.querySelector('.sc')).toBeNull();
    setRecordsTab('chars');
  });
});

const press = async (el) => { await act(async () => { fireEvent.click(el); }); };
const btn = (name) => screen.queryByRole('button', { name });

describe('展示櫃：保存與連動', () => {
  const saved = (x = {}) => ({ ...result('100000002', '朋友'), ...x });
  const chip = () => screen.getByTitle('100000002');

  it('按最近查過的：先顯示存好的，按「更新」才連網路；更新失敗保留原本的', async () => {
    api.showcaseRecent.mockResolvedValue([{ uid: '100000002', name: '朋友', fetchedAt: 0, kept: true }]);
    api.showcaseSaved.mockResolvedValue(saved({ fetchedAt: Date.now(), characters: [char('1', '甲', { seenAt: Date.now() })] }));
    await act(async () => { show(); });
    expect(chip().textContent).toBe('★ 朋友');
    await press(chip());
    expect(api.showcaseSaved).toHaveBeenCalledWith('SRMI', '100000002');
    expect(api.showcaseQuery).not.toHaveBeenCalled();
    expect(document.querySelector('.sc-head').textContent).toMatch(/更新於 \d\d:\d\d/); // 今天的只寫時間
    api.showcaseQuery.mockRejectedValueOnce(new Error('太頻繁'));
    await press(btn('↻ 更新'));
    expect(api.showcaseQuery).toHaveBeenCalledWith('SRMI', '100000002');
    expect(screen.getByRole('alert').textContent).toContain('太頻繁');
    expect(screen.getByRole('heading', { name: '朋友' })).toBeTruthy();
  });

  it('沒有存過的：按了直接查', async () => {
    api.showcaseRecent.mockResolvedValue([{ uid: '100000002', name: '朋友', fetchedAt: 0 }]);
    await act(async () => { show(); });
    await press(chip());
    expect(api.showcaseQuery).toHaveBeenCalledWith('SRMI', '100000002');
  });

  it('保存與取消保存；失敗時提示', async () => {
    const showToast = vi.fn();
    await act(async () => { show({ showToast }); });
    await search('100000001');
    expect(btn('☆ 保存').getAttribute('aria-pressed')).toBe('false');
    api.showcaseKeep.mockResolvedValueOnce([{ uid: '100000001', name: '玩家甲', fetchedAt: 0, kept: true }]);
    await press(btn('☆ 保存'));
    expect(api.showcaseKeep).toHaveBeenLastCalledWith('SRMI', '100000001', true);
    expect(btn('★ 已保存').getAttribute('aria-pressed')).toBe('true');
    expect(screen.getByTitle('100000001').textContent).toBe('★ 玩家甲');
    api.showcaseKeep.mockRejectedValueOnce(new Error('最多保存這麼多'));
    await press(btn('★ 已保存'));
    expect(api.showcaseKeep).toHaveBeenLastCalledWith('SRMI', '100000001', false);
    expect(showToast).toHaveBeenCalledWith('最多保存這麼多', 'error');
    expect(btn('★ 已保存')).toBeTruthy();
  });

  it('超過 8 位先收起來', async () => {
    api.showcaseRecent.mockResolvedValue(Array.from({ length: 11 }, (_, i) => ({ uid: `10000001${i}`, name: `玩家${i}`, fetchedAt: 0 })));
    await act(async () => { show(); });
    expect(document.querySelectorAll('.sc-chip')).toHaveLength(8);
    await press(btn('再看 3 位'));
    expect(document.querySelectorAll('.sc-chip')).toHaveLength(11);
  });

  it('現在沒有展示的角色：變淡並寫上資料日期', async () => {
    const at = new Date(2026, 5, 7).getTime();
    api.showcaseQuery.mockResolvedValue({ ...result('100000001', '玩家甲'), fetchedAt: at, characters: [char('1', '甲', { seenAt: at }), char('2', '乙', { seenAt: new Date(2026, 4, 3).getTime() })] });
    await act(async () => { show(); });
    await search('100000001');
    expect(face('甲').className).toBe('');
    expect(face('乙').className).toBe('sc-old');
    expect(face('乙').title).toBe('5/3 的資料，現在沒有展示');
    expect(document.querySelector('.sc-old-note')).toBeNull();
    await press(face('乙'));
    expect(document.querySelector('.sc-old-note').textContent).toBe('5/3 的資料，現在沒有展示');
  });

  it('配裝圖：只有名字和 UID 兩個選項', async () => {
    const showToast = vi.fn();
    await act(async () => { show({ showToast }); });
    await search('100000001');
    await press(btn('🖼 配裝圖'));
    const dlg = screen.getByRole('dialog');
    expect(within(dlg).getByText('配裝圖預覽')).toBeTruthy();
    expect(within(dlg).getByText('900×1200')).toBeTruthy();
    expect(within(dlg).getByAltText('配裝圖')).toBeTruthy();
    expect(within(dlg).getAllByRole('checkbox')).toHaveLength(2);
    expect(within(dlg).queryByText('抽卡資源')).toBeNull();
    expect(api.recordsRenderBanner).toHaveBeenCalledTimes(1);
    expect(api.recordsRenderBanner).toHaveBeenCalledWith('SRMI', null, { build: { uid: '100000001', id: '1' }, showName: true, showUid: true });
    await press(within(dlg).getByText('💾 儲存圖片'));
    expect(showToast).toHaveBeenCalledWith('已儲存配裝圖：C:\\a.png');
    expect(api.recordsRenderBanner).toHaveBeenCalledTimes(1);
  });

  it('別人的角色沒有加入養成；本機 MOD 和找 MOD', async () => {
    const onShowLocal = vi.fn();
    const onFindMods = vi.fn();
    api.codexGet.mockResolvedValue({ sections: [{ items: [{ id: '1', kind: 'character', name: '甲', en: 'Alpha' }] }] });
    const categories = [{ name: '甲的分類', total: 3, character: { id: '1', name: 'Local' } }];
    await act(async () => { show({ ownUid: '100000009', onOpenPlanner: () => {}, categories, onShowLocal, onFindMods }); });
    await search('100000001');
    expect(btn('加入養成')).toBeNull();
    expect(api.plannerGet).not.toHaveBeenCalled();
    await press(btn('本機 MOD（3）'));
    expect(onShowLocal).toHaveBeenCalledWith('甲的分類');
    await press(btn('找 MOD'));
    expect(onFindMods).toHaveBeenCalledWith('Alpha');
    await press(face('乙'));
    expect(screen.queryByText(/本機 MOD/)).toBeNull();
    await press(btn('找 MOD'));
    expect(onFindMods).toHaveBeenLastCalledWith('乙');
  });

  it('終末地用名字對本機分類', async () => {
    const onFindMods = vi.fn();
    api.showcaseQuery.mockResolvedValue(result('100000001', '', [char('x1', 'Camille', { names: ['卡繆', 'Camille'] })]));
    const categories = [{ name: '卡繆', total: 2, character: { id: 'other', name: 'Camille Local', nameTw: '卡繆' } }];
    await act(async () => { show({ gameId: 'EFMI', categories, onShowLocal: () => {}, onFindMods }); });
    await search('100000001');
    expect(btn('本機 MOD（2）')).toBeTruthy();
    await press(btn('找 MOD'));
    expect(onFindMods).toHaveBeenCalledWith('Camille Local');
  });

  it('自己的角色可以加入養成；查到自己的才重讀戰績', async () => {
    const onOwnFresh = vi.fn();
    await act(async () => { show({ ownUid: '100000009', onOwnFresh, onOpenPlanner: () => {} }); });
    await search('100000001');
    expect(onOwnFresh).not.toHaveBeenCalled();
    await search('100000009');
    expect(onOwnFresh).toHaveBeenCalledTimes(1);
    await vi.waitFor(() => expect(btn('加入養成')?.disabled).toBe(false));
    api.showcaseQuery.mockRejectedValueOnce(new Error('失敗'));
    await press(btn('↻ 更新'));
    expect(onOwnFresh).toHaveBeenCalledTimes(1);
  });

  it('角色頁「看詞條」：打開自己存好的那位並選那個角色；更新後戰績重讀', async () => {
    const data = { gameId: 'SRMI', fetchedAt: 1, role: { uid: '100000009', name: '我' }, challenges: [], characters: [{ id: '1', name: '甲', level: 80 }, { id: '2', name: '乙', level: 80, hasRelics: true }] };
    api.recordsGet.mockResolvedValue(data);
    api.showcaseSaved.mockResolvedValue(result('100000009', '我'));
    setRecordsTab('chars');
    await act(async () => { render(<Records gameId="SRMI" gameName="星鐵" showToast={() => {}} />); });
    expect(screen.queryByRole('button', { name: '看詞條：甲' })).toBeNull();
    await press(btn('看詞條：乙'));
    expect(api.showcaseSaved).toHaveBeenCalledWith('SRMI', '100000009');
    expect(api.showcaseQuery).not.toHaveBeenCalled();
    expect(face('乙').getAttribute('aria-pressed')).toBe('true');
    api.recordsGet.mockClear();
    api.recordsGet.mockResolvedValue({ ...data, characters: data.characters.map((c) => ({ ...c, hasRelics: true })) });
    await press(btn('↻ 更新'));
    expect(api.recordsGet).toHaveBeenCalledTimes(1);
    expect(screen.getByRole('heading', { name: '玩家甲' })).toBeTruthy(); // 停在展示櫃
    await press(within(document.querySelector('.rec-tabs')).getByText('角色（2）'));
    expect(btn('看詞條：甲')).toBeTruthy();
    await press(within(document.querySelector('.rec-tabs')).getByText('展示櫃'));
    expect(screen.queryByRole('heading', { name: '玩家甲' })).toBeNull(); // 自己切回來不會又自動打開
    setRecordsTab('chars');
  });
});

describe('展示櫃：換角色圖', () => {
  it('換圖後只更新圖片，選中的角色不動', async () => {
    api.charArtClear = vi.fn(async () => {});
    const onArtChange = vi.fn();
    const chars = [char('1', '甲'), char('2', '乙', { art: 'modimg://art/2.webp', image: 'https://x/2.png' })];
    api.showcaseQuery.mockResolvedValue(result('100000001', '玩家甲', chars));
    await act(async () => { show({ onArtChange }); });
    await search('100000001');
    await press(face('乙'));
    expect(document.querySelector('.sc-card .team-pic').getAttribute('src')).toBe('modimg://art/2.webp');
    await press(btn('換角色圖'));
    api.showcaseSaved.mockResolvedValue(result('100000001', '玩家甲', chars.map((c) => ({ ...c, art: undefined }))));
    await press(btn('恢復原圖'));
    expect(api.charArtClear).toHaveBeenCalledWith('SRMI', { id: '2', name: '乙', names: undefined });
    expect(onArtChange).toHaveBeenCalled();
    expect(face('乙').getAttribute('aria-pressed')).toBe('true');
    expect(document.querySelector('.sc-card .team-pic').getAttribute('src')).toBe('https://x/2.png');
  });

  it('保存的玩家晶片沒有 ✕', async () => {
    api.showcaseRecent.mockResolvedValue([{ uid: '100000002', name: '朋友', fetchedAt: 0, kept: true }, { uid: '100000003', name: '路人', fetchedAt: 0 }]);
    await act(async () => { show(); });
    expect(btn('移除 朋友')).toBeNull();
    expect(btn('移除 路人')).toBeTruthy();
  });
});

describe('和我的對比', () => {
  it('兩邊都列命座與雙暴分；我的用存著的展示櫃', async () => {
    const own = [{ id: '1', name: '甲', level: 70, rank: '2 魂', weapon: { name: '舊武器' } }];
    api.showcaseSaved.mockImplementation(async (_g, uid) => (uid === '100000009' ? result(uid, '我', [char('1', '甲', { badge: '6', level: 78 })]) : null));
    await act(async () => { show({ ownUid: '100000009', own }); });
    await search('100000001');
    await act(async () => { fireEvent.click(screen.getByText(/與我的對比/, { selector: 'button' })); });
    expect(screen.getByText(/^對方：/).textContent).toBe('對方：Lv.80 · 2 · 甲的武器 · 21.0 CV · 暴率 +10.5% · 暴傷 +0.0%');
    expect(screen.getByText(/^我的：/).textContent).toBe('我的：Lv.78 · 6 · 甲的武器 · 21.0 CV · 暴率 +10.5% · 暴傷 +0.0%');
  });
  it('沒存過自己的：用戰績的資料，命座不重複加字，並說明怎麼比雙暴', async () => {
    await act(async () => { show({ ownUid: '100000009', own: [{ id: '1', name: '甲', level: 70, rank: '2 魂', weapon: { name: '舊武器' } }] }); });
    await search('100000001');
    await act(async () => { fireEvent.click(screen.getByText(/與我的對比/, { selector: 'button' })); });
    expect(screen.getByText(/^我的：/).textContent).toBe('我的：Lv.70 · 2 魂 · 舊武器');
    expect(screen.getByText(/先查一次自己的 UID/)).toBeTruthy();
  });
});

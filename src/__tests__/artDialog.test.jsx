import React from 'react';
import { describe, it, expect, vi, beforeAll, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, cleanup, within, act } from '@testing-library/react';

const api = {
  charArtSet: vi.fn(async () => {}),
  charArtClear: vi.fn(async () => {}),
  codexGet: vi.fn(async () => ({ sections: [] })),
  recordsGet: vi.fn(async () => null),
  onRecordsProgress: vi.fn(() => () => {}),
  gachaLoginStatus: vi.fn(async () => []),
  recordsReleaseBanner: vi.fn(async () => true),
  recordsRenderBanner: vi.fn(async () => ({ url: 'modimg://banner/?v=1', width: 900, height: 1200, count: 2 })),
};
let ArtDialog;
let BannerPreview;
let Records;
let MemberCard;
beforeAll(async () => {
  window.modhub = api;
  ArtDialog = (await import('../ArtDialog.jsx')).default;
  BannerPreview = (await import('../BannerPreview.jsx')).default;
  Records = (await import('../Records.jsx')).default;
  ({ MemberCard } = await import('../MemberCard.jsx'));
});
beforeEach(() => localStorage.clear());
afterEach(() => { cleanup(); vi.clearAllMocks(); });

const C = { id: '1212', name: '鏡流', names: ['Jingliu'], image: 'https://x/a.png', icon: '', level: 80, rarity: 5 };
const WHO = { id: '1212', name: '鏡流', names: ['Jingliu'] };
const fakeIo = () => ({
  readImage: vi.fn(async () => 'data:image/png;base64,SRC'),
  decodeImage: vi.fn(async () => ({ el: {}, width: 1600, height: 1200 })),
  exportArt: vi.fn(() => 'data:image/webp;base64,OUT'),
});
const file = (name = 'a.png', type = 'image/png') => new File(['x'], name, { type });
const press = async (el) => { await act(async () => { fireEvent.click(el); }); };
const btn = (name) => screen.queryByRole('button', { name });
const pickFile = async (f = file()) => { await act(async () => { fireEvent.change(document.querySelector('input[type=file]'), { target: { files: [f] } }); }); };
const img = () => document.querySelector('.art-img');
const pointer = (el, type, x, y) => act(() => { el.dispatchEvent(new MouseEvent(type, { bubbles: true, cancelable: true, clientX: x, clientY: y })); });

const open = async (props = {}) => {
  const io = props.io || fakeIo();
  const onClose = vi.fn();
  const onSaved = vi.fn();
  await act(async () => { render(<ArtDialog gameId="SRMI" c={C} onClose={onClose} onSaved={onSaved} {...props} io={io} />); });
  return { io, onClose, onSaved };
};

describe('換角色圖', () => {
  it('沒選檔時顯示目前的圖，儲存不能按，沒有恢復原圖', async () => {
    await open();
    expect(document.querySelector('.art-frame .team-pic').src).toBe('https://x/a.png');
    expect(btn('儲存').disabled).toBe(true);
    expect(btn('恢復原圖')).toBeNull();
    expect(screen.getByText('只存在這台電腦，配隊、展示櫃和輸出的圖片都會用這張')).toBeTruthy();
  });

  it('選檔、拖曳、滾輪、方向鍵後儲存裁好的圖', async () => {
    const { io, onClose, onSaved } = await open();
    await pickFile();
    const frame = screen.getByRole('group', { name: '圖片位置' });
    const left = () => parseFloat(img().style.left);
    const start = left();
    await pointer(frame, 'pointerdown', 100, 100);
    await pointer(frame, 'pointermove', 130, 100);
    await pointer(frame, 'pointerup', 130, 100);
    expect(left()).toBeGreaterThan(start);
    const dragged = left();
    await pointer(frame, 'pointermove', 500, 100); // 放開後不再跟著動
    expect(left()).toBe(dragged);
    await act(async () => { fireEvent.keyDown(frame, { key: 'ArrowLeft' }); });
    expect(left()).toBeLessThan(dragged);
    await act(async () => { fireEvent.wheel(frame, { deltaY: -200 }); });
    expect(Number(screen.getByRole('slider', { name: '縮放' }).value)).toBeGreaterThan(1.3);
    fireEvent.change(screen.getByRole('slider', { name: '縮放' }), { target: { value: '2' } });
    expect(parseFloat(img().style.height)).toBe(200);
    await press(btn('儲存'));
    expect(io.exportArt.mock.calls[0][1]).toMatchObject({ sw: 450, sh: 600 });
    expect(api.charArtSet).toHaveBeenCalledWith('SRMI', WHO, 'data:image/webp;base64,OUT');
    expect(onSaved).toHaveBeenCalledWith(C, 'data:image/webp;base64,OUT');
    expect(onClose).toHaveBeenCalled();
  });

  it('拖放和貼上也能選圖；拖放不會傳到外面', async () => {
    const outside = vi.fn();
    const io = fakeIo();
    await act(async () => { render(<div onDrop={outside}><ArtDialog gameId="SRMI" c={C} onClose={() => {}} io={io} /></div>); });
    await act(async () => { fireEvent.drop(screen.getByRole('group', { name: '圖片位置' }), { dataTransfer: { files: [file()] } }); });
    expect(img()).toBeTruthy();
    expect(outside).not.toHaveBeenCalled();
    await act(async () => { fireEvent.paste(document.body, { clipboardData: { files: [file('b.png')], items: [] } }); });
    expect(io.readImage).toHaveBeenCalledTimes(2);
  });

  it('太大或讀不了的檔案：說明原因', async () => {
    const io = fakeIo();
    await open({ io });
    const big = file();
    Object.defineProperty(big, 'size', { value: 51 * 1024 * 1024 });
    await pickFile(big);
    expect(screen.getByRole('alert').textContent).toContain('超過 50 MB');
    expect(io.readImage).not.toHaveBeenCalled();
    io.decodeImage.mockRejectedValueOnce(new Error('x'));
    await pickFile(file('a.txt', 'text/plain'));
    expect(screen.getByRole('alert').textContent).toContain('讀不了這張圖片');
    expect(btn('儲存').disabled).toBe(true);
  });

  it('存失敗：留在對話框顯示原因', async () => {
    api.charArtSet.mockRejectedValueOnce(new Error('磁碟滿了'));
    const { onClose, onSaved } = await open();
    await pickFile();
    await press(btn('儲存'));
    expect(screen.getByRole('alert').textContent).toContain('磁碟滿了');
    expect(onSaved).not.toHaveBeenCalled();
    expect(onClose).not.toHaveBeenCalled();
    expect(btn('儲存').disabled).toBe(false);
  });

  it('恢復原圖', async () => {
    const { onSaved, onClose } = await open({ c: { ...C, art: 'modimg://art/1.webp' } });
    await press(btn('恢復原圖'));
    expect(api.charArtClear).toHaveBeenCalledWith('SRMI', WHO);
    expect(onSaved).toHaveBeenCalledWith(expect.objectContaining({ id: '1212' }), undefined);
    expect(onClose).toHaveBeenCalled();
  });

  it('立繪卡優先用自訂的圖（不裁官方的留白），壞掉退回原本的', async () => {
    await act(async () => { render(<MemberCard c={{ ...C, art: 'modimg://art/1.webp' }} gameId="SRMI" codex={{ portraits: new Map() }} />); });
    const pic = document.querySelector('.team-pic');
    expect(pic.getAttribute('src')).toBe('modimg://art/1.webp');
    expect(pic.getAttribute('style')).toBeNull();
    fireEvent.error(pic);
    expect(document.querySelector('.team-pic').getAttribute('src')).toBe('https://x/a.png');
  });
});

const CHARS = [C, { id: '1001', name: '三月七', level: 80, rarity: 4, icon: '' }, { id: '1102', name: '希兒', level: 70, rarity: 5, icon: '' }];
const banner = async (props = {}) => { await act(async () => { render(<BannerPreview gameId="SRMI" chars={CHARS} onClose={() => {}} showToast={() => {}} {...props} />); }); };
const lastCall = () => api.recordsRenderBanner.mock.lastCall;
const faceIn = (dlg, name) => [...dlg.querySelectorAll('.team-pick button')].find((b) => b.querySelector(':scope > span').textContent === name);
const top = () => screen.getAllByRole('dialog').at(-1);

describe('角色圖：選角色、標題、換角色圖', () => {
  it('選角色：沒藏時照原本送；藏了只送看得到的，記在本機', async () => {
    await banner();
    expect(lastCall()).toEqual(['SRMI', null, { group: true, showName: true, showUid: true }]);
    await press(btn('選角色'));
    await press(within(top()).getByText('全不選'));
    expect(within(top()).getByText('套用').disabled).toBe(true);
    await press(within(top()).getByText('全選'));
    await press(faceIn(top(), '三月七'));
    await press(within(top()).getByText('套用'));
    expect(lastCall()).toEqual(['SRMI', ['1212', '1102'], { group: true, showName: true, showUid: true }]);
    expect(btn('選角色（2/3）')).toBeTruthy();
    expect(JSON.parse(localStorage.getItem('modhub.recordsBanner')).hide).toEqual({ SRMI: ['1001'] });
    cleanup();
    await banner({ chars: [...CHARS, { id: '9', name: '新角色', level: 1, rarity: 5 }] });
    expect(lastCall()[1]).toEqual(['1212', '1102', '9']);
  });

  it('搜尋結果：在結果上套用；沒人剩下就不管藏起來的', async () => {
    localStorage.setItem('modhub.recordsBanner', JSON.stringify({ hide: { SRMI: ['1001'] } }));
    await banner({ ids: ['1001', '1102'] });
    expect(lastCall()[1]).toEqual(['1102']);
    cleanup();
    await banner({ ids: ['1001'] });
    expect(lastCall()[1]).toEqual(['1001']);
    expect(btn(/選角色（/)).toBeNull();
  });

  it('超過 20 位有搜尋框', async () => {
    await banner({ chars: Array.from({ length: 21 }, (_, i) => ({ id: String(i), name: `角色${i}`, level: 1, rarity: 5 })) });
    await press(btn('選角色'));
    fireEvent.change(within(top()).getByRole('textbox', { name: '搜尋角色' }), { target: { value: '角色20' } });
    expect(top().querySelectorAll('.team-pick button')).toHaveLength(1);
  });

  it('標題：按套用才重產，各遊戲分開記', async () => {
    await banner();
    const input = screen.getByRole('textbox', { name: /標題/ });
    fireEvent.change(input, { target: { value: ' 我的角色 ' } });
    expect(api.recordsRenderBanner).toHaveBeenCalledTimes(1);
    await press(within(input.closest('form')).getByText('套用'));
    expect(lastCall()[2]).toEqual({ group: true, showName: true, showUid: true, title: '我的角色' });
    expect(JSON.parse(localStorage.getItem('modhub.recordsBanner')).charTitle).toEqual({ SRMI: '我的角色' });
  });

  it('多位先挑一位；存好後重新產圖並通知外面', async () => {
    const onArtChange = vi.fn();
    await banner({ chars: [{ ...C, art: 'modimg://art/1.webp' }, CHARS[1]], onArtChange });
    await press(btn('換角色圖'));
    await press(faceIn(top(), '鏡流'));
    await press(within(top()).getByText('恢復原圖'));
    expect(api.recordsRenderBanner).toHaveBeenCalledTimes(2);
    expect(onArtChange).toHaveBeenCalled();
    expect(screen.getAllByRole('dialog')).toHaveLength(1);
  });

  it('只有一位直接打開', async () => {
    await banner({ chars: CHARS.slice(0, 1), build: { uid: '1', id: '1212' } });
    await press(btn('換角色圖'));
    expect(within(top()).getByText('選圖片')).toBeTruthy();
  });

  it('角色分頁點頭像換圖，之後重讀戰績、搜尋字還在', async () => {
    const data = { gameId: 'SRMI', fetchedAt: 1, role: { uid: '1', name: '我' }, challenges: [], characters: [{ ...CHARS[0], art: 'modimg://art/1.webp' }, CHARS[1]] };
    api.recordsGet.mockResolvedValue(data);
    await act(async () => { render(<Records gameId="SRMI" gameName="星鐵" showToast={() => {}} />); });
    fireEvent.change(screen.getByPlaceholderText(/搜尋角色/), { target: { value: '鏡' } });
    await press(btn('換 鏡流 的角色圖'));
    api.recordsGet.mockClear();
    await press(btn('恢復原圖'));
    expect(api.recordsGet).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(screen.getByPlaceholderText(/搜尋角色/).value).toBe('鏡');
  });
});

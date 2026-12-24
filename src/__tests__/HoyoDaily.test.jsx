import React from 'react';
import { describe, it, expect, vi, beforeAll, afterEach } from 'vitest';
import { render, screen, fireEvent, cleanup } from '@testing-library/react';

const NOW = new Date(2026, 11, 5, 12, 0).getTime();
const api = {
  hoyoSign: vi.fn(async () => ({ SRMI: { gameId: 'SRMI', loggedIn: true, ok: true, message: '簽到成功' } })),
  hoyoOpenSignPage: vi.fn(),
  hoyoRoles: vi.fn(async () => [{ uid: '800', name: '開拓者', server: 'Asia' }]),
  hoyoRedeem: vi.fn(async () => ({ uid: '800', results: [{ code: 'ABCDE', ok: true, message: '兌換成功' }, { code: 'XYZXY', ok: false, used: true, message: '這個兌換碼已經用過了' }] })),
  onHoyoRedeemProgress: vi.fn(() => () => {}),
  saveSettings: vi.fn(async () => ({})),
};
let M;
beforeAll(async () => {
  window.modhub = api;
  M = await import('../HoyoDaily.jsx');
});
afterEach(() => { cleanup(); vi.clearAllMocks(); });

describe('HoyoDaily', () => {
  it('回滿時間文字', () => {
    expect(M.fullAtText(null, NOW)).toBe('已滿');
    expect(M.fullAtText(new Date(2026, 11, 5, 14, 30).getTime(), NOW)).toBe('今天 14:30 回滿');
    expect(M.fullAtText(new Date(2026, 11, 6, 2, 5).getTime(), NOW)).toBe('明天 02:05 回滿');
    expect(M.leftText(NOW + 200 * 60000, NOW)).toBe('3 小時 20 分');
  });

  it('便籤顯示體力與項目；沒簽到可以按立即簽到', async () => {
    const note = { loggedIn: true, at: NOW, stamina: { label: '開拓力', cur: 120, max: 300, fullAt: null }, items: [{ label: '每日實訓', value: '500/500', done: true }], expeditions: { done: 2, total: 4 } };
    const sign = { games: { SRMI: { loggedIn: true, signed: false, days: 4, reward: { name: '星瓊', cnt: 20 } } } };
    const toast = vi.fn();
    const onSigned = vi.fn();
    render(<M.HoyoSection gameId="SRMI" note={note} sign={sign} onSigned={onSigned} showToast={toast} />);
    expect(screen.getByText('開拓力')).toBeTruthy();
    expect(screen.getByText(/本月已簽 4 天/)).toBeTruthy();
    fireEvent.click(screen.getByText('立即簽到'));
    await vi.waitFor(() => expect(onSigned).toHaveBeenCalled());
    expect(api.hoyoSign).toHaveBeenCalledWith('SRMI');
    expect(toast.mock.calls[0][0]).toMatch(/星鐵簽到：簽到成功/);
  });

  it('終末地顯示 SKPORT 簽到（沒有便籤）', () => {
    const sign = { games: { EFMI: { loggedIn: true, signed: true, days: 6, reward: { name: '折金票', cnt: 1000 } } } };
    render(<M.HoyoSection gameId="EFMI" sign={sign} />);
    expect(screen.getByText(/SKPORT 簽到/)).toBeTruthy();
    expect(screen.getByText(/本月已簽 6 天 · 今天領了 折金票 ×1000/)).toBeTruthy();
    expect(screen.queryByText(/即時便籤/)).toBeNull();
  });

  it('沒登入時提示去登入', () => {
    render(<M.HoyoSection gameId="ZZMI" note={{ loggedIn: false }} sign={null} />);
    expect(screen.getByText(/登入 HoYoLAB/)).toBeTruthy();
  });

  it('兌換碼：選角色、貼多個碼、顯示每個結果', async () => {
    render(<M.RedeemDialog onClose={() => {}} showToast={() => {}} />);
    await screen.findByDisplayValue(/開拓者/);
    fireEvent.change(screen.getByPlaceholderText(/貼上兌換碼/), { target: { value: 'abcde xyzxy' } });
    fireEvent.click(screen.getByText('兌換'));
    expect(await screen.findByText(/兌換成功/)).toBeTruthy();
    expect(screen.getByText(/已經用過了/)).toBeTruthy();
    expect(api.hoyoRedeem).toHaveBeenCalledWith('SRMI', '800', 'abcde xyzxy');
  });

  it('兌換碼對話框直接放在 body 底下，不會被首頁卡片蓋住', async () => {
    const { container } = render(<div className="hoyo-bar"><M.RedeemDialog onClose={() => {}} /></div>);
    await screen.findByDisplayValue(/開拓者/);
    expect(container.querySelector('.modal-bg')).toBeNull();
    expect(document.querySelector('.modal-bg').parentElement).toBe(document.body);
  });
});

describe('兌換碼對話框', () => {
  it('很快切遊戲時，較慢回來的上一款角色清單不會蓋掉目前這款', async () => {
    let slow;
    api.hoyoRoles.mockImplementation((g) => (g === 'SRMI' ? new Promise((r) => { slow = r; }) : Promise.resolve([{ uid: '13', name: '繩匠' }])));
    localStorage.removeItem('modhub.redeemGame');
    render(<M.RedeemDialog onClose={() => {}} />);
    fireEvent.click(screen.getByText('絕區零'));
    await screen.findByText(/繩匠/);
    slow([{ uid: '80', name: '開拓者' }]);
    await new Promise((r) => setTimeout(r, 0));
    expect(screen.queryByText(/開拓者/)).toBeNull();
    expect(screen.getByText(/繩匠/)).toBeTruthy();
  });
});

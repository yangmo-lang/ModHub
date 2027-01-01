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
let RedeemDialog;
beforeAll(async () => {
  window.modhub = api;
  M = await import('../HoyoDaily.jsx');
  ({ RedeemDialog } = await import('../RedeemDialog.jsx'));
});
afterEach(() => { cleanup(); vi.clearAllMocks(); });

describe('HoyoDaily', () => {
  it('回滿時間文字', () => {
    expect(M.fullAtText(null, NOW)).toBe('已滿');
    expect(M.fullAtText(new Date(2026, 11, 5, 14, 30).getTime(), NOW)).toBe('今天 14:30 回滿');
    expect(M.fullAtText(new Date(2026, 11, 6, 2, 5).getTime(), NOW)).toBe('明天 02:05 回滿');
    expect(M.leftText(NOW + 200 * 60000, NOW)).toBe('3 小時 20 分');
  });

  it('便籤顯示體力與項目；簽到只在出問題時顯示，可以再試一次', async () => {
    const note = { loggedIn: true, at: NOW, stamina: { label: '開拓力', cur: 120, max: 300, fullAt: null }, items: [{ label: '每日實訓', value: '500/500', done: true }], expeditions: { done: 2, total: 4 } };
    const sign = { games: { SRMI: { loggedIn: true, signed: false, days: 4, error: '連不上 HoYoLAB' } } };
    const toast = vi.fn();
    const onSigned = vi.fn();
    render(<M.HoyoSection gameId="SRMI" note={note} sign={sign} onSigned={onSigned} showToast={toast} />);
    expect(screen.getByText('開拓力')).toBeTruthy();
    expect(screen.getByText('連不上 HoYoLAB')).toBeTruthy();
    fireEvent.click(screen.getByText('再試一次'));
    await vi.waitFor(() => expect(onSigned).toHaveBeenCalled());
    expect(api.hoyoSign).toHaveBeenCalledWith('SRMI');
    expect(toast.mock.calls[0][0]).toMatch(/星鐵簽到：簽到成功/);
  });

  it('簽到正常就不在卡片上重複（上面的「今天還沒做」和簽到列都有）', () => {
    for (const signed of [true, false]) {
      const { container, unmount } = render(<M.HoyoSection gameId="EFMI" sign={{ games: { EFMI: { loggedIn: true, signed, days: 6 } } }} />);
      expect(container.textContent).toBe('');
      unmount();
    }
  });

  it('沒登入時提示去登入', () => {
    render(<M.HoyoSection gameId="ZZMI" note={{ loggedIn: false }} sign={null} />);
    expect(screen.getByText(/登入官方帳號/)).toBeTruthy();
  });

  it('兌換碼：選角色、貼多個碼、顯示每個結果', async () => {
    render(<RedeemDialog onClose={() => {}} showToast={() => {}} />);
    await screen.findByDisplayValue(/開拓者/);
    fireEvent.change(screen.getByPlaceholderText(/貼上兌換碼/), { target: { value: 'abcde xyzxy' } });
    fireEvent.click(screen.getByText('兌換'));
    expect(await screen.findByText(/兌換成功/)).toBeTruthy();
    expect(screen.getByText(/已經用過了/)).toBeTruthy();
    expect(api.hoyoRedeem).toHaveBeenCalledWith('SRMI', '800', 'abcde xyzxy');
  });

  it('兌換碼對話框直接放在 body 底下，不會被首頁卡片蓋住', async () => {
    const { container } = render(<div className="hoyo-bar"><RedeemDialog onClose={() => {}} /></div>);
    await screen.findByDisplayValue(/開拓者/);
    expect(container.querySelector('.modal-bg')).toBeNull();
    expect(document.querySelector('.modal-bg').parentElement).toBe(document.body);
  });
});

describe('兌換碼對話框', () => {
  it('巡檢全部遊戲：連不上和沒成功的要講，不能說沒有新碼', async () => {
    const toast = vi.fn();
    window.modhub.hoyoAutoRedeem = async () => ({ attempted: 1, games: { SRMI: { ok: ['A1B2C'], failed: 0 }, ZZMI: { ok: [], failed: 2 }, GIMI: { ok: [], failed: 0, error: '連不上 HoYoLAB' } } });
    render(<RedeemDialog onClose={() => {}} showToast={toast} />);
    fireEvent.click(await screen.findByText(/立即巡檢全部遊戲/));
    await vi.waitFor(() => expect(toast).toHaveBeenCalled());
    expect(toast).toHaveBeenLastCalledWith('成功兌換 星鐵 +1 組；絕區零：2 組沒有兌換成功；原神：連不上 HoYoLAB', 'error');
    delete window.modhub.hoyoAutoRedeem;
  });
  it('切到別的遊戲、角色還在讀取時不能按兌換', async () => {
    const old = window.modhub.hoyoRoles;
    window.modhub.hoyoRoles = (g) => (g === 'SRMI' ? Promise.resolve([{ uid: '800', name: '甲' }]) : new Promise(() => {}));
    render(<RedeemDialog onClose={() => {}} initialGame="SRMI" />);
    fireEvent.change(screen.getByPlaceholderText(/貼上兌換碼/), { target: { value: 'ABCDE' } });
    await vi.waitFor(() => expect(screen.getByText('兌換').disabled).toBe(false));
    fireEvent.click(screen.getByText('原神'));
    expect(screen.getByText('兌換').disabled).toBe(true);
    window.modhub.hoyoRoles = old;
  });
  it('只有國服角色：說明在遊戲裡輸入，不叫人去登入', async () => {
    const old = window.modhub.hoyoRoles;
    window.modhub.hoyoRoles = async () => 'cn';
    render(<RedeemDialog onClose={() => {}} onOpenRecords={() => {}} />);
    expect(await screen.findByText('國服沒有網頁兌換，請在遊戲裡輸入兌換碼')).toBeTruthy();
    expect(screen.queryByText('去登入')).toBeNull();
    window.modhub.hoyoRoles = old;
  });
  it('很快切遊戲時，較慢回來的上一款角色清單不會蓋掉目前這款', async () => {
    let slow;
    api.hoyoRoles.mockImplementation((g) => (g === 'SRMI' ? new Promise((r) => { slow = r; }) : Promise.resolve([{ uid: '13', name: '繩匠' }])));
    localStorage.removeItem('modhub.redeemGame');
    render(<RedeemDialog onClose={() => {}} />);
    fireEvent.click(screen.getByText('絕區零'));
    await screen.findByText(/繩匠/);
    slow([{ uid: '80', name: '開拓者' }]);
    await new Promise((r) => setTimeout(r, 0));
    expect(screen.queryByText(/開拓者/)).toBeNull();
    expect(screen.getByText(/繩匠/)).toBeTruthy();
  });
});

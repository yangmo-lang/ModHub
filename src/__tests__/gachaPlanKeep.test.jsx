import React from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { api } from '../common.jsx';
import { PlanView } from '../Gacha.jsx';
import { groupForPool, PLAN_POOLS } from '../GachaPlanner.jsx';
import BannerPreview from '../BannerPreview.jsx';

vi.mock('../common.jsx', async (orig) => ({ ...(await orig()), api: {} }));

afterEach(() => { cleanup(); localStorage.clear(); });

describe('抽卡規劃', () => {
  it('沒有紀錄時自己填的已墊，外層重畫後還在', async () => {
    const ui = (n) => <PlanView gameId="GIMI" vis={null} T={{}} onClose={() => n} />;
    const { rerender } = render(ui(1));
    fireEvent.change(screen.getByLabelText('目前已墊'), { target: { value: '40' } });
    rerender(ui(2));
    expect(screen.getByLabelText('目前已墊').value).toBe('40');
  });

  it('終末地武器：最近抽常駐申領時，帶入最近一個限定池', () => {
    const pool = PLAN_POOLS.EFMI.find((p) => p.key === 'weapon');
    const group = { key: 'weapon', pityNow: 10, bigPity: null, banners: [{ special: false, pad: 10, paid: 10 }, { special: true, pad: 30, paid: 30, gotUp: false }] };
    expect(groupForPool('EFMI', pool, [group])).toMatchObject({ pityNow: 30, bigPity: { paid: 30, gotUp: false } });
    expect(groupForPool('EFMI', pool, [{ ...group, banners: group.banners.slice(0, 1) }])).toEqual({ key: 'weapon' });
  });
});

it('配裝圖的自訂標題不會跑到別的玩家圖上', async () => {
  const draw = vi.fn(async () => ({ url: 'x', width: 10, height: 10, count: 1, missing: 0 }));
  Object.assign(api, { recordsRenderBanner: draw, recordsReleaseBanner: async () => {}, codexGet: async () => ({ sections: [] }) });
  localStorage.setItem('modhub.recordsBanner', JSON.stringify({ buildTitles: { GIMI: { '111111111:10': '甲的圖' } } }));
  const show = (uid) => render(<BannerPreview gameId="GIMI" build={{ uid, id: '10' }} chars={[{ id: '10', name: '芙寧娜' }]} onClose={() => {}} showToast={() => {}} />);
  show('111111111');
  await vi.waitFor(() => expect(draw.mock.calls.at(-1)?.[2].title).toBe('甲的圖'));
  cleanup();
  draw.mockClear();
  show('222222222');
  await vi.waitFor(() => expect(draw).toHaveBeenCalled());
  expect(draw.mock.calls.at(-1)[2].title || '').toBe('');
});

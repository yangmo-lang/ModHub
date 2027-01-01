import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';

// 背景查到新卡池資料時重讀：不跳回第一個卡池、不關明細，換了帳號的舊結果不採用
let fire = null;
const api = new Proxy({
  gachaSupported: async () => ['ZZMI'],
  gachaAccounts: async () => [{ id: 'a', name: '甲帳' }, { id: 'b', name: '乙帳' }],
  gachaLoginStatus: async () => [],
  gachaVisual: vi.fn(),
  gachaGrid: vi.fn(async () => []),
  onGachaRefreshed: (cb) => { fire = cb; return () => { fire = null; }; },
}, { get: (t, k) => t[k] ?? (/^on[A-Z]/.test(String(k)) ? () => () => {} : async () => null), set: (t, k, v) => { t[k] = v; return true; } });
window.modhub = api;
const { default: Gacha } = await import('../Gacha.jsx');

const NOW = Date.now();
const banner = (name) => ({ id: name, name, start: NOW - 1e9, end: NOW + 1e9, pulls: 10, entries: [], upList: [] });
const vis = (tag) => ({
  account: { id: 'a' }, updatedAt: NOW, recordCount: 1, totals: { pulls: 20, top: 0 },
  groups: ['一號池', '二號池'].map((label, i) => ({ key: `k${i}`, label, pulls: 10, pityNow: 1, pityMax: 90, banners: [banner(`${label}${tag}`)] })),
});

describe('抽卡：背景更新後安靜重讀', () => {
  beforeEach(() => { api.gachaVisual = vi.fn(async () => vis('舊')); });
  afterEach(cleanup);
  const tab = () => document.querySelectorAll('.g-tabs button')[1];
  const open = async () => { render(<Gacha gameId="ZZMI" gameName="絕區零" showToast={() => {}} />); await waitFor(() => expect(tab()).toBeTruthy()); fireEvent.click(tab()); };

  it('留在選的卡池；別的遊戲的通知不理', async () => {
    await open();
    await act(async () => { fire({ gameId: 'SRMI' }); });
    expect(api.gachaVisual).toHaveBeenCalledTimes(1);
    api.gachaVisual.mockImplementation(async () => vis('新'));
    await act(async () => { fire({ gameId: 'ZZMI' }); });
    expect(api.gachaVisual).toHaveBeenCalledTimes(2);
    expect(tab().className).toBe('active');
    await waitFor(() => expect(document.body.textContent).toContain('二號池新'));
  });

  it('開著明細時不關掉，內容換成新的', async () => {
    await open();
    fireEvent.click(document.querySelector('.g-col-head'));
    await screen.findByText('‹ 返回總覽');
    api.gachaVisual.mockImplementation(async () => vis('新'));
    await act(async () => { fire({ gameId: 'ZZMI' }); });
    expect(screen.getByText('‹ 返回總覽')).toBeTruthy();
    expect(document.querySelector('.g-detail').textContent).toContain('二號池新');
  });

  it('抽卡規劃自己填的已墊不被背景更新洗掉；紀錄真的變了才更新', async () => {
    const mk = (tag, pityNow) => { const v = vis(tag); v.groups = [{ ...v.groups[0], key: 'zzz:2', pityNow }]; return v; };
    api.gachaVisual = vi.fn(async () => mk('舊', 1));
    render(<Gacha gameId="ZZMI" gameName="絕區零" showToast={() => {}} />);
    await screen.findByText('一號池', { exact: false, selector: '.g-tabs button' });
    const box = () => [...document.querySelectorAll('.gplan-form label')].find((l) => l.textContent.includes('目前已墊')).querySelector('input');
    if (!document.querySelector('.gplan-form')) fireEvent.click(screen.getAllByText(/抽卡規劃/).at(-1));
    fireEvent.change(box(), { target: { value: '55' } });
    api.gachaVisual.mockImplementation(async () => mk('新', 1));
    await act(async () => { fire({ gameId: 'ZZMI' }); });
    expect(box().value).toBe('55');
    api.gachaVisual.mockImplementation(async () => mk('新', 7));
    await act(async () => { fire({ gameId: 'ZZMI' }); });
    expect(box().value).toBe('7');
  });

  it('重讀途中換了帳號：舊結果丟掉；讀不到就留著原本的畫面', async () => {
    await open();
    let late;
    api.gachaVisual.mockImplementationOnce(() => new Promise((r) => { late = r; }));
    await act(async () => { fire({ gameId: 'ZZMI' }); });
    api.gachaVisual.mockImplementation(async () => vis('乙'));
    await act(async () => { fireEvent.change(screen.getByDisplayValue('甲帳'), { target: { value: 'b' } }); });
    await act(async () => { late(vis('過期')); });
    expect(document.body.textContent).toContain('二號池乙');
    expect(document.body.textContent).not.toContain('過期');
    api.gachaVisual.mockImplementation(async () => { throw new Error('x'); });
    await act(async () => { fire({ gameId: 'ZZMI' }); });
    expect(document.body.textContent).toContain('二號池乙');
  });
});

// 讀取失敗時要說原因、能重試，不能留一片空白或一直停在「讀取中」
import React from 'react';
import { it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, cleanup, waitFor } from '@testing-library/react';

const fail = () => Promise.reject(new Error("Error invoking remote method 'x:y': TypeError: 測試原因"));
let status;
beforeEach(() => {
  vi.resetModules();
  status = vi.fn(fail);
  window.modhub = new Proxy({ m7aStatus: () => status(), meStatus: () => status(), gachaAccounts: fail, gachaSupported: fail, gachaLoginStatus: () => Promise.resolve([]) }, {
    get: (t, k) => t[k] ?? (String(k).startsWith('on') ? () => () => {} : () => new Promise(() => {})),
  });
});
afterEach(cleanup);

it.each(['M7aDaily', 'MaaEndDaily'])('%s：狀態讀不到時說原因，按重試會再讀一次', async (name) => {
  const Page = (await import(`../${name}.jsx`)).default;
  render(<Page showToast={() => {}} />);
  expect((await screen.findByRole('alert')).textContent).toContain('讀不到狀態：測試原因');
  const n = status.mock.calls.length;
  fireEvent.click(screen.getByText('重試'));
  await waitFor(() => expect(status.mock.calls.length).toBe(n + 1));
});

it('抽卡頁：帳號清單讀不到時不會一直停在「讀取紀錄中」', async () => {
  const Gacha = (await import('../Gacha.jsx')).default;
  render(<Gacha gameId="SRMI" gameName="星鐵" showToast={() => {}} />);
  await screen.findByText(/讀不出抽卡紀錄：測試原因/);
  expect(screen.queryByText('讀取紀錄中…')).toBeNull();
});

import React from 'react';
import { it, expect, vi, afterEach } from 'vitest';
import { render, screen, cleanup } from '@testing-library/react';

afterEach(() => { cleanup(); vi.useRealTimers(); });

it('一條龍兌換碼：用電腦的日期判斷過期，不是 UTC', async () => {
  const cfg = { user: { OLD: 20270101, NEW: 20270102 }, sample: {} };
  window.modhub = new Proxy({ odSettings: async () => cfg }, { get: (t, k) => t[k] || (String(k).startsWith('on') ? () => () => {} : async () => null) });
  const Form = (await import('../OneDragonSettingsForm.jsx')).default;
  // 固定成「本地 1/2、UTC 還是 1/1」，在任何時區跑都一樣
  const at = new Date(2027, 0, 2, 7, 30);
  at.toISOString = () => '2027-01-01T23:30:00.000Z';
  const Real = Date;
  vi.stubGlobal('Date', class extends Real { constructor(...a) { super(...(a.length ? a : [at.getTime()])); if (!a.length) this.toISOString = at.toISOString; } });
  render(<Form idx={1} appId="redemption_code" />);
  const old = await screen.findByText(/到期 2027-01-01/);
  vi.unstubAllGlobals();
  expect(old.textContent).toContain('已過期');
  expect(screen.getByText(/到期 2027-01-02/).textContent).not.toContain('已過期');
});

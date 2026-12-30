// 停用有著色器修正的 MOD：「復原」和「移除」兩個按鈕都要在
import React from 'react';
import { it, expect, beforeAll, vi } from 'vitest';
import { render, screen, waitFor, fireEvent } from '@testing-library/react';

let enabled = true;
const fix = { name: 'a-vs_replace.txt', modName: 'UID 遮罩', mod: 'off' };
const fixed = {
  getState: async () => ({ settings: { lastGame: 'SRMI', onboarded: true }, games: [{ id: 'SRMI', name: 'SRMI', short: 'SRMI', available: true }] }),
  scan: async () => ({ categories: [{ name: '功能', total: 1, enabled: 1 }], modsDir: 'M', mods: [{ id: 'A', path: 'A', name: 'UID 遮罩', folderName: 'UID 遮罩', category: '功能', categoryTw: '功能', enabled, iniCount: 0, mtime: 0 }] }),
  listJobs: async () => [], xxmiAvailable: async () => false, saveSettings: async () => {},
  setEnabled: vi.fn(async () => { enabled = false; }),
  undoPeek: async () => ({ at: Date.now() + 1000 }),
  shaderFixLeftover: vi.fn(async () => (enabled ? [] : [fix])),
  shaderFixRemove: vi.fn(async () => ({ removed: 1, kept: [] })),
};
let App;
beforeAll(async () => {
  window.modhub = new Proxy(fixed, { get: (t, k) => t[k] || (String(k).startsWith('on') ? () => () => {} : () => new Promise(() => {})) });
  App = (await import('../App.jsx')).default;
});

it('停用後提示修正還在生效，按「移除」就移除；原本的「復原」沒有不見', async () => {
  const { container } = render(<App />);
  await waitFor(() => expect(container.querySelector('.card input[type="checkbox"]:checked')).toBeTruthy());
  fireEvent.click(container.querySelector('.card input[type="checkbox"]:checked'));
  await screen.findByText(/「UID 遮罩」的著色器修正還在 ShaderFixes 裡生效/);
  expect([...container.querySelectorAll('.toast-action')].map((b) => b.textContent)).toEqual(['復原（Ctrl+Z）', '移除']);
  fireEvent.click(screen.getByText('移除'));
  await screen.findByText(/已從 ShaderFixes 移除 1 個著色器修正/);
  expect(fixed.shaderFixRemove).toHaveBeenCalledWith('SRMI', [fix.name]);
});

import React from 'react';
import { describe, it, expect, vi, beforeAll, afterEach } from 'vitest';
import { render, screen, cleanup, act } from '@testing-library/react';

let answer;
const api = {
  updatesGet: vi.fn(async () => ({ checkedAt: 0, results: {} })),
  onUpdatesProgress: () => () => {},
  modConflicts: vi.fn(() => new Promise((r) => { answer = r; })),
};
let LocalView;
let useModInsights;
beforeAll(async () => {
  window.modhub = new Proxy(api, { get: (t, k) => t[k] || (String(k).startsWith('on') ? () => () => {} : () => new Promise(() => {})) });
  LocalView = (await import('../local/LocalView.jsx')).default;
  useModInsights = (await import('../local/useModInsights.js')).default;
});
afterEach(() => { cleanup(); vi.clearAllMocks(); });

const mods = [{ id: 'A', path: 'A', name: 'A', folderName: 'A', category: 'UI', enabled: true, iniCount: 1, mtime: 0 }];
const noop = () => {};
const handled = vi.fn();
function View({ gameId = 'SRMI', fixRequest }) {
  const data = { gameId, mods, categories: [], modsDir: 'M' };
  const [state] = React.useState(data);
  const shown = state.gameId === gameId ? state : data;
  const insights = useModInsights({ gameId, scanId: gameId, data: shown, showToast: noop });
  return (
    <LocalView gameId={gameId} scanId={gameId} data={shown} visibleMods={mods} query="" setQuery={noop} filter="all" setFilter={noop} setCategory={noop}
      rescan={noop} insights={insights} fixRequest={fixRequest} onFixHandled={handled} />
  );
}
const dialog = () => screen.queryByRole('dialog', { name: 'MOD 衝突' });

describe('啟動前檢查按「先處理」後的衝突視窗', () => {
  it('還沒算完說檢查中，不能說沒有衝突', async () => {
    render(<View fixRequest={{ n: 1, gameId: 'SRMI', open: 'conflicts' }} />);
    expect(dialog().textContent).toContain('檢查中…');
    expect(dialog().textContent).not.toContain('目前沒有偵測到衝突');
    await act(async () => { await new Promise((r) => setTimeout(r, 700)); });
    expect(api.modConflicts).toHaveBeenCalledWith('SRMI', true);
    await act(async () => { answer({ pairs: [], byMod: {} }); });
    expect(dialog().textContent).toContain('目前沒有偵測到衝突');
  });

  it('要處理的是別款：等換過去才打開', () => {
    const req = { n: 1, gameId: 'ZZMI', open: 'conflicts' };
    const v = render(<View fixRequest={req} />);
    expect(dialog()).toBeNull();
    expect(handled).not.toHaveBeenCalled();
    v.rerender(<View gameId="ZZMI" fixRequest={req} />);
    expect(dialog()).toBeTruthy();
    expect(handled).toHaveBeenCalledTimes(1);
  });
});

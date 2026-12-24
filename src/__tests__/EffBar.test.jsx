import React from 'react';
import { describe, it, expect, vi, beforeAll } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';

const st = { gameFound: true, installed: true, version: '2.0.18', pages: {}, latest: { version: '2.0.18' }, latestError: '' };
const api = { effStatus: vi.fn(async () => st), onEffProgress: () => () => {}, openExternal: vi.fn() };
let EffBar;
beforeAll(async () => {
  window.modhub = api;
  ({ default: EffBar } = await import('../EffBar.jsx'));
});

describe('EffBar', () => {
  it('手動檢查更新一定有回應：已是最新、或連不上', async () => {
    const toast = vi.fn();
    render(<EffBar showToast={toast} />);
    fireEvent.click(await screen.findByText('檢查更新'));
    await vi.waitFor(() => expect(toast).toHaveBeenCalledWith('EFF 已是最新（v2.0.18）'));
    api.effStatus.mockResolvedValueOnce({ ...st, latestError: 'fetch failed' });
    fireEvent.click(screen.getByText('檢查更新'));
    await vi.waitFor(() => expect(toast).toHaveBeenCalledWith('檢查 EFF 更新失敗：fetch failed', 'error'));
  });
});

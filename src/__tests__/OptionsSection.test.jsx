import React from 'react';
import { describe, it, expect, vi, beforeAll, afterEach } from 'vitest';
import { render, screen, fireEvent, cleanup, waitFor } from '@testing-library/react';

const api = {
  modOptions: vi.fn(async () => ({
    edited: true,
    options: [{ file: 'mod.ini', name: '$swapvar', label: '換衣服', keys: ['↑'], type: 'cycle', values: ['0', '1', '2'], default: '0', current: '2', persist: true, saved: true }],
  })),
  setModOption: vi.fn(async () => ({ userIni: true })),
  resetModOptions: vi.fn(async () => 1),
};
let OptionsSection;
beforeAll(async () => {
  window.modhub = api;
  OptionsSection = (await import('../KeysDialog.jsx')).OptionsSection;
});
afterEach(() => { cleanup(); vi.clearAllMocks(); });

describe('OptionsSection', () => {
  it('選值就改預設，並提示遊戲存的值也改了；可以還原', async () => {
    render(<OptionsSection gameId="SRMI" mod={{ path: 'P', name: 'Suit' }} />);
    const sel = await screen.findByLabelText('換衣服');
    expect(sel.value).toBe('2');
    fireEvent.change(sel, { target: { value: '1' } });
    await waitFor(() => expect(api.setModOption).toHaveBeenCalledWith('SRMI', 'P', 'mod.ini', '$swapvar', '1'));
    expect(await screen.findByText(/遊戲存的值也一起改了/)).toBeTruthy();
    fireEvent.click(screen.getByText('還原原本的 ini'));
    await waitFor(() => expect(api.resetModOptions).toHaveBeenCalledWith('SRMI', 'P'));
  });
});

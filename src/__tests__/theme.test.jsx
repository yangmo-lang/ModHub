import React from 'react';
import { describe, it, expect, vi, beforeAll, afterEach } from 'vitest';
import { render, screen, fireEvent, cleanup } from '@testing-library/react';
import { resolveTheme, useAppearance } from '../theme.js';

const api = { saveSettings: vi.fn(() => Promise.resolve()), setZoom: vi.fn() };
let AppearanceSettings;
beforeAll(async () => {
  window.modhub = api;
  ({ AppearanceSettings } = await import('../Settings.jsx'));
});
afterEach(() => { cleanup(); vi.clearAllMocks(); });

function Probe(props) {
  const t = useAppearance(props);
  return <span>{t}</span>;
}

describe('theme', () => {
  it('跟隨 Windows 時看系統設定', () => {
    expect(resolveTheme('system', true)).toBe('dark');
    expect(resolveTheme('system', false)).toBe('light');
    expect(resolveTheme('light', true)).toBe('light');
  });
  it('套用到 <html>：data-theme 與縮放', () => {
    const { setZoom } = api;
    const { rerender } = render(<Probe theme="light" fontSize="large" />);
    expect(document.documentElement.dataset.theme).toBe('light');
    expect(setZoom).toHaveBeenLastCalledWith(1.15);
    rerender(<Probe theme="dark" fontSize="small" />);
    expect(document.documentElement.dataset.theme).toBe('dark');
    expect(setZoom).toHaveBeenLastCalledWith(0.9);
  });
  it('存不進去要說出來', async () => {
    const real = api.saveSettings;
    api.saveSettings = vi.fn(async () => { throw new Error('磁碟滿了'); });
    render(<AppearanceSettings settings={{ theme: 'dark' }} onChange={() => {}} />);
    fireEvent.click(screen.getByText('淺色'));
    expect((await screen.findByRole('alert')).textContent).toContain('磁碟滿了');
    api.saveSettings = real;
  });
  it('設定裡選了立刻套用並存檔', () => {
    const { saveSettings } = api;
    const onChange = vi.fn();
    render(<AppearanceSettings settings={{ theme: 'dark' }} onChange={onChange} />);
    fireEvent.click(screen.getByText('淺色'));
    expect(onChange).toHaveBeenCalledWith({ theme: 'light' });
    expect(saveSettings).toHaveBeenCalledWith({ theme: 'light' });
    fireEvent.click(screen.getByText('大'));
    expect(saveSettings).toHaveBeenLastCalledWith({ fontSize: 'large' });
  });
});

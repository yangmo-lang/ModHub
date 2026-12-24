import React from 'react';
import { describe, it, expect, vi, beforeAll, afterEach } from 'vitest';
import { render, screen, fireEvent, cleanup, waitFor } from '@testing-library/react';

let Settings;
beforeAll(async () => {
  window.modhub = new Proxy({}, { get: (_t, k) => (String(k).startsWith('on') ? () => () => {} : () => new Promise(() => {})) });
  Settings = (await import('../Settings.jsx')).default;
});
afterEach(() => { cleanup(); vi.restoreAllMocks(); });

const settings = { xxmiRoot: 'X', qaqRoot: 'Q' };

describe('設定視窗', () => {
  it('沒改東西：按 Esc 直接關', () => {
    const onClose = vi.fn();
    render(<Settings settings={settings} onClose={onClose} onSave={() => {}} />);
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(onClose).toHaveBeenCalled();
  });

  it('改了沒儲存：點視窗外先問，按取消就留著', () => {
    const onClose = vi.fn();
    const ask = vi.spyOn(window, 'confirm').mockReturnValue(false);
    const { container } = render(<Settings settings={settings} onClose={onClose} onSave={() => {}} />);
    fireEvent.change(screen.getByDisplayValue('X'), { target: { value: 'Y' } });
    expect(screen.getByText('有變更還沒儲存')).toBeTruthy();
    fireEvent.click(container.querySelector('.modal-bg'));
    expect(ask).toHaveBeenCalled();
    expect(onClose).not.toHaveBeenCalled();
  });

  it('儲存失敗要看得到原因', async () => {
    render(<Settings settings={settings} onClose={() => {}} onSave={async () => { throw new Error('磁碟滿了'); }} />);
    fireEvent.click(screen.getByText('儲存'));
    await waitFor(() => expect(screen.getByText('儲存失敗：磁碟滿了')).toBeTruthy());
  });

  it('指定區段打開時捲到那裡；跳轉列也能用', () => {
    const seen = [];
    window.HTMLElement.prototype.scrollIntoView = function into() { seen.push(this.querySelector('b')?.textContent); };
    render(<Settings settings={settings} onClose={() => {}} onSave={() => {}} section="系統匣" />);
    fireEvent.click(screen.getByText('啟動', { selector: '.set-jump button' }));
    expect(seen).toEqual(['系統匣', '啟動遊戲']);
    delete window.HTMLElement.prototype.scrollIntoView;
  });
});

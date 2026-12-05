import React from 'react';
import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen, fireEvent, cleanup } from '@testing-library/react';
import RandomDialog from '../local/RandomDialog.jsx';

afterEach(cleanup);

describe('RandomDialog', () => {
  it('選標籤後換一套；勾自動換會存設定（帶目前的標籤）', () => {
    const onRun = vi.fn();
    const onSaveAuto = vi.fn();
    render(<RandomDialog gameName="星鐵" allTags={[{ tag: '泳裝', count: 3 }]} saved={null} onRun={onRun} onSaveAuto={onSaveAuto} onClose={() => {}} />);
    fireEvent.change(screen.getByLabelText('從哪些 MOD 挑'), { target: { value: '泳裝' } });
    fireEvent.click(screen.getByLabelText(/每次按「▶ 啟動」/));
    expect(onSaveAuto).toHaveBeenCalledWith({ on: true, tag: '泳裝' });
    fireEvent.click(screen.getByText('換一套'));
    expect(onRun).toHaveBeenCalledWith('泳裝');
  });
});

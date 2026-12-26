import React from 'react';
import { describe, it, expect, vi, beforeAll, afterEach } from 'vitest';
import { render, screen, fireEvent, cleanup, waitFor } from '@testing-library/react';

// 設定視窗裡和這個測試無關、會各自讀資料的區塊
vi.mock('../Elevated.jsx', () => ({ default: () => null }));
vi.mock('../Backups.jsx', () => ({ default: () => null }));
vi.mock('../DataTransfer.jsx', () => ({ default: () => null }));

let current;
const api = new Proxy({}, {
  get: (_t, k) => {
    if (k === 'getState') return async () => ({ settings: current });
    if (typeof k === 'string' && /^on[A-Z]/.test(k)) return () => () => {};
    return async () => ({});
  },
});
let ScheduleNote; let Settings;
beforeAll(async () => {
  window.modhub = api;
  ScheduleNote = (await import('../ScheduleNote.jsx')).default;
  Settings = (await import('../Settings.jsx')).default;
});
afterEach(cleanup);

describe('定時說明', () => {
  it('開了定時但沒開機自動啟動、沒補跑：提醒並可直接開啟', () => {
    const save = vi.fn();
    render(<ScheduleNote st={{ catchUp: false, openAtLogin: false }} enabled save={save} />);
    fireEvent.click(screen.getByText('開機時自動啟動 ModHub'));
    expect(save).toHaveBeenCalledWith({ openAtLogin: true });
    fireEvent.click(screen.getByText('改成當天補跑一次'));
    expect(save).toHaveBeenCalledWith({ dailyCatchUp: true });
  });
  it('沒開定時、或兩項都開了就不提醒', () => {
    const { container, rerender } = render(<ScheduleNote st={{}} enabled={false} save={() => {}} />);
    expect(container.textContent).toBe('想讓幾套自動接著跑，可以到總覽設定排序');
    rerender(<ScheduleNote st={{ catchUp: true, openAtLogin: true }} enabled save={() => {}} />);
    expect(container.querySelectorAll('.warn-text')).toHaveLength(0);
    expect(container.textContent).toContain('仍會補跑一次');
  });
  it('跑完會關機而後面還有別的定時：提醒會跑不到', () => {
    const { container } = render(<ScheduleNote st={{ openAtLogin: true, catchUp: true, powerNote: { power: '關機', next: ['終末地'] } }} enabled save={() => {}} />);
    expect(container.textContent).toContain('跑完會關機，之後的終末地定時就不會執行');
    expect(container.textContent).toContain('當天補跑時，跑完也會關機');
  });
});

describe('設定視窗', () => {
  const box = (re) => screen.getByLabelText(re);
  it('在「自動每日」開過的項目：顯示最新值，按儲存不會用舊值蓋回去', async () => {
    current = { openAtLogin: true, dailyCatchUp: true };
    const onSave = vi.fn();
    render(<Settings settings={{ xxmiRoot: 'X', qaqRoot: 'Q', openAtLogin: false }} onClose={() => {}} onSave={onSave} />);
    await waitFor(() => expect(box(/開機時自動啟動 ModHub/).checked).toBe(true));
    fireEvent.click(screen.getByText('儲存'));
    expect(onSave.mock.calls[0][0]).not.toHaveProperty('openAtLogin');
    expect(onSave.mock.calls[0][0]).not.toHaveProperty('dailyCatchUp');
    fireEvent.click(box(/開機時自動啟動 ModHub/));
    fireEvent.click(screen.getByText('儲存'));
    expect(onSave.mock.calls[1][0]).toMatchObject({ openAtLogin: false });
  });
});

describe('被依序執行接手', () => {
  it('改講依序的時間與順位，附到總覽設定', () => {
    const { container } = render(<ScheduleNote st={{ openAtLogin: true, takeover: { time: '04:30', position: 2, next: { day: 'tomorrow', time: '04:30' } } }} enabled={false} lastRunDate="" save={() => {}} />);
    expect(container.textContent).toContain('已由依序執行接手：每天 04:30 開始，第 2 個 · 下次：明天 04:30');
    expect(container.textContent).not.toContain('錯過');
    expect(container.querySelector('button').textContent).toBe('到總覽設定');
  });
});

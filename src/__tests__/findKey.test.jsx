import React from 'react';
import { describe, it, expect, vi, beforeAll, afterEach } from 'vitest';
import { render, screen, fireEvent, cleanup } from '@testing-library/react';

const CODEX = {
  fetchedAt: 0, source: 'nanoka.cc', siteUrl: '', preview: { groups: [], pools: [], activities: [], news: [], note: '前瞻說明' },
  sections: [{ kind: 'character', label: '角色', items: [] }, { kind: 'weapon', label: '武器', items: [] }],
};
const RECORD = { role: { uid: '1', name: 'a' }, stats: [], characters: [], challenges: [], warnings: [] };
const BP = { title: '藍圖', fetchedAt: 0, source: { page: '', repo: '', license: {} }, regions: [{ key: 'cn', title: '國服藍圖碼', entries: [] }] };
const api = {
  codexGet: vi.fn(async () => CODEX),
  recordsGet: vi.fn(async () => RECORD),
  recordsHistory: vi.fn(async () => []),
  gachaLoginStatus: vi.fn(async () => []),
  blueprintGet: vi.fn(async () => BP),
};
let Codex, Records, Blueprint;
beforeAll(async () => {
  window.modhub = api;
  Codex = (await import('../Codex.jsx')).default;
  Records = (await import('../Records.jsx')).default;
  Blueprint = (await import('../Blueprint.jsx')).default;
});
afterEach(() => { cleanup(); localStorage.clear(); });

const ctrlF = () => fireEvent.keyDown(window, { key: 'f', ctrlKey: true });

describe('Ctrl+F', () => {
  it('圖鑑停在前瞻：切到角色再聚焦', async () => {
    render(<Codex gameId="SRMI" gameName="星鐵" categories={[]} />);
    await screen.findByText('前瞻說明');
    ctrlF();
    expect(document.activeElement).toBe(screen.getByPlaceholderText(/搜尋名稱/));
  });

  it('戰績：在別的子分頁會切回角色頁', async () => {
    render(<Records gameId="SRMI" gameName="星鐵" showToast={() => {}} />);
    fireEvent.click(await screen.findByText('挑戰紀錄'));
    ctrlF();
    expect(document.activeElement).toBe(screen.getByPlaceholderText(/搜尋角色/));
  });

  it('藍圖庫：聚焦並全選；對話框開著時不處理', async () => {
    render(<Blueprint showToast={() => {}} />);
    const input = await screen.findByLabelText('搜尋藍圖');
    fireEvent.change(input, { target: { value: '電池' } });
    const modal = document.body.appendChild(Object.assign(document.createElement('div'), { className: 'modal' }));
    ctrlF();
    expect(document.activeElement).not.toBe(input);
    modal.remove();
    ctrlF();
    expect(document.activeElement).toBe(input);
    expect([input.selectionStart, input.selectionEnd]).toEqual([0, 2]);
  });
});

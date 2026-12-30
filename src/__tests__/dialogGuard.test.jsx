import React, { useState } from 'react';
import { describe, it, expect, vi, beforeAll, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, cleanup, act } from '@testing-library/react';
import { useDialog } from '../lib/useDialog.js';

const api = {
  presetList: vi.fn(async () => []),
  hoyoRoles: vi.fn(async () => [{ uid: '1', name: '甲' }]),
  hoyoRedeem: vi.fn(async () => ({ results: [{ code: 'AAA', ok: true, message: '好' }] })),
};
let TagDialog; let Presets; let RedeemDialog; let HotkeyRecorder;
let ask;
beforeAll(async () => {
  window.modhub = api;
  TagDialog = (await import('../local/TagDialog.jsx')).default;
  Presets = (await import('../Presets.jsx')).default;
  ({ RedeemDialog } = await import('../RedeemDialog.jsx'));
  HotkeyRecorder = (await import('../HotkeyRecorder.jsx')).default;
});
beforeEach(() => { ask = vi.spyOn(window, 'confirm').mockReturnValue(false); });
afterEach(() => { cleanup(); ask.mockRestore(); vi.clearAllMocks(); localStorage.clear(); });

const bg = () => screen.getAllByRole('dialog').at(-1).parentElement;
const esc = () => fireEvent.keyDown(document, { key: 'Escape' });
const type = (el, value) => fireEvent.change(el, { target: { value } });

function Plain({ onClose, dirty, children }) {
  const dlg = useDialog({ onClose, label: '測試', dirty });
  return <div className="modal-bg" onClick={onClose}><div {...dlg} onClick={(e) => e.stopPropagation()}>{children}</div></div>;
}

describe('點背景', () => {
  it('在裡面按住、拖到背景才放開：不關；下一次真的點背景照常關', () => {
    const onClose = vi.fn();
    render(<Plain onClose={onClose}><input aria-label="字" /></Plain>);
    fireEvent.pointerDown(screen.getByLabelText('字'));
    fireEvent.click(bg());
    expect(onClose).not.toHaveBeenCalled();
    fireEvent.pointerDown(bg());
    fireEvent.click(bg());
    expect(onClose).toHaveBeenCalledTimes(1);
  });
  it('有輸入時點背景、按 Esc 都先問，沒輸入就不問', () => {
    const onClose = vi.fn();
    let dirty = true;
    render(<Plain onClose={onClose} dirty={() => dirty} />);
    fireEvent.click(bg());
    esc();
    expect(ask).toHaveBeenCalledTimes(2);
    expect(onClose).not.toHaveBeenCalled();
    ask.mockReturnValue(true);
    esc();
    fireEvent.click(bg());
    expect(onClose).toHaveBeenCalledTimes(2);
    dirty = false;
    esc();
    expect(ask).toHaveBeenCalledTimes(4);
  });
  it('疊在上面的對話框：點它的背景不會動到下面那個', () => {
    const under = vi.fn();
    const top = vi.fn();
    render(<Plain onClose={under} dirty={() => true}><Plain onClose={top} /></Plain>);
    fireEvent.pointerDown(bg());
    fireEvent.click(bg());
    expect(top).toHaveBeenCalledTimes(1);
    expect(ask).not.toHaveBeenCalled();
  });
});

describe('打了字的對話框', () => {
  it('標籤與備註：改過才問，「取消」不問', () => {
    const onClose = vi.fn();
    render(<TagDialog mods={[{ name: 'A', tags: ['甲'], note: '原本' }]} onSave={() => {}} onClose={onClose} />);
    esc();
    expect(onClose).toHaveBeenCalledTimes(1);
    type(screen.getByLabelText('備註'), '寫了很久');
    fireEvent.click(bg());
    expect(onClose).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByText('取消'));
    expect(onClose).toHaveBeenCalledTimes(2);
    expect(ask).toHaveBeenCalledTimes(1);
  });
  it('預設組合：名稱打到一半會問', async () => {
    const onClose = vi.fn();
    render(<Presets gameId="SRMI" gameName="星鐵" enabledCount={1} onClose={onClose} onApplied={() => {}} showToast={() => {}} />);
    await act(async () => {});
    type(screen.getByPlaceholderText(/組合名稱/), '日常');
    esc();
    expect(onClose).not.toHaveBeenCalled();
  });
  it('兌換碼：還沒送出會問，兌換完就不問', async () => {
    const onClose = vi.fn();
    render(<RedeemDialog onClose={onClose} showToast={() => {}} />);
    await act(async () => {});
    type(screen.getByPlaceholderText(/貼上兌換碼/), 'AAA');
    fireEvent.click(bg());
    expect(onClose).not.toHaveBeenCalled();
    await act(async () => { fireEvent.click(screen.getByText('兌換')); });
    esc();
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(ask).toHaveBeenCalledTimes(1);
  });
});

it('從指令面板打開的對話框，關掉後焦點回到打開面板之前的地方', () => {
  function App() {
    const [open, setOpen] = useState('');
    return (
      <>
        <button onClick={() => setOpen('palette')}>搜尋</button>
        {open === 'palette' && <Plain key="p" onClose={() => setOpen('')}><input autoFocus aria-label="指令" onKeyDown={(e) => { if (e.key === 'Enter') setOpen('settings'); }} /></Plain>}
        {open === 'settings' && <Plain key="s" onClose={() => setOpen('')} />}
      </>
    );
  }
  render(<App />);
  screen.getByText('搜尋').focus();
  fireEvent.click(screen.getByText('搜尋'));
  fireEvent.keyDown(screen.getByLabelText('指令'), { key: 'Enter' });
  esc();
  expect(screen.queryByRole('dialog')).toBeNull();
  expect(document.activeElement).toBe(screen.getByText('搜尋'));
});

it('快捷鍵輸入框的提示跟著介面語言', async () => {
  const { initI18n } = await import('../i18n/index.js');
  await initI18n('en');
  try {
    render(<HotkeyRecorder value="" label="x" suspend={() => {}} onApply={() => {}} />);
    const box = screen.getByRole('textbox');
    expect(box.value).not.toMatch(/[\u4e00-\u9fff]/);
    fireEvent.click(box);
    expect(box.value).not.toMatch(/[\u4e00-\u9fff]/);
  } finally { await initI18n('zh-TW'); }
});

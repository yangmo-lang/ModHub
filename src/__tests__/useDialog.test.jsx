import React, { useState } from 'react';
import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen, fireEvent, cleanup } from '@testing-library/react';
import { useDialog } from '../lib/useDialog.js';
import { pressable } from '../lib/a11y.js';
import TagDialog from '../local/TagDialog.jsx';

afterEach(cleanup);

function Dialog({ label, onClose, children }) {
  const dlg = useDialog({ onClose, label });
  return <div className="modal" {...dlg}>{children}</div>;
}

describe('useDialog', () => {
  it('有 role、aria-modal、標籤，打開時聚焦對話框，關掉後焦點回原位', () => {
    function App() {
      const [open, setOpen] = useState(false);
      return (
        <>
          <button onClick={() => setOpen(true)}>開</button>
          {open && <Dialog label="測試" onClose={() => setOpen(false)}><button>A</button></Dialog>}
        </>
      );
    }
    render(<App />);
    const opener = screen.getByText('開');
    opener.focus();
    fireEvent.click(opener);
    const dlg = screen.getByRole('dialog', { name: '測試' });
    expect(dlg.getAttribute('aria-modal')).toBe('true');
    expect(document.activeElement).toBe(dlg);
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(document.activeElement).toBe(opener);
  });

  it('裡面有 autoFocus 的輸入框，關掉後焦點一樣回到開啟它的按鈕', () => {
    function App() {
      const [open, setOpen] = useState(false);
      return (
        <>
          <button onClick={() => setOpen(true)}>開</button>
          {open && <Dialog label="挑選" onClose={() => setOpen(false)}><input autoFocus aria-label="搜尋" /></Dialog>}
        </>
      );
    }
    render(<App />);
    const opener = screen.getByText('開');
    opener.focus();
    fireEvent.click(opener);
    expect(document.activeElement).toBe(screen.getByLabelText('搜尋'));
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(document.activeElement).toBe(opener);
  });

  it('Tab 在對話框裡循環', () => {
    render(<Dialog label="x" onClose={() => {}}><button>第一</button><input aria-label="中間" /><button>最後</button></Dialog>);
    const first = screen.getByText('第一');
    const last = screen.getByText('最後');
    last.focus();
    fireEvent.keyDown(document, { key: 'Tab' });
    expect(document.activeElement).toBe(first);
    fireEvent.keyDown(document, { key: 'Tab', shiftKey: true });
    expect(document.activeElement).toBe(last);
  });

  it('Esc 只關最上層；onClose 為 null 時不關；輸入框自己處理 Esc 時不關', () => {
    const outer = vi.fn();
    const inner = vi.fn();
    const { rerender } = render(
      <Dialog label="外" onClose={outer}>
        <Dialog label="內" onClose={inner}><input aria-label="欄位" onKeyDown={(e) => { if (e.key === 'Escape') e.preventDefault(); }} /></Dialog>
      </Dialog>,
    );
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(inner).toHaveBeenCalledTimes(1);
    expect(outer).not.toHaveBeenCalled();
    fireEvent.keyDown(screen.getByLabelText('欄位'), { key: 'Escape' });
    expect(inner).toHaveBeenCalledTimes(1);
    rerender(<Dialog label="外" onClose={null} />);
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(outer).not.toHaveBeenCalled();
  });

  it('實際對話框（標籤）有 dialog 角色且 Esc 會關', () => {
    const onClose = vi.fn();
    render(<TagDialog mods={[{ name: 'A', tags: [], note: '' }]} onSave={() => {}} onClose={onClose} />);
    expect(screen.getByRole('dialog')).toBeTruthy();
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(onClose).toHaveBeenCalledTimes(1);
  });
});

describe('pressable', () => {
  it('Enter / 空白鍵觸發，裡面的按鈕不會誤觸', () => {
    const onPress = vi.fn();
    render(<article {...pressable(onPress, '卡片')}><button>收藏</button></article>);
    const card = screen.getByRole('button', { name: '卡片' });
    expect(card.getAttribute('tabindex')).toBe('0');
    fireEvent.keyDown(card, { key: 'Enter' });
    fireEvent.keyDown(card, { key: ' ' });
    fireEvent.keyDown(screen.getByText('收藏'), { key: 'Enter' });
    expect(onPress).toHaveBeenCalledTimes(2);
  });
});

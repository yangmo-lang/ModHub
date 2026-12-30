import React from 'react';
import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen, fireEvent, cleanup } from '@testing-library/react';
import CommandPalette from '../CommandPalette.jsx';
import { scoreCommand, searchCommands } from '../lib/palette.js';

afterEach(() => { cleanup(); localStorage.clear(); });

const cmds = (fns = {}) => [
  { id: 'v:local', group: '分頁', label: '本機 MOD', keywords: 'local', run: fns.local || vi.fn() },
  { id: 'a:upd', group: '動作', label: '檢查 MOD 更新', keywords: 'update', run: fns.upd || vi.fn() },
  { id: 'c:kafka', group: '角色 / 分類', label: '卡芙卡', keywords: 'Kafka', hideWhenEmpty: true, run: fns.kafka || vi.fn() },
  { id: 'm:1', group: 'MOD', label: 'Kafka Swimsuit', hint: '卡芙卡', hideWhenEmpty: true, run: vi.fn() },
];

describe('palette search', () => {
  it('每個字都要符合；標題開頭優先', () => {
    expect(scoreCommand({ label: 'Kafka Swimsuit' }, 'kaf swim')).toBeGreaterThan(0);
    expect(scoreCommand({ label: 'Kafka Swimsuit' }, 'kaf bunny')).toBe(0);
    const r = searchCommands(cmds(), 'kafka');
    expect(r.map((c) => c.id)).toEqual(['m:1', 'c:kafka']);
  });
  it('沒輸入時藏起 hideWhenEmpty，且每組有上限', () => {
    expect(searchCommands(cmds(), '').map((c) => c.id)).toEqual(['v:local', 'a:upd']);
    const many = Array.from({ length: 20 }, (_, i) => ({ id: `x${i}`, group: 'g', label: `x${i}`, run() {} }));
    expect(searchCommands(many, '', { limitPerGroup: 5 })).toHaveLength(5);
  });
});

describe('CommandPalette', () => {
  it('輸入法選字中的 Enter 不執行指令', () => {
    const local = vi.fn();
    render(<CommandPalette commands={cmds({ local })} onClose={() => {}} />);
    const input = screen.getByLabelText('搜尋指令');
    fireEvent.keyDown(input, { key: 'Enter', isComposing: true });
    fireEvent.keyDown(input, { key: 'Enter', keyCode: 229 });
    expect(local).not.toHaveBeenCalled();
  });
  it('打字篩選、方向鍵選擇、Enter 執行並關閉', () => {
    const kafka = vi.fn();
    const onClose = vi.fn();
    render(<CommandPalette commands={cmds({ kafka })} onClose={onClose} />);
    const input = screen.getByLabelText('搜尋指令');
    fireEvent.change(input, { target: { value: '卡芙' } });
    // Kafka Swimsuit 的 hint 也含卡芙卡；標題符合的排前面
    expect(screen.getAllByRole('option')[0].textContent).toContain('卡芙卡');
    fireEvent.keyDown(input, { key: 'Enter' });
    expect(kafka).toHaveBeenCalled();
    expect(onClose).toHaveBeenCalled();
  });
  it('點選項目執行；Esc 關閉；找不到時顯示提示', () => {
    const upd = vi.fn();
    const onClose = vi.fn();
    render(<CommandPalette commands={cmds({ upd })} onClose={onClose} />);
    const input = screen.getByLabelText('搜尋指令');
    fireEvent.keyDown(input, { key: 'ArrowDown' });
    fireEvent.keyDown(input, { key: 'Enter' });
    expect(upd).toHaveBeenCalled();
    fireEvent.change(input, { target: { value: 'zzzz' } });
    expect(screen.getByText(/找不到符合/)).toBeTruthy();
    fireEvent.keyDown(input, { key: 'Escape' });
    expect(onClose).toHaveBeenCalledTimes(2);
  });

  it('最近使用：執行過的指令下次開啟置頂且不重複', () => {
    const upd = vi.fn();
    render(<CommandPalette commands={cmds({ upd })} onClose={() => {}} />);
    fireEvent.click(screen.getByRole('option', { name: /檢查 MOD 更新/ }));
    expect(upd).toHaveBeenCalledTimes(1);
    cleanup();
    render(<CommandPalette commands={cmds({ upd })} onClose={() => {}} />);
    expect(screen.getByText('最近使用')).toBeTruthy();
    const opts = screen.getAllByRole('option');
    expect(opts[0].textContent).toContain('檢查 MOD 更新');
    expect(opts.filter((o) => o.textContent.includes('檢查 MOD 更新'))).toHaveLength(1);
  });
});

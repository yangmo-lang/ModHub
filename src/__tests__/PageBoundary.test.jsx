import React, { useState } from 'react';
import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import { render, screen, fireEvent, cleanup, act } from '@testing-library/react';
import PageBoundary, { isChunkError, lazyRetry } from '../PageBoundary.jsx';

let shouldThrow = true;
function Bomb() {
  if (shouldThrow) throw new Error('boom');
  return <span>ok</span>;
}

beforeEach(() => {
  window.modhub = { logError: vi.fn() };
  vi.spyOn(console, 'error').mockImplementation(() => {});
  shouldThrow = true;
});
afterEach(() => { cleanup(); vi.restoreAllMocks(); });

describe('PageBoundary', () => {
  it('出錯時只顯示該區的錯誤，旁邊的內容照常；錯誤寫進紀錄', () => {
    render(<div><span>sidebar</span><PageBoundary label="抽卡紀錄" resetKey="a"><Bomb /></PageBoundary></div>);
    expect(screen.getByText('sidebar')).toBeTruthy();
    expect(screen.getByText('抽卡紀錄發生錯誤')).toBeTruthy();
    expect(window.modhub.logError).toHaveBeenCalled();
  });

  it('按「重試」重新渲染', () => {
    render(<PageBoundary resetKey="a"><Bomb /></PageBoundary>);
    shouldThrow = false;
    fireEvent.click(screen.getByText('重試'));
    expect(screen.getByText('ok')).toBeTruthy();
  });

  it('resetKey 改變（換分頁 / 遊戲）時自動清掉錯誤', () => {
    const { rerender } = render(<PageBoundary resetKey="a"><Bomb /></PageBoundary>);
    expect(screen.getByRole('alert')).toBeTruthy();
    shouldThrow = false;
    rerender(<PageBoundary resetKey="b"><Bomb /></PageBoundary>);
    expect(screen.getByText('ok')).toBeTruthy();
  });

  it('有 onClose 時顯示「關閉」', () => {
    const onClose = vi.fn();
    render(<PageBoundary resetKey="a" onClose={onClose} floating><Bomb /></PageBoundary>);
    fireEvent.click(screen.getByText('關閉'));
    expect(onClose).toHaveBeenCalled();
    expect(screen.getByRole('alert').className).toContain('floating');
  });

  it('分辨載入程式檔失敗', () => {
    expect(isChunkError(new TypeError('Failed to fetch dynamically imported module: x.js'))).toBe(true);
    expect(isChunkError(new Error('boom'))).toBe(false);
  });

  it('lazyRetry：第一次載入失敗會自動再試', async () => {
    let n = 0;
    const Comp = lazyRetry(async () => {
      n += 1;
      if (n === 1) throw new Error('Failed to fetch dynamically imported module');
      return { default: () => <span>loaded</span> };
    }, { delayMs: 1 });
    render(<React.Suspense fallback={<span>wait</span>}><Comp /></React.Suspense>);
    expect(await screen.findByText('loaded')).toBeTruthy();
    expect(n).toBe(2);
  });
});

import React from 'react';
import { describe, it, expect, vi, beforeAll, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, cleanup, act } from '@testing-library/react';
import { KEY, addCodes, loadList, moveItem, parseCodes, renameItem, replaceCode } from '../lib/importList.js';
import { addSaved, guessRegion, loadSaved, mergeSaved, removeSaved, updateSaved } from '../lib/blueprintSaved.js';
import { convertQueue } from '../lib/convertQueue.js';

const CN = 'EF013Eo0Oo42ua450579';
const GL = 'EFO01abcDEF123456';
let onImport;
const api = {
  meImportState: vi.fn(),
  meImportBlueprints: vi.fn(async () => ({ count: 1 })),
  onMeImport: vi.fn((cb) => { onImport = cb; return () => {}; }),
};
let BlueprintImport;
beforeAll(async () => {
  window.modhub = api;
  ({ default: BlueprintImport } = await import('../BlueprintImport.jsx'));
});
beforeEach(() => api.meImportState.mockResolvedValue({ running: false, region: 'cn', ready: true, reason: '', last: null }));
afterEach(() => { cleanup(); vi.clearAllMocks(); localStorage.clear(); });

describe('importList', () => {
  it('挑碼、不重複、最多 50 個；壞掉的資料當空清單', () => {
    expect(parseCodes(`分享码${CN} 请复制 ${CN}`)).toEqual([CN]);
    expect(addCodes([CN], '電池').added).toBe(1);
    expect(addCodes([CN]).added).toBe(0);
    const r = addCodes(Array.from({ length: 60 }, (_, i) => `EF01abcdefgh${i}`));
    expect([r.list.length, r.added, r.full]).toEqual([50, 49, true]);
    localStorage.setItem(KEY, '{');
    expect(loadList()).toEqual([]);
  });

  it('改名與調整順序', () => {
    addCodes([{ code: CN, label: '舊名' }, { code: GL, label: '第二' }]);
    renameItem(CN, '新電池產線');
    expect(loadList()[0].label).toBe('新電池產線');
    moveItem(1, 0);
    expect(loadList().map((x) => x.code)).toEqual([GL, CN]);
  });
});

describe('blueprintSaved', () => {
  it('跨來源收藏新增、編輯、移除與匯入合併', () => {
    expect(guessRegion(CN)).toBe('cn');
    expect(guessRegion(GL)).toBe('global');
    expect(addSaved({ code: CN, label: '主基地電池', tag: '電力' }).added).toBe(true);
    expect(addSaved({ code: CN, note: '備註補充' }).added).toBe(false);
    expect(loadSaved()[0]).toMatchObject({ code: CN, label: '主基地電池', tag: '電力', note: '備註補充', region: 'cn' });
    updateSaved(CN, { label: '終極電池', tag: '核心' });
    expect(loadSaved()[0]).toMatchObject({ label: '終極電池', tag: '核心' });
    const merged = mergeSaved(
      [{ code: CN, label: '舊名', tag: '電力', note: '舊註', region: 'cn', savedAt: 100 }],
      [{ code: CN, label: '新名', tag: '', note: '', region: 'cn', savedAt: 200 }, { code: GL, label: '亞服產線', tag: '', note: '', region: 'global', savedAt: 150 }],
    );
    expect(merged.map((x) => x.code)).toEqual([CN, GL]);
    expect(merged[0]).toMatchObject({ label: '新名', tag: '電力', note: '舊註' });
    removeSaved(CN);
    expect(loadSaved()).toEqual([]);
  });
});

describe('BlueprintImport', () => {
  it('貼上文字加入清單、匯入、顯示結果並保留清單', async () => {
    render(<BlueprintImport showToast={() => {}} onConvert={() => {}} />);
    fireEvent.change(screen.getByLabelText('藍圖碼或攻略文字'), { target: { value: `分享码${CN} 请复制` } });
    fireEvent.click(screen.getByText('加入清單'));
    const go = await screen.findByText('匯入到遊戲（1）');
    await act(async () => { fireEvent.click(go); });
    expect(api.meImportBlueprints).toHaveBeenCalledWith(CN);
    expect(screen.getByText('MaaEnd 匯入中…').disabled).toBe(true);
    act(() => onImport({ state: 'done', count: 1 }));
    expect(screen.getByRole('status').textContent).toMatch('MaaEnd 已跑完匯入');
    expect(screen.getByText(CN)).toBeTruthy();
    act(() => onImport({ state: 'stopped', count: 1 }));
    expect(screen.getByText(/沒有跑完匯入/)).toBeTruthy();
  });

  it('別的伺服器的碼：提示、可轉換、不能匯入', async () => {
    addCodes([CN, GL]);
    const onConvert = vi.fn();
    render(<BlueprintImport showToast={() => {}} onConvert={onConvert} />);
    expect(await screen.findByText(/有 1 個藍圖碼是其他伺服器的/)).toBeTruthy();
    expect(screen.getByText('匯入到遊戲（2）').disabled).toBe(true);
    fireEvent.click(screen.getByText('轉換'));
    expect(onConvert).toHaveBeenCalledWith(GL, 'asia');
  });

  it('全部轉換：把別服的碼照順序帶名稱交出去；清單隨排隊轉換更新', async () => {
    addCodes([{ code: GL, label: '甲' }, CN, { code: 'EFO01zzzzzzzz', label: '乙' }]);
    const onConvertAll = vi.fn();
    render(<BlueprintImport showToast={() => {}} onConvert={() => {}} onConvertAll={onConvertAll} />);
    fireEvent.click(await screen.findByText('全部轉換（2）'));
    expect(onConvertAll).toHaveBeenCalledWith([{ code: GL, label: '甲' }, { code: 'EFO01zzzzzzzz', label: '乙' }], 'cn');
    replaceCode(GL, 'EF01newcode123');
    act(() => { convertQueue.load([], { source: 'asia', target: 'cn' }); });
    expect(screen.getByText('EF01newcode123')).toBeTruthy();
  });

  it('MaaEnd 沒準備好：顯示原因、按鈕停用', async () => {
    addCodes([CN]);
    api.meImportState.mockResolvedValue({ running: false, region: '', ready: false, reason: '找不到 MaaEnd' });
    render(<BlueprintImport showToast={() => {}} onConvert={() => {}} />);
    expect(await screen.findByText('找不到 MaaEnd')).toBeTruthy();
    expect(screen.getByText('匯入到遊戲（1）').disabled).toBe(true);
  });
});

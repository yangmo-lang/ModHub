import React from 'react';
import { describe, it, expect, vi, beforeAll, afterEach } from 'vitest';
import { render, screen, fireEvent, cleanup } from '@testing-library/react';

const api = { pauseJob: vi.fn(), resumeJob: vi.fn(), openPath: vi.fn(), unpackJob: vi.fn(), installJob: vi.fn() };
let JobsPanel;
let JobsButton;
let useJobsOpen;
let InstallDialog;
let quickUpdates;
beforeAll(async () => {
  window.modhub = api;
  ({ JobsPanel, JobsButton, useJobsOpen, InstallDialog, quickUpdates } = await import('../Jobs.jsx'));
});
afterEach(() => { cleanup(); vi.clearAllMocks(); });

const MB = 1024 * 1024;
const jobs = [
  { id: 'a', title: '下載中的 MOD', gameId: 'SRMI', source: 'gamebanana', status: 'downloading', received: 5 * MB, total: 10 * MB, retrying: 2 },
  { id: 'b', title: '暫停的 MOD', gameId: 'SRMI', source: 'nexus', status: 'paused', received: 1 * MB, total: 4 * MB },
  { id: 'c', title: '中斷的 MOD', gameId: 'ZZMI', source: 'gamebanana', status: 'error', resumable: true, received: 1, total: 2, error: '連線逾時' },
  { id: 'd', title: '裝好的 MOD', gameId: 'ZZMI', source: 'local', status: 'done', installedPath: 'C:\\Mods\\x' },
  { id: 'e', title: '待安裝的 MOD', gameId: 'GIMI', source: 'gamebanana', status: 'ready' },
];
const names = { SRMI: '星鐵', ZZMI: '絕區零', GIMI: '原神' };

describe('JobsPanel', () => {
  it('沒有工作時不顯示', () => {
    const { container } = render(<JobsPanel open jobs={[]} onInstall={() => {}} onDismiss={() => {}} gameNames={names} />);
    expect(container.innerHTML).toBe('');
  });

  it('顯示進度、重新連線、錯誤；按鈕呼叫對應動作', () => {
    const onInstall = vi.fn();
    const onDismiss = vi.fn();
    render(<JobsPanel open jobs={jobs} onInstall={onInstall} onDismiss={onDismiss} gameNames={names} />);
    expect(screen.getByText(/下載 \/ 安裝\s*（4）/)).toBeTruthy();
    expect(screen.getByText('下載中的 MOD').nextSibling.textContent).toMatch(/星鐵 · GameBanana · 下載中 50%/);
    expect(screen.getByText(/第 2 次重新連線/)).toBeTruthy();
    expect(screen.getByText('連線逾時')).toBeTruthy();
    fireEvent.click(screen.getByText('暫停'));
    expect(api.pauseJob).toHaveBeenCalledWith('a');
    fireEvent.click(screen.getByText('繼續'));
    expect(api.resumeJob).toHaveBeenCalledWith('b');
    fireEvent.click(screen.getByText('從中斷處繼續'));
    expect(api.resumeJob).toHaveBeenCalledWith('c');
    fireEvent.click(screen.getByText('開啟資料夾'));
    expect(api.openPath).toHaveBeenCalledWith('ZZMI', 'C:\\Mods\\x');
    fireEvent.click(screen.getByText('安裝…'));
    expect(onInstall).toHaveBeenCalledWith(jobs[4]);
    fireEvent.click(screen.getAllByText('取消')[0]);
    expect(onDismiss).toHaveBeenCalledWith(jobs[0]);
  });

  it('需要重新取得連結的項目給「開啟網頁」，不給「繼續」', () => {
    api.openExternal = vi.fn();
    render(<JobsPanel open jobs={[{ id: 'n', title: '過期的', gameId: 'SRMI', source: 'nexus', status: 'paused', needsLink: true, pageUrl: 'https://www.nexusmods.com/x', note: '下載連結已經過期', received: 1, total: 2 }]} onInstall={() => {}} onDismiss={() => {}} gameNames={names} />);
    expect(screen.queryByText('繼續')).toBeNull();
    expect(screen.getByText('下載連結已經過期')).toBeTruthy();
    fireEvent.click(screen.getByText('開啟網頁'));
    expect(api.openExternal).toHaveBeenCalledWith('https://www.nexusmods.com/x');
  });

  it('等待中的也可以暫停、取消；「全部暫停」包含它們', () => {
    const list = ['downloading', 'queued', 'queued'].map((status, i) => ({ id: `q${i}`, title: `t${i}`, gameId: 'SRMI', source: 'gamebanana', status, received: 0, total: 10 }));
    render(<JobsPanel open jobs={list} onInstall={() => {}} onDismiss={() => {}} gameNames={names} />);
    expect(screen.getByText('t1').nextSibling.textContent).toMatch(/等待中/);
    expect(screen.getAllByText('暫停')).toHaveLength(3);
    expect(screen.getAllByText('取消')).toHaveLength(3);
    api.pauseJob.mockClear();
    fireEvent.click(screen.getByText('全部暫停'));
    expect(api.pauseJob.mock.calls).toEqual([['q0'], ['q1'], ['q2']]);
  });

  it('全部繼續、清除已完成', () => {
    const onDismiss = vi.fn();
    const list = [
      { id: '1', title: 'a', gameId: 'SRMI', source: 'gamebanana', status: 'paused' },
      { id: '2', title: 'b', gameId: 'SRMI', source: 'gamebanana', status: 'error', resumable: true },
      { id: '3', title: 'c', gameId: 'SRMI', source: 'local', status: 'done' },
      { id: '4', title: 'd', gameId: 'SRMI', source: 'local', status: 'cancelled' },
    ];
    render(<JobsPanel open jobs={list} onInstall={() => {}} onDismiss={onDismiss} gameNames={names} />);
    fireEvent.click(screen.getByText('全部繼續（2）'));
    expect(api.resumeJob.mock.calls).toEqual([['1'], ['2']]);
    fireEvent.click(screen.getByText('清除已完成（2）'));
    expect(onDismiss.mock.calls.map((c) => c[0].id)).toEqual(['3', '4']);
  });

  it('全部安裝更新：只裝不需要逐一確認的，先問一次', async () => {
    const a = { iniCount: 1, executables: [], nestedArchives: [], variants: [] };
    const up = (id, over) => ({ id, title: id, gameId: 'SRMI', source: 'gamebanana', status: 'ready', replacePath: `C:\\Mods\\${id}`, analysis: a, ...over });
    const list = [up('u1'), up('u2'), up('exe', { analysis: { ...a, executables: ['x.dll'] } }), up('multi', { analysis: { ...a, variants: ['紅', '藍'] } }), up('new', { replacePath: null })];
    window.confirm = vi.fn(() => true);
    api.installJob.mockResolvedValue('x');
    render(<JobsPanel open jobs={list} onInstall={() => {}} onDismiss={() => {}} gameNames={names} />);
    fireEvent.click(screen.getByText('全部安裝更新（2）'));
    expect(await screen.findByText(/已更新 2 個/)).toBeTruthy();
    expect(api.installJob.mock.calls.map((c) => c[0])).toEqual(['u1', 'u2']);
    expect(api.installJob).toHaveBeenCalledWith('u1', { replace: true, updateOnly: true, excludeExecutables: true });
  });

  it('收起來時不浮在內容上，從側欄的「下載」再打開；有新的工作才自動打開', () => {
    const Host = ({ list }) => {
      const [open, setOpen] = useJobsOpen(list);
      return <><JobsButton jobs={list} open={open} onToggle={() => setOpen((v) => !v)} /><JobsPanel jobs={list} open={open} onClose={() => setOpen(false)} onInstall={() => {}} onDismiss={() => {}} gameNames={names} /></>;
    };
    const { container, rerender } = render(<Host list={[]} />);
    expect(container.innerHTML).toBe('');
    rerender(<Host list={[jobs[3]]} />); // 只有做完的：不自動打開
    expect(container.querySelector('.jobs')).toBeNull();
    rerender(<Host list={jobs} />);
    expect(container.querySelector('.jobs')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: /下載 \/ 安裝/ }));
    expect(container.querySelector('.jobs')).toBeNull();
    expect(screen.getByTitle('下載 / 安裝清單').textContent).toBe('⇩ 下載4');
    rerender(<Host list={jobs.map((j) => ({ ...j, received: 3 }))} />); // 進度更新不會再彈出
    expect(container.querySelector('.jobs')).toBeNull();
    fireEvent.click(screen.getByTitle('下載 / 安裝清單'));
    expect(container.querySelector('.jobs')).toBeTruthy();
  });
});

describe('壓縮檔密碼與安裝確認', () => {
  it('需要密碼時可以直接在清單輸入', () => {
    render(<JobsPanel open jobs={[{ id: 'p', title: '鎖住的', gameId: 'SRMI', source: 'local', status: 'error', needPassword: true, error: '這個壓縮檔有密碼' }]} onInstall={() => {}} onDismiss={() => {}} gameNames={names} />);
    fireEvent.change(screen.getByLabelText('壓縮檔密碼'), { target: { value: 'abc' } });
    fireEvent.click(screen.getByText('解壓'));
    expect(api.unpackJob).toHaveBeenCalledWith('p', { password: 'abc' });
  });

  const analysis = { rootName: 'Pack', fileCount: 2, totalSize: 10, iniCount: 2, executables: [], nestedArchives: [], variants: ['紅', '藍'] };
  const base = { id: 'j', gameId: 'SRMI', title: 'Pack', analysis };

  it('一包多個版本可以只裝一個', () => {
    api.installJob.mockResolvedValue('x');
    render(<InstallDialog job={base} characters={[]} categories={[]} onClose={() => {}} onDone={() => {}} />);
    fireEvent.change(screen.getByLabelText('要裝哪一個版本'), { target: { value: '藍' } });
    fireEvent.click(screen.getByRole('button', { name: '安裝' }));
    expect(api.installJob).toHaveBeenCalledWith('j', expect.objectContaining({ variant: '藍', folderName: 'Pack-藍' }));
  });

  it('更新時預選上次裝的那個版本，而不是全部一起裝', () => {
    api.installJob.mockResolvedValue('x');
    render(<InstallDialog job={{ ...base, replacePath: 'C:\\Mods\\a\\Pack', replaceVariant: '藍' }} characters={[]} categories={[]} onClose={() => {}} onDone={() => {}} />);
    fireEvent.click(screen.getByRole('button', { name: '安裝' }));
    expect(api.installJob).toHaveBeenCalledWith('j', expect.objectContaining({ variant: '藍', replace: true }));
  });

  it('新版裡對不到上次裝的版本：要自己選，不能默默全部裝', () => {
    api.installJob.mockResolvedValue('x');
    render(<InstallDialog job={{ ...base, replacePath: 'C:\\Mods\\a\\Pack', replaceVariant: '綠' }} characters={[]} categories={[]} onClose={() => {}} onDone={() => {}} />);
    const go = screen.getByRole('button', { name: '安裝' });
    expect(go.disabled).toBe(true);
    fireEvent.change(screen.getByLabelText('要裝哪一個版本'), { target: { value: '紅' } });
    expect(go.disabled).toBe(false);
    fireEvent.click(go);
    expect(api.installJob).toHaveBeenCalledWith('j', expect.objectContaining({ variant: '紅' }));
  });

  it('改解裡面的壓縮檔後也一樣：對不到上次的版本要自己選', async () => {
    const nested = { ...base, replacePath: 'C:\\Mods\\a\\Pack', replaceVariant: '綠', analysis: { ...analysis, variants: [], nestedArchives: ['in.zip'] } };
    api.unpackJob.mockResolvedValueOnce({ ...nested, analysis });
    render(<InstallDialog job={nested} characters={[]} categories={[]} onClose={() => {}} onDone={() => {}} />);
    fireEvent.click(screen.getByText('改解這個'));
    await screen.findByLabelText('要裝哪一個版本');
    expect(screen.getByRole('button', { name: '安裝' }).disabled).toBe(true);
  });

  it('上次沒裝成功的更新（遊戲開著）：關掉後還是可以一次裝完', () => {
    const one = { status: 'ready', error: '正被其他程式使用', analysis: { ...analysis, variants: [] } };
    expect(quickUpdates([{ ...one, id: '1', replacePath: 'a' }, { ...one, id: '2', replacePath: 'b' }])).toHaveLength(2);
  });

  it('更新時不用選分類和資料夾名稱，取消勾選才出現', () => {
    render(<InstallDialog job={{ ...base, replacePath: 'C:\\Mods\\流萤\\我的泳裝' }} characters={[]} categories={[]} onClose={() => {}} onDone={() => {}} />);
    expect(screen.getByText(/沿用原本的資料夾「流萤 \/ 我的泳裝」/)).toBeTruthy();
    expect(screen.queryByText('放到哪個分類')).toBeNull();
    fireEvent.click(screen.getByLabelText(/取代已安裝的舊版本/));
    expect(screen.getByText('放到哪個分類')).toBeTruthy();
  });

  it('搜尋只命中一個時自動選，之後還是可以自己改', () => {
    const cats = [{ name: 'Other' }, { name: 'UI' }];
    const dlg = () => <InstallDialog job={{ ...base }} characters={[{ id: 2, name: 'Firefly', nameTw: '流螢' }, ...Array.from({ length: 12 }, (_, i) => ({ id: 10 + i, name: `c${i}`, nameTw: `角色${i}` }))]} categories={[...cats]} onClose={() => {}} onDone={() => {}} />;
    render(dlg());
    fireEvent.change(screen.getByPlaceholderText(/搜尋/), { target: { value: '流螢' } });
    const sel = [...document.querySelectorAll('select')].find((s) => s.value === 'char:2');
    expect(sel).toBeTruthy();
    fireEvent.change(sel, { target: { value: '' } });
    expect(sel.value).toBe('');
  });

  it('改解壓縮檔裡的壓縮檔後顯示新的分析結果', async () => {
    api.unpackJob.mockResolvedValue({ analysis: { ...analysis, rootName: 'Inner', variants: [] } });
    render(<InstallDialog job={{ ...base, analysis: { ...analysis, variants: [], nestedArchives: ['a.zip'] } }} characters={[]} categories={[]} onClose={() => {}} onDone={() => {}} />);
    fireEvent.click(screen.getByText('改解這個'));
    expect(api.unpackJob).toHaveBeenCalledWith('j', { nested: 'a.zip', password: '' });
    expect(await screen.findByDisplayValue('Inner')).toBeTruthy();
  });
});

// 同一頁有好幾個檔案：選檔案、連結來源、安裝時要不要取代
import React from 'react';
import { describe, it, expect, vi, beforeAll, afterEach } from 'vitest';
import { render, screen, fireEvent, cleanup, act as rtlAct, waitFor } from '@testing-library/react';

const files = [
  { id: '11', name: 'end_10.zip', date: Date.now(), size: 2048, version: '1.0', description: 'Vanilla with toggles' },
  { id: '12', name: 'end_20.zip', date: Date.now(), size: 2048, version: '2.0', description: 'Thicc with toggles', current: true },
];
const api = {
  updatesStart: vi.fn(), updatesGet: vi.fn(async () => ({ checkedAt: 1, results: {} })), openPath: vi.fn(), openExternal: vi.fn(),
  replaceChoices: vi.fn(), installJob: vi.fn(async () => 'C:\\Mods\\x'),
  linkLookup: vi.fn(async () => ({ source: 'gamebanana', modId: '20', name: '泡泡', author: '作者', hasThumb: true, files, archived: [{ id: '1', name: 'end_05.zip', date: 0, size: 0 }] })),
  linkSet: vi.fn(async () => ({ previewError: '' })), linkRemove: vi.fn(async () => true),
  shaderFixApply: vi.fn(async () => ({ copied: 1, already: 0 })), shaderFixRemove: vi.fn(async () => ({ removed: 1, kept: [] })), modHealth: vi.fn(),
};
let LocalView, ModCard, InstallDialog, LinkDialog, HealthDialog, markInstalled;
beforeAll(async () => {
  window.modhub = api;
  LocalView = (await import('../local/LocalView.jsx')).default;
  LinkDialog = (await import('../local/LinkDialog.jsx')).default;
  HealthDialog = (await import('../local/HealthDialog.jsx')).default;
  ModCard = (await import('../ModCard.jsx')).default;
  ({ InstallDialog } = await import('../Jobs.jsx'));
  ({ markInstalled } = await import('../Online.jsx'));
});
afterEach(() => { cleanup(); vi.clearAllMocks(); });

const mod = (n, x = {}) => ({ id: n, path: n, name: n, folderName: n, category: '女主', categoryTw: '女主', enabled: true, iniCount: 1, mtime: 0, ...x });
function view(mods, updates) {
  const props = {
    gameId: 'EFMI', scanId: 'EFMI', isEff: false, data: { gameId: 'EFMI', mods, categories: [], modsDir: 'M' }, busy: false, visibleMods: mods,
    query: '', setQuery: vi.fn(), filter: 'all', setFilter: vi.fn(), rescan: vi.fn(), setShowPresets: vi.fn(), onShowSettings: vi.fn(), showToast: vi.fn(),
    act: async (fn) => { await fn(); }, setPicker: vi.fn(), setKeysFor: vi.fn(), setCategory: vi.fn(), toggle: vi.fn(), trash: vi.fn(), moveMod: vi.fn(),
    insights: { updates: new Map(updates), updateCount: updates.length, checking: null, checkUpdates: vi.fn(), reloadUpdates: vi.fn(), conflicts: new Map(), conflictPairs: [], updatesCheckedAt: 0 },
  };
  render(<LocalView {...props} />);
  return props;
}
const up = { hasUpdate: true, remoteUpdatedAt: 1, remoteVersion: '' };

describe('更新', () => {
  it('分不出是哪個檔案：列出來選，沒有預選；選了才下載', async () => {
    api.updatesStart.mockResolvedValueOnce({ choose: true, known: true, gone: true, fileName: 'end_05.zip', version: '', files });
    view([mod('A')], [['A', up]]);
    await rtlAct(async () => { fireEvent.click(screen.getByLabelText('更新')); });
    expect((await screen.findByRole('dialog', { name: '選擇要更新的檔案' })).textContent).toMatch(/目前裝的：end_05\.zip。這個檔案已經不在頁面上/);
    expect(screen.getAllByRole('radio').some((r) => r.checked)).toBe(false);
    expect(screen.getByText('下載這個檔案').disabled).toBe(true);
    expect(screen.getByText('Thicc with toggles')).toBeTruthy();
    fireEvent.click(screen.getAllByRole('radio')[1]);
    api.updatesStart.mockResolvedValueOnce({ id: 'job' });
    await rtlAct(async () => { fireEvent.click(screen.getByText('下載這個檔案')); });
    expect(api.updatesStart).toHaveBeenLastCalledWith('EFMI', 'A', '12');
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('一次更新好幾個：檔案沒變的不下載，要選的一個一個問', async () => {
    const choose = { choose: true, known: false, fileName: '', files };
    api.updatesStart.mockImplementation(async (_g, p) => (p === 'A' ? { same: true } : choose));
    const p = view(['A', 'B', 'C'].map((n) => mod(n)), ['A', 'B', 'C'].map((n) => [n, up]));
    for (const n of ['A', 'B', 'C']) fireEvent.click(screen.getByLabelText(`選取 ${n}`));
    await rtlAct(async () => { fireEvent.click(screen.getByText('更新 3 個')); });
    expect(p.showToast).toHaveBeenCalledWith('1 個 MOD 的檔案沒有變，不用更新');
    expect(p.insights.reloadUpdates).toHaveBeenCalled();
    expect(await screen.findByText('更新「B」要用哪個檔案？')).toBeTruthy();
    fireEvent.click(screen.getByText('跳過這個'));
    expect(screen.getByText('更新「C」要用哪個檔案？')).toBeTruthy();
    fireEvent.click(screen.getByText('取消'));
    expect(screen.queryByRole('dialog')).toBeNull();
    api.updatesStart.mockReset();
  });

  it('卡片：檔案沒變只寫一行，不給更新按鈕；沒有來源的可以連結', () => {
    const onLink = vi.fn();
    const base = { onToggle: vi.fn(), onOpen: vi.fn(), onTrash: vi.fn(), onUpdate: vi.fn(), onLink };
    const { rerender } = render(<ModCard {...base} m={mod('A', { origin: { source: 'gamebanana', url: 'https://gamebanana.com/mods/1' } })} update={{ hasUpdate: false, pageUpdated: true, state: 'same', remoteUpdatedAt: 1 }} />);
    expect(screen.getByText('頁面有更新，你的檔案沒變')).toBeTruthy();
    expect(screen.queryByLabelText('更新')).toBeNull();
    expect(screen.queryByText('連結線上來源…')).toBeNull();
    rerender(<ModCard {...base} m={mod('A')} />);
    fireEvent.click(screen.getByText('連結線上來源…'));
    expect(onLink).toHaveBeenCalled();
  });
});

describe('安裝視窗', () => {
  const a = { fileCount: 3, totalSize: 10, iniCount: 1, executables: [], nestedArchives: [], variants: [], rootName: 'New' };
  const job = { id: 'j', gameId: 'ZZMI', source: 'gamebanana', title: '婚紗', status: 'ready', analysis: a, fileName: 'eldreda.zip', meta: { version: '' } };
  const show = async (j, r, extra = {}) => {
    api.replaceChoices.mockResolvedValue(r);
    render(<InstallDialog job={{ ...job, ...j }} characters={[{ id: '1', nameTw: '挽晝' }]} categories={[]} onClose={() => {}} onDone={() => {}} {...extra} />);
    await waitFor(() => expect(api.replaceChoices).toHaveBeenCalledWith('j'));
    await rtlAct(async () => {});
  };
  const page = (n, f) => ({ path: `C:\\Mods\\挽昼\\${n}`, name: n, category: '挽昼', charId: '1', loader: 'xxmi', enabled: true, fileName: f, version: '', why: 'page' });

  it('同一頁的別的檔案：說明已經裝了哪些，預設另外裝；要取代得自己勾、自己選', async () => {
    await show({}, { current: null, list: [page('婚紗', 'lindverne.zip'), page('婚紗 (2)', 'dracaene.zip')] });
    const box = screen.getByLabelText(/取代已安裝的舊版本/);
    expect(box.checked).toBe(false);
    expect(screen.getByText(/這一頁你已經裝了/).textContent).toMatch(/婚紗 · lindverne\.zip.*婚紗 \(2\) · dracaene\.zip.*另外裝一份/);
    fireEvent.click(box);
    expect(screen.getByText('安裝').disabled).toBe(true);
    fireEvent.change(screen.getByLabelText('要取代哪一個'), { target: { value: 'C:\\Mods\\挽昼\\婚紗 (2)' } });
    expect(screen.getByText('dracaene.zip → eldreda.zip')).toBeTruthy();
    await rtlAct(async () => { fireEvent.click(screen.getByText('安裝')); });
    expect(api.installJob).toHaveBeenCalledWith('j', expect.objectContaining({ replace: true, replacePath: 'C:\\Mods\\挽昼\\婚紗 (2)' }));
  });

  it('按更新來的：預設取代並寫出新舊檔名；舊的已經不見就改成另外裝', async () => {
    const old = page('婚紗', 'lind_v1.zip');
    await show({ replacePath: old.path, replaceFile: { fileName: 'lind_v1.zip' }, fileName: 'lind_v2.zip' }, { current: old.path, list: [old] });
    expect(screen.getByLabelText(/取代已安裝的舊版本/).checked).toBe(true);
    expect(screen.getByText('lind_v1.zip → lind_v2.zip')).toBeTruthy();
    cleanup();
    await show({ replacePath: old.path, replaceFile: { fileName: 'lind_v1.zip' } }, { current: null, list: [] });
    expect(screen.queryByLabelText(/取代已安裝的舊版本/)).toBeNull();
    await rtlAct(async () => { fireEvent.click(screen.getByText('安裝')); });
    expect(api.installJob).toHaveBeenCalledWith('j', expect.objectContaining({ replace: false }));
  });

  it('名稱相同、沒有來源的：只在選了那個分類時列出，不預設取代', async () => {
    await show({}, { current: null, list: [{ ...page('舊的', ''), why: 'name' }] });
    expect(screen.queryByLabelText(/取代已安裝的舊版本/)).toBeNull();
    fireEvent.change(screen.getByLabelText('放到哪個分類'), { target: { value: 'char:1' } });
    expect(screen.getByText(/名稱相同、沒有來源紀錄/)).toBeTruthy();
    expect(screen.getByLabelText(/取代已安裝的舊版本/).checked).toBe(false);
  });
});

describe('連結線上來源', () => {
  it('讀網址、選檔案、按確定才寫入；補預覽圖預設不勾', async () => {
    const onDone = vi.fn();
    render(<LinkDialog gameId="EFMI" mod={mod('A')} showToast={vi.fn()} onClose={() => {}} onDone={onDone} />);
    fireEvent.change(screen.getByLabelText('MOD 頁面網址'), { target: { value: 'https://gamebanana.com/mods/20' } });
    await rtlAct(async () => { fireEvent.click(screen.getByText('讀取')); });
    expect(screen.getByText('確定').disabled).toBe(true);
    expect(screen.getByText(/作者封存的舊檔案/)).toBeTruthy();
    fireEvent.click(screen.getByLabelText(/不確定/));
    expect(screen.getByLabelText(/當預覽圖/).checked).toBe(false);
    expect(api.linkSet).not.toHaveBeenCalled();
    await rtlAct(async () => { fireEvent.click(screen.getByText('確定')); });
    expect(api.linkSet).toHaveBeenCalledWith('EFMI', 'A', { source: 'gamebanana', modId: '20', fileId: null, preview: false });
    expect(onDone).toHaveBeenCalled();
  });
});

describe('著色器修正', () => {
  it('可以一鍵複製；停用的 MOD 留下的檔案列出來可以移除', async () => {
    api.modHealth.mockResolvedValue({
      mods: [{ path: 'A', name: 'HideUid', category: '功能', enabled: true, level: 'bad', size: 1, issues: [{ kind: 'shaderfix', level: 'bad', text: '要放到 ShaderFixes', canApply: true }] }],
      libraries: [], duplicates: [], categories: [], totalSize: 1, shaderFixes: [{ name: 'x-vs_replace.txt', modName: '別的', mod: 'off', changed: false }],
    });
    const onChanged = vi.fn();
    const no = () => {};
    render(<HealthDialog scanId="EFMI" busy={false} onClose={no} onShow={no} onOpen={no} onDisable={no} onEnable={no} onTrash={no} onChanged={onChanged} showToast={vi.fn()} />);
    fireEvent.click(await screen.findByText('複製到 ShaderFixes'));
    await waitFor(() => expect(onChanged).toHaveBeenCalled());
    expect(api.shaderFixApply).toHaveBeenCalledWith('EFMI', 'A');
    expect(screen.getByText(/停用中，但這個檔案還在生效/)).toBeTruthy();
    await rtlAct(async () => { fireEvent.click(screen.getByText('移除')); });
    expect(api.shaderFixRemove).toHaveBeenCalledWith('EFMI', ['x-vs_replace.txt']);
  });

  it('ini 之外另外附的：放在不影響使用的那區，一樣可以複製', async () => {
    api.modHealth.mockResolvedValue({
      mods: [{ path: 'B', name: '外觀', category: '功能', enabled: true, level: 'info', size: 1, issues: [{ kind: 'fixextra', level: 'info', text: '另外附了 1 個著色器修正', canApply: true }] }],
      libraries: [], duplicates: [], categories: [], totalSize: 1, shaderFixes: [],
    });
    const no = () => {};
    render(<HealthDialog scanId="EFMI" busy={false} onClose={no} onShow={no} onOpen={no} onDisable={no} onEnable={no} onTrash={no} onChanged={no} showToast={vi.fn()} />);
    fireEvent.click(await screen.findByText(/不影響使用的小問題/));
    await rtlAct(async () => { fireEvent.click(screen.getByText('複製到 ShaderFixes')); });
    expect(api.shaderFixApply).toHaveBeenCalledWith('EFMI', 'B');
  });
});

it('裝好同一頁的另一個檔案後，原本裝的那個還列著', () => {
  const it0 = { source: 'gamebanana', id: '5', updatedAt: 1, installs: [{ path: 'M\\a', name: 'a', fileId: '1' }] };
  const r = markInstalled(it0, { status: 'done', source: 'gamebanana', modId: '5', installedPath: 'M\\b', meta: { updatedAt: 1, fileId: '2' } });
  expect(r.installs.map((x) => x.fileId)).toEqual(['1', '2']);
});

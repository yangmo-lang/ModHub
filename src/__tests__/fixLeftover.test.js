import { describe, it, expect, vi, beforeEach } from 'vitest';
import { fixesNow, tellFixes } from '../lib/fixLeftover.js';

const A = { name: 'a-vs_replace.txt', modName: 'UID 遮罩', mod: 'off' };
const B = { name: 'b-ps_replace.txt', modName: '去霧', mod: 'off' };
let left;
let toast;
beforeEach(() => {
  left = [];
  toast = vi.fn();
  window.modhub = {
    shaderFixLeftover: vi.fn(async (_g, known) => (known ? left.filter((f) => !known.some((k) => k.name === f.name)) : left)),
    shaderFixRemove: vi.fn(async (_g, names) => ({ removed: names.length, kept: [] })),
  };
});

describe('停用 MOD 後著色器修正還在生效', () => {
  it('沒有留下來的、本來就留著的：不提示', async () => {
    left = [A];
    await tellFixes('EFMI', fixesNow('EFMI'), toast);
    expect(toast).not.toHaveBeenCalled();
  });

  it('好幾個 MOD 只跳一則；按「移除」一次移除', async () => {
    const before = fixesNow('EFMI');
    await before;
    left = [A, B];
    await tellFixes('EFMI', before, toast);
    expect(toast).toHaveBeenCalledTimes(1);
    const [msg, , action] = toast.mock.calls[0];
    expect(msg).toBe('「UID 遮罩」等 2 個 MOD 的著色器修正還在 ShaderFixes 裡生效');
    expect(action).toMatchObject({ label: '移除', plain: true, keepUndo: true });
    await action.run();
    expect(window.modhub.shaderFixRemove).toHaveBeenCalledWith('EFMI', [A.name, B.name]);
    expect(toast.mock.calls[1][0]).toMatch(/移除 2 個著色器修正（在資源回收筒/);
  });

  it('按「移除」之前已經復原：不移除', async () => {
    const before = fixesNow('EFMI');
    await before;
    left = [A];
    await tellFixes('EFMI', before, toast);
    expect(toast.mock.calls[0][0]).toBe('「UID 遮罩」的著色器修正還在 ShaderFixes 裡生效');
    left = [];
    await toast.mock.calls[0][2].run();
    expect(window.modhub.shaderFixLeftover).toHaveBeenLastCalledWith('EFMI', []); // 帶清單才會排除別的 MOD 也在用的
    expect(window.modhub.shaderFixRemove).not.toHaveBeenCalled();
    expect(toast).toHaveBeenLastCalledWith('還有啟用中的 MOD 要用這個著色器修正，沒有移除');
  });

  it('問不到就算了，不影響原本的操作', async () => {
    window.modhub.shaderFixLeftover = vi.fn(async () => { throw new Error('x'); });
    await tellFixes('EFMI', fixesNow('EFMI'), toast);
    window.modhub = {};
    await tellFixes('EFMI', fixesNow('EFMI'), toast);
    expect(toast).not.toHaveBeenCalled();
  });
});

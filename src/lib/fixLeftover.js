import { errText } from './errText.js';

// MOD 放進 ShaderFixes 的著色器修正，不會跟著 MOD 停用或刪除：操作完發現有留下來的就講一聲，順手可以移除
const api = () => window.modhub;

/** 操作「之前」先問現在有哪些留著；不用等它，主程序照順序處理 */
export const fixesNow = (gameId) => Promise.resolve(api().shaderFixLeftover?.(gameId)).catch(() => null);

/** 操作完：這次新留下來的才提示（好幾個 MOD 也只跳一則） */
export async function tellFixes(gameId, before, showToast) {
  const known = await before;
  if (!Array.isArray(known)) return;
  const left = await Promise.resolve(api().shaderFixLeftover(gameId, known)).catch(() => null);
  if (!left?.length) return;
  const mods = [...new Set(left.map((f) => f.modName))];
  const run = async () => {
    try {
      const now = await api().shaderFixLeftover(gameId, []); // 按下去之前可能已經復原、重新啟用，或換開另一個也要用它的 MOD
      const names = left.map((f) => f.name).filter((n) => now.some((f) => f.name === n));
      if (!names.length) { showToast('還有啟用中的 MOD 要用這個著色器修正，沒有移除'); return; }
      const r = await api().shaderFixRemove(gameId, names);
      if (r.kept.length) showToast(`${r.kept.join('、')} 之後被改過，沒有移除`, 'error');
      if (r.removed) showToast(`已從 ShaderFixes 移除 ${r.removed} 個著色器修正（在資源回收筒，遊戲內按 F10 重新載入）。重新啟用 MOD 後，可以在「檢查 MOD」放回去`);
    } catch (e) { showToast(errText(e), 'error'); }
  };
  showToast(mods.length > 1 ? `「${mods[0]}」等 ${mods.length} 個 MOD 的著色器修正還在 ShaderFixes 裡生效` : `「${mods[0]}」的著色器修正還在 ShaderFixes 裡生效`, 'info', { label: '移除', plain: true, keepUndo: true, run });
}

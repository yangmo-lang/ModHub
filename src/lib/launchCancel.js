// 開遊戲前的檢查做到一半、使用者切到別款：啟動取消，已經做過的隨機換裝要改回來

/** 換裝之後記下是哪一筆，取消時才認得出來。什麼都沒換到回 null */
export async function markRandom(api, gameId, r) {
  if (!r || !((r.enabled || 0) + (r.disabled || 0))) return null;
  const top = await Promise.resolve(api.undoPeek?.(gameId)).catch(() => null);
  return { id: top?.id ?? null };
}

/** 取消啟動時的說明；有換過裝就先改回去。只復原那一筆，之後又做了別的操作就不動 */
export async function cancelNote(api, gameId, mark) {
  const text = '已切到別款，沒有啟動';
  if (!mark) return { text, kind: 'info' };
  try {
    const top = await api.undoPeek(gameId);
    if (mark.id == null || top?.id !== mark.id) return { text: `${text}。啟動前的隨機換裝已經換好，沒有改回來`, kind: 'info' };
    const r = await api.undoMod(gameId);
    if (r?.errors?.length) return { text: `${text}。隨機換裝有 ${r.errors.length} 個沒改回來：${r.errors[0]}`, kind: 'error' };
    return { text: `${text}。剛剛的隨機換裝已經改回原本的`, kind: 'info' };
  } catch (e) {
    return { text: `${text}。隨機換裝沒有改回來：${String(e?.message || e)}`, kind: 'error' };
  }
}

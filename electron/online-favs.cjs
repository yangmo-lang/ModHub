// 線上下載的收藏：收藏 MOD（看它有沒有更新）、追蹤作者（看他有沒有出新作）
// 存在 <userData>/online-favs.json：{ mods: [...], authors: [...] }
// 追蹤作者只支援 GameBanana（用作者 id 查；Nexus 的公開 API 沒有依作者查詢）
const { readJson, writeJson, isObject } = require('./json-store.cjs');
const { humanize } = require('./err-text.cjs');

const MAX_MODS = 500;
const MAX_AUTHORS = 200;

const removed = new Map(); // 剛取消的（'mods|鍵' → { entry, index }）：提示上的「復原」用，關掉程式就沒有了
function createStore(file) {
  const load = (opts) => { // 要改動時用（不給 opts）：讀不到就丟錯，不能拿空的蓋掉
    const j = readJson(file, () => ({}), { validate: isObject, ...opts });
    return { mods: Array.isArray(j.mods) ? j.mods : [], authors: Array.isArray(j.authors) ? j.authors : [] };
  };
  const read = () => load({ soft: true }); // 顯示用：讀不到就先當沒有，不要卡住畫面等它
  const write = (d) => {
    writeJson(file, d, { space: 1, backup: true });
  };
  const modKey = (m) => `${m.gameId}:${m.source}:${m.id}`;

  return {
    read,
    /** 收藏 / 取消收藏一個 MOD；回傳是否為收藏狀態 */
    toggleMod(gameId, item, now = Date.now()) {
      const d = load();
      const key = modKey({ gameId, ...item });
      const i = d.mods.findIndex((m) => modKey(m) === key);
      if (i >= 0) { const [entry] = d.mods.splice(i, 1); write(d); removed.set(`mods|${key}`, { entry, index: i }); return false; }
      if (d.mods.length >= MAX_MODS) throw new Error(`收藏已滿（最多 ${MAX_MODS} 個），請先取消幾個`);
      d.mods.unshift({
        gameId, source: item.source, id: String(item.id), name: item.name || '', author: item.author || '', authorId: item.authorId || '',
        thumb: item.thumb || '', url: item.url || '', updatedAt: item.updatedAt || 0, seenUpdatedAt: item.updatedAt || 0, addedAt: now,
        ...(typeof item.adult === 'boolean' && { adult: item.adult }), // 關掉「顯示成人內容」時收藏頁也要藏得起來
      });
      write(d);
      return true;
    },
    /** 追蹤 / 取消追蹤作者（GameBanana） */
    toggleAuthor(author, now = Date.now()) {
      if (!author?.id) throw new Error('這個作者沒有 id，不能追蹤');
      const d = load();
      const i = d.authors.findIndex((a) => a.source === 'gamebanana' && a.id === String(author.id));
      if (i >= 0) { const [entry] = d.authors.splice(i, 1); write(d); removed.set(`authors|${entry.id}`, { entry, index: i }); return false; }
      if (d.authors.length >= MAX_AUTHORS) throw new Error(`追蹤的作者已滿（最多 ${MAX_AUTHORS} 位），請先取消幾位`);
      d.authors.unshift({ source: 'gamebanana', id: String(author.id), name: author.name || '', avatar: author.avatar || '', addedAt: now, seenAt: {} });
      write(d);
      return true;
    },
    /** 放回剛取消的收藏或作者：位置、加入時間、看過的紀錄都照舊 */
    undoRemove(kind, key) {
      const r = removed.get(`${kind}|${key}`);
      if (!r) return false;
      removed.delete(`${kind}|${key}`);
      const d = load();
      const same = kind === 'mods' ? (x) => modKey(x) === key : (x) => x.id === key;
      if (d[kind].some(same)) return true;
      d[kind].splice(Math.min(r.index, d[kind].length), 0, r.entry);
      write(d);
      return true;
    },
    /** 收藏的 MOD 查到新的更新時間 */
    setModInfo(gameId, source, id, info) {
      const d = load();
      const m = d.mods.find((x) => modKey(x) === modKey({ gameId, source, id: String(id) }));
      if (!m) return;
      if (info.updatedAt) m.updatedAt = info.updatedAt;
      if (info.name) m.name = info.name;
      if (typeof info.adult === 'boolean') m.adult = info.adult; // 舊收藏沒存分級，查到就補上
      write(d);
    },
    /**
     * 看過了：不再標「新」
     * kind：'mods'（★ 收藏頁）| 'authors'（追蹤作者頁）| 不給 = 兩種都算看過
     * 分開記，不然打開其中一頁就會把另一頁的「新」一起清掉
     * except：這次沒讀到的作者 id，使用者還沒看到他的新作，不能算看過
     */
    markSeen(gameId, kind, now = Date.now(), except = []) {
      const d = load();
      if (kind !== 'authors') for (const m of d.mods) if (m.gameId === gameId) m.seenUpdatedAt = m.updatedAt;
      if (kind !== 'mods') for (const a of d.authors) if (!except.includes(a.id)) a.seenAt = { ...(a.seenAt || {}), [gameId]: now };
      write(d);
    },
  };
}

/**
 * 追蹤作者的新作（這個遊戲），新到舊
 * @param fetchAuthor (authorId) => Promise<items>
 */
async function authorFeed(store, gameId, fetchAuthor, { limit = 60 } = {}) {
  const { authors } = store.read();
  const items = [];
  const errors = [];
  const failed = []; // 沒讀到的作者 id（markSeen 的 except）
  const list4 = authors.filter((x) => x.source === 'gamebanana');
  // 一次問 4 個：追蹤很多人時不用一個等一個
  const got = new Array(list4.length);
  let next = 0;
  await Promise.all(Array.from({ length: Math.min(4, list4.length) }, async () => {
    while (next < list4.length) { const i = next++; try { got[i] = { list: await fetchAuthor(list4[i].id) }; } catch (e) { got[i] = { error: e }; } }
  }));
  for (const [i, a] of list4.entries()) {
    try {
      if (got[i].error) throw got[i].error;
      const { list } = got[i];
      const seen = a.seenAt?.[gameId] || a.addedAt || 0;
      for (const it of list) items.push({ ...it, isNew: (it.addedAt || 0) > seen });
    } catch (e) {
      errors.push(`${a.name}：${humanize(e)}`);
      failed.push(a.id);
    }
  }
  items.sort((x, y) => (y.addedAt || y.updatedAt || 0) - (x.addedAt || x.updatedAt || 0));
  return { items: items.slice(0, limit), errors, failed, authors };
}

/** 存好的收藏清單（不連網）：畫面先拿這份來畫 */
function storedMods(store, gameId) {
  return store.read().mods.filter((m) => m.gameId === gameId).map((m) => ({ ...m, hasNew: m.updatedAt > (m.seenUpdatedAt || 0) + 60000 }));
}

/**
 * 收藏的 MOD：查最新的更新時間，標出有更新的。
 * 收藏多時一個一個等太久，但同時太多會被網站擋（429），所以最多同時 3 個
 */
async function refreshMods(store, gameId, fetchInfo, { concurrency = 3 } = {}) {
  const queue = storedMods(store, gameId).filter((m) => m.source === 'gamebanana' || m.source === 'nexus');
  const total = queue.length;
  let failed = 0;
  let last = null;
  const worker = async () => {
    for (let m = queue.shift(); m; m = queue.shift()) {
      // setModInfo 寫入前會重新讀檔：查詢期間取消的收藏不會被寫回來
      try { store.setModInfo(gameId, m.source, m.id, await fetchInfo(m.id, m)); } catch (e) { failed++; last = e; }
    }
  };
  await Promise.all(Array.from({ length: concurrency }, worker));
  // 全部都查不到（斷線、網站掛了）：要說檢查失敗，不能當成「都沒有更新」
  if (total && failed === total) throw new Error(humanize(last));
  return storedMods(store, gameId);
}

module.exports = { createStore, authorFeed, storedMods, refreshMods };

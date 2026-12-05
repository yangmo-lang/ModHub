// 線上下載的收藏：收藏 MOD（看它有沒有更新）、追蹤作者（看他有沒有出新作）
// 存在 <userData>/online-favs.json：{ mods: [...], authors: [...] }
// 追蹤作者只支援 GameBanana（用作者 id 查；Nexus 的公開 API 沒有依作者查詢）
const fs = require('node:fs');
const path = require('node:path');

const MAX_MODS = 500;
const MAX_AUTHORS = 200;

function createStore(file) {
  const read = () => {
    try {
      const j = JSON.parse(fs.readFileSync(file, 'utf8'));
      return { mods: Array.isArray(j.mods) ? j.mods : [], authors: Array.isArray(j.authors) ? j.authors : [] };
    } catch { return { mods: [], authors: [] }; }
  };
  const write = (d) => {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(`${file}.tmp`, JSON.stringify(d, null, 1), 'utf8');
    fs.renameSync(`${file}.tmp`, file);
  };
  const modKey = (m) => `${m.gameId}:${m.source}:${m.id}`;

  return {
    read,
    /** 收藏 / 取消收藏一個 MOD；回傳是否為收藏狀態 */
    toggleMod(gameId, item, now = Date.now()) {
      const d = read();
      const key = modKey({ gameId, ...item });
      const i = d.mods.findIndex((m) => modKey(m) === key);
      if (i >= 0) { d.mods.splice(i, 1); write(d); return false; }
      d.mods.unshift({
        gameId, source: item.source, id: String(item.id), name: item.name || '', author: item.author || '', authorId: item.authorId || '',
        thumb: item.thumb || '', url: item.url || '', updatedAt: item.updatedAt || 0, seenUpdatedAt: item.updatedAt || 0, addedAt: now,
      });
      d.mods = d.mods.slice(0, MAX_MODS);
      write(d);
      return true;
    },
    /** 追蹤 / 取消追蹤作者（GameBanana） */
    toggleAuthor(author, now = Date.now()) {
      if (!author?.id) throw new Error('這個作者沒有 id，不能追蹤');
      const d = read();
      const i = d.authors.findIndex((a) => a.source === 'gamebanana' && a.id === String(author.id));
      if (i >= 0) { d.authors.splice(i, 1); write(d); return false; }
      d.authors.unshift({ source: 'gamebanana', id: String(author.id), name: author.name || '', avatar: author.avatar || '', addedAt: now, seenAt: {} });
      d.authors = d.authors.slice(0, MAX_AUTHORS);
      write(d);
      return true;
    },
    /** 收藏的 MOD 查到新的更新時間 */
    setModInfo(gameId, source, id, info) {
      const d = read();
      const m = d.mods.find((x) => modKey(x) === modKey({ gameId, source, id: String(id) }));
      if (!m) return;
      if (info.updatedAt) m.updatedAt = info.updatedAt;
      if (info.name) m.name = info.name;
      write(d);
    },
    /**
     * 看過了：不再標「新」
     * kind：'mods'（★ 收藏頁）| 'authors'（追蹤作者頁）| 不給 = 兩種都算看過
     * 分開記，不然打開其中一頁就會把另一頁的「新」一起清掉
     */
    markSeen(gameId, kind, now = Date.now()) {
      const d = read();
      if (kind !== 'authors') for (const m of d.mods) if (m.gameId === gameId) m.seenUpdatedAt = m.updatedAt;
      if (kind !== 'mods') for (const a of d.authors) a.seenAt = { ...(a.seenAt || {}), [gameId]: now };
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
  for (const a of authors.filter((x) => x.source === 'gamebanana')) {
    try {
      const list = await fetchAuthor(a.id);
      const seen = a.seenAt?.[gameId] || a.addedAt || 0;
      for (const it of list) items.push({ ...it, isNew: (it.addedAt || 0) > seen });
    } catch (e) {
      errors.push(`${a.name}：${e.message}`);
    }
  }
  items.sort((x, y) => (y.addedAt || y.updatedAt || 0) - (x.addedAt || x.updatedAt || 0));
  return { items: items.slice(0, limit), errors, authors };
}

/** 收藏的 MOD：查最新的更新時間，標出有更新的 */
async function refreshMods(store, gameId, fetchInfo) {
  const { mods } = store.read();
  const mine = mods.filter((m) => m.gameId === gameId);
  for (const m of mine) {
    if (m.source !== 'gamebanana') continue; // Nexus 要金鑰，列表時再更新
    try { store.setModInfo(gameId, m.source, m.id, await fetchInfo(m.id)); } catch {}
  }
  return store.read().mods.filter((m) => m.gameId === gameId).map((m) => ({ ...m, hasNew: m.updatedAt > (m.seenUpdatedAt || 0) + 60000 }));
}

module.exports = { createStore, authorFeed, refreshMods };

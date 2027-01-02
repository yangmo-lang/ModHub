// MOD 的自訂標籤與備註：存在 <userData>/mod-tags.json → { [gameId]: { [modKey]: { tags: [], note } } }
// modKey 和預設組合相同（相對 Mods 的路徑、去掉 DISABLED_），所以啟用 / 停用不影響；改名或移動時由呼叫端 renameKey
const { readJson, writeJson, isObject } = require('./json-store.cjs');

const MAX_TAGS = 12;
const MAX_TAG_LEN = 20;
const MAX_NOTE = 500;

function cleanTags(list) {
  const out = [];
  for (const t of Array.isArray(list) ? list : []) {
    const s = String(t || '').replace(/^#+/, '').replace(/[\s,，]+/g, ' ').trim().slice(0, MAX_TAG_LEN).trim();
    if (s && !out.some((x) => x.toLowerCase() === s.toLowerCase())) out.push(s);
    if (out.length >= MAX_TAGS) break;
  }
  return out;
}

function createStore(file) {
  const readAll = () => readJson(file, () => ({}), { validate: isObject });
  const look = () => readJson(file, () => ({}), { validate: isObject, soft: true }); // 掃描顯示用：讀不到就先不顯示標籤
  const writeAll = (all) => writeJson(file, all, { space: 1, backup: true });
  const tidy = (e) => (e && (e.tags?.length || e.note) ? e : null);

  return {
    get(gameId) { return look()[gameId] || {}; },
    /** 原樣放回一筆（復原、還原封存時用）；那個位置已經有的不蓋；replace：那裡的是別的 MOD 留下的，換掉（原本沒有標籤就清掉） */
    putBack(gameId, key, entry, { replace = false } = {}) {
      const e = tidy(entry);
      const all = readAll();
      const had = all[gameId]?.[key];
      if (had && !replace) return;
      if (!e) { if (had) { delete all[gameId][key]; writeAll(all); } return; }
      all[gameId] = { ...(all[gameId] || {}), [key]: { tags: cleanTags(e.tags), note: String(e.note || '').slice(0, MAX_NOTE) } };
      writeAll(all);
    },
    /** patch：{ tags } 取代、{ add, remove } 增減、{ note } 改備註；回傳改了幾個 */
    update(gameId, keys, patch = {}) {
      const all = readAll();
      const g = { ...(all[gameId] || {}) };
      let n = 0;
      for (const key of keys) {
        const cur = g[key] || { tags: [], note: '' };
        let tags = cur.tags || [];
        if (patch.tags) tags = cleanTags(patch.tags);
        // 先移除再加：已經滿的 MOD 換標籤時，新的才放得進去
        if (patch.remove) {
          const rm = new Set(cleanTags(patch.remove).map((t) => t.toLowerCase()));
          tags = tags.filter((t) => !rm.has(t.toLowerCase()));
        }
        if (patch.add) tags = cleanTags([...tags, ...patch.add]);
        const note = patch.note !== undefined ? String(patch.note || '').trim().slice(0, MAX_NOTE) : (cur.note || '');
        const next = tidy({ tags, note });
        if (next) g[key] = next; else delete g[key];
        n++;
      }
      all[gameId] = g;
      writeAll(all);
      return n;
    },
    /** merge：新位置真的還有另一個同名的 MOD；不然那裡的是已經刪掉的 MOD 留下來的，直接換掉 */
    renameKey(gameId, oldKey, newKey, { merge = false } = {}) {
      return this.renameKeys(gameId, [{ from: oldKey, to: newKey, merge }]) > 0;
    },
    renameKeys(gameId, pairs) {
      const todo = (pairs || []).filter((p) => p.from && p.to && p.from !== p.to);
      if (!todo.length) return 0;
      const all = readAll();
      const g = all[gameId];
      if (!g) return 0;
      let n = 0;
      for (const { from, to, merge } of todo) {
        if (!g[from]) continue;
        const [a, b] = [merge ? g[to] : null, g[from]];
        g[to] = a ? { tags: cleanTags([...(a.tags || []), ...(b.tags || [])]), note: [...new Set([a.note, b.note])].filter(Boolean).join('\n') } : b;
        delete g[from];
        n++;
      }
      if (n) writeAll(all);
      return n;
    },
    /** 這個遊戲用過的標籤，依使用次數排序（可傳入已讀好的 map 避免重讀檔案） */
    allTagsFrom(map) {
      const count = new Map();
      for (const e of Object.values(map || {})) for (const t of e.tags || []) count.set(t, (count.get(t) || 0) + 1);
      return [...count.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0], 'zh-Hant')).map(([t, n]) => ({ tag: t, count: n }));
    },
    allTags(gameId) {
      return this.allTagsFrom(look()[gameId]);
    },
  };
}

module.exports = { createStore, cleanTags, MAX_TAGS, MAX_NOTE };

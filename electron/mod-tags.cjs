// MOD 的自訂標籤與備註：存在 <userData>/mod-tags.json → { [gameId]: { [modKey]: { tags: [], note } } }
// modKey 和預設組合相同（相對 Mods 的路徑、去掉 DISABLED_），所以啟用 / 停用不影響；改名或移動時由呼叫端 renameKey
const fs = require('node:fs');
const path = require('node:path');

const MAX_TAGS = 12;
const MAX_TAG_LEN = 20;
const MAX_NOTE = 500;

function cleanTags(list) {
  const out = [];
  for (const t of Array.isArray(list) ? list : []) {
    const s = String(t || '').replace(/^#+/, '').replace(/[\s,，]+/g, ' ').trim().slice(0, MAX_TAG_LEN);
    if (s && !out.some((x) => x.toLowerCase() === s.toLowerCase())) out.push(s);
    if (out.length >= MAX_TAGS) break;
  }
  return out;
}

function createStore(file) {
  const readAll = () => { try { return JSON.parse(fs.readFileSync(file, 'utf8')) || {}; } catch { return {}; } };
  const writeAll = (all) => {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(`${file}.tmp`, JSON.stringify(all, null, 1), 'utf8');
    fs.renameSync(`${file}.tmp`, file);
  };
  const tidy = (e) => (e && (e.tags?.length || e.note) ? e : null);

  return {
    get(gameId) { return readAll()[gameId] || {}; },
    /** patch：{ tags } 取代、{ add, remove } 增減、{ note } 改備註；回傳改了幾個 */
    update(gameId, keys, patch = {}) {
      const all = readAll();
      const g = { ...(all[gameId] || {}) };
      let n = 0;
      for (const key of keys) {
        const cur = g[key] || { tags: [], note: '' };
        let tags = cur.tags || [];
        if (patch.tags) tags = cleanTags(patch.tags);
        if (patch.add) tags = cleanTags([...tags, ...patch.add]);
        if (patch.remove) {
          const rm = new Set(cleanTags(patch.remove).map((t) => t.toLowerCase()));
          tags = tags.filter((t) => !rm.has(t.toLowerCase()));
        }
        const note = patch.note !== undefined ? String(patch.note || '').trim().slice(0, MAX_NOTE) : (cur.note || '');
        const next = tidy({ tags, note });
        if (next) g[key] = next; else delete g[key];
        n++;
      }
      all[gameId] = g;
      writeAll(all);
      return n;
    },
    renameKey(gameId, oldKey, newKey) {
      if (!oldKey || !newKey || oldKey === newKey) return false;
      const all = readAll();
      const g = all[gameId];
      if (!g || !g[oldKey]) return false;
      g[newKey] = g[oldKey];
      delete g[oldKey];
      writeAll(all);
      return true;
    },
    /** 這個遊戲用過的標籤，依使用次數排序 */
    allTags(gameId) {
      const count = new Map();
      for (const e of Object.values(readAll()[gameId] || {})) for (const t of e.tags || []) count.set(t, (count.get(t) || 0) + 1);
      return [...count.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0], 'zh-Hant')).map(([t, n]) => ({ tag: t, count: n }));
    },
  };
}

module.exports = { createStore, cleanTags, MAX_TAGS, MAX_NOTE };

// 隨機換裝：每個角色分類從它的 MOD 裡隨機挑一個啟用、其他停用
// - tag：只從有這個標籤的 MOD 挑；分類裡沒有這個標籤的 MOD 就不動
// - excludeTag：排除含有這個標籤的 MOD
// - onlyActive：只換目前已經有啟用 MOD 的角色（尚未啟用任何 MOD 的角色不動）
// - 候選不只一個時，盡量不要挑到目前已經啟用的那個（不然看起來像沒換）
// - characters：角色分類的名稱；有給的話其他分類（UI、NPC、函式庫…）不動
// - 「未分類」不動（裡面常是共用修正或還沒整理的 MOD）；指定 category 時只換那個分類（遊戲內面板的單一角色 🎲）
const UNCATEGORIZED = '未分類';

/**
 * @param mods [{ path, category, enabled, tags? }]
 * @param rng () => [0, 1)
 * @returns { enable: [path], disable: [path], categories: [{ category, picked }] }
 */
function planRandom(mods, { tag = '', excludeTag = '', onlyActive = false, category: only = '', characters = null, rng = Math.random } = {}) {
  const want = String(tag || '').replace(/^#/, '').toLowerCase();
  const ban = String(excludeTag || '').replace(/^#/, '').toLowerCase();
  const byCat = new Map();
  for (const m of mods) {
    if (!m.category || (only ? m.category !== only : m.category === UNCATEGORIZED || (characters && !characters.includes(m.category)))) continue;
    if (!byCat.has(m.category)) byCat.set(m.category, []);
    byCat.get(m.category).push(m);
  }
  const enable = [];
  const disable = [];
  const categories = [];
  for (const [category, list] of byCat) {
    if (onlyActive && !only && !list.some((m) => m.enabled)) continue;
    const cands = list.filter((m) => {
      const ts = (m.tags || []).map((t) => t.toLowerCase());
      if (want && !ts.includes(want)) return false;
      if (ban && ts.includes(ban)) return false;
      return true;
    });
    if (!cands.length) continue;
    const fresh = cands.length > 1 ? cands.filter((m) => !m.enabled) : cands;
    const pool = fresh.length ? fresh : cands;
    const pick = pool[Math.min(pool.length - 1, Math.floor(rng() * pool.length))];
    categories.push({ category, picked: pick.path });
    if (!pick.enabled) enable.push(pick.path);
    for (const m of list) if (m !== pick && m.enabled) disable.push(m.path);
  }
  return { enable, disable, categories };
}

module.exports = { planRandom };

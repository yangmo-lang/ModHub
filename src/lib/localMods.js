// 本機 MOD 頁的純函式：分類排序、篩選、多選。不碰 React 也不碰 window.modhub，方便單元測試（src/__tests__）
import { pinyinHit } from './pinyin.js';

export const ALL = '__all__';
export const UNCAT = '未分類';
export const EMPTY_FACET = { element: '', role: '', rarity: '', hasMods: false };

export const SORTS = [
  ['release', '實裝（新→舊）'],
  ['rarity', '星級'],
  ['name', '名稱'],
  ['mods', 'MOD 數量'],
];

export const MOD_SORTS = [
  ['name', '名稱'],
  ['recent', '最近修改'],
  ['enabled', '已啟用優先'],
];
const MOD_SORT_KEY = 'modhub.modSort';
export function loadModSort() {
  try {
    const v = localStorage.getItem(MOD_SORT_KEY);
    return MOD_SORTS.some(([k]) => k === v) ? v : 'name';
  } catch { return 'name'; }
}
export function saveModSort(v) {
  try { localStorage.setItem(MOD_SORT_KEY, v); } catch {}
}

// 標籤在搜尋欄裡的寫法：空白換成 _（分詞是用空白切的）
const normTag = (s) => String(s).trim().toLowerCase().replace(/\s+/g, '_');
export const tagToken = (tag) => `#${String(tag).trim().replace(/\s+/g, '_')}`;
/** 清單裡所有標籤（給 matchesQuery 判斷 #詞 是不是完整的標籤） */
export const tagIndex = (mods = []) => new Set(mods.flatMap((m) => (m.tags || []).map(normTag)));

/** MOD 名稱變成安全的搜尋字串：開頭的 - 會變成排除、# 會變成找標籤，拿掉 */
export const nameQuery = (name) => String(name || '').split(/\s+/).map((t) => t.replace(/^[-#]+/, '')).filter(Boolean).join(' ');

/**
 * 空白分詞 AND + `-詞` 排除搜尋（大小寫無關，text 需已小寫或由呼叫端處理）
 * names：也可以用拼音找的中文名稱（排除時不看拼音）
 * #詞 剛好是某個標籤時只比整個標籤（#拍照 不算 #拍照用）；還沒打完（沒有同名標籤）才用開頭比對
 */
export function matchesQuery(text, q, { tags = [], known = null, names = [] } = {}) {
  const s = String(q || '').trim().toLowerCase();
  if (!s) return true;
  const hay = String(text || '').toLowerCase();
  const has = (word) => {
    if (word.length < 2 || word[0] !== '#') return hay.includes(word);
    const want = word.slice(1);
    const own = tags.map(normTag);
    if (known?.has(want)) return own.includes(want);
    return own.some((t) => t.startsWith(want)) || hay.includes(word);
  };
  for (const tok of s.split(/\s+/)) {
    if (!tok) continue;
    if (tok.startsWith('-') && tok.length > 1) {
      if (has(tok.slice(1))) return false;
    } else if (!has(tok) && !pinyinHit(tok, names)) {
      return false;
    }
  }
  return true;
}

/** 點標籤 chip 時在搜尋欄中疊加加入 / 移除 `#tag`（保留其他關鍵字與多標籤組合） */
export function toggleTagToken(query, tag) {
  const needle = tagToken(tag).toLowerCase();
  const parts = String(query || '').trim().split(/\s+/).filter(Boolean);
  const idx = parts.findIndex((p) => p.toLowerCase() === needle);
  if (idx >= 0) parts.splice(idx, 1);
  else parts.push(tagToken(tag));
  return parts.join(' ');
}

/** 刪除、封存的東西在哪裡（Ctrl+Z 救不回來時告訴使用者） */
export const GONE_WHERE = { trash: '請到 Windows 的資源回收筒還原', archive: '請到「MOD 檢查 → 封存」還原' };
/** 遊戲真的會載入：自己啟用，而且所在的分類資料夾沒有整個停用（DISABLED_ 開頭） */
export const inGame = (m) => Boolean(m.enabled && !m.parentDisabled);

const toMs = (v) => (typeof v === 'number' ? v : Date.parse(v) || 0);
/** 「最近」的時間：資料夾修改時間和安裝時間取新的（MOD 檢查挑最新版本也用這個） */
export const recentAt = (m) => Math.max(Number(m.mtime) || 0, toMs(m.origin?.installedAt));

export function sortMods(mods = [], modSort = 'name') {
  if (!modSort || modSort === 'name') return mods;
  const arr = [...mods];
  if (modSort === 'recent') arr.sort((a, b) => recentAt(b) - recentAt(a) || a.name.localeCompare(b.name, 'zh-Hant'));
  else if (modSort === 'enabled') arr.sort((a, b) => Number(inGame(b)) - Number(inGame(a)) || a.name.localeCompare(b.name, 'zh-Hant'));
  return arr;
}

const PREF_KEY = 'modhub.sidebar';
/** 側欄的排序與「只看有 MOD」：記住使用者上次的選擇（屬性、星級等每個遊戲不同，切換遊戲就清掉） */
export function loadSidebarPrefs() {
  try {
    const p = JSON.parse(localStorage.getItem(PREF_KEY)) || {};
    return { sort: SORTS.some(([k]) => k === p.sort) ? p.sort : 'release', hasMods: p.hasMods === true };
  } catch { return { sort: 'release', hasMods: false }; }
}
export function saveSidebarPrefs({ sort, hasMods }) {
  try { localStorage.setItem(PREF_KEY, JSON.stringify({ sort, hasMods })); } catch { /* 存不了就只在這次有效 */ }
}

export function sortChars(list, sort, getMeta, getName, getCount) {
  const arr = [...list];
  const byName = (a, b) => getName(a).localeCompare(getName(b), 'zh-Hant');
  const order = (x) => getMeta(x)?.order ?? 0;
  if (sort === 'name') arr.sort(byName);
  else if (sort === 'rarity') arr.sort((a, b) => (getMeta(b)?.rarity || 0) - (getMeta(a)?.rarity || 0) || order(b) - order(a));
  else if (sort === 'mods') arr.sort((a, b) => getCount(b) - getCount(a) || byName(a, b));
  else arr.sort((a, b) => order(b) - order(a) || byName(a, b));
  return arr;
}

export const facetIsActive = (facet) => Boolean(facet.element || facet.role || facet.rarity);

/** 篩選選項（從圖鑑資料產生） */
export function facetOptionsOf(chars = []) {
  const uniq = (k) => [...new Set(chars.map((c) => c.meta?.[k]).filter(Boolean))];
  return { element: uniq('element'), role: uniq('role'), rarity: uniq('rarity').sort((a, b) => b - a) };
}

/** 角色資料符不符合屬性 / 類型 / 星級篩選 */
export function passFacet(facet, meta) {
  if (!facetIsActive(facet)) return true;
  if (!meta) return false;
  if (facet.element && meta.element !== facet.element) return false;
  if (facet.role && meta.role !== facet.role) return false;
  if (facet.rarity && String(meta.rarity) !== facet.rarity) return false;
  return true;
}

/** 左側分類清單：角色分類（依排序）與其他分類 */
export function splitCategories(data, { q = '', sort = 'release', facet = EMPTY_FACET } = {}) {
  const mods = data.mods || [];
  const known = tagIndex(mods);
  const matchQ = (c) => !q || matchesQuery(`${c.name} ${c.displayName} ${c.character?.en || ''}`, q, { names: [c.displayName, c.name] })
    // 和右側清單用同一套比對（含 #標籤 與備註），不然開了側欄篩選時搜標籤會把所有分類濾掉
    || mods.some((m) => m.category === c.name && matchesQuery(modText(m), q, { tags: m.tags, known, names: [m.name, m.categoryTw] }));
  const real = (data.categories || []).filter((c) => !c.virtual);
  let charCats = real.filter((c) => c.character && passFacet(facet, c.character.meta) && matchQ(c));
  if (facet.hasMods) charCats = charCats.filter((c) => c.total > 0);
  charCats = sortChars(charCats, sort, (c) => c.character.meta, (c) => c.displayName, (c) => c.total);
  const otherCats = facetIsActive(facet) ? [] : (data.categories || []).filter((c) => (!c.character || c.virtual) && matchQ(c) && (!facet.hasMods || c.total > 0));
  return { charCats, otherCats };
}

/** 「尚未建立資料夾的角色」 */
export function missingCharsOf(list = [], { q = '', sort = 'release', facet = EMPTY_FACET } = {}) {
  if (facet.hasMods) return [];
  const out = list.filter((c) => passFacet(facet, c.meta) && (!q || matchesQuery(`${c.name} ${c.nameTw} ${c.en}`, q)));
  return sortChars(out, sort === 'mods' ? 'release' : sort, (c) => c.meta, (c) => c.nameTw, () => 0);
}

/**
 * 右側 MOD 清單的篩選
 * filter：all / on / off / update（有更新）/ conflict（有衝突）
 * extra：{ updates: Map<path, info>, conflicts: Map<path, [...]> }
 */
/** 搜尋用的文字：名稱、分類、#標籤、備註，加上主程序給的角色英文名與繁簡寫法（小寫） */
function modText(m) {
  return `${m.name} ${m.category} ${m.categoryTw || ''} ${(m.tags || []).map((t) => `#${t}`).join(' ')} ${m.note || ''} ${m.searchText || ''}`.toLowerCase();
}

export function filterMods(mods = [], { category = ALL, filter = 'all', q = '', facet = EMPTY_FACET, visibleCatNames = null, updates = null, conflicts = null } = {}) {
  const narrowed = facetIsActive(facet) || facet.hasMods;
  const known = tagIndex(mods);
  return mods.filter((m) => {
    if (category !== ALL && m.category !== category) return false;
    if (category === ALL && narrowed && visibleCatNames && !visibleCatNames.has(m.category)) return false;
    if (filter === 'on' && !inGame(m)) return false;
    if (filter === 'off' && inGame(m)) return false;
    if (filter === 'update' && !updates?.get(m.path)?.hasUpdate) return false;
    if (filter === 'conflict' && !conflicts?.get(m.path)?.length) return false;
    if (q && !matchesQuery(modText(m), q, { tags: m.tags, known, names: [m.name, m.categoryTw] })) return false;
    return true;
  });
}

/**
 * 多選：點卡片時的新選取狀態
 * - 一般點擊：只切換這張
 * - Shift：從上一次點的卡片到這張，整段加入
 * @returns { selected: Set, anchor }
 */
export function nextSelection(selected, list, id, { shift = false, anchor = null } = {}) {
  const next = new Set(selected);
  if (shift && anchor != null) {
    const a = list.findIndex((m) => m.id === anchor);
    const b = list.findIndex((m) => m.id === id);
    if (a >= 0 && b >= 0) {
      const [from, to] = a < b ? [a, b] : [b, a];
      for (let i = from; i <= to; i++) next.add(list[i].id);
      return { selected: next, anchor };
    }
  }
  if (next.has(id)) next.delete(id); else next.add(id);
  return { selected: next, anchor: id };
}

// 啟用 / 停用只是改資料夾的 DISABLED_ 前綴（EFF 是在 mods / mods_disabled 之間搬），id（路徑）會變但還是同一個 MOD
export const stableKey = (p) => String(p).replace(/([\\/])mods_disabled(?=[\\/])/i, '$1mods').replace(/([\\/])DISABLED_?(?=[^\\/]*$)/i, '$1');

/** 重新掃描後找出同一個 MOD 現在的 id；找不到（刪掉或改名）回傳 null */
export function followId(id, mods) {
  if (id == null || mods.some((m) => m.id === id)) return id;
  const key = stableKey(id);
  return mods.find((m) => stableKey(m.id) === key)?.id ?? null;
}

/** 重新掃描後更新多選：剛啟用 / 停用的跟著換成新 id，被刪掉或改名的移除 */
export function pruneSelection(selected, mods) {
  if (!selected.size) return selected;
  const ids = new Set(mods.map((m) => m.id));
  if ([...selected].every((id) => ids.has(id))) return selected;
  return new Set([...selected].map((id) => followId(id, mods)).filter((id) => id != null));
}

/** 「只啟用這個」：同分類裡要停用的其他 MOD */
export function soloPlan(mods, mod) {
  return {
    disable: mods.filter((m) => m.category === mod.category && m.enabled && m.path !== mod.path).map((m) => m.path),
    enable: mod.enabled ? [] : [mod.path],
  };
}

/** 隨機換裝沒動到的分類（新角色、自己取名的資料夾） */
export const skippedNote = (r) => (r.skipped?.length
  ? `。${r.skipped.slice(0, 3).map((n) => `「${n}」`).join('、')}${r.skipped.length > 3 ? ` 等 ${r.skipped.length} 個` : ''}對不到圖鑑角色，沒有換；可以在側欄手動對應` : '');

/**
 * 預設組合和目前啟用狀態差多少
 * @returns { diff: 要改動幾個, missing: 組合裡已經找不到幾個 } | null（資料不足，不要顯示）
 */
export function presetDiff(preset, mods = []) {
  if (!Array.isArray(preset?.keys) || !mods.length || mods.some((m) => !m.key)) return null;
  const want = new Set(preset.keys);
  const have = new Set(mods.map((m) => m.key));
  return {
    diff: mods.filter((m) => m.enabled !== want.has(m.key)).length,
    missing: preset.keys.filter((k) => !have.has(k)).length,
  };
}

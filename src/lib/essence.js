// 終末地「武器基質詞條」：api.essenceGet() 的資料怎麼查（不碰畫面）

const key = (s) => String(s || '').trim();

/** 簡中名或繁中名 → 武器 */
export function indexWeapons(data) {
  const m = new Map();
  for (const w of data?.weapons || []) {
    if (key(w.tc)) m.set(key(w.tc), w);
  }
  // 簡中名最準，後放蓋掉前面的
  for (const w of data?.weapons || []) {
    if (key(w.cn)) m.set(key(w.cn), w);
  }
  return m;
}

/** 圖鑑的武器項目 → 基質資料 */
export const weaponFor = (index, item) => index.get(key(item?.zh)) || index.get(key(item?.name)) || null;

/** 詞條 id → 名稱（英文介面用英文；簡中由介面自動轉） */
export function termNames(data, lang) {
  const m = new Map();
  for (const slot of data?.slots || []) {
    for (const t of slot) m.set(String(t.id), (lang === 'en' && t.en) || t.tc);
  }
  return m;
}

/** 前瞻武器可能有還沒公布的詞條（null）：hidden，介面寫「未公布」 */
export const termsOf = (names, w) => (w?.terms || []).map((id, i) => (id == null ? { id: `?${i}`, name: '未公布', hidden: true } : { id: String(id), name: names.get(String(id)) })).filter((t) => t.name);
export const hasTerm = (w, id) => Boolean(w?.terms?.some((t) => String(t) === id));
/** 詞條在第幾欄（0–2） */
export const slotOf = (data, id) => (data?.slots || []).findIndex((s) => s.some((t) => String(t.id) === id));

/** 三個詞條完全相同的其他武器（詞條不足三個的不算） */
export function sameTerms(data, w) {
  if (w?.terms?.length !== 3 || w.terms.includes(null)) return [];
  const sig = (x) => x.terms.map(String).sort().join('|');
  const mine = sig(w);
  return (data?.weapons || []).filter((x) => x.id !== w.id && x.terms?.length === 3 && sig(x) === mine);
}

/** 每個地點刷得到哪幾把：Map(地點 id → [武器]) */
export function weaponsByPlace(data, weapons) {
  const m = new Map((data?.places || []).map((p) => [p.id, []]));
  for (const w of weapons) for (const i of w.places || []) m.get(data.places[i]?.id)?.push(w);
  return m;
}

export const placesOf = (data, w) => (w?.places || []).map((i) => data?.places?.[i]?.tc).filter(Boolean);

/** 武器是否可在指定地點（place.id）刷到 */
export const hasPlace = (data, w, placeId) => {
  if (!placeId || !w?.places?.length) return false;
  const idx = (data?.places || []).findIndex((p) => p.id === placeId);
  return idx >= 0 && w.places.includes(idx);
};

/**
 * 能刷到所有「刷得到的目標」的最少地點。由少到多試組合，同樣數量時取 placeIds 排前面的；
 * 有用的地點超過 20 個時組合太多，改用貪婪挑法。byPlace：weaponsByPlace() 的結果
 */
export function minimalPlaces(placeIds, byPlace) {
  const bits = new Map();
  const spots = [];
  let all = 0n;
  for (const id of placeIds) {
    let mask = 0n;
    for (const w of byPlace.get(id) || []) {
      if (!bits.has(w.id)) bits.set(w.id, 1n << BigInt(bits.size));
      mask |= bits.get(w.id);
    }
    if (mask) spots.push({ id, mask });
    all |= mask;
  }
  if (!all) return [];
  if (spots.length > 20) {
    const picked = [];
    let got = 0n;
    const count = (m) => m.toString(2).replace(/0/g, '').length;
    while (got !== all) {
      let best = spots[0];
      for (const s of spots) if (count(s.mask & ~got) > count(best.mask & ~got)) best = s;
      picked.push(best.id);
      got |= best.mask;
    }
    return picked;
  }
  const search = (from, left, got) => {
    if (!left) return got === all ? [] : null;
    for (let i = from; i <= spots.length - left; i++) {
      const rest = search(i + 1, left - 1, got | spots[i].mask);
      if (rest) return [spots[i].id, ...rest];
    }
    return null;
  };
  for (let n = 1; ; n++) {
    const hit = search(0, n, 0n);
    if (hit) return hit;
  }
}

/** 戰績裡角色裝備的武器 → 基質資料（不重複）。items：圖鑑武器，戰績名稱和資料表寫法不同時用它轉一手 */
export function ownWeapons(data, characters, items = []) {
  const index = indexWeapons(data);
  const byName = new Map();
  for (const it of items) for (const n of [it.name, it.zh]) if (key(n)) byName.set(key(n), it);
  const out = new Map();
  for (const c of characters || []) {
    const name = key(c.weapon?.name);
    if (!name) continue;
    const w = index.get(name) || weaponFor(index, byName.get(name));
    if (w) out.set(w.id, w);
  }
  return [...out.values()];
}

/** 武器 id → 正在裝備該武器的幹員名稱陣列（依戰績資料） */
export function weaponOwners(data, characters, items = []) {
  const index = indexWeapons(data);
  const byName = new Map();
  for (const it of items) for (const n of [it.name, it.zh]) if (key(n)) byName.set(key(n), it);
  const out = new Map();
  for (const c of characters || []) {
    const name = key(c.weapon?.name);
    const owner = key(c.name);
    if (!name || !owner) continue;
    const w = index.get(name) || weaponFor(index, byName.get(name));
    if (!w) continue;
    const list = out.get(w.id) || [];
    if (!list.includes(owner)) list.push(owner);
    out.set(w.id, list);
  }
  return out;
}

/** 養成清單裡的武器項目 → 基質武器清單（不重複；支援直接 id 或名稱比對） */
export function planWeapons(data, entries, items = []) {
  const byId = new Map((data?.weapons || []).map((w) => [w.id, w]));
  const index = indexWeapons(data);
  const byName = new Map();
  for (const it of items) for (const n of [it.name, it.zh]) if (key(n)) byName.set(key(n), it);
  const out = new Map();
  for (const e of entries || []) {
    if (e?.kind !== 'weapon' || e.off) continue;
    const w = byId.get(e.id) || index.get(key(e.name)) || weaponFor(index, byName.get(key(e.name)));
    if (w) out.set(w.id, w);
  }
  return [...out.values()];
}

/**
 * 依目前刷取地點計算「同地點還可順便鎖定」的武器（尚未設為目標，但在這些地點會掉落的候選武器）
 * - chosenPlaceIds 非空時看自選地點；否則看能涵蓋最多目前目標的最佳地點（若有同分則取同分集合）
 */
export function bonusAtPlaces(data, selectedIds, candidates, chosenPlaceIds = []) {
  if (!data?.places?.[0]?.id || !selectedIds?.length || !candidates?.length) return { places: [], weapons: [] };
  const sel = new Set(selectedIds);
  const targets = (data.weapons || []).filter((w) => sel.has(w.id));
  const byPlace = weaponsByPlace(data, targets);
  let activeIds = (chosenPlaceIds || []).filter((id) => byPlace.has(id));
  if (!activeIds.length) {
    let best = 0;
    for (const list of byPlace.values()) if (list.length > best) best = list.length;
    if (!best) return { places: [], weapons: [] };
    activeIds = [...byPlace.entries()].filter(([, list]) => list.length === best).map(([id]) => id);
  }
  const activePlaces = data.places.filter((p) => activeIds.includes(p.id));
  const seen = new Set();
  const weapons = [];
  for (const w of candidates) {
    if (!w || sel.has(w.id) || seen.has(w.id)) continue;
    if (activeIds.some((pid) => hasPlace(data, w, pid))) {
      seen.add(w.id);
      weapons.push(w);
    }
  }
  return { places: activePlaces, weapons };
}

/** 幹員詳情：找出戰績裡這位幹員正在裝備的武器 → { weapon, item, equipped } */
export function charEquippedWeapon(data, charItem, characters, items = []) {
  if (!data || !charItem || !characters?.length) return null;
  const names = new Set([charItem.name, charItem.zh, charItem.en].map((s) => key(s).toLowerCase()).filter(Boolean));
  const hit = characters.find((c) => names.has(key(c.name).toLowerCase()));
  const wName = key(hit?.weapon?.name);
  if (!wName) return null;
  const index = indexWeapons(data);
  const byName = new Map();
  for (const it of items) for (const n of [it.name, it.zh]) if (key(n)) byName.set(key(n), it);
  const item = byName.get(wName) || null;
  const weapon = index.get(wName) || (item ? weaponFor(index, item) : null);
  if (!weapon) return null;
  return { weapon, item, equipped: hit.weapon };
}

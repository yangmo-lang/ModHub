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

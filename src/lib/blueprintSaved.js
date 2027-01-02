// 跨來源個人藍圖收藏庫（藍圖庫、更多網站、跨服轉換、匯入清單都可收藏到這裡）
export const SAVED_KEY = 'modhub.blueprint.saved';
export const SAVED_MAX = 200;
const FAV_KEY = 'modhub.blueprint.favs'; // 舊版藍圖庫自己的 ★ 清單，現在只用來搬進收藏

export const guessRegion = (code) => (/^EF01/.test(String(code || '')) ? 'cn' : /^EFO01/.test(String(code || '')) ? 'global' : '');

/** 國際服是哪一個：亞服、歐美服（轉換要用）；不知道就沒有這個欄位 */
const serverOf = (...list) => { const server = list.find((s) => s === 'asia' || s === 'eu'); return server ? { server } : {}; };

const cleanEntry = (x) => {
  if (!x || typeof x.code !== 'string' || !x.code.trim()) return null;
  const code = x.code.trim();
  return {
    code,
    label: String(x.label || '').trim().slice(0, 80),
    tag: String(x.tag || '').trim().slice(0, 32),
    note: String(x.note || '').trim().slice(0, 200),
    region: x.region === 'cn' || x.region === 'global' ? x.region : guessRegion(code),
    ...serverOf(x.server),
    savedAt: Number(x.savedAt) > 0 ? Number(x.savedAt) : Date.now(),
    ...(Number(x.editedAt) > 0 && { editedAt: Number(x.editedAt) }), // 改過名稱、標籤、備註的時間：合併兩台電腦的收藏時看這個
  };
};

export function loadSaved() {
  try {
    const raw = JSON.parse(localStorage.getItem(SAVED_KEY) || '[]');
    if (!Array.isArray(raw)) return [];
    const seen = new Set();
    const out = [];
    for (const item of raw) {
      const c = cleanEntry(item);
      if (!c || seen.has(c.code)) continue;
      seen.add(c.code);
      out.push(c);
      if (out.length >= SAVED_MAX) break;
    }
    return out;
  } catch { return []; }
}

const listeners = new Set();
export function subscribeSaved(fn) {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

export function saveSaved(list) {
  const capped = list.slice(0, SAVED_MAX);
  localStorage.setItem(SAVED_KEY, JSON.stringify(capped));
  for (const fn of listeners) try { fn(capped); } catch {}
  return capped;
}

/** 加入或更新個人收藏；回傳 { list, added, full } */
export function addSaved({ code, label = '', tag = '', note = '', region = '', server = '' }) {
  const c = String(code || '').trim();
  if (!c) return { list: loadSaved(), added: false, full: false };
  const list = loadSaved();
  const idx = list.findIndex((x) => x.code === c);
  if (idx >= 0) {
    const prev = list[idx];
    list[idx] = {
      ...prev,
      label: prev.label || String(label || '').trim().slice(0, 80),
      tag: prev.tag || String(tag || '').trim().slice(0, 32),
      note: prev.note || String(note || '').trim().slice(0, 200),
      region: prev.region || (region === 'cn' || region === 'global' ? region : guessRegion(c)),
      ...serverOf(prev.server, server),
    };
    return { list: saveSaved(list), added: false, full: false };
  }
  if (list.length >= SAVED_MAX) return { list, added: false, full: true };
  const entry = cleanEntry({ code: c, label, tag, note, region, server, savedAt: Date.now() });
  return { list: saveSaved([entry, ...list]), added: true, full: false };
}

export function updateSaved(code, patch) {
  const list = loadSaved();
  const idx = list.findIndex((x) => x.code === code);
  if (idx < 0) return list;
  const cur = list[idx];
  list[idx] = {
    ...cur,
    ...(patch.label !== undefined && { label: String(patch.label).trim().slice(0, 80) }),
    ...(patch.tag !== undefined && { tag: String(patch.tag).trim().slice(0, 32) }),
    ...(patch.note !== undefined && { note: String(patch.note).trim().slice(0, 200) }),
    ...(patch.region !== undefined && (patch.region === 'cn' || patch.region === 'global') && { region: patch.region }),
    editedAt: Date.now(),
  };
  return saveSaved(list);
}

/** 舊 ★ 併進收藏。鍵留著不刪；取消收藏時也從裡面拿掉，所以每次呼叫都安全。回傳 { full } */
export function migrateFavs() {
  const favs = readFavs();
  if (!favs.length) return { full: false };
  const list = loadSaved();
  const have = new Set(list.map((x) => x.code));
  const fresh = [];
  for (const code of favs) {
    const c = cleanEntry({ code });
    if (!c || have.has(c.code)) continue;
    have.add(c.code);
    fresh.push(c);
  }
  const take = fresh.slice(0, SAVED_MAX - list.length);
  if (take.length) saveSaved([...list, ...take]);
  return { full: take.length < fresh.length };
}

function readFavs() {
  try {
    const list = JSON.parse(localStorage.getItem(FAV_KEY) || '[]');
    return Array.isArray(list) ? list.filter((x) => typeof x === 'string') : [];
  } catch { return []; }
}

/** 復原剛取消的收藏：放回原位置，連名稱、標籤、備註一起 */
export function restoreSaved(entry, index) {
  const list = loadSaved();
  const i = list.findIndex((x) => x.code === entry.code);
  if (i >= 0) list[i] = entry;
  else if (list.length >= SAVED_MAX) return { full: true };
  else list.splice(index, 0, entry);
  saveSaved(list);
  return { full: false };
}

export function removeSaved(code) {
  // 舊清單不拿掉的話，下次搬移又會把它加回來
  const favs = readFavs();
  if (favs.some((x) => x.trim() === code)) localStorage.setItem(FAV_KEY, JSON.stringify(favs.filter((x) => x.trim() !== code)));
  const list = loadSaved();
  const next = list.filter((x) => x.code !== code);
  return next.length === list.length ? list : saveSaved(next);
}

/** 匯入備份時合併兩份個人收藏，保留較新的時間並補齊空白欄位；超過上限時先留這台電腦的 */
export function mergeSaved(mine = [], incoming = []) {
  const byCode = new Map();
  for (const item of [...mine, ...incoming]) {
    const c = cleanEntry(item);
    if (!c) continue;
    const prev = byCode.get(c.code);
    if (!prev) { byCode.set(c.code, c); continue; }
    // 改過的比沒改過的優先，都改過就看誰晚改
    const newer = (c.editedAt || 0) !== (prev.editedAt || 0) ? ((c.editedAt || 0) > (prev.editedAt || 0) ? c : prev) : c.savedAt > prev.savedAt ? c : prev;
    const older = newer === c ? prev : c;
    byCode.set(c.code, {
      ...newer,
      savedAt: Math.max(newer.savedAt, older.savedAt),
      label: newer.label || older.label,
      tag: newer.tag || older.tag,
      note: newer.note || older.note,
      region: newer.region || older.region,
      ...serverOf(newer.server, older.server),
    });
  }
  const own = new Set(mine.map((x) => String(x?.code || '').trim()));
  const newest = (a, b) => b.savedAt - a.savedAt;
  return [...byCode.values()].sort((a, b) => own.has(b.code) - own.has(a.code) || newest(a, b)).slice(0, SAVED_MAX).sort(newest);
}

// 藍圖「匯入遊戲」的清單：藍圖庫、跨服轉換、更多網站都往這裡加，存在這台電腦
export const KEY = 'modhub.blueprint.importList';
export const MAX = 50;
// 和主程序（electron/maaend-import.cjs）認的一樣
const CODE_RE = /(?<![A-Za-z0-9])EFO?01[A-Za-z0-9]{8,60}(?![A-Za-z0-9])/g;

export const parseCodes = (text) => [...new Set(String(text || '').slice(0, 200000).match(CODE_RE) || [])];

/** 藍圖碼和它前面括號裡的名稱（攻略常寫成「[首墩准备]分享码EF01…」），不重複、照順序 */
export function parseItems(text) {
  const s = String(text || '').slice(0, 200000);
  const found = new Map();
  let last = 0;
  for (const m of s.matchAll(CODE_RE)) {
    // 只看同一行、上一個碼之後的文字；右括號和碼中間最多隔十來個字
    const before = s.slice(last, m.index).split('\n').pop();
    last = m.index + m[0].length;
    const label = /[[【「]([^[\]【】「」]{1,40})[\]】」][^[\]【】「」]{0,12}$/.exec(before)?.[1].trim() || '';
    if (!found.get(m[0])) found.set(m[0], label);
  }
  return [...found].map(([code, label]) => ({ code, label }));
}

export function loadList() {
  try {
    const list = JSON.parse(localStorage.getItem(KEY) || '[]');
    return Array.isArray(list) ? list.filter((x) => typeof x?.code === 'string').slice(0, MAX) : [];
  } catch { return []; }
}

const listeners = new Set();
export function subscribeImportList(fn) {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

export function saveList(list) {
  localStorage.setItem(KEY, JSON.stringify(list));
  for (const fn of listeners) try { fn(list); } catch {}
  return list;
}

/** 加到清單後面；重複的不加，超過上限的放不進去。codes 可以是字串或 { code, label }。回傳 { list, added, full } */
export function addCodes(codes, label = '') {
  const list = loadList();
  const have = new Set(list.map((x) => x.code));
  const fresh = [];
  for (const c of codes) {
    const x = typeof c === 'string' ? { code: c, label } : { code: c.code, label: c.label || label };
    if (have.has(x.code)) continue;
    have.add(x.code);
    fresh.push({ code: x.code, label: String(x.label || '') });
  }
  const take = fresh.slice(0, MAX - list.length);
  const next = saveList([...list, ...take]);
  return { list: next, added: take.length, full: take.length < fresh.length };
}

/** 轉換後把清單裡的舊碼原地換成新碼（名稱沿用原本的）；新碼本來就在清單裡就只拿掉舊的 */
export function replaceCode(oldCode, newCode, label = '') {
  const list = loadList();
  const i = list.findIndex((x) => x.code === oldCode);
  if (i < 0 || oldCode === newCode) return list;
  if (list.some((x) => x.code === newCode)) list.splice(i, 1);
  else list[i] = { code: newCode, label: list[i].label || String(label || '') };
  return saveList(list);
}

/** 改名清單裡指定藍圖碼的顯示名稱 */
export function renameItem(code, label) {
  const list = loadList();
  const i = list.findIndex((x) => x.code === code);
  if (i < 0) return list;
  list[i] = { ...list[i], label: String(label || '').trim().slice(0, 80) };
  return saveList(list);
}

/** 調整清單順序：把 fromIdx 移到 toIdx */
export function moveItem(fromIdx, toIdx) {
  const list = loadList();
  if (fromIdx < 0 || fromIdx >= list.length || toIdx < 0 || toIdx >= list.length || fromIdx === toIdx) return list;
  const [item] = list.splice(fromIdx, 1);
  list.splice(toIdx, 0, item);
  return saveList(list);
}

/** 加入並用提示訊息說明結果；回傳新的清單 */
export function addToList(showToast, codes, label) {
  const r = addCodes(codes, label);
  if (r.full) showToast(`匯入清單最多 ${MAX} 個，有些沒有加進去`, 'error');
  else showToast(r.added ? `已加入匯入清單（${r.list.length}）` : '清單裡已經有這個碼');
  return r.list;
}

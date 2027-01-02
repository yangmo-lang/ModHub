// 用拼音找中文名稱：hutao、ht 都找得到「胡桃」（pinyin-pro，MIT）
// 字典約 450 KB，點進搜尋框時才載入
let convert = null;
let loading = null;
const cache = new Map();
const MAX_LEN = 16; // 只給名稱用，整句話轉拼音沒有用
const MAX = 5000;

export function loadPinyin() {
  loading = loading || import('pinyin-pro').then((m) => { convert = m.pinyin; }).catch(() => { loading = null; });
  return loading;
}
/** 點進任何搜尋框就先載好，打完字時已經能用 */
export function preloadOnSearch(doc = document) {
  const h = (e) => {
    if (!e.target?.matches?.('input.search, input[type="search"], .search-wrap input, .palette input, [role="dialog"] input:not([type])')) return;
    doc.removeEventListener('focusin', h);
    loadPinyin();
  };
  doc.addEventListener('focusin', h);
}

function syllables(text) {
  const s = String(text || '');
  if (!s || s.length > MAX_LEN || !/\p{Script=Han}/u.test(s)) return null;
  if (cache.has(s)) return cache.get(s);
  const parts = convert(s, { toneType: 'none', type: 'array', v: true }).map((p) => p.toLowerCase());
  if (cache.size >= MAX) cache.clear();
  cache.set(s, parts);
  return parts;
}

/**
 * q 是不是其中一個名稱的拼音：全拼或首字母，要從一個字的開頭比起（不然打 an 會中一大半）
 * 只打兩個字母時要從名稱的第一個字比起
 */
export function pinyinHit(q, names) {
  if (!/^[a-z]{2,}$/.test(q)) return false;
  if (!convert) { loadPinyin(); return false; }
  return names.some((name) => {
    const p = syllables(name);
    if (!p) return false;
    for (let i = 0; i < (q.length > 2 ? p.length : 1); i++) {
      const rest = p.slice(i);
      if (rest.map((x) => x[0]).join('').startsWith(q) || rest.join('').startsWith(q)) return true;
    }
    return false;
  });
}

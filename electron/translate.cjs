// MOD 說明、標題與網頁文字翻譯成繁體中文
//
// - 裝了離線翻譯（local-translate.cjs）就在本機翻英文和日文；沒裝、或其他語言才用 Google
// - 已經是中文：本機用 opencc 把簡體的行轉繁體，不連網
// - 其他語言：送到 Google 翻譯的公開端點（translate.googleapis.com，client=gtx，免金鑰）
//   只送 MOD 網站上公開的說明文字，不含任何使用者資料
// - 翻譯前把圖鑑裡的角色英文名換成中文名（例如 Firefly → 流螢），避免被直譯
// - 結果快取在記憶體（同一段文字不重複翻譯）
const { UA, fetchWithTimeout } = require('./net.cjs');

const endpoint = (to) => `https://translate.googleapis.com/translate_a/single?client=gtx&sl=auto&tl=${to}&dt=t`;
const ENDPOINT = endpoint('zh-TW');
const CHUNK = 1800;
const cache = new Map();

// 說明文字用一般的簡→繁（台灣用字）；不用 characters.cjs 的 toTw（那個為了角色名把「裡」改成「里」）
// 轉換器和 characters.cjs 共用：字典每建一組要常駐十幾 MB
const { toTwText: s2tw, toCn: tw2s } = require('./characters.cjs');

/**
 * 只轉「看起來是簡體」的行：行內沒有繁體專用字、轉換後會改變。
 * 已是繁體的行原樣保留（避免「台」被改成「臺」之類）。Google 的 zh-TW 輸出偶爾有整句簡體，也靠這個修正。
 */
function toTraditional(text) {
  return String(text).split('\n').map((line) => (tw2s(line) === line && s2tw(line) !== line ? s2tw(line) : line)).join('\n');
}

/** 是否幾乎都是中文（不含日文假名、韓文） */
function isChinese(text) {
  const letters = text.replace(/[\s\d\p{P}\p{S}]/gu, '');
  if (!letters) return true;
  if (/[぀-ヿ가-힯]/.test(letters)) return false;
  const han = (letters.match(/\p{Script=Han}/gu) || []).length;
  return han / letters.length >= 0.6;
}

/** 依行切段，每段不超過 max 字（單行過長再硬切） */
function chunks(text, max = CHUNK) {
  const out = [];
  let cur = '';
  for (const line of text.split('\n')) {
    const parts = line.length > max ? line.match(new RegExp(`[\\s\\S]{1,${max}}`, 'g')) : [line];
    for (const p of parts) {
      if (cur && cur.length + 1 + p.length > max) { out.push(cur); cur = p; } else cur = cur ? `${cur}\n${p}` : p;
    }
  }
  if (cur || !out.length) out.push(cur);
  return out;
}

const escapeRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

// 和一般英文單字相同的角色名：說明裡多半是原本的意思（Sunday = 星期日、trigger = 觸發），
// 只有這個 MOD 本身就是該角色（primary）時才換成角色名
const AMBIGUOUS = new Set([
  'sunday', 'robin', 'blade', 'jade', 'hook', 'cipher', 'saber', 'archer', 'sparkle',
  'grace', 'lighter', 'trigger', 'alice', 'rover', 'encore', 'ember', 'catcher', 'fluorite', 'arclight', 'gaming', 'amber', 'seed',
]);

/**
 * 角色英文名 → 中文名（長的先換，避免 "March 7th" 被 "March" 搶先；前後不能接英數字）
 * glossary 項目：{ en, zh, primary? }；primary = 這個 MOD 所屬的角色
 */
function applyGlossary(text, glossary) {
  const pairs = (glossary || [])
    .filter((g) => g && g.en && g.zh && g.en.length >= 3 && !/[{}<>]/.test(g.en))
    .filter((g) => g.primary || !AMBIGUOUS.has(g.en.trim().toLowerCase()))
    .sort((a, b) => b.en.length - a.en.length);
  if (!pairs.length) return text;
  const map = new Map(pairs.map((g) => [g.en.toLowerCase(), g.zh]));
  const re = new RegExp(`(?<![A-Za-z0-9_])(${pairs.map((g) => escapeRe(g.en)).join('|')})(?![A-Za-z0-9_])`, 'gi');
  return text.replace(re, (m) => map.get(m.toLowerCase()) || m);
}

const delay = (ms) => new Promise((r) => setTimeout(r, ms));

async function googleTranslate(text, fetchImpl, retryDelay = 1500, to = 'zh-TW') {
  const send = () => fetchWithTimeout(endpoint(to), {
    method: 'POST',
    headers: { 'User-Agent': UA, 'Content-Type': 'application/x-www-form-urlencoded;charset=UTF-8' },
    body: new URLSearchParams({ q: text }).toString(),
  }, { timeoutMs: 15000, fetchImpl });
  let r = await send();
  // 偶爾會回 429：釋放回應體並依 Retry-After 等一下再試一次
  if (r.status === 429) {
    r.body?.cancel?.().catch?.(() => {});
    const ra = Number(r.headers?.get?.('retry-after'));
    const waitMs = Number.isFinite(ra) && ra > 0 ? Math.min(ra * 1000, 5000) : retryDelay;
    await delay(waitMs);
    r = await send();
  }
  if (!r.ok) {
    r.body?.cancel?.().catch?.(() => {});
    throw new Error(r.status === 429 ? '翻譯服務暫時限制請求，請稍後再試' : `翻譯失敗 HTTP ${r.status}`);
  }
  const j = await r.json();
  if (!Array.isArray(j?.[0])) throw new Error('翻譯服務回應格式改變');
  return { text: j[0].map((s) => (Array.isArray(s) ? s[0] || '' : '')).join(''), lang: typeof j[2] === 'string' ? j[2] : '' };
}

/** 幾乎都是英文字母：英文介面不用再翻 */
function isLatin(text) {
  const letters = text.match(/\p{L}/gu) || [];
  return !letters.length || letters.filter((c) => /[A-Za-z]/.test(c)).length / letters.length >= 0.95;
}

/**
 * 翻譯一段純文字；to：'zh-TW'（簡中介面也用這個，顯示時再轉簡體）或 'en'
 * @returns {{ text, lang, engine: 'opencc' | 'google' | 'none' }}
 */
async function translate(text, { glossary, fetchImpl = fetch, retryDelay, to = 'zh-TW' } = {}) {
  const src = String(text || '');
  if (!src.trim()) return { text: src, lang: '', engine: 'none' };
  const en = to === 'en';
  if (en && isLatin(src)) return { text: src, lang: 'en', engine: 'none' };
  if (!en && isChinese(src)) return { text: toTraditional(src), lang: 'zh', engine: 'opencc' };
  const prepared = en ? src : applyGlossary(src, glossary);
  const key = `${to}|${prepared}`;
  if (cache.has(key)) return cache.get(key);
  let lang = '';
  const out = [];
  for (const c of chunks(prepared)) {
    if (!c.trim()) { out.push(c); continue; }
    const r = await googleTranslate(c, fetchImpl, retryDelay, to);
    out.push(r.text);
    lang = lang || r.lang;
  }
  const result = { text: en ? out.join('\n') : toTraditional(out.join('\n')), lang, engine: 'google' };
  if (cache.size > 300) cache.delete(cache.keys().next().value);
  cache.set(key, result);
  return result;
}

// ---------- 離線翻譯 ----------

// 也用英文字母的其他語言（西、葡、法、德、印尼…）：看常用的小字哪邊多
const EN_WORDS = /\b(?:the|and|to|of|is|are|in|for|with|you|this|that|it|on|if|not|by|from|your)\b/gi;
const OTHER_WORDS = /\b(?:de|la|el|los|las|que|para|con|por|una?|del|y|e|o|os|um|uma|com|não|nao|se|les|des|et|pour|avec|le|und|der|die|das|mit|ist|nicht|yang|dan|untuk|di|dengan|ini|il|che|per|non)\b/gi;
const otherLatin = (text) => { const other = (text.match(OTHER_WORDS) || []).length; return other >= 2 && other > (text.match(EN_WORDS) || []).length; };

/** 原文是哪一種語言：'zh' | 'ja' | 'en' | ''（其他語言離線翻不了）。hint：網頁標的語言，只有漢字的日文要靠它 */
function langOf(text, hint = '') {
  if (/[぀-ヿ]/.test(text)) return 'ja';
  if (/[가-힯]/.test(text)) return '';
  if (/\p{Script=Han}/u.test(text)) return /^ja/i.test(hint) ? 'ja' : 'zh';
  const letters = text.match(/\p{L}/gu) || [];
  return letters.length && isLatin(text) && !otherLatin(text) ? 'en' : '';
}

// 翻了反而看不懂的：工具、資料夾、檔案類型照原樣
const KEEP = ['Mods', 'ShaderFixes', '3DMigoto', 'XXMI', 'GIMI', 'SRMI', 'ZZMI', 'WWMI', 'EFMI', 'RabbitFX', 'Blender', 'Patreon', 'Discord', 'GameBanana', 'Nexus', 'DISABLED', 'd3dx_user.ini', 'NSFW', 'SFW', 'UI', 'HUD']
  .map((x) => ({ src: x, zh: x, cased: true })).concat([{ src: 'mods', zh: 'MOD' }, { src: 'mod', zh: 'MOD' }]);

/**
 * 名詞先換成 X1、X2 這種代號再翻，翻完換回來：角色名、遊戲名詞直接交給引擎會被直譯（Firefly → 螢火蟲）
 * @param terms [{ src, zh, cased? }]
 */
function createMask(terms) {
  const map = new Map();
  for (const t of terms) { const k = t.cased ? t.src : t.src.toLowerCase(); if (t.src && t.zh && !map.has(k)) map.set(k, t.zh); }
  const words = [...map.keys()].sort((a, b) => b.length - a.length);
  const alt = (list) => list.map((w) => (/^[A-Za-z0-9]/.test(w) ? '(?<![A-Za-z0-9_])' : '') + escapeRe(w) + (/[A-Za-z0-9]$/.test(w) ? '(?![A-Za-z0-9_])' : '')).join('|');
  const re = words.length ? new RegExp(alt(words), 'gi') : null;
  const find = (m) => map.get(m) ?? map.get(m.toLowerCase());
  return {
    /** 整句就是一個名詞 */
    exact: (s) => find(s.trim()),
    hide(text, used) {
      if (!re) return text;
      return text.replace(re, (m) => {
        const zh = find(m);
        if (zh === undefined) return m; // 大小寫要一樣的
        let i = used.list.indexOf(zh);
        if (i < 0) i = used.list.push(zh) - 1;
        return `${used.tag}${i + 1}`;
      });
    },
  };
}
// 網址、路徑、檔名：整段用代號蓋住，翻完原封不動放回去
const RAW = /(?:https?:\/\/|www\.)[^\s<>"'，。、！？（）「」『』【】]+|[A-Za-z]:\\[^\s<>"'|，。、（）「」]*|[\w.%~-]+(?:\\[\w.%~-]+)+|[\w.+-]+@[\w-]+\.[\w.-]+|(?<![\w.])[\w-]+(?:\.[\w-]+)*\.(?:ini|dds|zip|7z|rar|exe|dll|txt|json|png|jpg|jpeg|webp|gif|buf|ib|vb|hlsl|blend|py|com|net|org|gg|io|dev|jp)(?!\w)(?:\/[^\s<>"'，。、（）]*)?/gi;
function hideRaw(text, used) {
  return text.replace(RAW, (m) => {
    const end = /[.,!?;:)\]]*$/.exec(m)[0];
    return `${used.tag}${used.list.push({ raw: m.slice(0, m.length - end.length) })}${end}`;
  });
}
const RAW_AT = 0xe000; // 排標點、轉繁體時先用一個私用字元代替
const putRaw = (text, used) => text.replace(/[\ue000-\uf8ff]/g, (c) => used.list[c.charCodeAt(0) - RAW_AT]?.raw ?? c);
/** 代號用原文裡沒有的字母 */
const tagFor = (text) => ['X', 'Z', 'Q', 'XQ', 'ZX'].find((t) => !new RegExp(`${t}\\d`, 'i').test(text)) || 'XZQ';
/** 換回名詞；有代號不見了回 null（那一句翻壞了） */
function reveal(text, used) {
  const seen = new Set();
  const out = text.replace(new RegExp(`\\s*${used.tag}\\s?(\\d+)\\s*`, 'gi'), (m, n) => { const zh = used.list[n - 1]; if (zh === undefined) return m; seen.add(Number(n)); if (zh.raw !== undefined) return ` ${String.fromCharCode(RAW_AT + Number(n) - 1)} `; return /^[\x00-\x7f]+$/.test(zh) ? ` ${zh} ` : zh; });
  return used.list.every((_, i) => seen.has(i + 1)) ? out : null;
}
/** 引擎用半形標點，中文句子裡改成全形 */
const zhPunct = (s) => s.replace(/(?<=[\p{Script=Han}）」』])\s*([,;:?!])\s*|([,;:?!])\s*(?=\p{Script=Han})/gu, (_m, a, b) => ({ ',': '，', ';': '；', ':': '：', '?': '？', '!': '！' }[a || b])).replace(/ {2,}/g, ' ').trim();

/**
 * 用離線翻譯翻好幾段文字（保留換行）。翻不了的（語言不支援、沒裝那個模型）那一項是 null
 * @param o { engine: local-translate 的 { installed, run }, terms: { en: [...], ja: [...] }, hint, extra: 每段各自多認的名詞（和 texts 對齊） }
 */
async function translateLocal(texts, { engine, terms = {}, hint = '', extra = [] }) {
  const masks = { en: createMask([...(terms.en || []), ...KEEP]), ja: createMask([...(terms.ja || []), ...KEEP]) };
  const out = new Array(texts.length).fill(null);
  const lines = []; // { at, n, lead, text, used, lang }
  const parts = [];
  for (const [at, raw] of texts.entries()) {
    const src = String(raw || '');
    const lang = langOf(src, hint);
    if (!src.trim()) { out[at] = src; continue; }
    if (lang === 'zh') { out[at] = toTraditional(src); continue; }
    if (!lang || !engine.installed('en') || (lang === 'ja' && !engine.installed('ja'))) continue;
    const mine = createMask(extra[at] || []); // 先認這個 MOD 自己的角色，再認共用的（共用的有兩千多個，不能每段重建）
    parts[at] = src.split('\n');
    for (const [n, line] of parts[at].entries()) {
      const [, lead, text, tail] = /^(\s*(?:[-*•・·#>]+\s+)?)([\s\S]*?)(\s*)$/.exec(line);
      if (!/\p{L}/u.test(text)) continue;
      const whole = mine.exact(text) ?? masks[lang].exact(text);
      if (whole !== undefined) { parts[at][n] = lead + whole + tail; continue; }
      const used = { tag: tagFor(text), list: [] };
      const hidden = masks[lang].hide(mine.hide(hideRaw(text, used), used), used);
      // 蓋完就沒有別的字了（整行是網址）：不用翻
      if (!/\p{L}/u.test(hidden.replace(new RegExp(`${used.tag}\\d+`, 'g'), ''))) { if (used.list.some((x) => x.raw === undefined)) parts[at][n] = lead + putRaw(reveal(hidden, used), used).trim() + tail; continue; }
      lines.push({ at, n, lead, tail, src: text, lang, used, text: hidden });
    }
    out[at] = '';
  }
  // 日文先翻成英文；英文裡再認一次名詞
  const ja = lines.filter((l) => l.lang === 'ja');
  if (ja.length) {
    const en = await engine.run('ja', ja.map((l) => l.text));
    ja.forEach((l, i) => { l.text = masks.en.hide(en[i], l.used); });
  }
  const zh = lines.length ? await engine.run('en', lines.map((l) => l.text)) : [];
  const broken = [];
  lines.forEach((l, i) => { l.zh = reveal(zh[i], l.used); if (l.zh === null) { if (l.used.list.some((x) => x.raw !== undefined)) l.zh = l.src; else broken.push(l); } }); // 有網址的那句寧可不翻
  // 代號翻不見了：那一句不換名詞，照原文再翻一次
  if (broken.length) {
    const again = broken.filter((l) => l.lang === 'ja');
    const en = again.length ? await engine.run('ja', again.map((l) => l.src)) : [];
    const redo = await engine.run('en', broken.map((l) => (l.lang === 'ja' ? en[again.indexOf(l)] : l.src)));
    broken.forEach((l, i) => { l.zh = redo[i]; });
  }
  for (const l of lines) parts[l.at][l.n] = l.lead + (l.zh === l.src ? l.src : putRaw(toTraditional(zhPunct(l.zh)), l.used)) + l.tail;
  for (const at of parts.keys()) if (parts[at]) out[at] = parts[at].join('\n');
  return out;
}

/** MOD 資料夾、檔案名稱 → 適合翻譯的句子：FireflyBikini_v2.1 → Firefly Bikini；不像英文或日文的回 '' */
function nameToText(name) {
  const s = String(name || '').replace(/^DISABLED[_\s]?/i, '').replace(/\.(zip|7z|rar)$/i, '')
    .replace(/^Key(?=[A-Z_\s])/, '').replace(/[_+]+|(?<=\w)-(?=\w)/g, ' ').replace(/([a-z])([A-Z])/g, '$1 $2').replace(/([A-Z]+)([A-Z][a-z])/g, '$1 $2')
    .replace(/[([【]?\bv(?:er(?:sion)?)?\.?\s?\d+(?:\.\d+)*[a-z]?\b[)\]】]?/gi, ' ').replace(/\s+\d+(?:\.\d+)*\s*$/, '').replace(/\s{2,}/g, ' ').trim();
  return langOf(s) === 'zh' || (s.match(/\p{L}/gu) || []).length < 3 ? '' : s;
}

const clearCache = () => cache.clear();
const isAmbiguous = (en) => AMBIGUOUS.has(String(en).trim().toLowerCase());
module.exports = { isAmbiguous, translateLocal, createMask, langOf, nameToText, isLatin, translate, isChinese, chunks, applyGlossary, toTraditional, clearCache, ENDPOINT, AMBIGUOUS };

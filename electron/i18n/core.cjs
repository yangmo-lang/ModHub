// 介面翻譯的核心（主程序與介面共用；介面由 Vite 轉成 ES 模組，見 vite.config.js）
//
// 程式裡一律用原本的繁體中文，比對、存檔都不受語言影響；只有「要顯示的那一刻」才翻譯。
//   英文：整句查翻譯檔（en.json），帶變數的句子用 {0} {1} 當鍵，例如「今天完成 {0} 項」
//   簡中：字表加台灣用語對照（t2s.json），不用逐句翻
// 翻不到就顯示原文，不會出現空白或代號。

const CJK = /[\u3400-\u9fff]/;
const CJK_ALL = /[\u3400-\u9fff]/g;
// 路徑與網址不翻：翻了就不是真的那個檔案
const RAW = /「[A-Za-z]:\\[^」]*」|[A-Za-z]:\\[^，；。「」\n]*|https?:\/\/\S+/g;
/** 整段就是一個路徑（可以有空格、括號） */
const isPath = (s) => /^\s*[A-Za-z]:\\[^，；。\n「」]*$/.test(s);
const QUOTED = /「([^「」]*)」/g;
const SEPARATOR = /(\s*[，、；：。·｜|（）「」！？…\n]\s*)/;
const PUNCTUATION = { '，': ', ', '、': ', ', '；': '; ', '：': ': ', '。': '. ', '（': ' (', '）': ')', '「': '“', '」': '”', '！': '! ', '？': '? ', '｜': ' | ' };
const punct = (s) => (/^\s*[·|…\n]/.test(s) ? s : [...s].map((c) => PUNCTUATION[c] ?? c).join(''));
const count = (s, c) => s.split(c).length;
const balanced = (s) => count(s, '「') === count(s, '」') && count(s, '（') === count(s, '）');
const MAX_CACHE = 20000;
const MAX_SPAN = 12; // 一次最多試幾段（奇數位是標點）

const escapeRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
// 變數後面接的是單位：一定是數字。不限制的話「成功 {1} 項」會把「3 項、失敗 1」整段吃進去，翻成全部成功
const UNIT = /^\s*(項|個(?!人)|抽|天(?!賦)|次(?!數)|份(?!量)|張|筆|組(?!合)|小時|分鐘|秒)/;
const NUMBER = '([\\d.,:/%+×~–-]*)';
/** 「今天完成 {0} 項」→ { re, order, anchor }；沒有中文的句型不拿來比對，只有一個字的（{0} 個）變數一定要是數字，不然會誤中 */
function compile(key) {
  const parts = key.split(/\{(\d+)\}/);
  if (parts.length < 3) return null;
  const texts = parts.filter((_, i) => i % 2 === 0);
  const weight = (texts.join('').match(CJK_ALL) || []).length;
  if (!weight) return null;
  const anchor = texts.reduce((a, b) => (b.length > a.length ? b : a), '');
  const holes = parts.map((p, i) => (i % 2 ? i : -1)).filter((i) => i > 0);
  // 分號、換行隔開的是另一件事：句型本身沒有的話，變數不能跨過去
  // 接在別句後面的片段（「、沒執行 {0}」）：變數也不能跨到下一個片段
  const stop = [...'；\n'].filter((c) => !key.includes(c)).concat(/^[，、；]/.test(key) ? key[0] : []);
  const text = `[^${stop.map((c) => (c === '\n' ? '\\n' : c)).join('') || '\\0'}]*?`;
  const units = holes.some((i) => UNIT.test(parts[i + 1]));
  const loose = weight > 1 || (units && /[A-Za-z]{2}/.test(texts.join(''))); // 「{0} {1} 個 MOD{2}」
  // 兩個變數緊接著時分不出界線：前一個是數字開頭就只拿數字（「今天成功 {0}{1}」的 {0} 是次數）
  const group = (i) => (!loose || UNIT.test(parts[i + 1]) ? NUMBER : i + 2 < parts.length && !parts[i + 1] ? `(\\d[\\d.,/%]*|${text})` : `(${text})`);
  return {
    key, weight, anchor, order: holes.map((i) => Number(parts[i])),
    quoted: holes.map((i) => parts[i - 1].endsWith('「') && parts[i + 1].startsWith('」')),
    edge: holes.map((i) => (i === 1 && !parts[0]) || (i === parts.length - 2 && !parts[i + 1])), // 在句首或句尾：最容易吃到隔壁那一句
    re: new RegExp(`^${parts.map((p, i) => (i % 2 ? group(i) : escapeRe(p))).join('')}$`),
  };
}
/** 前面已經有空白時，變數開頭的空白不要重複 */
const fill = (text, args) => {
  const out = text.replace(/\{(\d+)\}/g, (_, i, at) => { const v = String(args[Number(i)] ?? ''); return text[at - 1] === ' ' ? v.trimStart() : v; });
  return /^\{\d+\}[:;,]/.test(text) ? out.replace(/^[:;,]\s*/, '') : out; // 開頭的變數是空的：不要留下孤單的標點
};

/**
 * @param lang 'zh-TW' | 'zh-CN' | 'en'
 * @param data 英文：{ 繁中: 英文 }；簡中：{ phrases: { 繁: 簡 }, chars: { 繁: 簡 } }
 */
function createTranslator(lang, data = {}) {
  if (lang === 'zh-TW' || !lang) return { lang: 'zh-TW', t: (s) => s, addNames() {} };
  const cache = new Map();
  const remember = (s, out) => { if (cache.size >= MAX_CACHE) cache.clear(); cache.set(s, out); return out; };

  if (lang === 'zh-CN') {
    const { phrases = {}, chars = {}, quoted = [] } = data;
    const ui = new Set(quoted); // 介面自己會放進引號的字（按鈕、分頁名稱）；其他引號裡的是使用者取的名字，不能動
    const words = Object.keys(phrases).sort((a, b) => b.length - a.length);
    const re = words.length ? new RegExp(words.map(escapeRe).join('|'), 'g') : null;
    const plain = (s) => {
      const conv = (x) => [...x].map((c) => chars[c] || c).join('');
      if (!re) return conv(s);
      let out = '';
      let at = 0;
      for (const m of s.matchAll(re)) { out += conv(s.slice(at, m.index)) + phrases[m[0]]; at = m.index + m[0].length; }
      return out + conv(s.slice(at));
    };
    const t = (s) => {
      if (typeof s !== 'string' || !CJK.test(s) || isPath(s)) return s;
      const hit = cache.get(s);
      if (hit !== undefined) return hit;
      const keep = [...s.matchAll(RAW), ...[...s.matchAll(QUOTED)].filter((m) => !ui.has(m[1]))].sort((a, b) => a.index - b.index);
      let out = '';
      let at = 0;
      for (const m of keep) { if (m.index < at) continue; out += plain(s.slice(at, m.index)) + m[0]; at = m.index + m[0].length; }
      return remember(s, out + plain(s.slice(at)));
    };
    return { lang, t, addNames() {} };
  }

  const names = new Map(); // 遊戲裡的名稱（角色、武器）：圖鑑有英文名
  // 接在別句後面的片段，鍵是連標點一起的（「，Shift+點只啟用這個」「、沒執行 {0}」）：拆開後沒有標點，也要對得到
  const dict = { ...data };
  for (const k of Object.keys(data)) if (/^[，、；：]/.test(k) && data[k.slice(1)] === undefined) dict[k.slice(1)] = data[k].replace(/^[\s,;:]+/, '');
  const patterns = Object.keys(dict).filter((k) => k.includes('{0}')).map(compile).filter(Boolean).sort((a, b) => b.weight - a.weight || b.key.length - a.key.length);
  const exact = (s) => dict[s] || names.get(s);
  /** 短句型的變數裡還有頓號、逗號：多半是把後面另一件事也吃進來了（「啟用 {0}」對到「啟用 3 個、停用 2 個」） */
  const greedy = (p, m) => p.quoted.some((q, i) => !q && (p.weight <= 4 || p.edge[i]) && /[、，]/.test(m[i + 1]) && !isPath(m[i + 1]));
  /** 句型裡的變數：引號裡的是名字，只認遊戲角色名；路徑原樣 */
  const argOf = (v, quoted, depth) => (quoted ? names.get(v) ?? v : isPath(v) ? v : lookup(v, depth + 1));
  /** 不拆開、而且要整串都翻完才算 */
  function whole(s, depth) {
    if (--budget < 0) return null;
    const hit = exact(s.trim());
    if (hit !== undefined) return hit;
    for (const p of patterns) {
      const m = s.includes(p.anchor) && p.weight > 1 && p.re.exec(s);
      if (!m || greedy(p, m)) continue;
      const args = [];
      // 引號裡的名字、路徑本來就可能是中文，不算沒翻完
      if (p.order.every((n, i) => { args[n] = argOf(m[i + 1], p.quoted[i], depth); return args[n] != null && (p.quoted[i] || isPath(m[i + 1]) || !CJK.test(args[n])); })) return fill(dict[p.key], args);
    }
    return null;
  }
  let budget = 0; // 一句最多試這麼多次：又長又重複的文字寧可少翻一段，也不能卡住畫面
  function lookup(s, depth) {
    if (!CJK.test(s) || isPath(s)) return s;
    const lead = /^\s*/.exec(s)[0];
    const tail = /\s*$/.exec(s)[0];
    const body = s.slice(lead.length, s.length - tail.length || undefined);
    const hit = exact(body);
    if (hit !== undefined) return lead + hit + tail;
    if (depth > 4 || --budget < 0) return null;
    // 同一句可能有好幾種拆法（句型、標點、空白）：留下中文最少的那個，全翻完就不用再試
    let best = null;
    let left = Infinity;
    // own：本來就該留著的中文字數（使用者取的名字、路徑）；doubt：可能吃太多，有別的拆法一樣翻得完就讓給它
    const offer = (out, own = 0, doubt = false) => {
      const n = (out.match(CJK_ALL) || []).length - own + (doubt ? 0.5 : 0);
      if (n < left) { best = out; left = n; }
      return left === 0;
    };
    for (const p of patterns) {
      if (!body.includes(p.anchor)) continue;
      const m = p.re.exec(body);
      if (!m) continue;
      const args = [];
      p.order.forEach((n, i) => { args[n] = argOf(m[i + 1], p.quoted[i], depth) ?? m[i + 1]; });
      const own = p.order.reduce((sum, n, i) => sum + (p.quoted[i] || isPath(m[i + 1]) ? (String(args[n]).match(CJK_ALL) || []).length : 0), 0);
      if (offer(fill(dict[p.key], args), own, greedy(p, m))) return lead + best + tail;
    }
    // 句尾多一個句號：去掉再查整句（裡面有使用者取的名字時，下面照標點拆會放棄）
    if (body.endsWith('。')) {
      const v = lookup(body.slice(0, -1), depth + 1);
      if (v != null && offer(`${v}.`)) return lead + best + tail;
    }
    // 「名稱：一整句訊息」：名稱可能是 MOD，訊息要整句翻
    const colon = body.indexOf('：');
    if (colon > 0 && colon < 60 && !/[，；。\n]/.test(body.slice(0, colon))) {
      const rest = lookup(body.slice(colon + 1), depth + 1);
      if (rest != null && offer(`${lookup(body.slice(0, colon), depth + 1) ?? body.slice(0, colon)}: ${rest.trimStart()}`)) return lead + best + tail;
    }
    // 由幾段拼起來的句子：先照標點拆，再照空白拆，一段一段查
    for (const [by, mark] of [[SEPARATOR, punct], [/(\s+)/, (x) => x]]) {
      const segs = body.split(by);
      if (segs.length < 3) continue;
      let done = 0;
      const out = [];
      for (let i = 0; i < segs.length; i++) {
        if (i % 2) { out.push(mark(segs[i])); continue; }
        // 句子本身可能就有逗號、冒號：從最長的一串開始試，能整串翻完的就不拆
        for (let j = Math.min(segs.length - 1, i + MAX_SPAN); j >= i; j -= 2) {
          const part = segs.slice(i, j + 1).join('');
          if (j === segs.length - 1 && i === 0) continue; // 就是整句，前面試過了
          if (j > i && !balanced(part)) continue; // 引號、括號只切到一半的不算一句
          if (!part || !CJK.test(part)) { if (j === i) out.push(part); continue; }
          const v = j === i ? lookup(part, depth + 1) : whole(part, depth + 1);
          if (v == null) { if (j === i) out.push(part); continue; }
          out.push(v);
          done++;
          i = j;
          break;
        }
      }
      if (done && offer(out.join('').trim())) break;
    }
    return best === null ? null : lead + best + tail;
  }
  const t = (s) => {
    if (typeof s !== 'string' || !CJK.test(s) || isPath(s)) return s;
    const hit = cache.get(s);
    if (hit !== undefined) return hit;
    budget = 300;
    return remember(s, lookup(s, 0) ?? s);
  };
  return {
    lang, t,
    /** 編譯時就知道是整句的（JSX 裡的文字）：直接用鍵查，不必比對 */
    phrase: (key) => { const k = key.trim(); const v = data[k]; return v ? key.replace(k, () => v) : null; }, // 前後空白要留著
    addNames(list) {
      let added = false;
      for (const [zh, en] of list || []) if (zh && en && CJK.test(zh) && !CJK.test(en) && !names.has(zh)) { names.set(zh, en); added = true; }
      if (added) cache.clear();
    },
  };
}

module.exports = { createTranslator, compile, fill, CJK, LANGS: ['zh-TW', 'zh-CN', 'en'] };

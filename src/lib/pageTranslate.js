// 內嵌網頁的翻譯：在網頁裡收集文字、換上譯文。這裡的函式都是送進 <webview> 執行的，不能用外面的變數
//
// - 只換文字，不動連結、按鈕與版面；藍圖碼、程式碼、輸入框跳過
// - 句子中間有粗體的整句一起翻（譯文放在第一段，其他段清空），還原時各放各的
// - 先翻畫面上看得到的，其他的捲到附近才翻

/** 收集還沒翻的文字：{ lang, items: [{ id, text }] } */
function collect(max) {
  const S = (window.__mhTr = window.__mhTr || { seq: 0, byNode: new WeakMap(), all: new Map() });
  const SKIP = 'script,style,noscript,code,pre,textarea,input,select,svg,rt,[contenteditable="true"],[translate="no"],.notranslate';
  const BOLD = /^(?:B|STRONG|EM|I|U|MARK|FONT)$/;
  const plain = (n) => n.nodeType === 3 || (n.nodeType === 1 && BOLD.test(n.tagName) && [...n.childNodes].every(plain));
  // 拿掉的內容可能再放回來（切換分頁），還原時要用；太多才清
  if (S.all.size > 5000) for (const [id, x] of S.all) if (!x.nodes.some((n) => n.isConnected)) S.all.delete(id);
  // 這段文字所在的整句：前後相連的文字與粗體
  const sentence = (node) => {
    let top = node;
    while (top.parentElement && plain(top.parentElement)) top = top.parentElement;
    while (top.previousSibling && plain(top.previousSibling)) top = top.previousSibling;
    const out = [];
    const add = (n) => { if (n.nodeType === 3) out.push(n); else n.childNodes.forEach(add); };
    for (; top && plain(top); top = top.nextSibling) add(top);
    return out;
  };
  const items = [];
  const done = new Set();
  const h = window.innerHeight;
  const walk = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  for (let n = walk.nextNode(); n && items.length < max; n = walk.nextNode()) {
    if (done.has(n) || !/\S/.test(n.nodeValue)) continue;
    const known = S.byNode.get(n);
    const same = known && known.nodes.every((x, i) => x.nodeValue === known.now[i]);
    if (same && !(known.hold && Date.now() - known.at > 5000)) continue; // 翻過（或翻不了），內容也沒變
    let times = 0;
    if (known && !same) {
      // 網頁改了其中一段：其他段先放回原文，不然那些字就不見了
      known.nodes.forEach((x, i) => { if (x.nodeValue === known.now[i]) x.nodeValue = known.orig[i]; });
      // 倒數計時之類一直變的字：停下來五秒後才翻
      times = Date.now() - known.at < 5000 ? known.times + 1 : 0;
      if (times > 4) { known.orig = known.nodes.map((x) => x.nodeValue); known.now = known.orig.slice(); known.at = Date.now(); known.hold = true; known.times = times; continue; }
    }
    if (known) S.all.delete(known.id);
    if (!/\S/.test(n.nodeValue)) continue;
    const el = n.parentElement;
    if (!el || el.closest(SKIP)) continue;
    const r = el.getBoundingClientRect();
    if ((!r.width && !r.height) || r.bottom < -h / 2 || r.top > h * 1.5) continue;
    const nodes = sentence(n);
    nodes.forEach((x) => done.add(x));
    const orig = nodes.map((x) => x.nodeValue);
    const text = orig.join('').replace(/^pre/.test(getComputedStyle(el).whiteSpace) ? /[^\S\n]+/g : /\s+/g, ' ').trim();
    if (!/\p{L}/u.test(text) || /EFO?\d{2}/.test(text)) continue;
    const rec = { id: ++S.seq, nodes, orig, now: orig.slice(), at: Date.now(), times, hold: false };
    nodes.forEach((x) => S.byNode.set(x, rec));
    S.all.set(rec.id, rec);
    items.push({ id: rec.id, text });
  }
  return { lang: document.documentElement.lang || '', items };
}

/** 換上譯文；原文在這段時間變了的不換 */
function apply(list) {
  const S = window.__mhTr;
  if (!S) return;
  for (const [id, zh] of list) {
    const x = S.all.get(id);
    if (!x || zh === null || !x.nodes.every((n, i) => n.nodeValue === x.orig[i])) continue;
    const first = Math.max(0, x.orig.findIndex((s) => /\S/.test(s)));
    const last = x.orig[x.orig.length - 1];
    x.now = x.orig.map((s, i) => (i === first ? s.match(/^\s*/)[0] + zh + last.match(/\s*$/)[0] : i < first ? s : ''));
    x.nodes.forEach((n, i) => { if (n.nodeValue !== x.now[i]) n.nodeValue = x.now[i]; });
  }
}

/** 這幾句沒翻成：下次再收 */
function forget(ids) {
  const S = window.__mhTr;
  if (!S) return;
  for (const id of ids) { const x = S.all.get(id); if (x) { x.nodes.forEach((n) => S.byNode.delete(n)); S.all.delete(id); } }
}

/** 換回原文；網頁自己改過的那幾段不動 */
function restore() {
  const S = window.__mhTr;
  if (!S) return;
  for (const x of S.all.values()) x.nodes.forEach((n, i) => { if (n.nodeValue === x.now[i] && n.nodeValue !== x.orig[i]) n.nodeValue = x.orig[i]; });
  delete window.__mhTr;
}

const call = (fn, ...args) => `(${fn.toString()})(${args.map((a) => JSON.stringify(a)).join(',')})`;
export const collectJs = (max = 60) => call(collect, max);
export const applyJs = (list) => call(apply, list);
export const forgetJs = (ids) => call(forget, ids);
export const restoreJs = () => call(restore);

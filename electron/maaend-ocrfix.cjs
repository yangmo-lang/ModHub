// 終末地 MaaEnd 的 OCR 誤讀補丁
//
// MaaEnd 用 OCR 比對畫面文字，比對字在 resource*\pipeline\nodes.json 各節點的 "expected" 陣列裡。
// 繁中遊戲有些字 OCR 模型會讀成繁簡混雜，兩邊都對不上。例如行動手冊標題常被讀成「行動手册」
// （「動」繁體、「册」簡體），MaaEnd 只列了「行动手册」「行動手冊」，於是一直以為還沒進到行動手冊，
// 每日獎勵（DailyRewards）反覆退出重進直到失敗。
// 補丁：在含有某個比對字的 expected 陣列裡，緊接著加一行誤讀的寫法。只新增、不改其他內容，
// 保留原本的縮排與換行，可精確移除。MaaEnd 更新資源會蓋掉這個檔案，所以 ModHub 每次執行 MaaEnd 前都會重新套用。
// tasks\**\*.json 的 pipeline_override 會用自己的 "expected" 整個蓋掉 nodes.json 的清單，裡面有些只列簡體與英文
// （例如協議空間的「员养成」），繁中遊戲每次都失敗，所以這些檔案另外用 TASK_FIXES 補繁體寫法（補在原本那行的前一行）。
const fs = require('node:fs');
const path = require('node:path');
const OpenCC = require('opencc-js');
const { parseJsonc } = require('./maaend.cjs');

/** [原本的比對字, 要補上的誤讀寫法] */
const FIXES = [
  ['行動手冊', '行動手册'],
  // 送貨委託切回倉儲頁籤時，「本地區倉儲節點」幾乎每次都被讀成「本地区倉儲節點」，DeliveryJobs 因此卡住
  ['本地區倉儲節點', '本地区倉儲節點'],
  // 據點貿易的「交易」按鈕偶爾只畫出字的下半截，OCR 讀成「~ぐ勿」，比對範圍只限按鈕那一塊
  ['交易', 'ぐ勿'],
];

/** 繁簡兩種寫法逐字合成一條規則：「選擇」「选择」→「(?:選|选)(?:擇|择)」，OCR 每個字讀成繁體或簡體都對得上 */
const mixed = (tw, cn) => [...tw].map((c, i) => (c === [...cn][i] ? c : `(?:${c}|${[...cn][i]})`)).join('');
/** 紀錄裡真的出現過繁簡混讀的（2026/12 二十天的紀錄），讀不到就得一直重試；行動手冊、本地區倉儲節點在 FIXES 已有 */
const MIXED = [
  ['選擇交易貨品', '选择交易货品'], ['地區建設', '地区建设'], ['據點', '据点'], ['節點一覽', '节点一览'],
  ['快速領取', '快速领取'], ['活動中心', '活动中心'], ['貨物裝箱', '货物装箱'], ['調度申請', '调度申请'],
  ['月卡剩餘天數', '月卡剩余天数'], ['彈性需求物資', '弹性需求物资'], ['城郊監測終端', '城郊监测终端'],
].map(([tw, cn]) => ({ exact: tw, to: mixed(tw, cn) }));

/** nodes.json 裡只列簡體的：陣列沒有結尾逗號，要用 patchTaskText 補在前一行（MaaEnd 新版已經有的不會重複加） */
const NODE_FIXES = [
  { exact: '恢复理智', to: '恢復理智' },
  // 協議空間「庫存規劃」（SupplyPlanOverride_*）切換左側分頁用的名稱
  { exact: '员养成', to: '員養成' },
  { exact: '武器养成', to: '武器養成' },
  { exact: '危境预演', to: '危境預演' },
  { exact: '制造舱', to: '製造艙' },
  // 線索庫滿了的提示，遊戲多一個「到」字：認不出來「基建任務」就會失敗
  { exact: '已達自有線索庫容量上限', to: `已達到?${mixed('自有線索庫容量上限', '自有线索库容量上限')}` },
  // 「樁」幾乎都被讀成「椿」
  { part: '天師樁', to: '天師椿' },
  ...MIXED,
];
/** 先用簡單的比對看有沒有需要補的，避免每次都解析四 MB 的檔案 */
const needsNodeFix = (text) => NODE_FIXES.some((f) => {
  const from = f.exact ? `"${f.exact}"` : f.part;
  const to = f.exact ? `"${f.to}"` : f.to;
  for (let i = text.indexOf(from); i >= 0; i = text.indexOf(from, i + 1)) {
    if (!text.slice(text.lastIndexOf('[', i), text.indexOf(']', i)).includes(to)) return true;
  }
  return false;
});
/** nodes.json 的全部補丁；回傳 { text, added } */
function patchNodes(text, fixes) {
  const a = patchText(text, fixes);
  if (fixes !== FIXES) return a;
  const b = needsNodeFix(a.text) ? patchTaskText(a.text, NODE_FIXES) : { text: a.text, added: 0 };
  const c = patchAuto(b.text);
  return { text: c.text, added: a.added + b.added + c.added };
}

// ---- 繁體中文支援（像絕區零的外掛）----
// MaaEnd 的辨識程式是編譯好的，不能像 OneDragon 那樣在辨識後把繁體轉簡體，所以改比對規則：
// 每一條中文比對字都補一條「每個字繁體、簡體都算對」的，外面包 (?:…) 當記號，移除時認得出是 ModHub 補的。
// 只列簡體的（v3.7 的「周年庆典月卡」「收集线索」）和 OCR 繁簡混讀的都一次解決，MaaEnd 更新後新增的也一樣。
// 刪好友、分解基質、切換帳號會改動資料，檢查畫面設定的會影響要不要往下跑：認不出來是安全的那一邊，不補
const AUTO_SKIP = /BatchDelete|AutoEssenceCapacity|AccountSwitch|SceneImageCheck|^Cloud/;
const HAN = /[\u4e00-\u9fff]/;
/** OpenCC 對照之外、兩邊都常見的寫法 */
const SAME = ['台臺', '裡裏里', '週周', '樁椿桩', '為爲为', '衛衞卫', '戶户', '著着', '群羣', '線綫线', '啟啓启', '记記紀'].map((s) => [...s]);
let conv = null;
const converters = () => (conv ||= Object.fromEntries([['tw', 'cn', 'tw'], ['twp', 'cn', 'twp'], ['cn', 'tw', 'cn']].map(([k, from, to]) => [k, OpenCC.Converter({ from, to })])));
const variantCache = new Map();

/**
 * 一條比對字要補的寫法
 * @returns { both：繁簡都認的（沒有可換的字就是空字串）, taiwan：清單裡完全沒有繁體時才補的台灣用語 }
 */
function variantsOf(value) {
  const hit = variantCache.get(value);
  if (hit) return hit;
  const none = { both: '', taiwan: '' };
  let out = none;
  if (HAN.test(value) && !/[\u3040-\u30ff]|\(\?i\)|\(\?:/.test(value)) {
    const { tw, twp, cn } = converters();
    const forms = [value, tw(value), cn(value)].map((s) => [...s]);
    if (forms.some((s) => s.length !== forms[0].length)) {
      if (forms[1].join('') !== value) out = { both: `(?:${forms[1].join('')})`, taiwan: '' };
    } else {
      let inClass = false; // [KkMm万] 裡面不能再放群組，直接多列幾個字
      const text = forms[0].map((c, i) => {
        if (c === '[' && forms[0][i - 1] !== '\\') inClass = true;
        else if (c === ']' && forms[0][i - 1] !== '\\') inClass = false;
        const set = new Set([c, forms[1][i], forms[2][i]]);
        for (const g of SAME) if (g.some((y) => set.has(y))) g.forEach((y) => set.add(y));
        const all = [...set].sort();
        return all.length < 2 ? c : inClass ? all.join('') : `(?:${all.join('|')})`;
      }).join('');
      const local = twp(value);
      // 繁中版的「点击」多半寫「點按」
      const tap = value.includes('点击') ? tw(value).replace('點擊', '點按') : '';
      out = {
        both: text !== value ? `(?:${text})` : '',
        taiwan: [tap, local !== tw(value) && local !== value ? local : ''].filter(Boolean).map((s) => `(?:${s})`)[0] || '',
      };
    }
  }
  variantCache.set(value, out);
  return out;
}
const hasTrad = (s) => HAN.test(s) && !/[\u3040-\u30ff]/.test(s) && converters().cn(s) !== s;
/** 位置在哪個節點裡：往前最近的大寫或底線開頭的名稱（參數名稱都是小寫） */
function nodeFinder(text) {
  const heads = [...text.matchAll(/^[ \t]*"([A-Z_][A-Za-z0-9_]*)": ?\{/gm)].map((h) => [h.index, h[1]]);
  let i = 0;
  return (at) => { while (i + 1 < heads.length && heads[i + 1][0] <= at) i++; return heads[i]?.[0] <= at ? heads[i][1] : ''; };
}

/** 補上繁簡都認的寫法；回傳 { text, added } */
function patchAuto(text) {
  const nodeAt = nodeFinder(text);
  const inserts = [];
  for (const items of expectedArrays(text)) {
    if (!items.length || AUTO_SKIP.test(nodeAt(items[0].index))) continue;
    const have = new Set(items.map((i) => i.value));
    const trad = items.some((i) => hasTrad(i.value));
    for (const item of items) {
      const v = variantsOf(item.value);
      const add = [v.both, trad ? '' : v.taiwan].filter((s) => s && !have.has(s));
      const line = add.length && ownLine(text, item);
      if (!line) continue;
      add.forEach((s) => have.add(s));
      inserts.push({ at: line.start, text: add.map((s) => `${line.indent}${JSON.stringify(s)},${line.eol}`).join(''), n: add.length });
    }
  }
  return { text: insertAll(text, inserts), added: inserts.reduce((s, i) => s + i.n, 0) };
}

/** 移除自動補的；回傳 { text, removed } */
function unpatchAuto(text) {
  const cuts = [];
  for (const items of expectedArrays(text)) {
    for (let i = 1; i < items.length; i++) {
      const mine = Object.values(variantsOf(items[i].value)).filter(Boolean);
      for (let j = i - 1; j >= 0 && mine.includes(items[j].value); j--) {
        const line = ownLine(text, items[j]);
        if (line) cuts.push(line);
      }
    }
  }
  let at = 0;
  const parts = [];
  for (const c of cuts.sort((p, q) => p.start - q.start)) { parts.push(text.slice(at, c.start)); at = c.end; }
  return { text: parts.join('') + text.slice(at), removed: cuts.length };
}

/** 一次組好，幾百處也不會每處都重組整個 5 MB 的字串 */
function insertAll(text, inserts) {
  let at = 0;
  const parts = [];
  for (const ins of inserts) { parts.push(text.slice(at, ins.at), ins.text); at = ins.at; }
  return parts.join('') + text.slice(at);
}

/** MaaEnd 各控制器的資源資料夾（resource、resource_adb、resource_cloud…）裡的 nodes.json */
function files(root) {
  if (!root || !fs.existsSync(root)) return [];
  return fs.readdirSync(root, { withFileTypes: true })
    .filter((d) => d.isDirectory() && /^resource/i.test(d.name))
    .map((d) => path.join(root, d.name, 'pipeline', 'nodes.json'))
    .filter((f) => fs.existsSync(f));
}

/** tasks 裡要補的繁體寫法：整個比對字等於 exact 才補；或比對字含有 part 就把它換掉（正規表示式字串） */
const TASK_FIXES = [
  { exact: '员养成', to: '員養成' },
  { exact: '武器养成', to: '武器養成' },
  { exact: '危境预演', to: '危境預演' },
  { part: '小时', to: '小時' },
];

/** <root>\tasks 底下（含子資料夾）的 json */
function taskFiles(root) {
  const out = [];
  const walk = (dir) => {
    let entries;
    try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { return; }
    for (const e of entries) {
      const full = path.join(dir, e.name);
      if (e.isDirectory()) walk(full);
      else if (e.isFile() && /\.json$/i.test(e.name)) out.push(full);
    }
  };
  if (root) walk(path.join(root, 'tasks'));
  return out;
}

// JSONC 的記號：註解、字串、其他單一字元
const TOKEN = /\/\/[^\n]*|\/\*[\s\S]*?\*\/|"(?:[^"\\\n]|\\.)*"|\S/g;

/** 每個 "expected": [ … ] 陣列裡的字串：[[{ raw, value, index }]] */
function expectedArrays(text) {
  const tokens = [...text.matchAll(TOKEN)].filter((m) => !m[0].startsWith('//') && !m[0].startsWith('/*'));
  const arrays = [];
  for (let i = 0; i + 2 < tokens.length; i++) {
    if (tokens[i][0] !== '"expected"' || tokens[i + 1][0] !== ':' || tokens[i + 2][0] !== '[') continue;
    const items = [];
    let depth = 1;
    for (let j = i + 3; j < tokens.length && depth; j++) {
      const t = tokens[j][0];
      if (t === '[' || t === '{') depth++;
      else if (t === ']' || t === '}') depth--;
      else if (depth === 1 && t.startsWith('"')) {
        let value;
        try { value = JSON.parse(t); } catch { continue; }
        items.push({ raw: t, value, index: tokens[j].index });
      }
    }
    arrays.push(items);
  }
  return arrays;
}

/** 比對字獨占一行時回傳 { start, indent, eol, end }（同一行寫好幾個的不處理） */
function ownLine(text, item) {
  const start = text.lastIndexOf('\n', item.index) + 1;
  const indent = text.slice(start, item.index);
  if (!/^[ \t]*$/.test(indent)) return null;
  const rest = /^[ \t]*,?[ \t]*(\r?\n)/.exec(text.slice(item.index + item.raw.length, item.index + item.raw.length + 200));
  return rest ? { start, indent, eol: rest[1], end: item.index + item.raw.length + rest[0].length } : null;
}

/** 某個比對字要補的寫法（原始字串與值）；不需要補回傳 null */
function variantOf(item, fixes) {
  for (const f of fixes) {
    if (f.exact !== undefined ? item.value === f.exact : item.value.includes(f.part)) {
      const from = f.exact ?? f.part;
      return { raw: item.raw.split(from).join(f.to), value: item.value.split(from).join(f.to) };
    }
  }
  return null;
}

/** tasks 檔補上繁體寫法；回傳 { text, added } */
function patchTaskText(text, fixes = TASK_FIXES) {
  const src = String(text);
  const inserts = [];
  for (const items of expectedArrays(src)) {
    const have = new Set(items.map((x) => x.value));
    for (const item of items) {
      const v = variantOf(item, fixes);
      if (!v || have.has(v.value)) continue;
      const line = ownLine(src, item);
      if (!line) continue;
      have.add(v.value);
      // 補在原本那行前面：原本那行是最後一個元素（沒有結尾逗號）時 JSON 也仍然合法
      inserts.push({ at: line.start, text: `${line.indent}${v.raw},${line.eol}` });
    }
  }
  let out = src;
  for (const ins of inserts.reverse()) out = out.slice(0, ins.at) + ins.text + out.slice(ins.at);
  return { text: out, added: inserts.length };
}

/** 移除補上的行（下一行就是原本寫法、縮排與換行都相同的那一行）；回傳 { text, removed } */
function unpatchTaskText(text, fixes = TASK_FIXES) {
  const src = String(text);
  const cuts = [];
  for (const items of expectedArrays(src)) {
    for (let i = 1; i < items.length; i++) {
      const v = variantOf(items[i], fixes);
      if (!v || items[i - 1].raw !== v.raw) continue;
      const added = ownLine(src, items[i - 1]);
      if (!added) continue;
      const original = `${added.indent}${items[i].raw}`;
      if (!src.startsWith(original, added.end)) continue;
      if (src.slice(added.start, added.end) !== `${added.indent}${v.raw},${added.eol}`) continue;
      cuts.push(added);
    }
  }
  let out = src;
  for (const c of cuts.reverse()) out = out.slice(0, c.start) + out.slice(c.end);
  return { text: out, removed: cuts.length };
}

/** 逐一改 tasks 檔；改完不是合法 JSONC（或讀寫失敗）的檔案跳過，繼續下一個。回傳改了幾行 */
function rewriteTasks(root, transform, skip = () => false) {
  let n = 0;
  for (const f of taskFiles(root)) {
    try {
      if (skip(f)) continue;
      const r = transform(fs.readFileSync(f, 'utf8'));
      const count = r.added ?? r.removed;
      if (!count) continue;
      parseJsonc(r.text);
      writeAtomic(f, r.text);
      n += count;
    } catch (e) {
      console.warn(`MaaEnd OCR 補丁跳過 ${path.basename(f)}：${e.message}`);
    }
  }
  return n;
}

const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
// 整行只有 "原字", 的那一行（含縮排與換行），後面還沒緊接著補上的那一行
const addRe = (from, to) => new RegExp(`^([ \\t]*)"${esc(from)}",(\\r?\\n)(?![ \\t]*"${esc(to)}",)`, 'gm');
const delRe = (from, to) => new RegExp(`^([ \\t]*"${esc(from)}",(\\r?\\n))[ \\t]*"${esc(to)}",\\r?\\n`, 'gm');

/** 補上誤讀寫法；回傳 { text, added } */
function patchText(text, fixes = FIXES) {
  let added = 0;
  let out = String(text);
  for (const [from, to] of fixes) {
    out = out.replace(addRe(from, to), (m, ind, eol) => { added++; return `${m}${ind}"${to}",${eol}`; });
  }
  return { text: out, added };
}

/** 移除補上的行；回傳 { text, removed } */
function unpatchText(text, fixes = FIXES) {
  let removed = 0;
  let out = String(text);
  for (const [from, to] of fixes) {
    out = out.replace(delRe(from, to), (m, keep) => { removed++; return keep; });
  }
  return { text: out, removed };
}

function writeAtomic(file, text) {
  const tmp = `${file}.modhub-tmp`;
  try {
    fs.writeFileSync(tmp, text, 'utf8');
    fs.renameSync(tmp, file);
  } catch (e) {
    try { fs.rmSync(tmp, { force: true }); } catch { /* 留著也不影響 MaaEnd */ }
    throw e;
  }
}

/** tasks 檔的全部補丁；回傳 { text, added } */
function patchTask(text, fixes) {
  const a = patchTaskText(text, fixes);
  if (fixes !== TASK_FIXES) return a;
  const b = patchAuto(a.text);
  return { text: b.text, added: a.added + b.added };
}

const pendingCache = new Map(); // nodes.json 和 tasks 各有 5 MB：沒變過就不重算
function pendingOf(f, count, cached) {
  const st = fs.statSync(f);
  const sig = `${st.size}:${st.mtimeMs}`;
  const hit = pendingCache.get(f);
  if (cached && hit?.sig === sig) return hit.n;
  const n = count(fs.readFileSync(f, 'utf8'));
  if (cached) pendingCache.set(f, { sig, n });
  return n;
}

/** 上次看過、之後沒變過，而且已經補齊的檔案 */
function isDone(f) {
  const st = fs.statSync(f);
  const hit = pendingCache.get(f);
  return hit?.n === 0 && hit.sig === `${st.size}:${st.mtimeMs}`;
}
/** 還留著幾條 ModHub 補的規則（移除後檢查用） */
function leftover(root) {
  let n = 0;
  for (const f of [...files(root), ...taskFiles(root)]) { try { n += unpatchAuto(fs.readFileSync(f, 'utf8')).removed; } catch { /* 讀不到的不算 */ } }
  return n;
}

/** { found, pending }：pending = 還沒補上的位置數（0 表示已全部套用或沒有需要補的節點） */
function status(root, fixes = FIXES, taskFixes = TASK_FIXES) {
  const list = files(root);
  const tasks = taskFiles(root);
  let pending = 0;
  for (const f of list) pending += pendingOf(f, (t) => patchNodes(t, fixes).added, fixes === FIXES);
  for (const f of tasks) {
    try { pending += pendingOf(f, (t) => patchTask(t, taskFixes).added, taskFixes === TASK_FIXES); } catch { /* 讀不到的檔案不算 */ }
  }
  return { found: list.length > 0 || tasks.length > 0, pending };
}

/** 套用：回傳新增的行數。改完的檔案必須還是合法 JSON，否則不寫入 */
function apply(root, fixes = FIXES, taskFixes = TASK_FIXES) {
  let added = 0;
  for (const f of files(root)) {
    if (fixes === FIXES && isDone(f)) continue;
    const r = patchNodes(fs.readFileSync(f, 'utf8'), fixes);
    if (!r.added) continue;
    JSON.parse(r.text);
    writeAtomic(f, r.text);
    added += r.added;
  }
  return added + rewriteTasks(root, (t) => patchTask(t, taskFixes), taskFixes === TASK_FIXES ? isDone : undefined);
}

/** 移除：回傳刪掉的行數 */
function remove(root, fixes = FIXES, taskFixes = TASK_FIXES) {
  let removed = 0;
  for (const f of files(root)) {
    const text = fs.readFileSync(f, 'utf8');
    const auto = fixes === FIXES ? unpatchAuto(text) : { text, removed: 0 };
    const a = unpatchText(auto.text, fixes);
    const b = fixes === FIXES && NODE_FIXES.some((x) => a.text.includes(x.to)) ? unpatchTaskText(a.text, NODE_FIXES) : { text: a.text, removed: 0 };
    const r = { text: b.text, removed: auto.removed + a.removed + b.removed };
    if (!r.removed) continue;
    JSON.parse(r.text);
    writeAtomic(f, r.text);
    removed += r.removed;
  }
  return removed + rewriteTasks(root, (t) => {
    const auto = taskFixes === TASK_FIXES ? unpatchAuto(t) : { text: t, removed: 0 };
    const r = unpatchTaskText(auto.text, taskFixes);
    return { text: r.text, removed: auto.removed + r.removed };
  });
}

module.exports = { mixed, variantsOf, patchAuto, unpatchAuto, FIXES, TASK_FIXES, NODE_FIXES, files, taskFiles, leftover, patchText, unpatchText, patchTaskText, unpatchTaskText, status, apply, remove };

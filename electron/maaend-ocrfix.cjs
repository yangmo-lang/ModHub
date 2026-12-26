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
  if (fixes !== FIXES || !needsNodeFix(a.text)) return a;
  const b = patchTaskText(a.text, NODE_FIXES);
  return { text: b.text, added: a.added + b.added };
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
function rewriteTasks(root, transform) {
  let n = 0;
  for (const f of taskFiles(root)) {
    try {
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

/** { found, pending }：pending = 還沒補上的位置數（0 表示已全部套用或沒有需要補的節點） */
function status(root, fixes = FIXES, taskFixes = TASK_FIXES) {
  const list = files(root);
  const tasks = taskFiles(root);
  let pending = 0;
  for (const f of list) pending += patchNodes(fs.readFileSync(f, 'utf8'), fixes).added;
  for (const f of tasks) {
    try { pending += patchTaskText(fs.readFileSync(f, 'utf8'), taskFixes).added; } catch { /* 讀不到的檔案不算 */ }
  }
  return { found: list.length > 0 || tasks.length > 0, pending };
}

/** 套用：回傳新增的行數。改完的檔案必須還是合法 JSON，否則不寫入 */
function apply(root, fixes = FIXES, taskFixes = TASK_FIXES) {
  let added = 0;
  for (const f of files(root)) {
    const r = patchNodes(fs.readFileSync(f, 'utf8'), fixes);
    if (!r.added) continue;
    JSON.parse(r.text);
    writeAtomic(f, r.text);
    added += r.added;
  }
  return added + rewriteTasks(root, (t) => patchTaskText(t, taskFixes));
}

/** 移除：回傳刪掉的行數 */
function remove(root, fixes = FIXES, taskFixes = TASK_FIXES) {
  let removed = 0;
  for (const f of files(root)) {
    const a = unpatchText(fs.readFileSync(f, 'utf8'), fixes);
    const b = fixes === FIXES && NODE_FIXES.some((x) => a.text.includes(x.to)) ? unpatchTaskText(a.text, NODE_FIXES) : { text: a.text, removed: 0 };
    const r = { text: b.text, removed: a.removed + b.removed };
    if (!r.removed) continue;
    JSON.parse(r.text);
    writeAtomic(f, r.text);
    removed += r.removed;
  }
  return removed + rewriteTasks(root, (t) => unpatchTaskText(t, taskFixes));
}

module.exports = { mixed, FIXES, TASK_FIXES, NODE_FIXES, files, taskFiles, patchText, unpatchText, patchTaskText, unpatchTaskText, status, apply, remove };

// 終末地 MaaEnd 的 OCR 誤讀補丁
//
// MaaEnd 用 OCR 比對畫面文字，比對字在 resource*\pipeline\nodes.json 各節點的 "expected" 陣列裡。
// 繁中遊戲有些字 OCR 模型會讀成繁簡混雜，兩邊都對不上。例如行動手冊標題常被讀成「行動手册」
// （「動」繁體、「册」簡體），MaaEnd 只列了「行动手册」「行動手冊」，於是一直以為還沒進到行動手冊，
// 每日獎勵（DailyRewards）反覆退出重進直到失敗。
// 補丁：在含有某個比對字的 expected 陣列裡，緊接著加一行誤讀的寫法。只新增、不改其他內容，
// 保留原本的縮排與換行，可精確移除。MaaEnd 更新資源會蓋掉這個檔案，所以 ModHub 每次執行 MaaEnd 前都會重新套用。
const fs = require('node:fs');
const path = require('node:path');

/** [原本的比對字, 要補上的誤讀寫法] */
const FIXES = [
  ['行動手冊', '行動手册'],
  // 送貨委託切回倉儲頁籤時，「本地區倉儲節點」幾乎每次都被讀成「本地区倉儲節點」，DeliveryJobs 因此卡住
  ['本地區倉儲節點', '本地区倉儲節點'],
  // 據點貿易的「交易」按鈕偶爾只畫出字的下半截，OCR 讀成「~ぐ勿」，比對範圍只限按鈕那一塊
  ['交易', 'ぐ勿'],
];

/** MaaEnd 各控制器的資源資料夾（resource、resource_adb、resource_cloud…）裡的 nodes.json */
function files(root) {
  if (!root || !fs.existsSync(root)) return [];
  return fs.readdirSync(root, { withFileTypes: true })
    .filter((d) => d.isDirectory() && /^resource/i.test(d.name))
    .map((d) => path.join(root, d.name, 'pipeline', 'nodes.json'))
    .filter((f) => fs.existsSync(f));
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
  fs.writeFileSync(tmp, text, 'utf8');
  fs.renameSync(tmp, file);
}

/** { found, pending }：pending = 還沒補上的位置數（0 表示已全部套用或沒有需要補的節點） */
function status(root, fixes = FIXES) {
  const list = files(root);
  let pending = 0;
  for (const f of list) pending += patchText(fs.readFileSync(f, 'utf8'), fixes).added;
  return { found: list.length > 0, pending };
}

/** 套用：回傳新增的行數。改完的檔案必須還是合法 JSON，否則不寫入 */
function apply(root, fixes = FIXES) {
  let added = 0;
  for (const f of files(root)) {
    const r = patchText(fs.readFileSync(f, 'utf8'), fixes);
    if (!r.added) continue;
    JSON.parse(r.text);
    writeAtomic(f, r.text);
    added += r.added;
  }
  return added;
}

/** 移除：回傳刪掉的行數 */
function remove(root, fixes = FIXES) {
  let removed = 0;
  for (const f of files(root)) {
    const r = unpatchText(fs.readFileSync(f, 'utf8'), fixes);
    if (!r.removed) continue;
    JSON.parse(r.text);
    writeAtomic(f, r.text);
    removed += r.removed;
  }
  return removed;
}

module.exports = { FIXES, files, patchText, unpatchText, status, apply, remove };

// 讓 MaaEnd 的「基質刷取 → 目標選擇」也能刷清單裡沒有的武器：四星、MaaEnd 還沒收錄的前瞻武器
//
// MaaEnd 的目標清單只列已收錄的五星、六星；程式也寫死只有五星以上的詞條才算刷到、才會鎖定，星級是讀
// data\EssenceFilter\weapons_output.json。所以：
//   1. 在那個檔案加一份武器的副本，用自己的編號（wpn_modhub_…）、星級至少 5；原本的資料不動
//   2. 在 tasks\AutoEssence\AutoEssence.json「目標選擇」附帶的參數裡加上副本的編號（清單裡的武器也是這樣傳的）
// 不能加進清單、也不能寫進 MaaEnd 的設定：更新後它會把不認得的選項清掉、改回預設的「全部六星」，花理智刷使用者沒選的武器。
// 也不能直接改原本那把的星級：小更新可能只換掉其中一個檔案，剩下參數的話會一直刷卻不鎖定。用副本的話，少了哪一個檔案都只是不刷。
// 選了哪些記在 ModHub 的設定（meExtraWeapons：編號 → 武器資料）；MaaEnd 更新後與每次執行前重新套用，取消就拿掉。
const fs = require('node:fs');
const path = require('node:path');
const { parseJsonc } = require('./maaend.cjs');
const { forgetInterface } = require('./maaend-tasks.cjs');

const dataDir = (root) => path.join(root, 'data', 'EssenceFilter');
const dataFile = (root) => path.join(dataDir(root), 'weapons_output.json');
const placeFile = (root) => path.join(dataDir(root), 'locations.json');
const taskFile = (root) => path.join(root, 'tasks', 'AutoEssence', 'AutoEssence.json');
const PLAN = 'AutoEssenceTargetPlan';
const ID = /^wpn_[a-z]+_\d+$/;

const ALIAS = 'wpn_modhub_';
const aliasOf = (id) => id.replace(/^wpn_/, ALIAS);
const idOf = (alias) => alias.replace(ALIAS, 'wpn_');

const ADDED = /^[ \t]*"wpn_modhub_\w+": \{.*\},\r?\n/gm;
const ATTACH = new RegExp(`^[ \\t]*"${PLAN}": \\{ "attach": \\{ "wpn_modhub_[^}]*\\} \\},\\r?\\n`, 'gm');
const eol = (text) => (text.includes('\r\n') ? '\r\n' : '\n');

/** 副本要有自己的名字：MaaEnd 選地點時照名字算有幾把缺，同名會算成兩把 */
const named = (names) => Object.fromEntries(Object.entries(names || {}).map(([lang, n]) => [lang, `${n} (ModHub)`]));

/** 副本加在最前面，一把一行；之前加的先拿掉 */
function patchData(text, weapons) {
  const out = text.replace(ADDED, '');
  const lines = Object.entries(weapons).map(([id, w]) => `    "${aliasOf(id)}": ${JSON.stringify({ ...w, internal_id: aliasOf(id), names: named(w.names), rarity: Math.max(5, Number(w.rarity) || 0) })},${eol(text)}`).join('');
  return lines ? out.replace(/^(\uFEFF?\s*\{[ \t]*\r?\n)/, (head) => head + lines) : out;
}

/** 「目標選擇」附帶的參數加上這些武器的副本 */
function patchTask(text, ids) {
  const out = text.replace(ATTACH, '');
  if (!ids.length) return out;
  const menu = out.indexOf('"AutoEssenceMenu"');
  const target = menu < 0 ? -1 : out.indexOf('"name": "Target"', menu);
  if (target < 0) return out;
  const at = /"pipeline_override": \{[ \t]*\r?\n([ \t]*)/g;
  at.lastIndex = target;
  const m = at.exec(out);
  if (!m) return out;
  const pos = m.index + m[0].length;
  return `${out.slice(0, pos)}"${PLAN}": { "attach": { ${ids.map((id) => `"${aliasOf(id)}": true`).join(', ')} } },${eol(out)}${m[1]}${out.slice(pos)}`;
}

// 刷取地點：MaaEnd 每次從 locations.json 挑能刷到最多目標的地點，不認得 level_id 的會跳過。
// 使用者自選時把沒選的 level_id 加上前綴；MaaEnd 更新蓋掉時只是回到自動選
const OFF = 'modhub_off_';
const patchPlaces = (text, ids) => text.replace(/("level_id"\s*:\s*")(?:modhub_off_)?([^"]+)"/g, (_all, head, id) => `${head}${!ids.length || ids.includes(id) ? '' : OFF}${id}"`);

const read = (file) => { try { return fs.readFileSync(file, 'utf8'); } catch { return ''; } };
const parse = (text) => { try { return parseJsonc(text); } catch { return null; } };
const targetCase = (task) => task?.option?.AutoEssenceMenu?.cases?.find((c) => c?.name === 'Target');

/**
 * 清單裡沒有、但可以刷的武器
 * @param listed MaaEnd 清單裡已經有的編號
 * @param online GitHub 上的武器資料 { 編號: 原文 }
 * @param usable (編號, 原文) → 三個詞條都認得、有地方刷（用安裝的詞條與地點資料判斷）
 * @returns { four: { 編號: 原文 }, early: { 編號: 原文 } }；格式和預期的不同就都是空的
 */
function candidates(root, { listed = [], online = {}, usable = () => true } = {}) {
  const weapons = parse(read(dataFile(root)));
  if (!weapons || !targetCase(parse(read(taskFile(root))))) return { four: {}, early: {} };
  const pick = (all, want) => Object.fromEntries(Object.entries(all).filter(([id, w]) => ID.test(id) && !listed.includes(id) && want(id, w) && w?.skills?.CN?.length === 3 && usable(id, w)));
  return { four: pick(weapons, (_id, w) => w?.rarity === 4), early: pick(online, (id, w) => !weapons[id] && Number(w?.rarity) >= 5) };
}

/** 現在真的套用好的（兩個檔案都有） */
function applied(root) {
  const weapons = parse(read(dataFile(root)));
  const attach = targetCase(parse(read(taskFile(root))))?.pipeline_override?.[PLAN]?.attach || {};
  return Object.keys(attach).filter((k) => k.startsWith(ALIAS) && attach[k] === true && Number(weapons?.[k]?.rarity) >= 5).map(idOf);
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

/** 剛好套用這些武器（{ 編號: 原文 }），之前加的其他的拿掉；兩個檔案一起成功或一起不動，沒有變就不寫 */
function apply(root, weapons) {
  const ids = Object.keys(weapons);
  const [data, task] = [read(dataFile(root)), read(taskFile(root))];
  const [nextData, nextTask] = [patchData(data, weapons), patchTask(task, ids)];
  if (nextData === data && nextTask === task) return;
  // 格式和預期的不一樣就整個不動，不能只改到一半
  const [w, t] = [parse(nextData), parse(nextTask)];
  const attach = targetCase(t)?.pipeline_override?.[PLAN]?.attach || {};
  if (!w || !t || !ids.every((id) => Number(w[aliasOf(id)]?.rarity) >= 5 && attach[aliasOf(id)] === true)) throw new Error('MaaEnd 的檔案格式和預期的不同，沒有加入');
  try {
    if (nextData !== data) writeAtomic(dataFile(root), nextData);
    try {
      if (nextTask !== task) writeAtomic(taskFile(root), nextTask);
    } catch (e) {
      if (nextData !== data) writeAtomic(dataFile(root), data);
      throw e;
    }
  } finally {
    forgetInterface(root);
  }
}

/** 只從這些地點（level_id）裡選；空的、或一個都不認得就是全部（自動）。strict：一個都不認得就丟錯（使用者正在選） */
function applyPlaces(root, ids, { strict = false } = {}) {
  const text = read(placeFile(root));
  const known = [...text.matchAll(/"level_id"\s*:\s*"(?:modhub_off_)?([^"]+)"/g)].map((m) => m[1]);
  if (ids.length && !known.length) throw new Error('讀不到 MaaEnd 的刷取地點資料');
  const usable = ids.filter((id) => known.includes(id));
  if (strict && ids.length && !usable.length) throw new Error('你的 MaaEnd 還沒有這個地點，請先更新 MaaEnd');
  const next = patchPlaces(text, usable);
  if (next !== text) writeAtomic(placeFile(root), next);
}

module.exports = { applyPlaces, patchPlaces, placeFile, candidates, applied, apply, patchData, patchTask, dataDir, dataFile, taskFile };

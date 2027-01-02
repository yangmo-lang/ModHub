// 備份管理：更新 MOD（或 EFF）時被取代的舊版放在 %APPDATA%\modhub\backups\
//   backups\<遊戲>\<資料夾名>-<時間戳>\        舊版 MOD（旁邊有同名 .json 說明檔，記錄原本的位置）
//   backups\EFF\<資料夾名>-<時間戳>\           終末地 EFF 的舊版 MOD
//   backups\eff\<ISO 時間>[-v版本]\            EFF 框架本體被覆蓋的檔案（Windows 上和上一行是同一個資料夾）
// 這裡負責列出、還原、刪除（移到資源回收筒）與「每個 MOD 只保留最近 N 份」
const fs = require('node:fs');
const path = require('node:path');
const { moveDir, moveDirAsync, uniqueTarget, isInside, removeTree } = require('./installer.cjs');
const fileOps = require('./file-ops.cjs');
const { fsError, isLoose, demoteCover, looseName } = require('./scanner.cjs');
const { writeJsonQuiet } = require('./json-store.cjs');

const MOD_RE = /^(.*)-(\d{13})$/; // <資料夾名>-<Date.now()>
const FRAMEWORK_RE = /^\d{4}-\d{2}-\d{2}T[\d-]+Z?(-v.+)?$/; // EFF 框架：ISO 時間（: 與 . 換成 -）

function dirSize(dir, depth = 0) {
  let n = 0;
  let entries;
  try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { return 0; }
  for (const e of entries) {
    const full = path.join(dir, e.name);
    if (e.isFile()) { try { n += fs.statSync(full).size; } catch {} }
    else if (e.isDirectory() && depth < 12) n += dirSize(full, depth + 1);
  }
  return n;
}

const STAT_BATCH = 64;

/** dirSize 的非同步版本（備份管理列表用，批次併發 stat 不卡主程序） */
async function dirSizeAsync(dir, depth = 0) {
  let entries;
  try { entries = await fs.promises.readdir(dir, { withFileTypes: true }); } catch { return 0; }
  const files = [];
  const subdirs = [];
  for (const e of entries) {
    const full = path.join(dir, e.name);
    if (e.isFile()) files.push(full);
    else if (e.isDirectory() && depth < 12) subdirs.push(full);
  }
  let n = 0;
  for (let i = 0; i < files.length; i += STAT_BATCH) {
    const sizes = await Promise.all(files.slice(i, i + STAT_BATCH).map((f) => fs.promises.stat(f).then((s) => s.size, () => 0)));
    for (const s of sizes) n += s;
  }
  for (const sub of subdirs) n += await dirSizeAsync(sub, depth + 1);
  return n;
}

const baseKey = (p) => path.basename(p).replace(/^DISABLED_?/i, '').toLowerCase();
/** 位置的識別鍵：啟用、停用算同一個 */
const placeKey = (rel) => path.join(path.dirname(rel).toLowerCase(), baseKey(rel));

// 幾百份備份每份要讀兩個小檔：沒變過的用記住的
const jsonCache = new Map(); // 檔案 → { sig, data }
const readJson = (f) => {
  try {
    const st = fs.statSync(f);
    const sig = `${st.mtimeMs}:${st.size}`;
    const hit = jsonCache.get(f);
    if (hit?.sig === sig) return hit.data;
    const data = JSON.parse(fs.readFileSync(f, 'utf8'));
    if (jsonCache.size > 4000) jsonCache.clear();
    jsonCache.set(f, { sig, data });
    return data;
  } catch { return null; }
};

/**
 * 列出所有備份（新的在前）
 * @param o.withSize 要不要算每份的大小（預設要；內部查找用 false，比較快）
 */
function list(root, { withSize = true } = {}) {
  const out = [];
  let groups;
  try { groups = fs.readdirSync(root, { withFileTypes: true }).filter((d) => d.isDirectory()); } catch { return out; }
  for (const g of groups) {
    const groupDir = path.join(root, g.name);
    for (const e of fs.readdirSync(groupDir, { withFileTypes: true })) {
      if (!e.isDirectory() || e.name.startsWith('DISABLED_.modhub-partial-')) continue; // 複製到一半的不是備份
      const full = path.join(groupDir, e.name);
      const isFramework = FRAMEWORK_RE.test(e.name) && /^eff$/i.test(g.name);
      const m = MOD_RE.exec(e.name);
      let createdAt = m ? Number(m[2]) : 0;
      if (!createdAt) { try { createdAt = fs.statSync(full).mtimeMs; } catch {} }
      const note = readJson(`${full}.json`, null, { soft: true }) || {};
      const origin = readJson(path.join(full, '.modhub.json'), null, { soft: true });
      const folder = m ? m[1] : e.name;
      const gameId = /^eff$/i.test(g.name) ? 'EFF' : g.name.toUpperCase();
      out.push({
        id: `${g.name}/${e.name}`,
        path: full,
        gameId,
        kind: isFramework ? 'eff-framework' : 'mod',
        folder,
        name: isFramework ? `EFF 框架${/-v(.+)$/.exec(e.name)?.[1] ? ` v${/-v(.+)$/.exec(e.name)[1]}` : ''}` : (origin?.name || folder.replace(/^DISABLED_?/i, '')),
        version: origin?.version || '',
        source: origin?.source || '',
        modId: origin?.modId ? String(origin.modId) : '',
        originalRel: note.originalRel || '',
        createdAt,
        size: withSize ? dirSize(full) : 0,
        restorable: !isFramework && gameId !== 'EFF',
      });
    }
  }
  return out.sort((a, b) => b.createdAt - a.createdAt);
}

/** 給介面用：先列出（不算大小），再非同步算大小，最多同時 4 份 */
async function listAsync(root) {
  const items = list(root, { withSize: false });
  let i = 0;
  const worker = async () => {
    while (i < items.length) {
      const it = items[i++];
      it.size = await dirSizeAsync(it.path);
    }
  };
  await Promise.all(Array.from({ length: Math.min(4, items.length) }, worker));
  return items;
}

function resolveId(root, id) {
  const full = path.resolve(root, String(id || ''));
  if (!isInside(root, full) || path.dirname(path.dirname(full)) !== path.resolve(root)) throw new Error('備份路徑不正確');
  if (!fs.existsSync(full)) throw new Error('找不到這份備份（可能已經刪除）');
  return full;
}

/** 刪除備份：移到資源回收筒（trash = Electron 的 shell.trashItem） */
async function remove(root, ids, trash) {
  let n = 0;
  for (const id of ids) {
    const full = resolveId(root, id);
    await trash(full);
    if (fs.existsSync(`${full}.json`)) await trash(`${full}.json`).catch(() => fs.rmSync(`${full}.json`, { force: true }));
    n++;
  }
  return n;
}

/** 每個 MOD 只留最近 keep 份；回傳要刪的 id。同一個網頁常裝好幾個造型：來源相同還要位置相同才算同一個，寧可多留 */
function planPrune(entries, keep) {
  if (!(keep > 0)) return [];
  const groups = new Map();
  for (const e of entries) {
    if (e.kind !== 'mod') continue;
    const key = `${e.gameId}:${e.source && e.modId ? `${e.source}:${e.modId}` : ''}:${e.originalRel ? placeKey(e.originalRel) : baseKey(e.folder)}`;
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(e);
  }
  const out = [];
  for (const list of groups.values()) {
    list.sort((a, b) => b.createdAt - a.createdAt);
    out.push(...list.slice(keep).map((e) => e.id));
  }
  return out;
}

async function prune(root, keep, trash) {
  const ids = planPrune(list(root, { withSize: false }), keep);
  if (ids.length) await remove(root, ids, trash);
  return ids.length;
}

/** 複製備份途中當機或磁碟滿留下的半成品（原本的 MOD 沒有動）：列表不顯示、使用者找不到，超過一天的清掉 */
function dropPartials(root, now = Date.now()) {
  let groups = [];
  try { groups = fs.readdirSync(root, { withFileTypes: true }).filter((d) => d.isDirectory()); } catch { return; }
  for (const g of groups) {
    for (const e of fs.readdirSync(path.join(root, g.name), { withFileTypes: true })) {
      if (!e.isDirectory() || !e.name.startsWith('DISABLED_.modhub-partial-')) continue;
      const full = path.join(root, g.name, e.name);
      try { if (now - fs.statSync(full).mtimeMs > 86400000) removeTree(full); } catch { /* 下次再清 */ }
    }
  }
}

/** 安裝更新後依設定自動清理（backupKeep 沒設或 0 = 全部保留） */
async function autoPrune(root, keep, trash) {
  dropPartials(root);
  const k = Number(keep) || 0;
  if (k <= 0 || !fs.existsSync(root)) return 0;
  return prune(root, k, trash);
}

/**
 * MOD 在 ModHub 裡改名或搬移後，它的舊版備份也記成新位置：之後還原、清理才認得是同一個
 * 一次搬很多個時備份說明只讀一遍，不然幾百份備份 × 幾百個 MOD 會卡住整個畫面
 * @param moves [{ from, to }]（照順序）
 */
function followMoves(root, gameId, modsRoot, moves) {
  const real = moves.map(({ from, to }) => ({ to, a: path.relative(modsRoot, from), b: path.relative(modsRoot, to) })).filter((m) => placeKey(m.a) !== placeKey(m.b));
  if (!real.length) return;
  const dir = path.join(root, gameId);
  let names;
  try { names = fs.readdirSync(dir).filter((n) => /-\d{13}\.json$/.test(n)); } catch { return; }
  const byPlace = new Map(); // 位置 → [{ file, note }]
  for (const n of names) {
    const file = path.join(dir, n);
    const note = readJson(file);
    if (!note?.originalRel) continue;
    const key = placeKey(note.originalRel);
    byPlace.set(key, [...(byPlace.get(key) || []), { file, note }]);
  }
  for (const { to, a, b } of real) {
    const list = byPlace.get(placeKey(a));
    if (!list) continue;
    const now = readJson(path.join(to, '.modhub.json'));
    const stay = [];
    for (const x of list) {
      const old = readJson(path.join(x.file.slice(0, -5), '.modhub.json'));
      if (old?.modId && now?.modId && (old.source !== now.source || String(old.modId) !== String(now.modId))) { stay.push(x); continue; } // 同一個位置以前放的是別的 MOD
      x.note = { ...x.note, originalRel: b };
      writeJsonQuiet(x.file, x.note, { space: 2 });
      byPlace.set(placeKey(b), [...(byPlace.get(placeKey(b)) || []), x]);
    }
    byPlace.set(placeKey(a), stay);
  }
}
const followMove = (root, gameId, modsRoot, from, to) => followMoves(root, gameId, modsRoot, [{ from, to }]);

/**
 * 這份備份對應目前 Mods 裡的哪一個：同一個網頁可能裝了好幾個造型，先找原本位置的那個；
 * 位置變了的話，只有一個同來源、而且資料夾名稱相同才算。不確定就當成沒有，還原成另外一份，不要把別的造型換走
 */
function currentOf(entry, mods, modsRoot) {
  // 沒有來源紀錄的（自己放進去、後來被取代的舊版）只能看位置
  const same = entry.source && entry.modId ? mods.filter((m) => m.origin && m.origin.source === entry.source && String(m.origin.modId) === String(entry.modId)) : null;
  const at = entry.originalRel && (same || mods).find((m) => placeKey(path.relative(modsRoot, m.path)) === placeKey(entry.originalRel));
  if (at) return at;
  return same?.length === 1 && baseKey(same[0].path) === baseKey(entry.originalRel || entry.folder || '') ? same[0] : null;
}

/**
 * 還原一份 MOD 備份到 Mods
 * - 放回原本的分類資料夾（說明檔記的位置；分類不在了就放 Mods 根目錄）
 * - 目前裝著同一個線上 MOD（同來源 + modId）時，把目前這份換進備份，等於「退回上一版」
 * @param o { modsRoot, current: { path } | null }
 * @returns 還原後的路徑
 */
function restore(root, id, o) {
  const full = resolveId(root, id);
  const entry = list(root, { withSize: false }).find((e) => e.path === full);
  if (!entry?.restorable) throw new Error('這份備份不能自動還原，請開啟資料夾手動處理');
  const { modsRoot } = o;
  if (!fs.existsSync(modsRoot)) throw new Error(`找不到 Mods 資料夾：${modsRoot}`);
  const original = entry.originalRel ? path.resolve(modsRoot, entry.originalRel) : null;
  let categoryDir = original && isInside(modsRoot, original) ? path.dirname(original) : modsRoot;
  if (!fs.existsSync(categoryDir)) categoryDir = modsRoot;

  let destName = entry.folder;
  let bak = ''; // 目前這份換進備份的位置
  if (o.current?.path && fs.existsSync(o.current.path)) {
    if (!isInside(modsRoot, o.current.path)) throw new Error('目前的 MOD 不在 Mods 資料夾內');
    // 目前這份換進備份；放回它的位置，沿用它的名稱與啟用狀態：標籤、備註、預設組合是用路徑認的，改過名也要對得上
    categoryDir = path.dirname(o.current.path);
    const curName = path.basename(o.current.path);
    bak = path.join(path.dirname(full), `${curName}-${Date.now()}`);
    try { moveDir(o.current.path, bak); } catch (e) { throw fsError(e, o.current.path); }
    try { fs.writeFileSync(`${bak}.json`, JSON.stringify({ gameId: entry.gameId, originalRel: path.relative(modsRoot, o.current.path), backedUpAt: new Date().toISOString() }, null, 2), 'utf8'); } catch {}
    destName = curName;
  }
  if (o.asDisabled && !/^disabled_?/i.test(destName)) destName = `DISABLED_${destName}`;
  let dest = path.join(categoryDir, destName);
  const disabled = /^disabled_?/i.test(destName);
  const clean = destName.replace(/^DISABLED_?/i, '');
  // 啟用版或停用版任一個已存在都要換名稱；只看同狀態的話會變成 SkinA 與 DISABLED_SkinA 並存，之後切換啟用會失敗
  if (fs.existsSync(path.join(categoryDir, clean)) || fs.existsSync(path.join(categoryDir, `DISABLED_${clean}`))) {
    dest = uniqueTarget(categoryDir, clean);
    if (disabled) dest = path.join(path.dirname(dest), `DISABLED_${path.basename(dest)}`);
  }
  try {
    moveDir(full, dest);
  } catch (e) {
    // 備份搬不出來（被其他程式開著、磁碟滿）：目前這份放回原位，不要讓 MOD 從遊戲裡消失
    if (bak) {
      try { moveDir(bak, o.current.path); } catch { /* 盡力還原，不蓋掉原本的錯誤 */ }
      try { fs.rmSync(`${bak}.json`, { force: true }); } catch {}
    }
    throw fsError(e, full);
  }
  fs.rmSync(`${full}.json`, { force: true });
  if (isLoose(modsRoot, dest)) demoteCover(dest); // 分類不在了、放到最外層時，_cover 會讓它被當成分類
  return dest;
}

/** restore 的非同步版本：跨磁碟搬移不阻塞主執行緒 */
const restoreAsync = (root, id, o) => fileOps.track('正在還原備份', o.modsRoot, () => restoreNow(root, id, o));

async function restoreNow(root, id, o) {
  const full = resolveId(root, id);
  const entry = list(root, { withSize: false }).find((e) => e.path === full);
  if (!entry?.restorable) throw new Error('這份備份不能自動還原，請開啟資料夾手動處理');
  const { modsRoot } = o;
  if (!fs.existsSync(modsRoot)) throw new Error(`找不到 Mods 資料夾：${modsRoot}`);
  const original = entry.originalRel ? path.resolve(modsRoot, entry.originalRel) : null;
  let categoryDir = original && isInside(modsRoot, original) ? path.dirname(original) : modsRoot;
  if (!fs.existsSync(categoryDir)) categoryDir = modsRoot;

  let destName = entry.folder;
  let bak = '';
  if (o.current?.path && fs.existsSync(o.current.path)) {
    if (!isInside(modsRoot, o.current.path)) throw new Error('目前的 MOD 不在 Mods 資料夾內');
    categoryDir = path.dirname(o.current.path);
    const curName = path.basename(o.current.path);
    bak = path.join(path.dirname(full), `${curName}-${Date.now()}`);
    try { await moveDirAsync(o.current.path, bak); } catch (e) { throw fsError(e, o.current.path); }
    try { await fs.promises.writeFile(`${bak}.json`, JSON.stringify({ gameId: entry.gameId, originalRel: path.relative(modsRoot, o.current.path), backedUpAt: new Date().toISOString() }, null, 2), 'utf8'); } catch {}
    destName = curName;
  }
  if (o.asDisabled && !/^disabled_?/i.test(destName)) destName = `DISABLED_${destName}`;
  let dest = path.join(categoryDir, destName);
  const disabled = /^disabled_?/i.test(destName);
  let clean = destName.replace(/^DISABLED_?/i, '');
  // 原本的分類不在了、要放到最外層：資料夾名稱剛好是角色名的話會被當成分類，換個名稱（封存還原也是這樣）
  const lost = !bak && original && isLoose(modsRoot, dest) && !isLoose(modsRoot, original);
  if (lost && o.scanOpts) {
    clean = looseName(full, clean, o.scanOpts);
    dest = path.join(categoryDir, `${disabled ? 'DISABLED_' : ''}${clean}`);
  }
  if (fs.existsSync(path.join(categoryDir, clean)) || fs.existsSync(path.join(categoryDir, `DISABLED_${clean}`))) {
    dest = uniqueTarget(categoryDir, clean);
    if (disabled) dest = path.join(path.dirname(dest), `DISABLED_${path.basename(dest)}`);
  }
  try {
    await moveDirAsync(full, dest);
  } catch (e) {
    if (bak) {
      try { await moveDirAsync(bak, o.current.path); } catch {}
      try { await fs.promises.rm(`${bak}.json`, { force: true }); } catch {}
    }
    throw fsError(e, full);
  }
  await fs.promises.rm(`${full}.json`, { force: true }).catch(() => {});
  if (isLoose(modsRoot, dest)) demoteCover(dest);
  if (lost) o.onMoved?.(original, dest);
  return dest;
}

module.exports = { followMove, followMoves, currentOf, list, listAsync, remove, planPrune, prune, autoPrune, restore, restoreAsync, dirSize, dirSizeAsync };

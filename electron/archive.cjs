// 封存久沒用的 MOD：壓成 7z 放到 %APPDATA%\modhub\archive\<遊戲>\，原資料夾刪掉省空間，需要時還原
//   archive\<遊戲>\<資料夾名>-<時間戳>.7z    壓縮檔（裡面第一層就是 MOD 資料夾）
//   archive\<遊戲>\<資料夾名>-<時間戳>.json  原本位置（相對 Mods）、名稱、大小、封存時間
// 另外記錄每個 MOD 什麼時候被停用（mod-usage.json），用來挑「停用很久」的 MOD
const fs = require('node:fs');
const path = require('node:path');
const { readJson, writeJson, isObject } = require('./json-store.cjs');
const { renameDir, isCategoryAt, looseName, demoteCover } = require('./scanner.cjs');
const { removeTree } = require('./installer.cjs');

const DAY = 86400000;

/** 停用時間紀錄：{ [gameId]: { [modKey]: 停用時間 } }；modKey 跟預設組合一樣（去掉 DISABLED_） */
function createUsage(file) {
  // 只試一次：停用時間沒記到只是少一筆，不值得為它卡住畫面。讀不到就丟錯不寫，別的紀錄才不會被洗掉
  const readAll = () => readJson(file, () => ({}), { validate: isObject, tries: 1 });
  const writeAll = (all) => writeJson(file, all, { backup: true });
  /** 一次改很多筆，只讀寫一次。marks: [{ key, enabled, at?, fresh? }]，依序套用。fresh：這次真的從啟用變成停用 */
  function markMany(gameId, marks) {
    if (!marks.some((m) => m.key)) return;
    const all = readAll();
    const g = all[gameId] || (all[gameId] = {});
    let dirty = false;
    for (const { key, enabled, at = Date.now(), fresh } of marks) {
      // 本來就停用的不覆蓋原本的時間；剛停用的要：舊時間是在別處啟用過、或從別台電腦匯入的
      if (!key || (enabled ? !(key in g) : g[key] && !fresh)) continue;
      if (enabled) delete g[key]; else g[key] = at;
      dirty = true;
    }
    if (dirty) writeAll(all);
  }
  return {
    get(gameId) { return readJson(file, () => ({}), { validate: isObject, soft: true })[gameId] || {}; },
    /** 啟用時清掉；停用時記下時間（已經記過的不覆蓋） */
    mark: (gameId, key, enabled, at) => markMany(gameId, [{ key, enabled, at }]),
    markMany,
    renameKey(gameId, from, to) {
      this.renameKeys(gameId, [{ from, to }]);
    },
    renameKeys(gameId, pairs) {
      const todo = (pairs || []).filter((p) => p.from && p.to && p.from !== p.to);
      if (!todo.length) return; // 啟用 / 停用不會改 key，復原一批時不用每個都讀檔
      const all = readAll();
      const g = all[gameId];
      if (!g) return;
      let changed = false;
      for (const { from, to } of todo) {
        if (!g[from]) continue;
        g[to] = g[from];
        delete g[from];
        changed = true;
      }
      if (changed) writeAll(all);
    },
  };
}

/**
 * 可以封存的 MOD：停用中、停用（或沒紀錄時資料夾最後修改）超過 days 天；大的排前面
 * mods: [{ path, name, category, enabled, size, mtime, key }]，usage: { key: 停用時間 }
 */
function candidates(mods, usage = {}, { days = 30, now = Date.now() } = {}) {
  const out = [];
  for (const m of mods || []) {
    if (m.enabled) continue;
    const since = usage[m.key] || m.mtime || 0;
    if (!since || now - since < days * DAY) continue;
    out.push({ ...m, since, sinceKnown: Boolean(usage[m.key]) });
  }
  return out.sort((a, b) => (b.size || 0) - (a.size || 0) || a.since - b.since);
}

const sidecar = (file) => file.replace(/\.7z$/i, '.json');

const PART = '.part';
/** 資料夾的識別碼：換成別的資料夾或不在了就會不一樣 */
function folderId(dir) {
  try { const s = fs.statSync(dir, { bigint: true }); return `${s.dev}:${s.ino}`; } catch { return ''; }
}
/** 裡面每個檔案的大小與修改時間：封存途中換了預覽圖、改了 ini 就會不一樣 */
async function contentSign(dir) {
  const out = [];
  const walk = async (d) => {
    for (const e of await fs.promises.readdir(d, { withFileTypes: true })) {
      const full = path.join(d, e.name);
      if (e.isDirectory()) await walk(full);
      else { const s = await fs.promises.lstat(full); out.push(`${full.slice(dir.length)}:${s.size}:${s.mtimeMs}`); }
    }
  };
  await walk(dir);
  return out.sort().join('\n');
}
/** 還原到一半被關掉留下的解壓資料夾：清單上看不到，可能和整個 MOD 一樣大 */
function dropStaleRestores(root, now) {
  let names = [];
  try { names = fs.readdirSync(root); } catch { return; }
  for (const n of names) {
    const at = Number(/^_restore-(\d{13})$/.exec(n)?.[1]);
    if (at && now - at > DAY) try { removeTree(path.join(root, n)); } catch { /* 下次再清 */ }
  }
}
/** 上次壓到一半被關掉留下的（超過一天的才清，別次封存可能還在壓） */
function dropStaleParts(dir, now) {
  for (const f of fs.readdirSync(dir)) {
    if (!f.endsWith(`.7z${PART}`)) continue;
    try { if (now - fs.statSync(path.join(dir, f)).mtimeMs > DAY) fs.rmSync(path.join(dir, f), { force: true }); } catch { /* 下次再清 */ }
  }
}

/** 壓縮 → 檢查壓縮檔 → 寫說明檔 → 刪原資料夾（任何一步失敗都不刪原資料夾） */
async function archiveMod({ gameId, modsRoot, modPath, archiveRoot, run7z, rm = removeTree, size = 0, now = Date.now(), kept = null }) {
  const rel = path.relative(modsRoot, modPath);
  if (!rel || rel.startsWith('..') || path.isAbsolute(rel)) throw new Error('不在 Mods 資料夾裡');
  const folder = path.basename(modPath);
  // 壓縮前先確認資料夾沒被占用：不然壓好了才刪不掉，會留下刪到一半的 MOD
  const probe = path.join(path.dirname(modPath), `.modhub-archive-${now}`);
  renameDir(modPath, probe);
  try {
    renameDir(probe, modPath);
  } catch {
    // 剛好在這一瞬間被別的程式開啟（防毒掃描等）：等一下再改回來，不要留下 .modhub-archive 開頭的資料夾
    await new Promise((r) => setTimeout(r, 1000));
    try { renameDir(probe, modPath); } catch { throw new Error(`「${folder}」暫時改不回原本的名稱，沒有封存。請關掉使用中的程式，把 ${probe} 改名回 ${folder}`); }
  }
  const dir = path.join(archiveRoot, gameId);
  fs.mkdirSync(dir, { recursive: true });
  const file = path.join(dir, `${folder}-${now}.7z`);
  // 檢查過才改成正式名稱：壓到一半被關掉的話，清單上不能出現打不開的封存
  const part = `${file}${PART}`;
  dropStaleParts(dir, now);
  dropStaleRestores(archiveRoot, now);
  const before = folderId(modPath);
  try {
    const sign = await contentSign(modPath);
    await run7z(['a', '-t7z', '-mx=5', '-bd', '-bso0', '-bsp0', part, modPath]);
    await run7z(['t', part, '-bd', '-bso0', '-bsp0']);
    // 壓縮期間使用者可能啟用了它、或裝了新版：那已經不是壓進去的那一份，不能刪
    if (!before || folderId(modPath) !== before || await contentSign(modPath).catch(() => '') !== sign) throw new Error(`「${folder}」在封存途中被改動過，沒有封存`);
    fs.renameSync(part, file);
  } catch (e) {
    fs.rmSync(part, { force: true });
    throw e;
  }
  const info = {
    gameId, rel, folder, name: folder.replace(/^DISABLED_?/i, ''), category: path.dirname(rel) === '.' ? '' : path.dirname(rel),
    size, archiveSize: fs.statSync(file).size, archivedAt: now, ...(kept && { kept }), // kept：標籤、備註、遊戲記住的造型
  };
  writeJson(sidecar(file), info, { space: 1 });
  await rm(modPath);
  return { id: `${gameId}/${path.basename(file)}`, file, ...info };
}

/** 列出封存（新的在前）；gameId 給了就只列那個遊戲 */
function list(archiveRoot, gameId) {
  const out = [];
  let games;
  try { games = fs.readdirSync(archiveRoot, { withFileTypes: true }).filter((d) => d.isDirectory() && !d.name.startsWith('_')); } catch { return out; }
  for (const g of games) {
    if (gameId && g.name !== gameId) continue;
    for (const f of fs.readdirSync(path.join(archiveRoot, g.name))) {
      if (!/\.7z$/i.test(f)) continue;
      const file = path.join(archiveRoot, g.name, f);
      const info = readJson(sidecar(file), null, { soft: true }) || { rel: f.replace(/-\d{13}\.7z$/i, ''), folder: f.replace(/-\d{13}\.7z$/i, '') };
      let archiveSize = info.archiveSize;
      if (!archiveSize) { try { archiveSize = fs.statSync(file).size; } catch {} }
      out.push({ id: `${g.name}/${f}`, gameId: g.name, file, ...info, name: info.name || info.folder, archiveSize });
    }
  }
  return out.sort((a, b) => (b.archivedAt || 0) - (a.archivedAt || 0));
}

function resolveId(archiveRoot, id) {
  const file = path.resolve(archiveRoot, String(id || ''));
  const rel = path.relative(path.resolve(archiveRoot), file);
  if (!rel || rel.startsWith('..') || path.isAbsolute(rel) || !/\.7z$/i.test(file)) throw new Error('找不到這個封存');
  if (!fs.existsSync(file)) throw new Error('封存檔不見了');
  return file;
}

/**
 * 還原到原本的位置（同名已存在就加編號）；成功後刪掉封存檔
 * @param scanOpts 掃描選項；給了才會檢查原本的分類還算不算分類，不算就改放 Mods 最外層，並回傳 movedFrom（原本的路徑）
 */
async function restore({ archiveRoot, id, modsRoot, run7z, moveDir, uniqueTarget, scanOpts = null, now = Date.now() }) {
  const file = resolveId(archiveRoot, id);
  const info = readJson(sidecar(file)) || {};
  dropStaleRestores(archiveRoot, now);
  const staging = path.join(archiveRoot, `_restore-${now}`);
  fs.mkdirSync(staging, { recursive: true });
  try {
    await run7z(['x', file, `-o${staging}`, '-y', '-bd', '-bso0', '-bsp0', '-snl-']);
    const top = fs.readdirSync(staging, { withFileTypes: true }).filter((e) => e.isDirectory());
    const src = top.length === 1 ? path.join(staging, top[0].name) : staging;
    const folder = info.folder || (top.length === 1 ? top[0].name : path.basename(file, '.7z'));
    let parent = path.join(modsRoot, info.category || '');
    const rel = path.relative(modsRoot, parent);
    if (rel.startsWith('..') || path.isAbsolute(rel)) throw new Error('原本的位置不在 Mods 資料夾裡');
    // 靠 _cover 圖辨識的分類被刪掉後，重建的空資料夾認不出是分類：放進去的話，整個資料夾會變成一個啟用中的 MOD
    const lost = Boolean(scanOpts && info.category && !isCategoryAt(parent, scanOpts));
    if (lost) parent = modsRoot;
    fs.mkdirSync(parent, { recursive: true });
    // uniqueTarget 用不含 DISABLED_ 的名稱比對，啟用 / 停用版本都不會撞名；停用中的照樣還原成停用
    const m = /^(DISABLED_?)(.*)$/i.exec(folder);
    const clean = m ? m[2] : folder;
    const free = uniqueTarget(parent, lost ? looseName(src, clean, scanOpts) : clean);
    const dest = m ? path.join(parent, `${m[1]}${path.basename(free)}`) : free;
    await moveDir(src, dest); // 跨磁碟是複製，要用非同步的版本，不然整個視窗會停住
    fs.rmSync(file, { force: true });
    fs.rmSync(sidecar(file), { force: true });
    if (lost) demoteCover(dest); // 最外層的資料夾有 _cover 會被當成分類
    return { path: dest, name: info.name || folder, kept: info.kept || null, ...(lost && { movedFrom: path.join(parent, info.category, folder) }) };
  } finally {
    removeTree(staging);
  }
}

/** 刪掉封存（移到資源回收筒） */
async function remove(archiveRoot, id, trash) {
  const file = resolveId(archiveRoot, id);
  await trash(file);
  if (fs.existsSync(sidecar(file))) await trash(sidecar(file));
}

module.exports = { createUsage, candidates, archiveMod, list, restore, remove, DAY };

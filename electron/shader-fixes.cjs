// 著色器修正：有些 MOD 附的是 <hash>-vs_replace.txt 這類檔案，要放在 XXMI 的 <遊戲>\ShaderFixes 才會生效，放在 Mods 裡沒有作用。
// ModHub 可以代為複製過去：只新增，不覆蓋別人放的（同一個 MOD 自己的舊版才換掉，舊的進資源回收筒）；放了哪些記在 <userData>\shader-fixes.json，移除時只動自己放的而且沒被改過的
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { readJson, writeJson, isObject } = require('./json-store.cjs');
const { isInside } = require('./installer.cjs');
const { cleanName } = require('./scanner.cjs');

const FIX_FILE = /^[0-9a-f]{16}-(?:vs|ps|cs|gs|hs|ds)(?:_replace)?\.txt$/i;
const MENTION = /[0-9a-f]{16}-(?:vs|ps|cs|gs|hs|ds)(?:_replace)?\.txt/gi;
const MAX_SIZE = 4 * 1024 * 1024;

const sha1 = (file) => crypto.createHash('sha1').update(fs.readFileSync(file)).digest('hex');
const fixesDir = (importerDir) => path.join(importerDir, 'ShaderFixes');

/** MOD 裡的一般檔案（不跟進連結） */
function walk(dir, depth = 0, out = []) {
  let list = [];
  try { list = fs.readdirSync(dir, { withFileTypes: true }); } catch { /* 讀不到就當沒有 */ }
  for (const e of list) {
    const full = path.join(dir, e.name);
    if (e.isDirectory()) { if (depth < 6) walk(full, depth + 1, out); } else if (e.isFile()) out.push(full);
  }
  return out;
}

/**
 * 這個 MOD 要放進 ShaderFixes 的檔案
 * @returns { files, extra }：extra = ShaderFixes 資料夾裡還有別種檔案（共用的 .hlsl、ini），只複製一部分會壞，要使用者自己看說明
 */
function fixesOf(modDir) {
  const all = walk(modDir);
  const files = all.filter((f) => FIX_FILE.test(path.basename(f)));
  const extra = all.some((f) => !files.includes(f) && /[\\/]shaderfixes[\\/]/i.test(`${path.sep}${path.relative(modDir, f)}`));
  return { files, extra };
}

/** 說明檔提到的著色器檔都已經在 ShaderFixes：使用者照說明搬過去了（MOD 裡就沒有了），不是檔案不見 */
function movedByUser(modDir, importerDir) {
  if (!importerDir) return false;
  const names = new Set();
  for (const f of walk(modDir)) {
    if (!/\.(txt|md)$/i.test(f)) continue;
    try { if (fs.statSync(f).size < 200 * 1024) for (const n of fs.readFileSync(f, 'utf8').match(MENTION) || []) names.add(n); } catch { /* 讀不到的略過 */ }
  }
  return names.size > 0 && [...names].every((n) => fs.existsSync(path.join(fixesDir(importerDir), n)));
}

/** 有空的 ShaderFixes 資料夾（檔案被搬走了） */
function emptyFixesDir(modDir, depth = 0) {
  let list = [];
  try { list = fs.readdirSync(modDir, { withFileTypes: true }); } catch { return false; }
  return list.some((e) => e.isDirectory() && (/^shaderfixes$/i.test(e.name) ? !walk(path.join(modDir, e.name)).length : depth < 3 && emptyFixesDir(path.join(modDir, e.name), depth + 1)));
}
const hasAnyFix = (importerDir) => { try { return fs.readdirSync(fixesDir(importerDir)).some((n) => FIX_FILE.test(n)); } catch { return false; } };

const storeFile = (userDataDir) => path.join(userDataDir, 'shader-fixes.json');
const load = (userDataDir, opts) => readJson(storeFile(userDataDir), () => ({}), { validate: isObject, ...opts });
const listOf = (all, gameId) => (Array.isArray(all[gameId]) ? all[gameId].filter((r) => r && FIX_FILE.test(String(r.name))) : []);
const save = (userDataDir, all) => writeJson(storeFile(userDataDir), all, { backup: true });

/** 確認真的是這個遊戲的 ShaderFixes（連到別處的資料夾連結不寫） */
function target(importerDir) {
  if (!importerDir || !fs.existsSync(importerDir)) throw new Error('找不到 XXMI 的遊戲資料夾，請到「設定」確認 XXMI 的位置');
  const dir = fixesDir(importerDir);
  fs.mkdirSync(dir, { recursive: true });
  if (!isInside(fs.realpathSync(importerDir), fs.realpathSync(dir))) throw new Error('這個遊戲的 ShaderFixes 是連到別處的資料夾，請自己複製');
  return dir;
}

/** 記錄裡這個 MOD 放的檔案 [{ name, sha1 }] */
const ownedBy = (userDataDir, gameId, modKey) => listOf(load(userDataDir, { soft: true }), gameId).filter((r) => r.modKey === modKey);
/** ShaderFixes 裡的這個檔案就是 ModHub 替同一個 MOD 放的那份（沒被改過） */
const isOwn = (own, name, hash) => own.some((r) => r.sha1 === hash && r.name.toLowerCase() === name.toLowerCase());

/** 這些檔案現在能不能放：都還沒放、內容一樣，或是這個 MOD 自己的舊版 */
function canPlace(files, importerDir, own) {
  return files.every((f) => {
    const to = path.join(fixesDir(importerDir), path.basename(f));
    try { return !fs.existsSync(to) || sha1(to) === sha1(f) || isOwn(own, path.basename(f), sha1(to)); } catch { return false; }
  });
}

/**
 * 複製到 ShaderFixes。先全部檢查過才動手；有同名但內容不同的檔案就一個都不寫，除非那是同一個 MOD 自己的舊版
 * @param o { userDataDir, gameId, importerDir, modDir, modKey, modName, trash(file) }
 * @returns { copied: 新放的個數（含換掉舊版的）, already: 本來就有的個數 }
 */
async function apply({ userDataDir, gameId, importerDir, modDir, modKey, modName, trash }) {
  const { files, extra } = fixesOf(modDir);
  if (!files.length) throw new Error('這個 MOD 裡沒有著色器修正檔');
  if (extra) throw new Error('ShaderFixes 資料夾裡還有其他檔案，請照 MOD 的說明自己複製');
  const dir = target(importerDir);
  const own = listOf(load(userDataDir), gameId).filter((r) => r.modKey === modKey);
  const todo = [];
  const names = new Map();
  let already = 0;
  for (const from of files) {
    const name = path.basename(from);
    if (fs.statSync(from).size > MAX_SIZE) throw new Error(`${name} 太大，不像著色器修正，沒有複製`);
    const hash = sha1(from);
    const dup = names.get(name.toLowerCase());
    if (dup && dup !== hash) throw new Error(`這個 MOD 裡有兩個不同的 ${name}，請照說明自己選一個`);
    if (dup) continue;
    names.set(name.toLowerCase(), hash);
    const to = path.join(dir, name);
    if (!fs.existsSync(to)) todo.push({ from, to, name, hash });
    else if (sha1(to) === hash) already++;
    else if (isOwn(own, name, sha1(to))) todo.push({ from, to, name, hash, old: fs.readFileSync(to) });
    else throw new Error(`ShaderFixes 裡已經有內容不同的 ${name}（可能是別的 MOD 放的），沒有覆蓋`);
  }
  if (!todo.length) return { copied: 0, already };
  const putBack = () => { for (const t of todo) if (t.old && !fs.existsSync(t.to)) fs.writeFileSync(t.to, t.old); };
  let all;
  try {
    for (const t of todo) if (t.old) await trash(t.to);
    all = load(userDataDir);
  } catch (e) { putBack(); throw e; }
  // 先記再寫：中途當掉也知道是誰放的。移除時會核對內容，記了沒寫成的不會誤刪
  const keep = listOf(all, gameId).filter((r) => !todo.some((t) => t.name.toLowerCase() === r.name.toLowerCase()));
  const done = [];
  try {
    save(userDataDir, { ...all, [gameId]: [...keep, ...todo.map((t) => ({ name: t.name, sha1: t.hash, modKey, modName, at: Date.now() }))] });
    for (const t of todo) { fs.copyFileSync(t.from, t.to, fs.constants.COPYFILE_EXCL); done.push(t); }
  } catch (e) {
    for (const t of done) { try { fs.unlinkSync(t.to); } catch { /* 留著也有紀錄，之後可以移除 */ } }
    if (todo.some((t) => t.old)) { try { putBack(); save(userDataDir, all); } catch { /* 舊版在資源回收筒 */ } }
    throw new Error(`複製到 ShaderFixes 失敗：${e.message}`);
  }
  return { copied: todo.length, already };
}

/** ModHub 放的、現在還在的 [{ name, modKey, modName, changed }]；changed = 之後被改過 */
function placed(userDataDir, gameId, importerDir) {
  return listOf(load(userDataDir, { soft: true }), gameId).flatMap((r) => {
    try { return [{ name: r.name, modKey: r.modKey || '', modName: r.modName || '', changed: sha1(path.join(fixesDir(importerDir), r.name)) !== r.sha1 }]; } catch { return []; }
  });
}

/** 移除 ModHub 放的檔案（移到資源回收筒）；被改過的不動 */
async function remove({ userDataDir, gameId, importerDir, names, trash }) {
  const dir = target(importerDir);
  let removed = 0;
  const kept = [];
  for (const r of listOf(load(userDataDir), gameId).filter((x) => names.includes(x.name))) {
    const file = path.join(dir, r.name);
    if (fs.existsSync(file)) {
      if (sha1(file) !== r.sha1) { kept.push(r.name); continue; }
      await trash(file);
    }
    const all = load(userDataDir);
    save(userDataDir, { ...all, [gameId]: listOf(all, gameId).filter((x) => x.name !== r.name) });
    removed++;
  }
  return { removed, kept };
}

/** MOD 改名或搬移後，紀錄也換成新的位置，不然會說「找不到這個 MOD」 */
function renameKey(userDataDir, gameId, from, to) {
  return renameKeys(userDataDir, gameId, [{ from, to }]);
}

function renameKeys(userDataDir, gameId, pairs) {
  const todo = (pairs || []).filter((p) => p.from && p.to && p.from !== p.to);
  if (!todo.length) return 0;
  const map = new Map(todo.map((p) => [p.from, p.to]));
  const all = load(userDataDir);
  const list = listOf(all, gameId);
  let n = 0;
  const next = list.map((r) => {
    const to = map.get(r.modKey);
    if (!to) return r;
    n++;
    return { ...r, modKey: to, modName: to.split('/').pop() };
  });
  if (n) save(userDataDir, { ...all, [gameId]: next });
  return n;
}

/** 紀錄裡的 MOD 現在是啟用、停用還是不見了（只看資料夾名稱，不掃描整個 Mods） */
function stateOf(modsRoot, modKey) {
  if (!modKey) return 'gone';
  const at = path.join(modsRoot, ...modKey.split('/'));
  if (fs.existsSync(at)) return 'on';
  const base = path.basename(at).toLowerCase();
  try { return fs.readdirSync(path.dirname(at)).some((n) => cleanName(n).toLowerCase() === base) ? 'off' : 'gone'; } catch { return 'gone'; }
}

/** MOD 停用或刪掉了、但還在 ShaderFixes 生效的 [{ name, modName, mod: 'off' | 'gone' }]；之後被改過的不算（ModHub 不能移除） */
function leftover(userDataDir, gameId, importerDir, modsRoot) {
  return placed(userDataDir, gameId, importerDir).filter((f) => !f.changed)
    .map((f) => ({ name: f.name, modName: f.modName, mod: stateOf(modsRoot, f.modKey) })).filter((f) => f.mod !== 'on');
}

/** 這些檔案裡，別的 MOD（modDirs）也附了同一份的：移除會害到它們。資料夾可能很大，用非同步的 */
async function sharedWith(names, importerDir, modDirs) {
  const want = new Map(names.map((n) => [n.toLowerCase(), n]));
  const out = new Set();
  const look = async (dir, depth) => {
    let list = [];
    try { list = await fs.promises.readdir(dir, { withFileTypes: true }); } catch { /* 讀不到就當沒有 */ }
    for (const e of list) {
      const full = path.join(dir, e.name);
      if (e.isDirectory()) { if (depth < 6) await look(full, depth + 1); continue; }
      const name = e.isFile() && want.get(e.name.toLowerCase());
      if (name && !out.has(name)) { try { if (sha1(full) === sha1(path.join(fixesDir(importerDir), name))) out.add(name); } catch { /* 剛被移走 */ } }
    }
  };
  for (const d of modDirs) await look(d, 0);
  return out;
}

module.exports = { ownedBy, canPlace, renameKey, renameKeys, leftover, sharedWith, FIX_FILE, fixesDir, fixesOf, movedByUser, emptyFixesDir, hasAnyFix, sha1, apply, placed, remove };

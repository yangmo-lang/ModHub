// 著色器修正：有些 MOD 附的是 <hash>-vs_replace.txt 這類檔案，要放在 XXMI 的 <遊戲>\ShaderFixes 才會生效，放在 Mods 裡沒有作用。
// ModHub 可以代為複製過去：只新增、不覆蓋；放了哪些記在 <userData>\shader-fixes.json，移除時只動自己放的而且沒被改過的
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { readJson, writeJson, isObject } = require('./json-store.cjs');
const { isInside } = require('./installer.cjs');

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

/**
 * 複製到 ShaderFixes。先全部檢查過才動手；有同名但內容不同的檔案就一個都不寫
 * @param o { userDataDir, gameId, importerDir, modDir, modKey, modName }
 * @returns { copied: 新放的個數, already: 本來就有的個數 }
 */
function apply({ userDataDir, gameId, importerDir, modDir, modKey, modName }) {
  const { files, extra } = fixesOf(modDir);
  if (!files.length) throw new Error('這個 MOD 裡沒有著色器修正檔');
  if (extra) throw new Error('ShaderFixes 資料夾裡還有其他檔案，請照 MOD 的說明自己複製');
  const dir = target(importerDir);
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
    else throw new Error(`ShaderFixes 裡已經有內容不同的 ${name}（可能是別的 MOD 放的），沒有覆蓋`);
  }
  if (!todo.length) return { copied: 0, already };
  // 先記再寫：中途當掉也知道是誰放的。移除時會核對內容，記了沒寫成的不會誤刪
  const all = load(userDataDir);
  const keep = listOf(all, gameId).filter((r) => !todo.some((t) => t.name.toLowerCase() === r.name.toLowerCase()));
  save(userDataDir, { ...all, [gameId]: [...keep, ...todo.map((t) => ({ name: t.name, sha1: t.hash, modKey, modName, at: Date.now() }))] });
  const done = [];
  try {
    for (const t of todo) { fs.copyFileSync(t.from, t.to, fs.constants.COPYFILE_EXCL); done.push(t); }
  } catch (e) {
    for (const t of done) { try { fs.unlinkSync(t.to); } catch { /* 留著也有紀錄，之後可以移除 */ } }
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

module.exports = { FIX_FILE, fixesDir, fixesOf, movedByUser, emptyFixesDir, hasAnyFix, sha1, apply, placed, remove };

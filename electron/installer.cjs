// 解壓與安裝：下載來的壓縮檔一律當成不可信資料
//  - 只解壓、不執行任何檔案
//  - 先解到暫存區（staging），檢查路徑都在暫存區內、移除符號連結
//  - 預設排除可執行檔（.exe/.dll/.bat…）
//  - 使用者確認後才搬進 Mods
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { execFile } = require('node:child_process');
const fileOps = require('./file-ops.cjs');
const { zipCodepage } = require('./zip-names.cjs');
const { sanitizeEntryPath } = require('./entry-path.cjs');

const EXEC_EXT = new Set(['.exe', '.dll', '.bat', '.cmd', '.ps1', '.vbs', '.vbe', '.js', '.jse', '.wsf', '.scr', '.msi', '.com', '.lnk', '.reg', '.hta', '.cpl', '.jar', '.sys',
  '.pif', '.msc', '.chm', '.settingcontent-ms', '.appref-ms', '.application', '.appinstaller', '.appx', '.msix', '.msp', '.jnlp', '.diagcab',
  '.wsh', '.ws', '.sct', '.psm1', '.py', '.pyw', '.ocx', '.asi', '.xll', '.inf', '.rdp', '.iso', '.img', '.vhd', '.vhdx']);
// 一律不裝：檔案總管只要打開資料夾就會去讀，裡面可以指到別人的主機。常見的「作者網站.url」也算，來源頁 ModHub 另外有記
const SHELL_EXT = new Set(['.url', '.scf', '.library-ms', '.searchconnector-ms']);
const isShellFile = (rel) => SHELL_EXT.has(path.extname(rel).toLowerCase()) || path.basename(rel).toLowerCase() === 'desktop.ini';
const IMAGE_EXT = new Set(['.png', '.jpg', '.jpeg', '.webp', '.gif']);
const JUNK = new Set(['__macosx', '.ds_store', 'thumbs.db', 'desktop.ini']);
const ARCHIVE_EXT = new Set(['.zip', '.7z', '.rar', '.tar', '.gz', '.tgz', '.bz2', '.xz']);

function sevenZipPath() {
  // 打包成 asar 時要改用 app.asar.unpacked 裡的路徑
  return path.join(__dirname, '..', 'vendor', '7zip', '7za.exe').replace('app.asar', 'app.asar.unpacked');
}

function isInside(root, target) {
  const rel = path.relative(path.resolve(root), path.resolve(target));
  return rel === '' || (!rel.startsWith('..') && !path.isAbsolute(rel));
}

/** 7z 的系統錯誤訊息是系統語言、用主控台字碼頁輸出（繁中是 Big5），直接當 UTF-8 會變亂碼、也比對不到「空間不足」 */
function decodeOutput(buf) {
  try { return new TextDecoder('utf-8', { fatal: true }).decode(buf); } catch { return new TextDecoder('big5').decode(buf); }
}

const DISK_FULL = /ENOSPC|空間不足|空间不足|not enough space|no space left|disk (is )?full/i;
/** 解壓失敗是不是因為磁碟滿了；訊息可能是任何語言，所以也看實際剩餘空間 */
function isDiskFull(e, dir) {
  if (e.code === 'ENOSPC' || DISK_FULL.test(`${e.message || ''} ${e.output || ''}`)) return true;
  try { const s = fs.statfsSync(dir); return s.bavail * s.bsize < 16 * 1024 * 1024; } catch { return false; }
}

function run7z(args, { signal } = {}) {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) { reject(signal.reason || Object.assign(new Error('已取消'), { name: 'AbortError' })); return; }
    let killed = false;
    const onAbort = () => { killed = true; try { child.kill(); } catch {} };
    const child = execFile(sevenZipPath(), args, { windowsHide: true, maxBuffer: 16 * 1024 * 1024, encoding: 'buffer' }, (err, out, errOut) => {
      signal?.removeEventListener?.('abort', onAbort);
      const stdout = decodeOutput(out);
      const stderr = decodeOutput(errOut);
      if (killed || signal?.aborted) {
        reject(signal?.reason || Object.assign(new Error('已取消'), { name: 'AbortError' }));
      } else if (err) {
        const e = new Error(`解壓失敗：${(stderr || stdout || err.message).toString().trim().split('\n').slice(-2).join(' ')}`);
        e.output = `${stdout}\n${stderr}`; // 完整輸出：「需要密碼」不一定在最後兩行
        reject(e);
      }
      else resolve(stdout);
    });
    if (signal) signal.addEventListener('abort', onAbort, { once: true });
    // 7z 要求輸入密碼時會一直等標準輸入；直接關掉，避免永遠停在「解壓中」
    child.stdin?.end();
  });
}

function passwordError(password) {
  const e = new Error(password ? '密碼不對，請再試一次' : '這個壓縮檔有密碼（通常寫在 MOD 的網頁說明裡），請輸入密碼');
  e.code = 'ARCHIVE_PASSWORD';
  return e;
}

function extractRar(archive, dest, password, { signal } = {}) {
  const { Worker } = require('node:worker_threads');
  const cancelled = () => signal?.reason || Object.assign(new Error('已取消'), { name: 'AbortError' });
  return new Promise((resolve, reject) => {
    if (signal?.aborted) { reject(cancelled()); return; }
    const job = { archive, dest, password };
    const worker = new Worker(path.join(__dirname, 'unrar-worker.cjs'), { workerData: job });
    let settled = false;
    const finish = (fn, v) => { if (settled) return; settled = true; signal?.removeEventListener?.('abort', onAbort); fn(v); };
    const onAbort = () => { Promise.resolve(worker.terminate()).finally(() => finish(reject, cancelled())); };
    signal?.addEventListener?.('abort', onAbort, { once: true });
    worker.once('message', (r) => (r.ok ? finish(resolve) : finish(reject, Object.assign(new Error(r.error.message), r.error))));
    worker.once('error', (e) => finish(reject, e));
    worker.once('exit', (code) => { if (!signal?.aborted) finish(reject, new Error(`解壓程式中途結束（${code}）`)); });
  });
}

/**
 * 壓縮檔實際的格式。先看檔頭：作者常直接改副檔名（zip 改成 .rar），WinRAR 看內容所以打得開，
 * 照副檔名選解壓程式就會說檔案壞掉。認不出來才看副檔名
 */
function archiveKind(file) {
  const head = Buffer.alloc(6);
  try {
    const fd = fs.openSync(file, 'r');
    try { fs.readSync(fd, head, 0, 6, 0); } finally { fs.closeSync(fd); }
  } catch { /* 讀不到：交給解壓程式報錯 */ }
  const hex = head.toString('hex');
  if (hex === '526172211a07') return 'rar';
  if (/^504b(0304|0506)/.test(hex)) return 'zip';
  if (hex === '377abcaf271c') return '7z';
  return path.extname(file).toLowerCase().slice(1);
}

/** 解壓到 dest（必須是空資料夾）；有密碼或密碼不對時丟出 code = 'ARCHIVE_PASSWORD' */
async function extractArchive(archive, dest, password = '', opts = {}) {
  fs.mkdirSync(dest, { recursive: true });
  const kind = archiveKind(archive);
  try {
    if (kind === 'rar') {
      await extractRar(archive, dest, password, opts);
    } else {
      // -snl- 不建立符號連結；7z 本身也會拒絕危險路徑。一定要帶 -p（空的也要），否則遇到加密檔會停下來問密碼
      const cp = kind === 'zip' ? zipCodepage(archive) : '';
      await run7z(['x', archive, ...(cp ? [`-mcp=${cp}`] : []), `-o${dest}`, '-y', '-bd', '-bso0', '-bsp0', '-snl-', `-p${password}`], opts);
    }
  } catch (e) {
    if (e?.name === 'AbortError' || opts.signal?.aborted) throw e;
    const detail = `${e.reason || ''} ${e.message || ''} ${e.output || ''}`;
    if (/password|encrypted/i.test(detail)) throw passwordError(password);
    if (isDiskFull(e, dest)) e.code = 'ENOSPC';
    // 7z 的原文（ERRORS: Is not archive 之類）使用者看不懂
    else if (/is not (an? )?archive|headers error|unexpected end|data error|crc failed|can ?not open (the )?file/i.test(detail)) e.message = '壓縮檔損壞或不完整，解不開（請重新下載一次）';
    throw e;
  }
  await hardenTreeAsync(dest);
}

/** 非同步移除符號連結 / junction，確認所有檔案都在 root 內（已驗證父目錄則一般檔案免重複 realpath） */
async function hardenTreeAsync(root) {
  const real = await fs.promises.realpath(root);
  const walk = async (dir) => {
    const entries = await fs.promises.readdir(dir, { withFileTypes: true });
    for (const e of entries) {
      const full = path.join(dir, e.name);
      const st = await fs.promises.lstat(full);
      if (st.isSymbolicLink()) { await removeTreeAsync(full); continue; }
      if (st.isDirectory()) {
        if (!isInside(real, await fs.promises.realpath(full))) { await removeTreeAsync(full); continue; }
        await walk(full);
      } else if (!(st.mode & 0o200)) {
        try { await fs.promises.chmod(full, st.mode | 0o200); } catch {}
      }
    }
  };
  await walk(root);
}

/** 移除符號連結 / junction，確認所有檔案都在 root 內 */
function hardenTree(root) {
  const real = fs.realpathSync(root); // 暫存資料夾本身可能就在連結底下
  const walk = (dir) => {
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, e.name);
      const st = fs.lstatSync(full);
      if (st.isSymbolicLink() || !isInside(real, fs.realpathSync(full))) { removeTree(full); continue; }
      if (st.isDirectory()) walk(full);
      else makeWritable(full, st); // 7z 會保留唯讀屬性，之後刪暫存、更新 MOD 都會卡在這個檔案
    }
  };
  walk(root);
}

/** 拿掉唯讀屬性；回傳有沒有真的改到東西 */
function makeWritable(file, st) {
  if (st.mode & 0o200) return false;
  try { fs.chmodSync(file, st.mode | 0o200); return true; } catch { return false; }
}

/**
 * 刪整個資料夾或檔案（不存在就算了）。不能用 fs.rmSync(recursive)，Electron 內建的 Node 有兩個問題：
 * - 會跟進資料夾連結（junction），把連結指向的外部檔案也刪光；這裡只拿掉連結本身
 * - 唯讀檔會丟 EPERM（即使 force）；使用者自己複製進 Mods 的 MOD 常帶唯讀屬性
 */
function removeTree(p) {
  let st;
  try { st = fs.lstatSync(p); } catch (e) { if (e.code === 'ENOENT') return; throw e; }
  if (st.isDirectory() && !st.isSymbolicLink()) {
    for (const n of fs.readdirSync(p)) removeTree(path.join(p, n));
    fs.rmdirSync(p);
    return;
  }
  if (!st.isSymbolicLink()) makeWritable(p, st);
  fs.unlinkSync(p);
}

/** 改名；剛寫好的檔案常被防毒掃到而暫時改不了，等一下再試（最多約 2 秒） */
function renameRetry(from, to) {
  for (let i = 0; ; i++) {
    try { fs.renameSync(from, to); return; } catch (e) {
      if (i >= 20 || !['EPERM', 'EACCES', 'EBUSY'].includes(e.code)) throw e;
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 100);
    }
  }
}

/**
 * 複製整個資料夾。不用 fs.cpSync：它的原生實作在部分 Node 版本碰到中文路徑會讓整個程式當掉（接不到錯誤）
 * @param overwrite false = 已經有的檔案不動（補回缺的檔案用）
 */
function copyTree(src, dest, { overwrite = true } = {}) {
  const st = fs.lstatSync(src);
  if (st.isDirectory()) {
    fs.mkdirSync(dest, { recursive: true });
    for (const n of fs.readdirSync(src)) copyTree(path.join(src, n), path.join(dest, n), { overwrite });
  } else if (overwrite || !fs.existsSync(dest)) {
    if (st.isSymbolicLink()) fs.symlinkSync(fs.readlinkSync(src), dest, fs.statSync(src, { throwIfNoEntry: false })?.isDirectory() ? 'junction' : 'file');
    else fs.copyFileSync(src, dest);
  }
}

/**
 * 跨磁碟複製時先用的暫名：複製到一半被關掉，正式名稱底下不能出現不完整的 MOD / 備份。
 * DISABLED 開頭讓 3DMigoto 不會載入它
 */
const partialPath = (dest) => path.join(path.dirname(dest), `DISABLED_.modhub-partial-${path.basename(dest)}`);

function listTree(dir, base = dir, out = []) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, e.name);
    if (e.isDirectory()) listTree(full, base, out);
    else out.push({ rel: path.relative(base, full), size: fs.statSync(full).size });
  }
  return out;
}

/** 找出真正的 MOD 根目錄：一路往下穿過「只有一個子資料夾、沒有檔案」的外層 */
function findModRoot(dir) {
  let cur = dir;
  for (let i = 0; i < 6; i++) {
    const entries = fs.readdirSync(cur, { withFileTypes: true }).filter((e) => !JUNK.has(e.name.toLowerCase()));
    const dirs = entries.filter((e) => e.isDirectory());
    const files = entries.filter((e) => e.isFile());
    if (files.length === 0 && dirs.length === 1) cur = path.join(cur, dirs[0].name);
    else break;
  }
  return cur;
}

function analyze(stagingDir) {
  const root = findModRoot(stagingDir);
  const files = listTree(root);
  const lower = (f) => f.rel.toLowerCase();
  const inis = files.filter((f) => lower(f).endsWith('.ini'));
  const executables = files.filter((f) => EXEC_EXT.has(path.extname(lower(f))));
  const archives = files.filter((f) => ARCHIVE_EXT.has(path.extname(lower(f))));
  const images = files.filter((f) => IMAGE_EXT.has(path.extname(lower(f))));
  // 多個獨立 MOD 包在一起：第一層有多個資料夾且各自含 ini
  const topDirs = fs.readdirSync(root, { withFileTypes: true }).filter((e) => e.isDirectory() && !JUNK.has(e.name.toLowerCase()));
  const variants = topDirs.filter((d) => listTree(path.join(root, d.name)).some((f) => lower(f).endsWith('.ini'))).map((d) => d.name);
  // 終末地的 EFF MOD（mod.ini 有 [Mod] format=、*.effres）或 EFF 框架本體（plugin/eff.dll）
  const effInfo = require('./eff.cjs').classifyFiles(files, (rel) => {
    try { return fs.readFileSync(path.join(root, rel), 'utf8').slice(0, 4096); } catch { return ''; }
  });
  return {
    effMod: effInfo.effMod,
    effFramework: effInfo.framework,
    root,
    rootName: path.basename(root),
    fileCount: files.length,
    totalSize: files.reduce((s, f) => s + f.size, 0),
    iniCount: inis.length,
    inis: inis.slice(0, 20).map((f) => f.rel),
    executables: executables.map((f) => f.rel),
    shellFiles: files.map((f) => f.rel).filter(isShellFile),
    nestedArchives: archives.map((f) => f.rel),
    hasImage: images.length > 0,
    variants: hasDirectIni(root) ? [] : variants,
  };
}

function hasDirectIni(dir) {
  return fs.readdirSync(dir, { withFileTypes: true }).some((e) => e.isFile() && e.name.toLowerCase().endsWith('.ini'));
}

function removeFiles(root, rels) {
  for (const rel of rels) {
    const full = path.join(root, rel);
    if (isInside(root, full)) fs.rmSync(full, { force: true });
  }
}

function uniqueTarget(dir, name) {
  let target = path.join(dir, name);
  // 停用版也要避開；要看「這次的候選名稱」的停用版，原本寫死 DISABLED_<name>，已有停用版時會無窮迴圈
  for (let i = 2; fs.existsSync(target) || fs.existsSync(path.join(dir, `DISABLED_${path.basename(target)}`)); i++) {
    target = path.join(dir, `${name} (${i})`);
  }
  return target;
}

/** 跨磁碟只能複製再刪除：任何一步失敗都要讓 src 維持完整，不能留下刪到一半的 MOD */
function moveAcrossDrives(src, dest) {
  // 裡面有檔案被別的程式開著時，改名會直接失敗：先試，不要等複製完才發現刪不掉
  const probe = `${src}.modhub-move`;
  fs.renameSync(src, probe);
  for (let i = 0; ; i++) {
    try { fs.renameSync(probe, src); break; } catch (e) {
      if (i >= 20) throw new Error(`「${path.basename(src)}」暫時改不回原本的名稱，沒有搬移。請關掉使用中的程式，把 ${probe} 改名回 ${path.basename(src)}（${e.message}）`);
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 100); // 剛好被防毒掃到：等一下再改回來
    }
  }
  const partial = partialPath(dest);
  try {
    removeTree(partial);
    copyTree(src, partial);
    renameRetry(partial, dest);
  } catch (e) {
    try { removeTree(partial); } catch { /* 還被占用：下次搬移前會再清，不要蓋掉真正的原因 */ }
    throw e;
  }
  try {
    removeTree(src);
  } catch (e) {
    // 刪到一半：從剛複製好的那份補回缺的檔案；補不回來就留著那份，不要兩邊都沒有
    copyTree(dest, src, { overwrite: false });
    removeTree(dest);
    throw e;
  }
}

function moveDir(src, dest) {
  try {
    fs.renameSync(src, dest);
  } catch (e) {
    if (e.code !== 'EXDEV') throw e;
    moveAcrossDrives(src, dest);
  }
}

/**
 * 安裝：把 staging 裡的 MOD 根目錄搬進分類資料夾
 * @param {object} o
 *  modsRoot, categoryDir（已建立好的分類資料夾）, analysis, folderName,
 *  excludeExecutables, replacePath（更新時要取代的舊 MOD）, backupDir, backupNote（寫進備份說明檔）, meta（寫入 .modhub.json）,
 *  onPlan（動手搬之前告知 { target, backupPath }，讓呼叫端先記下來，搬到一半關掉才接得回來）,
 *  onWarn（kind, 錯誤）：MOD 已經裝好，但後面的小事沒做成。kind = 'cover' 封面沒改名 | 'meta' 來源沒記到
 */
function install(o) {
  const { analysis, categoryDir, modsRoot } = o;
  if (!isInside(modsRoot, categoryDir)) throw new Error('目標分類不在 Mods 目錄內');
  // 要在刪檔之前擋：刪完才發現沒東西可裝，使用者取消勾選再試也找不回來了
  if (o.excludeExecutables && analysis.executables.length && analysis.executables.length >= analysis.fileCount) {
    throw new Error('裡面只有可執行檔，排除後就沒有東西可以安裝了（這通常是工具程式而不是 MOD）');
  }
  if (o.excludeExecutables && analysis.executables.length) removeFiles(analysis.root, analysis.executables);
  if (analysis.shellFiles?.length) removeFiles(analysis.root, analysis.shellFiles);

  const folderName = sanitizeEntryPath(o.folderName || analysis.rootName).split(path.sep).pop();
  const { isLoose, demoteCover } = require('./scanner.cjs');
  const loose = isLoose(modsRoot, o.replacePath && fs.existsSync(o.replacePath) ? o.replacePath : path.join(categoryDir, folderName));
  let target;
  if (o.replacePath && fs.existsSync(o.replacePath)) {
    // 更新：沿用舊資料夾名稱（含 DISABLED_）與位置。標籤、備註、預設組合和遊戲記住的切換狀態都是用路徑認的，
    // 換成新壓縮檔裡的資料夾名稱會全部對不上
    if (!isInside(modsRoot, o.replacePath)) throw new Error('要取代的 MOD 不在 Mods 目錄內');
    // 舊版本先備份
    fs.mkdirSync(o.backupDir, { recursive: true });
    const backupPath = path.join(o.backupDir, `${path.basename(o.replacePath)}-${Date.now()}`);
    o.onPlan?.({ target: o.replacePath, backupPath });
    // 旁邊放一個說明檔：原本在哪個分類，「設定 → 備份」還原時放回去（electron/backups.cjs）
    try {
      fs.writeFileSync(`${backupPath}.json`, JSON.stringify({ ...(o.backupNote || {}), originalRel: path.relative(modsRoot, o.replacePath), backedUpAt: new Date().toISOString() }, null, 2), 'utf8');
    } catch (e) { console.warn('寫入備份說明檔失敗（還原時會放回根目錄）：', e); }
    try {
      moveDir(o.replacePath, backupPath);
    } catch (e) {
      fs.rmSync(`${backupPath}.json`, { force: true });
      throw require('./scanner.cjs').fsError(e, o.replacePath);
    }
    target = o.replacePath;
    try {
      moveDir(analysis.root, target);
    } catch (e) {
      // 新版搬不進去（磁碟滿、被防毒鎖住）：把舊版放回原位，不要讓 MOD 從遊戲裡消失
      removeTree(target);
      moveDir(backupPath, o.replacePath);
      fs.rmSync(`${backupPath}.json`, { force: true });
      throw e.code === 'ENOSPC' ? e : require('./scanner.cjs').fsError(e, target);
    }
    keepCustomCover(backupPath, target, loose);
  } else {
    target = uniqueTarget(categoryDir, folderName);
    o.onPlan?.({ target });
    try { moveDir(analysis.root, target); } catch (e) { throw e.code === 'ENOSPC' ? e : require('./scanner.cjs').fsError(e, target); }
  }
  // MOD 已經搬進去了：從這裡開始不能再丟錯誤，不然會說「安裝失敗」，再按一次又裝成兩份
  const warn = (kind, e) => { console.warn('MOD 裝好了，但收尾沒做完：', kind, e); o.onWarn?.(kind, e); };
  if (loose) try { demoteCover(target); } catch (e) { warn('cover', e); }
  if (o.meta) try { writeMeta(target, o.meta); } catch (e) { warn('meta', e); }
  return target;
}

/** 記下線上來源（檢查更新要用）；寫到一半失敗不留下壞掉的檔案 */
function writeMeta(modDir, meta) {
  const file = path.join(modDir, '.modhub.json');
  try {
    fs.writeFileSync(file, JSON.stringify({ ...meta, installedAt: new Date().toISOString() }, null, 2), 'utf8');
  } catch (e) {
    try { fs.rmSync(file, { force: true }); } catch { /* 讀的時候會當成沒有來源 */ }
    throw e;
  }
}

/** EFF 的滑桿值存在 MOD 裡的 state.ini：更新時帶到新版（新版自己附了一份的話，只換同名的值） */
function keepEffState(from, to) {
  const old = path.join(from, 'state.ini');
  const now = path.join(to, 'state.ini');
  if (!fs.existsSync(old) || !fs.existsSync(path.join(to, 'mod.ini'))) return;
  if (!fs.existsSync(now)) { fs.copyFileSync(old, now); return; }
  const KV = /^(\s*)([^=;[]+?)(\s*=\s*)(.*?)(\s*)$/;
  const mine = new Map();
  /** 只看 [Values] 區段 */
  const inValues = () => { let on = false; return (line) => { const s = /^\s*\[([^\]]+)\]/.exec(line); if (s) on = s[1].trim().toLowerCase() === 'values'; return on && !s; }; };
  const a = inValues();
  for (const line of fs.readFileSync(old, 'utf8').split(/\r?\n/)) { const m = a(line) && KV.exec(line); if (m) mine.set(m[2].toLowerCase(), m[4]); }
  const b = inValues();
  const next = fs.readFileSync(now, 'utf8').split('\n').map((line) => { const m = b(line) && KV.exec(line); return m && mine.has(m[2].toLowerCase()) ? `${m[1]}${m[2]}${m[3]}${mine.get(m[2].toLowerCase())}${m[5]}` : line; }).join('\n');
  fs.writeFileSync(now, next);
}

/** 使用者自訂的預覽圖帶到新版：分類裡的是 _cover.*，未分類（loose）的是 preview.*（見 scanner.writeModCover） */
function keepCustomCover(from, to, loose) {
  const { customCover, modCoverFiles, COVER_MARK } = require('./scanner.cjs');
  try {
    const old = customCover(from);
    if (!old) return;
    for (const f of modCoverFiles(to, loose)) fs.rmSync(f, { force: true });
    const name = `${loose ? 'preview' : '_cover'}${path.extname(old)}`;
    fs.copyFileSync(path.join(from, old), path.join(to, name));
    if (loose) fs.writeFileSync(path.join(to, COVER_MARK), name);
  } catch (e) { console.warn('帶入自訂預覽圖失敗：', e); }
}

function newStagingDir(base) {
  const dir = path.join(base, crypto.randomUUID());
  fs.mkdirSync(dir, { recursive: true });
  return dir;
}

function md5File(file) {
  return new Promise((resolve, reject) => {
    const h = crypto.createHash('md5');
    fs.createReadStream(file).on('data', (d) => h.update(d)).on('end', () => resolve(h.digest('hex'))).on('error', reject);
  });
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const IO_BATCH = 12;
/**
 * 一批一批做。有一個失敗也要等同一批的都停下來才丟錯：
 * 還在背景刪除、複製的話，呼叫端的補救（把檔案複製回去、清掉半成品）會跟它們互相打架，MOD 可能整個不見
 */
async function runBatched(items, fn) {
  for (let i = 0; i < items.length; i += IO_BATCH) {
    const bad = (await Promise.allSettled(items.slice(i, i + IO_BATCH).map(fn))).find((r) => r.status === 'rejected');
    if (bad) throw bad.reason;
  }
}

async function removeTreeAsync(p) {
  let st;
  try { st = await fs.promises.lstat(p); } catch (e) { if (e.code === 'ENOENT') return; throw e; }
  if (st.isDirectory() && !st.isSymbolicLink()) {
    const names = await fs.promises.readdir(p);
    await runBatched(names, (n) => removeTreeAsync(path.join(p, n)));
    await fs.promises.rmdir(p);
    return;
  }
  if (!st.isSymbolicLink() && !(st.mode & 0o200)) {
    try { await fs.promises.chmod(p, st.mode | 0o200); } catch {}
  }
  await fs.promises.unlink(p);
}

async function renameRetryAsync(from, to) {
  for (let i = 0; ; i++) {
    try { await fs.promises.rename(from, to); return; } catch (e) {
      if (i >= 20 || !['EPERM', 'EACCES', 'EBUSY'].includes(e.code)) throw e;
      await sleep(100);
    }
  }
}

async function copyTreeAsync(src, dest, { overwrite = true } = {}) {
  const st = await fs.promises.lstat(src);
  if (st.isDirectory()) {
    await fs.promises.mkdir(dest, { recursive: true });
    const names = await fs.promises.readdir(src);
    await runBatched(names, (n) => copyTreeAsync(path.join(src, n), path.join(dest, n), { overwrite }));
  } else {
    if (!overwrite) {
      try { await fs.promises.access(dest); return; } catch {}
    }
    if (st.isSymbolicLink()) {
      const target = await fs.promises.readlink(src);
      const isDir = await fs.promises.stat(src).then((s) => s.isDirectory(), () => false);
      await fs.promises.symlink(target, dest, isDir ? 'junction' : 'file');
    } else {
      await fs.promises.copyFile(src, dest);
    }
  }
}

const moveAcrossDrivesAsync = (src, dest) => fileOps.whileCopying([`${src}.modhub-move`, partialPath(dest)], () => copyAcrossDrives(src, dest));

async function copyAcrossDrives(src, dest) {
  const probe = `${src}.modhub-move`;
  await fs.promises.rename(src, probe);
  for (let i = 0; ; i++) {
    try { await fs.promises.rename(probe, src); break; } catch (e) {
      if (i >= 20) throw new Error(`「${path.basename(src)}」暫時改不回原本的名稱，沒有搬移。請關掉使用中的程式，把 ${probe} 改名回 ${path.basename(src)}（${e.message}）`);
      await sleep(100);
    }
  }
  const partial = partialPath(dest);
  try {
    await removeTreeAsync(partial);
    await copyTreeAsync(src, partial);
    await renameRetryAsync(partial, dest);
  } catch (e) {
    try { await removeTreeAsync(partial); } catch {}
    throw e;
  }
  try {
    await removeTreeAsync(src);
  } catch (e) {
    await copyTreeAsync(dest, src, { overwrite: false });
    await removeTreeAsync(dest);
    throw e;
  }
}

async function moveDirAsync(src, dest) {
  try {
    fs.renameSync(src, dest);
  } catch (e) {
    if (e.code !== 'EXDEV') throw e;
    await moveAcrossDrivesAsync(src, dest);
  }
}

const installAsync = (o) => fileOps.track('正在安裝 MOD', o.modsRoot, () => installNow(o));

/** 不安裝的檔案先移到旁邊：裝好才刪；安裝失敗就放回去，使用者改成「要裝」再試時還在 */
function setAside(root, rels, holdRoot) {
  // 不能放在這個工作的暫存資料夾裡：中途當掉的話，重開後檔案數對得上，會把沒裝完的當成好的
  const hold = path.join(holdRoot || path.dirname(root), `.modhub-skip-${Date.now()}`);
  const moved = [];
  const back = () => {
    let lost = false;
    for (const [from, to] of moved.reverse()) {
      try { fs.renameSync(to, from); } catch {
        try { fs.copyFileSync(to, from); } catch (e) { lost = true; console.warn('放回不安裝的檔案失敗：', e); } // 剛好被掃毒開著：改用複製
      }
    }
    if (!lost) drop();
  };
  const drop = () => { try { fs.rmSync(hold, { recursive: true, force: true }); } catch { /* 暫存，下次啟動會清 */ } };
  try {
    for (const [i, rel] of rels.entries()) {
      const full = path.join(root, rel);
      if (!isInside(root, full) || !fs.existsSync(full)) continue;
      fs.mkdirSync(hold, { recursive: true });
      fs.renameSync(full, path.join(hold, String(i)));
      moved.push([full, path.join(hold, String(i))]);
    }
  } catch (e) { back(); throw e; }
  return { back, drop };
}

async function installNow(o) {
  const { analysis, categoryDir, modsRoot } = o;
  if (!isInside(modsRoot, categoryDir)) throw new Error('目標分類不在 Mods 目錄內');
  if (o.excludeExecutables && analysis.executables.length && analysis.executables.length >= analysis.fileCount) {
    throw new Error('裡面只有可執行檔，排除後就沒有東西可以安裝了（這通常是工具程式而不是 MOD）');
  }
  const aside = setAside(analysis.root, [...(o.excludeExecutables ? analysis.executables : []), ...(analysis.shellFiles || [])], o.holdRoot);
  let target;
  try { target = await placeMod(o); } catch (e) { aside.back(); throw e; }
  aside.drop();
  return target;
}

async function placeMod(o) {
  const { analysis, categoryDir, modsRoot } = o;

  const folderName = sanitizeEntryPath(o.folderName || analysis.rootName).split(path.sep).pop();
  const { isLoose, demoteCover } = require('./scanner.cjs');
  const loose = isLoose(modsRoot, o.replacePath && fs.existsSync(o.replacePath) ? o.replacePath : path.join(categoryDir, folderName));
  let target;
  if (o.replacePath && fs.existsSync(o.replacePath)) {
    if (!isInside(modsRoot, o.replacePath)) throw new Error('要取代的 MOD 不在 Mods 目錄內');
    await fs.promises.mkdir(o.backupDir, { recursive: true });
    const backupPath = path.join(o.backupDir, `${path.basename(o.replacePath)}-${Date.now()}`);
    o.onPlan?.({ target: o.replacePath, backupPath });
    try {
      await fs.promises.writeFile(`${backupPath}.json`, JSON.stringify({ ...(o.backupNote || {}), originalRel: path.relative(modsRoot, o.replacePath), backedUpAt: new Date().toISOString() }, null, 2), 'utf8');
    } catch (e) { console.warn('寫入備份說明檔失敗（還原時會放回根目錄）：', e); }
    try {
      await moveDirAsync(o.replacePath, backupPath);
    } catch (e) {
      await fs.promises.rm(`${backupPath}.json`, { force: true }).catch(() => {});
      throw require('./scanner.cjs').fsError(e, o.replacePath);
    }
    target = o.replacePath;
    try {
      await moveDirAsync(analysis.root, target);
    } catch (e) {
      await removeTreeAsync(target).catch(() => {});
      await moveDirAsync(backupPath, o.replacePath);
      await fs.promises.rm(`${backupPath}.json`, { force: true }).catch(() => {});
      throw e.code === 'ENOSPC' ? e : require('./scanner.cjs').fsError(e, target);
    }
    keepCustomCover(backupPath, target, loose);
    if (o.backupNote?.gameId === 'EFF') try { keepEffState(backupPath, target); } catch (e) { console.warn('沿用 EFF 滑桿失敗：', e); }
    try { require('./mod-options.cjs').carryOptions(backupPath, target); } catch (e) { console.warn('沿用 MOD 選項失敗：', e); }
  } else {
    target = uniqueTarget(categoryDir, folderName);
    o.onPlan?.({ target });
    try { await moveDirAsync(analysis.root, target); } catch (e) { throw e.code === 'ENOSPC' ? e : require('./scanner.cjs').fsError(e, target); }
  }
  const warn = (kind, e) => { console.warn('MOD 裝好了，但收尾沒做完：', kind, e); o.onWarn?.(kind, e); };
  if (loose) try { demoteCover(target); } catch (e) { warn('cover', e); }
  if (o.meta) try { writeMeta(target, o.meta); } catch (e) { warn('meta', e); }
  return target;
}

module.exports = { sevenZipPath, extractArchive, analyze, install, installAsync, writeMeta, sanitizeEntryPath, newStagingDir, md5File, isInside, hardenTree, hardenTreeAsync, moveDir, moveDirAsync, copyTree, copyTreeAsync, removeTree, removeTreeAsync, partialPath, uniqueTarget, ARCHIVE_EXT, run7z, decodeOutput, isDiskFull };

// MOD 健康檢查與占用空間（只讀不寫）
// - 每個 MOD 的大小與檔案數
// - ini 用到的檔案（filename = …）不存在、[區段 沒有右括號、if / endif 數量對不起來
// - 資料夾是空的、整個 MOD 沒有 .ini（3DMigoto 不會載入）
// - 重複安裝：同一個線上來源（.modhub.json），或 ini 內容完全相同
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { decodeIni, listInis } = require('./keybinds.cjs');

const MAX_INI = 4 * 1024 * 1024;

/** 資料夾大小與檔案數（不跟隨連結） */
async function dirStats(dir) {
  let size = 0;
  let files = 0;
  const walk = async (d, depth) => {
    let entries;
    try { entries = await fs.promises.readdir(d, { withFileTypes: true }); } catch { return; }
    for (const e of entries) {
      const full = path.join(d, e.name);
      if (e.isFile()) {
        files++;
        try { size += (await fs.promises.stat(full)).size; } catch {}
      } else if (e.isDirectory() && depth < 12) await walk(full, depth + 1);
    }
  };
  await walk(dir, 0);
  return { size, files };
}

/**
 * 檢查一個 ini 的內容
 * @returns { issues: [{ kind, text, line }], refs: [{ file, line }] }
 */
function checkIniText(text) {
  const issues = [];
  const refs = [];
  let depth = 0;
  const lines = String(text || '').split(/\r?\n/);
  lines.forEach((raw, i) => {
    const line = raw.trim();
    if (!line || line.startsWith(';')) return;
    if (line.startsWith('[')) {
      if (!/^\[[^\]]+\]/.test(line)) issues.push({ kind: 'syntax', text: `區段標題缺少「]」：${line.slice(0, 60)}`, line: i + 1 });
      if (depth > 0) issues.push({ kind: 'syntax', text: `上一個區段有 ${depth} 個 if 沒有 endif`, line: i + 1 });
      depth = 0;
      return;
    }
    const low = line.toLowerCase();
    if (/^if\b/.test(low)) depth++;
    else if (/^endif\b/.test(low)) {
      if (depth === 0) issues.push({ kind: 'syntax', text: '多出來的 endif', line: i + 1 });
      else depth--;
    }
    const f = /^filename\s*=\s*(.+)$/i.exec(line);
    if (f) refs.push({ file: f[1].trim().replace(/^"(.*)"$/, '$1'), line: i + 1 });
  });
  if (depth > 0) issues.push({ kind: 'syntax', text: `最後一個區段有 ${depth} 個 if 沒有 endif`, line: lines.length });
  return { issues, refs };
}

/**
 * MOD 資料夾裡所有檔案的索引（小寫完整路徑，和 Windows 一樣不分大小寫）
 * 大型 MOD 的 ini 會引用上萬個檔案，逐一 existsSync 很慢（星鐵 43 個 MOD 約 7 秒）；掃一次資料夾再查表只要零點幾秒
 */
function fileIndex(dir) {
  const set = new Set();
  const walk = (d, depth) => {
    let entries;
    try { entries = fs.readdirSync(d, { withFileTypes: true }); } catch { return; }
    for (const e of entries) {
      const full = path.join(d, e.name);
      if (e.isDirectory()) { if (depth < 12) walk(full, depth + 1); } else set.add(full.toLowerCase());
    }
  };
  walk(path.resolve(dir), 0);
  return set;
}

/** 檔案是否存在：在 MOD 資料夾裡的查索引，資料夾外（例如 ..\共用資源）的照常查並記住 */
function makeExists(modDir) {
  const root = path.resolve(modDir).toLowerCase() + path.sep;
  let index = null;
  const outside = new Map();
  return (target) => {
    const k = target.toLowerCase();
    if (k.startsWith(root)) {
      index ||= fileIndex(modDir);
      // 索引沒有時再實際查一次（連結、太深的資料夾），結果和逐一 existsSync 完全相同
      return index.has(k) || fs.existsSync(target);
    }
    if (!outside.has(k)) outside.set(k, fs.existsSync(target));
    return outside.get(k);
  };
}

/** 檢查一個 MOD 資料夾；回傳 { issues, iniCount, fingerprint } */
function checkMod(modDir) {
  const issues = [];
  const inis = listInis(modDir);
  const exists = makeExists(modDir);
  const hash = crypto.createHash('sha1');
  for (const ini of inis) {
    let buf;
    try {
      const st = fs.statSync(ini);
      if (st.size > MAX_INI) continue;
      buf = fs.readFileSync(ini);
    } catch { continue; }
    const rel = path.relative(modDir, ini);
    hash.update(rel.toLowerCase()).update('\0').update(buf);
    const r = checkIniText(decodeIni(buf));
    for (const it of r.issues) issues.push({ ...it, file: rel });
    const missing = new Set();
    for (const ref of r.refs) {
      if (/^[a-z]+:\\|^\\\\|\$|%/i.test(ref.file)) continue; // 絕對路徑、變數：不檢查
      const target = path.resolve(path.dirname(ini), ref.file.replace(/\\/g, path.sep));
      if (missing.has(target)) continue;
      if (!exists(target)) {
        missing.add(target);
        issues.push({ kind: 'missing', text: `缺少檔案：${ref.file}`, file: rel, line: ref.line });
      }
    }
  }
  return { issues, iniCount: inis.length, fingerprint: inis.length ? hash.digest('hex') : null };
}

/**
 * 整理整個遊戲的結果
 * @param mods 掃描結果的 mods（path, name, category, enabled, origin）
 */
async function checkAll(mods, { onProgress } = {}) {
  const out = [];
  let i = 0;
  for (const m of mods) {
    const st = await dirStats(m.path);
    const c = checkMod(m.path);
    const issues = [...c.issues];
    if (st.files === 0) issues.unshift({ kind: 'empty', text: '資料夾是空的' });
    else if (!c.iniCount) issues.unshift({ kind: 'noini', text: '找不到 .ini，3DMigoto 不會載入（可能是解壓縮多一層資料夾，或整個 ini 被停用）' });
    out.push({ path: m.path, name: m.name, category: m.category, enabled: m.enabled, size: st.size, files: st.files, issues, fingerprint: c.fingerprint, origin: m.origin || null });
    i++;
    if (onProgress && (i % 20 === 0 || i === mods.length)) onProgress({ done: i, total: mods.length });
  }
  return { mods: out, duplicates: findDuplicates(out), totalSize: out.reduce((s, m) => s + m.size, 0), categories: categorySizes(out) };
}

/** 重複安裝：同一個來源，或 ini 內容完全一樣 */
function findDuplicates(list) {
  const groups = new Map();
  const add = (key, reason, m) => {
    if (!groups.has(key)) groups.set(key, { reason, paths: [] });
    const g = groups.get(key);
    if (!g.paths.includes(m.path)) g.paths.push(m.path);
  };
  for (const m of list) {
    if (m.origin?.source && m.origin?.modId) add(`src:${m.origin.source}:${m.origin.modId}`, `同一個線上 MOD（${m.origin.source} #${m.origin.modId}）`, m);
    if (m.fingerprint) add(`ini:${m.fingerprint}`, 'ini 內容完全相同', m);
  }
  const seen = new Set();
  const out = [];
  for (const g of groups.values()) {
    if (g.paths.length < 2) continue;
    const key = [...g.paths].sort().join('|');
    if (seen.has(key)) continue; // 同一組 MOD 兩種理由都成立時只列一次
    seen.add(key);
    out.push(g);
  }
  return out;
}

function categorySizes(list) {
  const m = new Map();
  for (const x of list) {
    const c = m.get(x.category) || { category: x.category, size: 0, count: 0 };
    c.size += x.size;
    c.count++;
    m.set(x.category, c);
  }
  return [...m.values()].sort((a, b) => b.size - a.size);
}

module.exports = { dirStats, checkIniText, checkMod, checkAll, findDuplicates, categorySizes, fileIndex };

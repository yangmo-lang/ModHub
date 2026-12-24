// MOD 健康檢查與占用空間（只讀不寫）
//
// 判斷標準是「遊戲裡會不會出事」，不是「檔案寫得漂不漂亮」。拿實際在用的 MOD 對照過 3DMigoto 的行為：
// - 區段標題沒有「]」：3DMigoto 直接用整行當名稱，照常運作 → 不報（動態光錐 MOD 一個就有上千行）
// - [ShaderRegexXXX.Pattern] 這類子區段放的是組語 / 正規表示式，不是 ini 語法 → 不看裡面的 if / endif
// - 引用的檔案不見：那個 [Resource…] 沒有任何地方用到就不影響（作者刪掉不用的部位常留下區段）→ 列為「不影響」
// - 0 位元組的檔案、引用沒定義的資源：很多正常的 MOD 都有（用空檔隱藏部位、舊版相容）→ 不報
//
// 每個問題有 level：bad = 沒效果或模型會壞、warn = 貼圖或部分功能可能不正常、info = 不影響使用
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { decodeIni, listInis } = require('./keybinds.cjs');
const { parseOverrideHashes } = require('./conflicts.cjs');

const MAX_INI = 4 * 1024 * 1024;
const LEVELS = ['bad', 'warn', 'info'];
const STAT_BATCH = 64;

/** 資料夾裡的檔案、大小（不跟隨連結）；index = 小寫完整路徑 → 大小（和 Windows 一樣不分大小寫） */
async function dirStats(dir) {
  let size = 0;
  const index = new Map();
  const walk = async (d, depth) => {
    let entries;
    try { entries = await fs.promises.readdir(d, { withFileTypes: true }); } catch { return; }
    const files = entries.filter((e) => e.isFile());
    // 動態光錐這類 MOD 有上萬張圖，一個一個 stat 要好幾秒：分批同時查
    for (let i = 0; i < files.length; i += STAT_BATCH) {
      await Promise.all(files.slice(i, i + STAT_BATCH).map(async (e) => {
        const full = path.join(d, e.name);
        let n = 0;
        try { n = (await fs.promises.stat(full)).size; } catch {}
        size += n;
        index.set(full.toLowerCase(), n);
      }));
    }
    for (const e of entries) if (e.isDirectory() && depth < 12) await walk(path.join(d, e.name), depth + 1);
  };
  await walk(path.resolve(dir), 0);
  return { size, files: index.size, index };
}

/** 這個區段的內容不是 ini 語法（組語、正規表示式） */
const isRawSection = (name) => /^shaderregex[^.]*\./i.test(name);

// 引用其他 namespace 的指令或資源：CommandList\EFMIv1\Draw、Resource\RabbitFX\Diffuse …
const NS_REF = /(?:^|[^\w\\])(?:commandlist|resource|customshader)\\((?:[^\\\s=;,()]+\\)+)[^\\\s=;,()]+/gi;
const TOKEN = /resource[^\s=;,()\\]*/gi;

/**
 * 檢查一個 ini 的內容
 * @returns {
 *   issues: [{ kind, level, text, line }],
 *   refs: [{ file, line, section }]   檔案引用（filename = …）與所在區段,
 *   uses: Set                         被用到的 Resource 名稱（小寫）,
 *   spaced: string                    區段名稱含空白時用來比對的全文（多半是空的）,
 *   namespace, needs: Map             自己的 namespace、引用的其他 namespace（小寫 → 原本的寫法，顯示用）
 * }
 */
function checkIniText(text) {
  const issues = [];
  const refs = [];
  const uses = new Set();
  const needs = new Map();
  let namespace = '';
  let section = '';
  let raw = false;
  let depth = 0;
  const lines = String(text || '').split(/\r?\n/);
  const close = (at) => {
    if (depth > 0) issues.push({ kind: 'syntax', level: 'warn', text: `[${section}] 有 ${depth} 個 if 沒有 endif，這段後面的內容可能沒作用`, line: at });
    depth = 0;
  };
  lines.forEach((rawLine, i) => {
    const line = rawLine.trim();
    if (!line || line[0] === ';') return;
    if (line[0] === '[') {
      close(i + 1);
      section = line.slice(1).replace(/\].*$/, '').trim();
      raw = isRawSection(section);
      return;
    }
    if (raw) return;
    const low = line.toLowerCase();
    if (!section) {
      const ns = /^namespace\s*=\s*(.+)$/i.exec(line);
      if (ns) namespace = ns[1].trim().toLowerCase();
    }
    if (/^if\b/.test(low)) depth++;
    else if (/^endif\b/.test(low)) {
      // 多出來的 endif 只會在 3DMigoto 的紀錄裡有一行警告
      if (depth === 0) issues.push({ kind: 'syntax', level: 'info', text: `[${section}] 多出來的 endif`, line: i + 1 });
      else depth--;
    }
    const f = /^filename\s*=\s*(.+)$/i.exec(line);
    if (f) { refs.push({ file: f[1].trim().replace(/^"(.*)"$/, '$1'), line: i + 1, section: section.toLowerCase() }); return; }
    if (low.includes('\\')) {
      for (const m of line.matchAll(NS_REF)) {
        const ns = m[1].slice(0, -1);
        if (!needs.has(ns.toLowerCase())) needs.set(ns.toLowerCase(), ns);
      }
    }
    if (!low.includes('resource')) return;
    // 被指定值的那一邊不算「用到」：ResourceX = copy … 會蓋掉原本的內容
    const eq = /^(?:if|else|elif)\b/.test(low) ? -1 : low.indexOf('=');
    const right = low.slice(eq + 1);
    for (const m of right.matchAll(TOKEN)) uses.add(m[0]);
    // 用 namespace 引用自己的資源：Resource\MyMod\Body
    for (const m of right.matchAll(/resource\\[^\s=;,()]+/g)) uses.add(`resource${m[0].split('\\').pop()}`);
  });
  close(lines.length);
  return { issues, refs, uses, spaced: refs.some((r) => /\s/.test(r.section)) ? String(text).toLowerCase() : '', namespace, needs };
}

/**
 * MOD 資料夾裡所有檔案的小寫完整路徑（只列名稱、不查大小）
 * 大型 MOD 的 ini 會引用上萬個檔案，逐一 existsSync 很慢（星鐵 43 個 MOD 要將近 10 秒）；掃一次資料夾再查表快很多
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
function makeExists(modDir, given) {
  let index = given;
  const root = path.resolve(modDir).toLowerCase() + path.sep;
  const outside = new Map();
  return (target) => {
    const k = target.toLowerCase();
    // 索引沒有時再實際查一次（連結、太深的資料夾），結果和逐一 existsSync 完全相同
    if (k.startsWith(root)) {
      index ||= fileIndex(modDir);
      if (index.has(k)) return true;
    }
    if (!outside.has(k)) outside.set(k, fs.existsSync(target));
    return outside.get(k);
  };
}

const GEOMETRY = /\.(ib|vb\d*|buf|bin)$/i;

/**
 * 檢查一個 MOD 資料夾
 * @param o { index?（dirStats 的索引，沒給就自己掃一次）, importerDir?（SRMI、ZZMI… 資料夾：3DMigoto 找不到時會再從這裡找一次） }
 * @returns { issues, iniCount, fingerprint, namespaces, needs, keys }
 */
function checkMod(modDir, { index = null, importerDir = '' } = {}) {
  const issues = [];
  const inis = listInis(modDir);
  const exists = makeExists(modDir, index);
  const hash = crypto.createHash('sha1');
  const parsed = [];
  const uses = new Set();
  const namespaces = new Set();
  const needs = new Map();
  const keys = new Set();
  let spaced = '';
  for (const ini of inis) {
    let buf;
    try {
      const st = fs.statSync(ini);
      if (st.size > MAX_INI) continue;
      buf = fs.readFileSync(ini);
    } catch { continue; }
    const rel = path.relative(modDir, ini);
    hash.update(rel.toLowerCase()).update('\0').update(buf);
    const text = decodeIni(buf);
    const r = checkIniText(text);
    parsed.push({ ini, rel, r });
    for (const u of r.uses) uses.add(u);
    for (const [n, label] of r.needs) if (!needs.has(n)) needs.set(n, label);
    if (r.namespace) namespaces.add(r.namespace);
    spaced += r.spaced;
    for (const h of parseOverrideHashes(text)) keys.add(h.key);
    for (const it of r.issues) issues.push({ ...it, file: rel });
  }
  // 缺檔要等所有 ini 都讀完才知道有沒有人用（資源常定義在另一個 ini）
  for (const { ini, rel, r } of parsed) {
    const seen = new Set();
    for (const ref of r.refs) {
      if (/^[a-z]+:\\|^\\\\|\$|%/i.test(ref.file)) continue; // 絕對路徑、變數：不檢查
      const local = ref.file.replace(/\\/g, path.sep);
      const target = path.resolve(path.dirname(ini), local);
      if (seen.has(target)) continue;
      seen.add(target);
      if (exists(target) || (importerDir && exists(path.resolve(importerDir, local)))) continue;
      const used = uses.has(ref.section) || (/\s/.test(ref.section) && spaced.split(ref.section).length > 2);
      const geometry = GEOMETRY.test(ref.file);
      issues.push({
        kind: 'missing',
        level: !used ? 'info' : geometry ? 'bad' : 'warn',
        text: `缺少${geometry ? '模型' : ''}檔案：${ref.file}${used ? '' : '（沒有用到）'}`,
        file: rel,
        line: ref.line,
      });
    }
  }
  return { issues, iniCount: inis.length, fingerprint: inis.length ? hash.digest('hex') : null, namespaces, needs, keys };
}

/** 沒有 .ini 的資料夾：盡量說清楚是哪一種情況、該怎麼做 */
function explainNoIni(modDir, index, importerDir) {
  const files = [...index.keys()].map((f) => path.relative(path.resolve(modDir).toLowerCase(), f));
  const fixes = files.filter((f) => /(^|[\\/])shaderfixes[\\/][^\\/]+\.(txt|ini)$/i.test(f) || /-(vs|ps|cs|gs|hs|ds)(_replace)?\.txt$/i.test(f));
  if (fixes.length) {
    const done = importerDir && fixes.every((f) => fs.existsSync(path.join(importerDir, 'ShaderFixes', path.basename(f))));
    return done
      ? { kind: 'shaderfix', level: 'info', text: '這是著色器修正，已經放在 ShaderFixes 資料夾裡生效；Mods 裡的這份不會載入' }
      : { kind: 'shaderfix', level: 'bad', text: `這是著色器修正，放在 Mods 裡不會生效：要把 ${path.basename(fixes[0])}${fixes.length > 1 ? ` 等 ${fixes.length} 個檔案` : ''} 放到${importerDir ? ` ${path.join(importerDir, 'ShaderFixes')}` : '遊戲的 ShaderFixes 資料夾'}` };
  }
  if (files.some((f) => /\.ini$/i.test(f))) return { kind: 'noini', level: 'bad', text: 'ini 都被停用了（檔名或上層資料夾以 DISABLED 開頭），3DMigoto 不會載入' };
  const zip = files.find((f) => /\.(zip|7z|rar)$/i.test(f));
  if (zip) return { kind: 'noini', level: 'bad', text: `裡面的壓縮檔還沒解開：${path.basename(zip)}` };
  return { kind: 'noini', level: 'bad', text: '找不到 .ini，3DMigoto 不會載入（可能下載到的只有圖片或說明檔）' };
}

/** 遊戲匯入器自己帶的 namespace（Core 裡的函式庫）；資料夾不在就回傳 null（不能判斷有沒有缺） */
function coreNamespaces(importerDir) {
  if (!importerDir || !fs.existsSync(path.join(importerDir, 'd3dx.ini'))) return null;
  const out = new Set();
  const walk = (dir, depth) => {
    let entries;
    try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { return; }
    for (const e of entries) {
      const full = path.join(dir, e.name);
      if (e.isDirectory()) { if (depth < 6) walk(full, depth + 1); } else if (/\.ini$/i.test(e.name)) {
        try {
          for (const m of decodeIni(fs.readFileSync(full)).matchAll(/^[ \t]*namespace[ \t]*=[ \t]*(.+?)[ \t]*$/gim)) out.add(m[1].toLowerCase());
        } catch { /* 讀不到的略過 */ }
      }
    }
  };
  walk(path.join(importerDir, 'Core'), 0);
  walk(path.join(importerDir, 'ShaderFixes'), 0);
  return out;
}

/**
 * 缺少前置函式庫：引用了某個 namespace（例如 RabbitFX），但沒有任何啟用中的 MOD 或匯入器本身提供。
 * 這些 MOD 靠它套用貼圖，少了就會是原本的貼圖或顏色不對
 * @param list [{ path, name, enabled, namespaces, needs, issues }]（直接把問題加進 issues）
 * @returns [{ name, provider: { path, name } | null（停用中的提供者）, users: [path] }]，只列有啟用中的 MOD 受影響的
 */
function checkLibraries(list, core) {
  const libs = new Map();
  if (!core) return [];
  const on = new Set(core);
  const off = new Map(); // 停用中的 MOD 提供的
  for (const m of list) for (const n of m.namespaces) { if (m.enabled) on.add(n); else if (!off.has(n)) off.set(n, m); }
  for (const m of list) {
    for (const [n, label] of m.needs) {
      // 用檔案路徑當 namespace 的（mods\…\x.ini）是引用自己或特定檔案，不是函式庫
      if (on.has(n) || m.namespaces.has(n) || /\.ini$/.test(n) || /^(mods|core|shaderfixes)\\/.test(n)) continue;
      const provider = off.get(n);
      if (m.enabled) {
        if (!libs.has(n)) libs.set(n, { name: label, provider: provider ? { path: provider.path, name: provider.name } : null, users: [] });
        libs.get(n).users.push(m.path);
      }
      m.issues.unshift({
        kind: 'library', level: 'warn', library: label,
        text: provider
          ? `需要「${label}」才能套用貼圖，它在「${provider.name}」裡，但那個 MOD 停用中`
          : `需要另外安裝「${label}」才能套用貼圖：請看這個 MOD 網頁寫的前置需求`,
      });
    }
  }
  return [...libs.values()].sort((a, b) => b.users.length - a.users.length);
}

const bySeverity = (a, b) => LEVELS.indexOf(a.level) - LEVELS.indexOf(b.level);
const worst = (issues) => LEVELS.find((l) => issues.some((i) => i.level === l)) || null;

/**
 * 整理整個遊戲的結果
 * @param mods 掃描結果的 mods（path, name, category, enabled, origin）
 * @param o { onProgress?, importerDir?（XXMI 的遊戲資料夾；EFF 沒有） }
 */
async function checkAll(mods, { onProgress, importerDir = '' } = {}) {
  const out = [];
  let i = 0;
  for (const m of mods) {
    const st = await dirStats(m.path);
    const c = checkMod(m.path, { index: st.index, importerDir });
    const issues = [...c.issues];
    if (st.files === 0) issues.unshift({ kind: 'empty', level: 'bad', text: '資料夾是空的' });
    else if (!c.iniCount) issues.unshift(explainNoIni(m.path, st.index, importerDir));
    const files = crypto.createHash('sha1');
    const root = path.resolve(m.path).toLowerCase().length;
    for (const [f, n] of [...st.index].filter(([f]) => !f.endsWith('.modhub.json')).sort((a, b) => (a[0] < b[0] ? -1 : 1))) files.update(`${f.slice(root)}:${n}\n`);
    out.push({
      path: m.path, name: m.name, category: m.category, enabled: m.enabled, size: st.size, files: st.files, issues, origin: m.origin || null,
      fingerprint: c.fingerprint, content: st.files ? files.digest('hex') : null, namespaces: c.namespaces, needs: c.needs, keys: c.keys,
    });
    i++;
    if (onProgress && (i % 5 === 0 || i === mods.length)) onProgress({ done: i, total: mods.length });
  }
  const libraries = checkLibraries(out, coreNamespaces(importerDir));
  const duplicates = findDuplicates(out);
  for (const m of out) {
    m.issues.sort(bySeverity);
    m.level = worst(m.issues);
    // Set 只在這裡用，不送到介面
    delete m.namespaces;
    delete m.needs;
    delete m.keys;
    delete m.content;
  }
  return { mods: out, libraries, duplicates, totalSize: out.reduce((s, m) => s + m.size, 0), categories: categorySizes(out) };
}

/** 兩個 MOD 改到的東西有多少是一樣的（0～1，以比較小的那個為準） */
function overlap(a, b) {
  if (!a?.size || !b?.size) return 0;
  const [small, big] = a.size <= b.size ? [a, b] : [b, a];
  let n = 0;
  for (const k of small) if (big.has(k)) n++;
  return n / small.size;
}

/**
 * 重複安裝。kind：
 *   'same'    內容完全一樣，留一份就好
 *   'variant' 同一個 MOD 的不同版本或配色：不能叫人刪，但同時啟用會打架
 * 同一個網頁常放好幾個不同造型（例如兩個角色各一份），改到的東西不同就不算重複
 */
function findDuplicates(list) {
  const out = [];
  const taken = new Set();
  const group = (key, reason, kind) => {
    const groups = new Map();
    for (const m of list) {
      const k = !taken.has(m.path) && key(m);
      if (k) groups.set(k, [...(groups.get(k) || []), m]);
    }
    for (const g of groups.values()) {
      if (g.length < 2) continue;
      for (const m of g) taken.add(m.path);
      out.push({ kind, reason: reason(g), paths: g.map((m) => m.path) });
    }
  };
  group((m) => m.fingerprint && m.content && `${m.fingerprint}:${m.content}`, () => '內容完全相同', 'same');
  group((m) => m.fingerprint, () => 'ini 相同、貼圖或模型不同，多半是同一個 MOD 的不同配色或版本', 'variant');
  const src = (m) => (m.origin?.source && m.origin?.modId ? `${m.origin.source} #${m.origin.modId}` : '');
  for (let i = 0; i < list.length; i++) {
    const a = list[i];
    if (!src(a) || taken.has(a.path)) continue;
    const same = list.filter((b, j) => j > i && !taken.has(b.path) && src(b) === src(a) && overlap(a.keys, b.keys) >= 0.5);
    if (!same.length) continue;
    for (const m of [a, ...same]) taken.add(m.path);
    out.push({ kind: 'variant', reason: `同一個線上 MOD（${src(a)}）的不同版本`, paths: [a, ...same].map((m) => m.path) });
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

module.exports = { dirStats, fileIndex, checkIniText, checkMod, checkAll, checkLibraries, coreNamespaces, explainNoIni, findDuplicates, categorySizes, overlap, worst };

// MOD 健康檢查與占用空間（只讀不寫）
//
// 判斷標準是「遊戲裡會不會出事」，不是「檔案寫得漂不漂亮」。拿實際在用的 MOD 對照過 3DMigoto 的行為：
// - 區段標題沒有「]」：3DMigoto 直接用整行當名稱，照常運作 → 不報（動態光錐 MOD 一個就有上千行）
// - [ShaderRegexXXX.Pattern] 這類子區段放的是組語 / 正規表示式，不是 ini 語法 → 不看裡面的 if / endif
// - 引用的檔案不見：那個 [Resource…] 沒有任何地方用到就不影響（作者刪掉不用的部位常留下區段）→ 列為「不影響」
// - 貼圖檔不見時 3DMigoto 會把那一格設成空的。交給 RabbitFX 的（空的就用遊戲原本的）、MOD 自己的選單圖、匯出工具留下而作者已經改用別張的 → 列為「不影響」（whyHarmless）
// - 0 位元組的檔案、引用沒定義的資源：很多正常的 MOD 都有（用空檔隱藏部位、舊版相容）→ 不報
//
// 每個問題有 level：bad = 沒效果或模型會壞、warn = 貼圖或部分功能可能不正常、info = 不影響使用
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const dirCache = require('./dir-cache.cjs');
const { decodeIni, listAllInis } = require('./keybinds.cjs');
const { parseOverrideHashes } = require('./conflicts.cjs');
const shaderFixes = require('./shader-fixes.cjs');

const MAX_INI = 16 * 1024 * 1024;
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

// 引用其他 namespace 的指令或資源：run = CommandList\EFMIv1\Draw、ps-t0 = ref Resource\My Lib\Diffuse …
// 名稱可以含空白（3DMigoto 拿整個值去查），所以不能用空白切：run 取整個值，資源取到行尾，最後一個「\」後面才是名稱
function namespaced(raw) {
  const line = raw.replace(/\s;.*$/, ''); // 行尾說明裡的「\」不是名稱
  const eq = line.indexOf('=');
  if (eq < 0) return [];
  const left = line.slice(0, eq).trim();
  const right = line.slice(eq + 1).replace(/->.*$/, '').trim(); // Resource\EFMIv1\CB->Region($\EFMIv1\offset, 65536)：後面是取用範圍，不是名稱
  const out = [];
  const add = (type, full, side) => { const i = full.lastIndexOf('\\'); if (i > 0) out.push({ type, ns: full.slice(0, i), name: full.slice(i + 1).trim(), side }); };
  const run = /^(?:(?:pre|post)\s+)*run$/i.test(left) && /^(?:commandlist|customshader)\\(.+)$/i.exec(right);
  if (run) add('run', run[1], 'right');
  const l = /^(?:(?:pre|post)\s+)*resource\\(.+)$/i.exec(left);
  if (l) add('resource', l[1], 'left');
  const r = /(?:^|\s)resource\\(.+)$/i.exec(right);
  if (r) add('resource', r[1], 'right');
  return out;
}
const ODD_NAME = /[\s(),;]/; // 名稱含這些字時 TOKEN 切不完整，要用全文比對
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
    if (low.includes('\\') && !/^(?:if|else|elif)\b/.test(low)) {
      for (const r of namespaced(line)) {
        if (!needs.has(r.ns.toLowerCase())) needs.set(r.ns.toLowerCase(), r.ns);
        // 用 namespace 引用自己的資源：Resource\MyMod\Body
        if (r.type === 'resource' && r.side === 'right') uses.add(`resource${r.name.toLowerCase()}`);
      }
    }
    if (!low.includes('resource')) return;
    // 被指定值的那一邊不算「用到」：ResourceX = copy … 會蓋掉原本的內容
    const eq = /^(?:if|else|elif)\b/.test(low) ? -1 : low.indexOf('=');
    const right = low.slice(eq + 1);
    for (const m of right.matchAll(TOKEN)) uses.add(m[0].split('->')[0]);
  });
  close(lines.length);
  return { issues, refs, uses, spaced: refs.some((r) => ODD_NAME.test(r.section)) ? String(text).toLowerCase() : '', namespace, needs };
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
    if (!outside.has(k)) {
      // Windows 會忽略資料夾名稱結尾的句點和空白（Node 不會）：ini 寫「Skin.\a.buf」也找得到 Skin
      const plain = target.split(path.sep).map((p) => (/^\.+$/.test(p) ? p : p.replace(/[. ]+$/, ''))).join(path.sep);
      outside.set(k, fs.existsSync(target) || (plain !== target && fs.existsSync(plain)));
    }
    return outside.get(k);
  };
}

const GEOMETRY = /\.(ib|vb\d*|buf|bin)$/i;

/** ini → 各區段的「左 = 右」（小寫名稱 → { name, lines }），只在有缺貼圖時才解析 */
function sectionsOf(text, into = new Map()) {
  let cur = null;
  for (const rawLine of text.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line[0] === ';') continue;
    if (line[0] === '[') {
      const name = line.slice(1).replace(/\].*$/, '').trim();
      cur = isRawSection(name) ? null : into.get(name.toLowerCase()) || { name, lines: [] };
      if (cur) into.set(name.toLowerCase(), cur);
    } else if (cur) {
      const eq = line.indexOf('=');
      if (eq > 0 && !/^(?:if|else|elif)\b/i.test(line)) cur.lines.push([line.slice(0, eq).trim().toLowerCase().replace(/^(?:pre|post)\s+/, ''), line.slice(eq + 1).trim().toLowerCase()]);
    }
  }
  return into;
}

const MENU = /(?:UI|HUD|GUI)(?=[A-Z_\d.]|$)|Menu|Icon|Button/; // 資源與指令的命名習慣，例如 ResourceUIHeader、ResourceMenuPage1
const OWN_TEXTURE = (left, right) => (/^ps-t\d+$/.test(left) || left.startsWith('resource\\rabbitfx\\')) && /(?:^|\s)resource/.test(right);

/** 資源（小寫）→ 用到它的行 [{ key, s, left }]；缺的檔案很多時，不用每個都把整個 MOD 的 ini 翻一遍 */
function usersOf(sections) {
  const out = new Map();
  for (const [key, s] of sections) {
    for (const [left, right] of s.lines) {
      for (const n of new Set([...right.matchAll(TOKEN)].map((m) => m[0].split('->')[0]))) {
        const list = out.get(n);
        if (list) list.push({ key, s, left }); else out.set(n, [{ key, s, left }]);
      }
    }
  }
  return out;
}

/**
 * 少了這張貼圖，外觀會不會受影響？能從 ini 證明不會時回傳原因，不確定就回傳 ''（照常提醒）
 * @param sections sectionsOf 的結果（整個 MOD 的 ini 合在一起）
 * @param usersBy usersOf(sections)
 * @param ref { file, section }
 */
function whyHarmless(sections, usersBy, ref) {
  if (/\s/.test(ref.section)) return '';
  const name = sections.get(ref.section)?.name || '';
  const users = usersBy.get(ref.section);
  if (!users) return '';
  // 某個部位畫出來時，作者有沒有另外指定貼圖（自己的指令清單也算）；沒有畫東西的部位不用管
  const covered = (n) => {
    const draw = sections.get(`commandlist_draw_component${n}`);
    if (!draw) return false;
    if (!draw.lines.some(([l]) => l.startsWith('drawindexed'))) return true;
    const own = (s, depth) => s.lines.some(([l, r]) => OWN_TEXTURE(l, r) || (l === 'run' && depth < 2 && sections.has(r) && own(sections.get(r), depth + 1)));
    return own(draw, 0);
  };
  // 匯出工具依遊戲原本的貼圖產生的設定：檔名裡有部位編號和雜湊值，例如 Components-0-1 t=151c9982 BC7-sRGB.dds
  const dump = /(?:^|[\\/])components-([\d-]+) t=([0-9a-f]{8})\b/i.exec(ref.file);
  const reasons = users.map(({ s, key, left }) => {
    if (left.startsWith('resource\\rabbitfx\\')) return '會用遊戲原本的貼圖';
    if (/^(?:commandlist|customshader)/.test(key) && MENU.test(name)) return '只影響 MOD 自己的選單圖示';
    if (dump && left === 'this' && s.lines.some(([l, r]) => l === 'hash' && r === dump[2].toLowerCase()) && dump[1].split('-').filter(Boolean).every(covered)) return '匯出時留下的舊設定，作者已改用自己的貼圖';
    return '';
  });
  return reasons.every(Boolean) ? reasons[0] : '';
}

/**
 * 檢查一個 MOD 資料夾
 * @param o { index?（dirStats 的索引，沒給就自己掃一次）, importerDir?（SRMI、ZZMI… 資料夾：3DMigoto 找不到時會再從這裡找一次）,
 *   cache?（Map，跨次共用：ini 沒變就用上次解析的，引用的檔案在不在仍然每次都看；這時不算 fingerprint） }
 * @returns { issues, iniCount, fingerprint, namespaces, needs, keys }
 */
function checkMod(modDir, { index = null, importerDir = '', cache = null, checkFiles = true, inis: preInis = null } = {}) {
  const issues = [];
  const inis = preInis || listAllInis(modDir);
  const exists = checkFiles ? makeExists(modDir, index) : null;
  const hash = crypto.createHash('sha1');
  const parsed = [];
  const uses = new Set();
  const namespaces = new Set();
  const needs = new Map();
  const keys = new Set();
  let spaced = '';
  let readAny = false;
  for (const ini of inis) {
    const rel = path.relative(modDir, ini);
    let c;
    let text = null;
    try {
      const st = dirCache.stat(ini);
      if (st.size > MAX_INI) { issues.push({ kind: 'syntax', level: 'info', text: 'ini 太大，沒有檢查內容', file: rel }); continue; }
      const sig = `${st.size}:${st.mtimeMs}:${st.ctimeMs}:${st.ino}`;
      c = cache?.get(ini);
      if (!c || c.sig !== sig) {
        const buf = fs.readFileSync(ini);
        if (!cache) hash.update(rel.toLowerCase()).update('\0').update(buf);
        const utf16 = (buf[0] === 0xff && buf[1] === 0xfe) || (buf[0] === 0xfe && buf[1] === 0xff);
        if (!utf16) text = decodeIni(buf);
        c = { sig, utf16, ...(!utf16 && { r: checkIniText(text), keys: parseOverrideHashes(text).map((h) => h.key) }) };
        // 複製一份再存：解析出來的字串是整個 ini 內文的片段，直接存會把內文一起留在記憶體
        if (cache) { c = structuredClone(c); cache.set(ini, c); }
      }
    } catch { continue; }
    readAny = !cache;
    if (c.utf16) {
      issues.push({ kind: 'syntax', level: 'bad', text: 'ini 是 UTF-16 編碼，3DMigoto 讀不到：請用記事本開啟，另存成 UTF-8', file: rel });
      continue;
    }
    const { r } = c;
    parsed.push({ ini, rel, r, text });
    for (const u of r.uses) uses.add(u);
    for (const [n, label] of r.needs) if (!needs.has(n)) needs.set(n, label);
    if (r.namespace) namespaces.add(r.namespace);
    spaced += r.spaced;
    for (const k of c.keys) keys.add(k);
    for (const it of r.issues) issues.push({ ...it, file: rel });
  }
  let sections = null;
  let usersBy = null;
  const harmless = (ref) => {
    if (!sections) {
      sections = new Map();
      for (const p of parsed) {
        // 解析結果是上次的：真的要看內容時才重讀
        try { sectionsOf(p.text ?? decodeIni(fs.readFileSync(p.ini)), sections); } catch { /* 剛被移走 */ }
      }
      usersBy = usersOf(sections);
    }
    return whyHarmless(sections, usersBy, ref);
  };
  // 缺檔要等所有 ini 都讀完才知道有沒有人用（資源常定義在另一個 ini）；停用中的 MOD 只需 namespace，可略過檔案樹比對
  if (checkFiles) for (const { ini, rel, r } of parsed) {
    const targets = new Map(); // 同一個檔案被好幾個資源引用時，任何一個有用到就算有用到
    for (const ref of r.refs) {
      if (/^[a-z]+:\\|^\\\\|\$|%/i.test(ref.file)) continue; // 絕對路徑、變數：不檢查
      const local = ref.file.replace(/\\/g, path.sep);
      const target = ref.target ??= path.resolve(path.dirname(ini), local); // 記在快取的解析結果上：ini 沒變就不用每次重算
      const firstPos = ODD_NAME.test(ref.section) ? spaced.indexOf(ref.section) : -1;
      const used = uses.has(ref.section) || (firstPos >= 0 && spaced.indexOf(ref.section, firstPos + ref.section.length) >= 0);
      const t = targets.get(target);
      if (!t) targets.set(target, { ref, local, used });
      else if (used && !t.used) Object.assign(t, { ref, used });
    }
    for (const [target, { ref, local, used }] of targets) {
      if (exists(target) || (importerDir && exists(path.resolve(importerDir, local)))) continue;
      const geometry = GEOMETRY.test(ref.file);
      const why = !used ? '沒有用到' : geometry ? '' : harmless(ref);
      issues.push({
        kind: 'missing',
        level: why ? 'info' : geometry ? 'bad' : 'warn',
        text: `缺少${geometry ? '模型' : ''}檔案：${ref.file}${why && `（${why}）`}`,
        file: rel,
        line: ref.line,
      });
    }
  }
  return { issues, iniCount: inis.length, fingerprint: readAny ? hash.digest('hex') : null, namespaces, needs, keys, iniTexts: parsed.map((p) => p.text).filter((t) => typeof t === 'string') };
}

/** ShaderFixes 裡是這個 MOD 自己的舊版（ModHub 放的），可以直接換新 */
const OLD_FIX = 'ShaderFixes 裡放的是這個 MOD 的舊版著色器修正，按「複製到 ShaderFixes」換成新的（舊的會移到資源回收筒）';

/**
 * 有 .ini 的 MOD 另外附的 ShaderFixes 資料夾：放在 Mods 裡不會載入。沒有要說的就回傳 null
 * @param own ModHub 替這個 MOD 放過的檔案（shaderFixes.ownedBy）
 */
function bundledFixes(modDir, index, importerDir, own = [], iniTexts = null) {
  const inFolder = (f) => /[\\/]shaderfixes[\\/]/i.test(f);
  if (!importerDir || ![...index.keys()].some(inFolder)) return null;
  const { files, extra } = shaderFixes.fixesOf(modDir);
  if (!files.length || !files.every((f) => inFolder(`${path.sep}${path.relative(modDir, f)}`))) return null;
  const inis = (iniTexts && iniTexts.length
    ? iniTexts.join('\n')
    : listAllInis(modDir).map((f) => { try { return decodeIni(fs.readFileSync(f)); } catch { return ''; } }).join('\n')).toLowerCase();
  if (files.some((f) => inis.includes(path.basename(f).toLowerCase()))) return null; // ini 自己會從 MOD 資料夾載入
  const placed = (f) => path.join(shaderFixes.fixesDir(importerDir), path.basename(f));
  const same = (f) => { try { return shaderFixes.sha1(f) === shaderFixes.sha1(placed(f)); } catch { return false; } };
  if (files.every(same)) return null;
  // 除了變數和資源以外還有別的區段：少了著色器修正，ini 的部分照樣有效果
  const works = /^[ \t]*\[(?!\s*(?:constants|resource))[^\]\r\n]+\]/im.test(inis);
  const base = works ? { kind: 'fixextra', level: 'info' } : { kind: 'shaderfix', level: 'warn' };
  const can = !extra && shaderFixes.canPlace(files, importerDir, own);
  if (can && files.some((f) => fs.existsSync(placed(f)) && !same(f))) return { ...base, canApply: true, text: OLD_FIX };
  if (files.every((f) => fs.existsSync(placed(f)))) return { ...base, text: 'ShaderFixes 裡已經有同名但內容不同的著色器修正（舊版，或別的 MOD 放的），生效的是那一份' };
  return {
    ...base, ...(can && { canApply: true }),
    text: works ? `另外附了 ${files.length} 個著色器修正，要放到 ShaderFixes 才有作用；不放的話，其他部分照常` : `附的 ${files.length} 個著色器修正放在 Mods 裡不會生效，要放到 ShaderFixes`,
  };
}

/** 沒有 .ini 的資料夾：盡量說清楚是哪一種情況、該怎麼做 */
function explainNoIni(modDir, index, importerDir, own = []) {
  const files = [...index.keys()].map((f) => path.relative(path.resolve(modDir).toLowerCase(), f)).filter((f) => path.basename(f) !== 'desktop.ini');
  const fixes = files.filter((f) => /(^|[\\/])shaderfixes[\\/][^\\/]+\.(txt|ini)$/i.test(f) || /-(vs|ps|cs|gs|hs|ds)(_replace)?\.txt$/i.test(f));
  if (fixes.length) {
    const placed = (f) => path.join(importerDir, 'ShaderFixes', path.basename(f));
    const done = importerDir && fixes.every((f) => fs.existsSync(placed(f)));
    // 同名但內容不同：生效的是另一份（舊版，或別的 MOD 放的）
    const other = done && fixes.find((f) => { try { return shaderFixes.sha1(path.join(modDir, f)) !== shaderFixes.sha1(placed(f)); } catch { return false; } });
    const { files: ready, extra } = shaderFixes.fixesOf(modDir);
    if (other && own.length && !extra && shaderFixes.canPlace(ready, importerDir, own)) return { kind: 'shaderfix', level: 'warn', canApply: true, text: OLD_FIX };
    if (other) return { kind: 'shaderfix', level: 'warn', text: `ShaderFixes 裡的 ${path.basename(other)} 內容和這個 MOD 的不同（舊版，或別的 MOD 放的），生效的是那一份` };
    return done
      ? { kind: 'shaderfix', level: 'info', text: '這是著色器修正，已經放在 ShaderFixes 資料夾裡生效；Mods 裡的這份不會載入' }
      : { kind: 'shaderfix', level: 'bad', ...(importerDir && ready.length && !extra && { canApply: true }), text: `這是著色器修正，放在 Mods 裡不會生效：要把 ${path.basename(fixes[0])}${fixes.length > 1 ? ` 等 ${fixes.length} 個檔案` : ''} 放到${importerDir ? ` ${path.join(importerDir, 'ShaderFixes')}` : '遊戲的 ShaderFixes 資料夾'}` };
  }
  if (shaderFixes.movedByUser(modDir, importerDir)) return { kind: 'shaderfix', level: 'info', text: '這是著色器修正，檔案已經搬到 ShaderFixes 資料夾裡生效' };
  if (importerDir && shaderFixes.emptyFixesDir(modDir) && shaderFixes.hasAnyFix(importerDir)) {
    return { kind: 'shaderfix', level: 'info', text: '這是著色器修正，檔案已經不在這裡：如果是你搬到 ShaderFixes 的，就不用處理' };
  }
  if (files.some((f) => /\.ini$/i.test(f))) return { kind: 'noini', level: 'bad', text: 'ini 都被停用了（檔名或上層資料夾以 DISABLED 開頭），3DMigoto 不會載入' };
  const zip = files.find((f) => /\.(zip|7z|rar)$/i.test(f));
  if (zip) return { kind: 'noini', level: 'bad', text: `裡面的壓縮檔還沒解開：${path.basename(zip)}` };
  return { kind: 'noini', level: 'bad', text: '找不到 .ini，3DMigoto 不會載入（可能下載到的只有圖片或說明檔）' };
}

/**
 * 只讀 namespace 與引用的其他 namespace（每次掃描後在背景算，要快）
 * @param cache Map（ini 路徑 → 上次的結果，依大小 + 修改時間失效）
 */
function modLibraries(modDir, cache = new Map()) {
  const namespaces = new Set();
  const needs = new Map();
  for (const file of listAllInis(modDir)) {
    let st;
    try { st = dirCache.stat(file); } catch { continue; }
    if (st.size > MAX_INI) continue;
    const sig = `${st.size}:${st.mtimeMs}`;
    let c = cache.get(file);
    if (!c || c.sig !== sig) {
      c = { sig, namespace: '', needs: [] };
      try {
        const text = decodeIni(fs.readFileSync(file));
        c.namespace = headNamespace(text);
        // 大多數 MOD 沒有引用別人的東西，不用逐行解析
        if (/(?:commandlist|resource|customshader)\\/i.test(text)) c.needs = [...checkIniText(text).needs];
      } catch { /* 讀不到的略過 */ }
      cache.set(file, c);
    }
    if (c.namespace) namespaces.add(c.namespace);
    for (const [n, label] of c.needs) if (!needs.has(n)) needs.set(n, label);
  }
  return { namespaces, needs };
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
 * 直接放在 Mods 根目錄或分類資料夾裡、不屬於任何 MOD 的 ini 提供的 namespace（例如 Mods\RabbitFX.ini）；遊戲一樣會載入
 * @param modPaths 已經當成 MOD 的資料夾（它們的 ini 另外看，停用與否才分得出來）
 */
function looseNamespaces(modsRoot, modPaths) {
  const out = new Set();
  const known = new Set(modPaths.map((p) => path.resolve(p).toLowerCase()));
  const read = (dir, sub) => {
    for (const e of dirCache.list(dir)) {
      if (/^disabled/i.test(e.name)) continue;
      const full = path.join(dir, e.name);
      if (e.isDirectory()) { if (sub && !known.has(full.toLowerCase())) read(full, false); } else if (/\.ini$/i.test(e.name)) {
        try {
          const ns = headNamespace(decodeIni(fs.readFileSync(full)));
          if (ns) out.add(ns);
        } catch { /* 讀不到的略過 */ }
      }
    }
  };
  read(path.resolve(modsRoot), true);
  return out;
}

/** 檔案開頭（第一個區段之前）宣告的 namespace */
const headNamespace = (text) => /^[ \t]*namespace[ \t]*=[ \t]*(.+?)[ \t]*$/im.exec(text.split(/^[ \t]*\[/m, 1)[0])?.[1].toLowerCase() || '';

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
        if (!libs.has(n)) libs.set(n, { name: label, provider: provider ? { path: provider.path, name: provider.name, ...(provider.parentDisabled && { parentDisabled: true }) } : null, users: [] });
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
 * @param mods 掃描結果的 mods（path, name, category, enabled, origin；parentDisabled = 分類整個停用，當成沒啟用）
 * @param o { onProgress?, importerDir?（XXMI 的遊戲資料夾；EFF 沒有）, ownFixes?(MOD 路徑) → ModHub 替它放進 ShaderFixes 的檔案 }
 */
async function checkAll(mods, { onProgress, importerDir = '', modsRoot = '', ownFixes = () => [] } = {}) {
  const out = new Array(mods.length);
  let nextIdx = 0;
  let done = 0;
  const workers = Math.min(4, Math.max(1, mods.length));
  // 解析 ini 是同步的，幾個接在一起做會讓視窗頓住：排隊輪流，超過一小段就先讓出主程序
  let since = Date.now();
  let turn = Promise.resolve();
  const inTurn = (fn) => {
    const job = turn.then(async () => {
      if (Date.now() - since >= 12) { await new Promise((r) => { setImmediate(r); }); since = Date.now(); }
      return fn();
    });
    turn = job.catch(() => {});
    return job;
  };
  await Promise.all(Array.from({ length: workers }, async () => {
    while (nextIdx < mods.length) {
      const idx = nextIdx++;
      const m = mods[idx];
      const st = await dirStats(m.path);
      const c = await inTurn(() => checkMod(m.path, { index: st.index, importerDir }));
      const issues = [...c.issues];
      if (st.files === 0) issues.unshift({ kind: 'empty', level: 'bad', text: '資料夾是空的' });
      else if (!c.iniCount) issues.unshift(explainNoIni(m.path, st.index, importerDir, ownFixes(m.path)));
      else {
        const extra = bundledFixes(m.path, st.index, importerDir, ownFixes(m.path), c.iniTexts);
        if (extra) issues.push(extra);
      }
      const files = crypto.createHash('sha1');
      const root = path.resolve(m.path).toLowerCase().length;
      const fileList = [...st.index].filter(([f]) => !f.endsWith('.modhub.json')).sort((a, b) => (a[0] < b[0] ? -1 : 1)).map(([f, size]) => ({ rel: f.slice(root), size }));
      for (const f of fileList) files.update(`${f.rel}:${f.size}\n`);
      out[idx] = {
        path: m.path, name: m.name, category: m.category, enabled: m.enabled && !m.parentDisabled, ...(m.parentDisabled && { parentDisabled: true }), size: st.size, files: st.files, issues, origin: m.origin || null, mtime: m.mtime || 0,
        fingerprint: c.fingerprint, content: st.files ? files.digest('hex') : null, namespaces: c.namespaces, needs: c.needs, keys: c.keys, fileList,
      };
      done++;
      if (onProgress && (done % 5 === 0 || done === mods.length)) onProgress({ done, total: mods.length });
    }
  }));
  const core = coreNamespaces(importerDir);
  const actualModsRoot = modsRoot || (importerDir ? path.join(importerDir, 'Mods') : '');
  const libraries = checkLibraries(out, core && new Set([...core, ...looseNamespaces(actualModsRoot, mods.map((m) => m.path))]));
  await confirmSame(out);
  const duplicates = findDuplicates(out);
  for (const m of out) {
    m.issues.sort(bySeverity);
    m.level = worst(m.issues);
    // Set 只在這裡用，不送到介面
    delete m.namespaces;
    delete m.needs;
    delete m.keys;
    delete m.content;
    delete m.fileList;
  }
  return { mods: out, libraries, duplicates, totalSize: out.reduce((s, m) => s + m.size, 0), categories: categorySizes(out) };
}

/**
 * ini 和每個檔案大小都一樣的，再比貼圖、模型的內容：同尺寸同格式的貼圖大小本來就相同，不同配色會被當成同一份。
 * 只讀這幾組的檔案，而且一分出不同就停；讀不到的不能說相同
 */
async function confirmSame(list) {
  const groups = new Map();
  for (const m of list) {
    if (!m.fingerprint || !m.content) continue;
    const k = `${m.fingerprint}:${m.content}`;
    groups.set(k, [...(groups.get(k) || []), m]);
  }
  const sha = (file) => new Promise((resolve) => {
    const h = crypto.createHash('sha1');
    fs.createReadStream(file).on('data', (d) => h.update(d)).on('end', () => resolve(h.digest('hex'))).on('error', () => resolve(`?${file}`));
  });
  for (const g of groups.values()) {
    if (g.length < 2) continue;
    const rels = g[0].fileList.filter((f) => !f.rel.endsWith('.ini')).sort((a, b) => a.size - b.size).map((f) => f.rel);
    for (const rel of rels) {
      if (new Set(g.map((m) => m.content)).size === g.length) break;
      for (const m of g) m.content += `|${await sha(path.join(m.path, rel))}`;
    }
  }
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

module.exports = { modLibraries, looseNamespaces, dirStats, fileIndex, checkIniText, checkMod, checkAll, checkLibraries, coreNamespaces, explainNoIni, findDuplicates, categorySizes, overlap, worst };

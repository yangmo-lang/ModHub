// MOD 選項（換衣服、開關配件…）的預設值：改 ini [Constants] 裡 `global persist $變數 = 值` 的值
//
// 3DMigoto 啟動時用 ini 裡的值當初始值；變數有 persist 時，遊戲中切換過的值存在 d3dx_user.ini
//（XXMI 的 <遊戲>\d3dx_user.ini，一行像 `$\mods\角色\mod\mod.ini\swapvar = 1`），會蓋過 ini 的值，所以兩邊一起改。
// 編碼：ini 可能是 GBK 等編碼，改寫時用 latin1 一個位元組對一個字元的方式只換數字，其餘位元組原封不動。
// 第一次改某個 ini 前，先把原檔複製成 <檔名>.modhub-orig（3DMigoto 只讀 .ini，不會載入它），可以一鍵還原。
const fs = require('node:fs');
const path = require('node:path');
const { fsError } = require('./scanner.cjs');
const { listInis, parseKeyBinds, distinctLabels, decodeIni } = require('./keybinds.cjs');

const ORIG_EXT = '.modhub-orig';
// 「global persist $變數」不寫初始值也可以，就是 0
const DECL_RE = /^(\s*)((?:(?:global|persist)\s+)*)(\$[\w.]+)(?:(\s*=\s*)([^\s;]+))?(.*)$/i;
/** 把宣告那一行的值換掉；v 是 null 就還原成沒寫值 */
const withValue = (m, v) => `${m[1]}${m[2]}${m[3]}${v === null ? '' : `${m[4] ?? ' = '}${v}`}${m[6]}`;
const NUM_RE = /^-?\d+(\.\d+)?$/;

/** [Constants] 裡的變數宣告 → [{ name, value, persist, line }]（line 從 0 起算） */
function parseConstants(text) {
  const out = [];
  let inConst = false;
  String(text || '').split(/\r?\n/).forEach((raw, i) => {
    const t = raw.trim();
    const sec = /^\[([^\]]+)/.exec(t);
    if (sec) { inConst = /^constants$/i.test(sec[1].trim()); return; }
    if (!inConst || !t || t.startsWith(';')) return;
    const m = DECL_RE.exec(raw);
    if (!m || (m[5] === undefined && (!m[2] || !/^\s*(?:;|$)/.test(m[6])))) return;
    const c = { name: m[3], value: m[5] ?? '0', persist: /persist/i.test(m[2]), line: i, ...(m[5] === undefined && { bare: true }) };
    // 先宣告、下一行才給值：以給值的那一行為準
    const at = m[2] ? -1 : out.findIndex((x) => x.bare && x.name.toLowerCase() === c.name.toLowerCase());
    if (at >= 0) out.splice(at, 1, { ...c, persist: out[at].persist }); else out.push(c);
  });
  return out;
}

/** ini 第一個區段之前的 `namespace = …`（沒有就是 null） */
function explicitNamespace(text) {
  for (const raw of String(text || '').split(/\r?\n/)) {
    const t = raw.trim();
    if (t.startsWith('[')) return null;
    const m = /^namespace\s*=\s*(.+)$/i.exec(t);
    if (m) return m[1].trim();
  }
  return null;
}

/** 變數在 d3dx_user.ini 的名稱：$\<namespace>\<變數>（namespace 預設是 ini 相對 XXMI 遊戲資料夾的路徑），小寫比對 */
function userKey(importerDir, iniPath, text, name) {
  // 停用中的 MOD（DISABLED_ 前綴）在遊戲裡是用啟用後的路徑記，比對時去掉前綴
  const ns = explicitNamespace(text) || cleanSegs(path.relative(importerDir, iniPath)).join('\\');
  return `$\\${ns}\\${name.replace(/^\$/, '')}`.toLowerCase();
}

// d3dx_user.ini 的鍵是 UTF-8（路徑常有中文，例如 $\mods\仪玄\…）。檔案用 latin1 讀寫以保留每個位元組，
// 比對鍵時再把那一段轉回 UTF-8，否則含中文的路徑永遠對不上
const userIniKey = (latinKey) => Buffer.from(latinKey, 'latin1').toString('utf8').toLowerCase();

function readUserIni(file) {
  const map = new Map();
  let text = '';
  try { text = fs.readFileSync(file, 'latin1'); } catch { return { map, exists: false }; }
  text.split(/\r?\n/).forEach((raw) => {
    const m = /^\s*(\$\\[^=]+?)\s*=\s*([^\s;]+)/.exec(raw);
    if (m) map.set(userIniKey(m[1]), m[2]);
  });
  return { map, exists: true };
}

/**
 * 一個 MOD 可以調整的選項：有按鍵會切換、而且在 [Constants] 宣告過的變數
 * @returns [{ file, name, label, keys, type, values, default, current, persist, saved }]
 */
function modOptions(modDir, importerDir) {
  const user = importerDir ? readUserIni(path.join(importerDir, 'd3dx_user.ini')) : { map: new Map(), exists: false };
  const out = [];
  const inis = [];
  for (const ini of listInis(modDir)) {
    try { const text = decodeIni(fs.readFileSync(ini)); inis.push({ ini, text, binds: parseKeyBinds(text) }); } catch { /* 讀不到就略過 */ }
  }
  // 說明的重複次數要看整個 MOD，和按鍵清單顯示的名稱一致
  const labelled = distinctLabels(inis.flatMap((f) => f.binds.map((b) => ({ ...b, ini: f.ini }))));
  for (const { ini, text } of inis) {
    const consts = parseConstants(text);
    if (!consts.length) continue;
    const binds = labelled.filter((b) => b.ini === ini);
    const rel = path.relative(modDir, ini);
    for (const c of consts) {
      const lc = c.name.toLowerCase();
      const using = binds.filter((b) => b.vars.some((v) => v.name.toLowerCase() === lc));
      if (!using.length) continue;
      // 只有「按住時」會用到的是暫存狀態（滑鼠有沒有按著、顯示說明圖…），放開就變回去，改預設值只會卡在按住的樣子
      if (using.every((b) => b.type === 'hold')) continue;
      const values = [];
      const push = (v) => { if (v !== '' && !values.includes(v)) values.push(v); };
      push(c.value);
      for (const b of using) for (const v of b.vars.filter((x) => x.name.toLowerCase() === lc)) v.values.forEach(push);
      if (values.length === 1 && using.some((b) => b.type === 'toggle')) push(values[0] === '0' ? '1' : '0');
      const choices = values.filter((v) => NUM_RE.test(v)).sort((a, b) => Number(a) - Number(b));
      if (choices.length < 2) continue; // 只有一個值，沒有東西可以選
      const saved = c.persist && importerDir ? user.map.get(userKey(importerDir, ini, text, c.name)) : undefined;
      out.push({
        file: rel,
        name: c.name,
        label: using.map((b) => b.label).filter(Boolean)[0] || c.name.replace(/^\$/, ''),
        keys: using.flatMap((b) => b.keys.filter((k) => !k.gamepad).map((k) => k.text)).slice(0, 3),
        type: using[0].type,
        values: choices,
        default: c.value,
        current: saved ?? c.value,
        persist: c.persist,
        saved: saved !== undefined,
      });
    }
  }
  return out;
}

/** 改寫 latin1 字串的第 index 行（保留原本的換行符號） */
function replaceLine(latin, index, fn) {
  const parts = latin.split(/(\r?\n)/); // 偶數位置是內容，奇數位置是換行
  const pos = index * 2;
  if (pos >= parts.length) return null;
  const next = fn(parts[pos]);
  if (next === null) return null;
  parts[pos] = next;
  return parts.join('');
}

/** 拿掉唯讀屬性（從光碟、壓縮檔複製來的 MOD 常有）；回傳還原用的函式 */
function unlock(file) {
  let mode;
  try { mode = fs.statSync(file).mode; } catch { return () => {}; }
  if (mode & 0o200) return () => {};
  fs.chmodSync(file, mode | 0o200);
  return () => { try { fs.chmodSync(file, mode); } catch { /* 盡力就好 */ } };
}

/** 改寫 ini：先寫好暫存檔再換上去，寫到一半失敗（磁碟滿、被占用）原本的 ini 也還完整 */
function replaceIni(ini, data) {
  const tmp = `${ini}.modhub-tmp`;
  const relock = unlock(ini);
  try {
    fs.writeFileSync(tmp, data);
    fs.renameSync(tmp, ini);
  } catch (e) {
    fs.rmSync(tmp, { force: true });
    relock();
    throw fsError(e, ini);
  }
}

/**
 * 設定一個選項的預設值
 * @returns { userIni: 是否也改了 d3dx_user.ini }
 */
function setOption(modDir, importerDir, file, name, value) {
  const v = String(value).trim();
  if (!NUM_RE.test(v)) throw new Error('選項的值只能是數字');
  const ini = path.resolve(modDir, file);
  const rel = path.relative(modDir, ini);
  // 其他磁碟的路徑 relative 會是絕對路徑（不是 .. 開頭），也要擋
  if (!rel || rel.startsWith('..') || path.isAbsolute(rel) || !ini.toLowerCase().endsWith('.ini')) throw new Error('ini 不在這個 MOD 裡');
  const buf = fs.readFileSync(ini);
  const text = decodeIni(buf);
  const decl = parseConstants(text).find((c) => c.name.toLowerCase() === String(name).toLowerCase());
  if (!decl) throw new Error(`ini 裡找不到 ${name}`);
  const latin = buf.toString('latin1');
  const next = replaceLine(latin, decl.line, (line) => {
    const m = DECL_RE.exec(line);
    if (!m || m[3].toLowerCase() !== decl.name.toLowerCase()) return null;
    return withValue(m, v);
  });
  if (next === null) throw new Error('ini 內容跟讀取時不一樣，請重新開啟');
  const orig = ini + ORIG_EXT;
  const first = !fs.existsSync(orig);
  try {
    if (first) { fs.copyFileSync(ini, orig); unlock(orig); }
    replaceIni(ini, Buffer.from(next, 'latin1'));
  } catch (e) {
    // 沒有改成：這次才建的備份不要留著，不然會顯示成「改過」
    if (first) { unlock(orig); fs.rmSync(orig, { force: true }); }
    throw e;
  }

  // d3dx_user.ini 有存這個變數時一起改，不然遊戲會用存起來的舊值
  const userIni = decl.persist ? syncUserIni(importerDir, ini, text, new Map([[decl.name.toLowerCase(), v]])) : false;
  return { userIni };
}

/**
 * 把 d3dx_user.ini 裡這個 ini 的變數改成指定的值（只改已經存在的行）
 * @param values Map<小寫變數名, 值>
 * @returns d3dx_user.ini 裡有沒有這些變數（有的話已改成指定的值）
 */
function syncUserIni(importerDir, ini, text, values) {
  if (!importerDir || !values.size) return false;
  const uf = path.join(importerDir, 'd3dx_user.ini');
  let ut = null;
  try { ut = fs.readFileSync(uf, 'latin1'); } catch { return false; }
  const want = new Map();
  for (const [name, v] of values) want.set(userKey(importerDir, ini, text, name), v);
  let found = false;
  let changed = false;
  const lines = ut.split(/(\r?\n)/);
  for (let i = 0; i < lines.length; i += 2) {
    const m = /^(\s*)(\$\\[^=]+?)(\s*=\s*)([^\s;]+)(.*)$/.exec(lines[i]);
    const v = m ? want.get(userIniKey(m[2])) : undefined;
    if (v === undefined) continue;
    found = true;
    if (m[4] !== v) { lines[i] = `${m[1]}${m[2]}${m[3]}${v}${m[5]}`; changed = true; }
  }
  if (changed) replaceIni(uf, Buffer.from(lines.join(''), 'latin1'));
  return found;
}

/**
 * 只把選項的值改回備份裡的，其他內容留著：改過選項之後，可能又用修正工具換過 hash，整份蓋回去 MOD 會壞掉
 * 備份和現在除了選項值都一樣時，結果就是原本那一份
 */
function restoredIni(ini, orig) {
  let cur;
  try { cur = fs.readFileSync(ini); } catch { return orig; }
  const was = new Map();
  for (const c of parseConstants(decodeIni(orig))) if (!was.has(c.name.toLowerCase())) was.set(c.name.toLowerCase(), c);
  const seen = new Set();
  let latin = cur.toString('latin1');
  for (const c of parseConstants(decodeIni(cur))) {
    const key = c.name.toLowerCase();
    const old = was.get(key);
    if (seen.has(key)) continue; // 同名的只有第一個會被改過
    seen.add(key);
    if (!old || (old.value === c.value && Boolean(old.bare) === Boolean(c.bare))) continue;
    const v = old.bare ? null : old.value;
    latin = replaceLine(latin, c.line, (line) => {
      const m = DECL_RE.exec(line);
      return m ? withValue(m, v) : null;
    }) ?? latin;
  }
  return Buffer.from(latin, 'latin1');
}

/**
 * 有改過的 ini（有 .modhub-orig 備份）→ 還原；回傳還原的檔數
 * 給 importerDir 時，d3dx_user.ini 裡這次還原的 persist 變數也改回原本的值（不然遊戲照樣用改過的值）；沒在這裡改過、只在遊戲裡切換過的不動
 */
function resetOptions(modDir, importerDir) {
  let n = 0;
  const walk = (d, depth) => {
    let entries;
    try { entries = fs.readdirSync(d, { withFileTypes: true }); } catch { return; }
    for (const e of entries) {
      const full = path.join(d, e.name);
      if (e.isDirectory() && depth < 6) walk(full, depth + 1);
      else if (e.isFile() && e.name.endsWith(ORIG_EXT)) {
        const ini = full.slice(0, -ORIG_EXT.length);
        let before = new Map();
        try { before = new Map(parseConstants(decodeIni(fs.readFileSync(ini))).map((c) => [c.name.toLowerCase(), c.value])); } catch {}
        replaceIni(ini, restoredIni(ini, fs.readFileSync(full)));
        unlock(full);
        fs.rmSync(full, { force: true });
        n++;
        if (importerDir) {
          try {
            const text = decodeIni(fs.readFileSync(ini));
            const values = new Map(parseConstants(text).filter((c) => c.persist && NUM_RE.test(c.value) && before.get(c.name.toLowerCase()) !== c.value).map((c) => [c.name.toLowerCase(), c.value]));
            syncUserIni(importerDir, ini, text, values);
          } catch {}
        }
      }
    }
  };
  walk(modDir, 0);
  return n;
}

/**
 * MOD 改名或搬移後，遊戲記住的造型（d3dx_user.ini 的 `$\\<ini 路徑>\\變數`）跟著換路徑，不然會變回預設的樣子
 * ini 自己寫 namespace 的不看路徑，不用動。遊戲開著的話，結束時可能會寫回舊的
 * @param moves [{ oldPath, newPath }]
 * @returns 改了幾行
 */
function followUserIni(importerDir, moves) {
  const inside = (p) => { const r = path.relative(importerDir, p); return r && !r.startsWith('..') && !path.isAbsolute(r); };
  const key = (p) => cleanSegs(path.relative(importerDir, p)).join('\\');
  const pairs = (moves || []).filter((m) => inside(m.oldPath) && inside(m.newPath))
    .map((m) => ({ from: `$\\${key(m.oldPath)}\\`.toLowerCase(), to: `$\\${asciiLower(key(m.newPath))}\\`, newPath: m.newPath })).filter((x) => x.from !== x.to.toLowerCase());
  if (!pairs.length) return 0;
  const arrived = pairs.map((x) => x.to.toLowerCase()); // 兩個互換位置時，舊位置現在是另一個
  const uf = path.join(importerDir, 'd3dx_user.ini');
  let text;
  try { text = fs.readFileSync(uf, 'latin1'); } catch { return 0; }
  const lines = text.split(/(\r?\n)/);
  const moved = new Map(); // ini → 是不是真的搬走了（一個 ini 有很多變數，只查一次）
  const seen = new Map(); // 資料夾 → 檔名
  const taken = new Map(); // 換過去的鍵 → 行
  for (let i = 0; i < lines.length; i += 2) {
    const m = /^(\s*)(\$\\[^=]+?)(\s*=.*)$/.exec(lines[i]);
    if (!m) continue;
    const raw = Buffer.from(m[2], 'latin1').toString('utf8');
    const low = raw.toLowerCase();
    const hit = pairs.find((x) => low.startsWith(x.from));
    if (!hit || low.length !== raw.length) continue;
    // 位置看起來一樣的不一定是搬走的那一個（DISABLED_甲 旁邊還有 甲）：那個 ini 真的在新位置、舊位置沒有了才改
    const iniKey = low.slice(0, low.lastIndexOf('\\'));
    if (!moved.has(iniKey)) {
      const ini = iniKey.slice(hit.from.length).split('\\');
      moved.set(iniKey, findIni(hit.newPath, ini, seen) && (arrived.includes(hit.from) || !findIni(importerDir, iniKey.slice(2).split('\\'), seen)));
    }
    if (!moved.get(iniKey)) continue;
    const next = hit.to + raw.slice(hit.from.length);
    lines[i] = `${m[1]}${Buffer.from(next, 'utf8').toString('latin1')}${m[3]}`;
    taken.set(next.toLowerCase(), i);
  }
  if (!taken.size) return 0;
  // 新位置以前放過別的 MOD 留下的同名紀錄：拿掉，不然不知道遊戲會用哪一個
  for (let i = 0; i < lines.length; i += 2) {
    const m = /^\s*(\$\\[^=]+?)\s*=/.exec(lines[i]);
    const at = m && taken.get(userIniKey(m[1]));
    if (m && at !== undefined && at !== i) { lines[i] = ''; if (i + 1 < lines.length) lines[i + 1] = ''; }
  }
  replaceIni(uf, Buffer.from(lines.join(''), 'latin1'));
  return taken.size;
}
/** 讀一次 d3dx_user.ini，回傳 (modDir) → 遊戲替這個 MOD 記住的值 [{ rest: 'mod.ini\\變數', value }]（資料夾在不在都查得到） */
function userValuesReader(importerDir) {
  const all = [...readUserIni(path.join(importerDir, 'd3dx_user.ini')).map];
  return (modDir) => userValuesOf(importerDir, modDir, all);
}
function userValuesOf(importerDir, modDir, all) {
  const prefix = `$\\${cleanSegs(path.relative(importerDir, modDir)).join('\\')}\\`.toLowerCase();
  return all.filter(([k]) => k.startsWith(prefix)).map(([k, value]) => ({ rest: k.slice(prefix.length), value }));
}
/** 把記住的值放回去；已經有值的不蓋。replace：那裡的是別的 MOD 留下的，先清掉 */
function putUserValues(importerDir, modDir, values, { replace = false } = {}) {
  if (!values?.length && !replace) return 0;
  const uf = path.join(importerDir, 'd3dx_user.ini');
  const prefix = `$\\${asciiLower(cleanSegs(path.relative(importerDir, modDir)).join('\\'))}\\`;
  if (replace && readUserIni(uf).exists) {
    const lines = fs.readFileSync(uf, 'latin1').split(/(?<=\n)/);
    const rest = lines.filter((l) => { const m = /^\s*(\$\\[^=]+?)\s*=/.exec(l); return !m || !userIniKey(m[1]).startsWith(prefix.toLowerCase()); });
    if (rest.length !== lines.length) replaceIni(uf, Buffer.from(rest.join(''), 'latin1'));
  }
  const { map, exists } = readUserIni(uf);
  if (!exists || !values?.length) return 0;
  const add = values.filter((v) => typeof v.rest === 'string' && !/[\r\n=]/.test(v.rest) && /^[^\s;]+$/.test(String(v.value)) && !map.has((prefix + v.rest).toLowerCase())).map((v) => `${prefix}${v.rest} = ${v.value}`);
  if (!add.length) return 0;
  const old = fs.readFileSync(uf);
  const nl = old.includes('\r\n') ? '\r\n' : '\n';
  const gap = old.length && old[old.length - 1] !== 10 ? nl : '';
  replaceIni(uf, Buffer.concat([old, Buffer.from(gap + add.join(nl) + nl, 'utf8')]));
  return add.length;
}
const DISABLED_RE = /^DISABLED[_\s]*/i;
const cleanSegs = (rel) => rel.split(path.sep).map((s) => s.replace(DISABLED_RE, ''));
const asciiLower = (s) => s.replace(/[A-Z]/g, (c) => c.toLowerCase()); // 3DMigoto 的寫法不確定會不會轉其他字母，照原樣
/** dir 底下有沒有這個檔案：segs 是小寫、不含 DISABLED_ 的路徑 */
function findIni(dir, segs, seen = new Map()) {
  let names = seen.get(dir);
  if (!names) { try { names = fs.readdirSync(dir); } catch { names = []; } seen.set(dir, names); }
  return names.some((n) => n.replace(DISABLED_RE, '').toLowerCase() === segs[0] && (segs.length === 1 || findIni(path.join(dir, n), segs.slice(1), seen)));
}

/**
 * 更新後沿用在「MOD 選項」選過的值：同一個 ini 裡還有同名的變數、而且那個值還是選項之一才套用。
 * d3dx_user.ini 不動：遊戲裡切換過的本來就會留著
 * @returns 套用了幾個
 */
function carryOptions(oldDir, newDir) {
  const picked = []; // { file, name, value }
  const walk = (d, depth) => {
    for (const e of fs.readdirSync(d, { withFileTypes: true })) {
      const full = path.join(d, e.name);
      if (e.isDirectory()) { if (depth < 6) walk(full, depth + 1); continue; }
      if (!e.isFile() || !e.name.endsWith(ORIG_EXT)) continue;
      const ini = full.slice(0, -ORIG_EXT.length);
      if (!fs.existsSync(ini)) continue;
      const was = new Map(parseConstants(decodeIni(fs.readFileSync(full))).map((c) => [c.name.toLowerCase(), c.value]));
      for (const c of parseConstants(decodeIni(fs.readFileSync(ini)))) {
        const v = was.get(c.name.toLowerCase());
        if (v !== undefined && v !== c.value) picked.push({ file: path.relative(oldDir, ini), name: c.name, value: c.value });
      }
    }
  };
  walk(oldDir, 0);
  if (!picked.length) return 0;
  const now = modOptions(newDir, '');
  let n = 0;
  for (const p of picked) {
    const o = now.find((x) => x.file.toLowerCase() === p.file.toLowerCase() && x.name.toLowerCase() === p.name.toLowerCase());
    if (!o || o.default === p.value || !o.values.includes(p.value)) continue;
    setOption(newDir, '', o.file, o.name, p.value);
    n++;
  }
  return n;
}

function hasEdits(modDir) {
  let found = false;
  const walk = (d, depth) => {
    if (found) return;
    let entries;
    try { entries = fs.readdirSync(d, { withFileTypes: true }); } catch { return; }
    for (const e of entries) {
      if (e.isFile() && e.name.endsWith(ORIG_EXT)) { found = true; return; }
      if (e.isDirectory() && depth < 6) walk(path.join(d, e.name), depth + 1);
    }
  };
  walk(modDir, 0);
  return found;
}

module.exports = { parseConstants, explicitNamespace, userKey, modOptions, setOption, resetOptions, followUserIni, userValuesReader, putUserValues, carryOptions, hasEdits, ORIG_EXT };

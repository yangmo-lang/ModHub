// 讀出 3DMigoto MOD 的按鍵設定（ini 裡的 [Key…] 區段），在介面上列出「哪個鍵會切換什麼」
//
//   ; 換衣服                      ← 區段上方的註解當說明
//   [KeySwap_0]
//   condition = $active0 == 1
//   key = Ctrl 7                  ← 可以有多行 key（例如鍵盤 + 手把）
//   back = Ctrl 8                 ← 反向（cycle 時）
//   type = cycle                  ← cycle / toggle / hold / activate
//   $swapkey0 = 0,1,              ← 會被切換的變數與數值
//
// 3DMigoto 不會讀取檔名以 DISABLED 開頭的 ini，這些也略過。只讀不寫。
const fs = require('node:fs');
const path = require('node:path');
const dirCache = require('./dir-cache.cjs');

const MAX_FILES = 60;
const MAX_SIZE = 2 * 1024 * 1024;
const DISABLED_RE = /^disabled/i;

const TYPE_LABEL = { cycle: '循環切換', toggle: '開 / 關', hold: '按住時', activate: '按一下觸發' };

// 虛擬鍵碼 → 顯示名稱
const VK_NAMES = {
  lbutton: '滑鼠左鍵', rbutton: '滑鼠右鍵', mbutton: '滑鼠中鍵', xbutton1: '滑鼠側鍵 1', xbutton2: '滑鼠側鍵 2',
  up: '↑', down: '↓', left: '←', right: '→',
  return: 'Enter', enter: 'Enter', space: 'Space', tab: 'Tab', back: 'Backspace', escape: 'Esc', esc: 'Esc',
  prior: 'PageUp', next: 'PageDown', pgup: 'PageUp', pgdn: 'PageDown', home: 'Home', end: 'End', insert: 'Insert', delete: 'Delete',
  oem_minus: '-', oem_plus: '=', oem_comma: ',', oem_period: '.', oem_1: ';', oem_2: '/', oem_3: '`', oem_4: '[', oem_5: '\\', oem_6: ']', oem_7: "'",
  add: '數字鍵 +', subtract: '數字鍵 -', multiply: '數字鍵 *', divide: '數字鍵 /', decimal: '數字鍵 .',
  capital: 'CapsLock', numlock: 'NumLock', scroll: 'ScrollLock', pause: 'Pause', snapshot: 'PrintScreen',
};
const MODIFIERS = { ctrl: 'Ctrl', control: 'Ctrl', lctrl: '左 Ctrl', rctrl: '右 Ctrl', alt: 'Alt', menu: 'Alt', lalt: '左 Alt', ralt: '右 Alt', shift: 'Shift', lshift: '左 Shift', rshift: '右 Shift', win: 'Win', lwin: 'Win', rwin: 'Win' };

/**
 * 一行 key 的值 → { text, gamepad, mouse }
 * 去掉 no_ctrl / no_modifiers 這類「不能按」的修飾，VK_ 名稱改成好讀的字
 */
function formatKey(raw) {
  const tokens = String(raw || '').trim().split(/\s+/).filter(Boolean);
  const mods = [];
  const keys = [];
  let gamepad = false;
  let mouse = false;
  for (const t of tokens) {
    const low = t.toLowerCase();
    if (low.startsWith('no_')) continue;
    if (MODIFIERS[low] || MODIFIERS[low.replace(/^vk_/, '')]) { mods.push(MODIFIERS[low] || MODIFIERS[low.replace(/^vk_/, '')]); continue; }
    if (low.startsWith('xb_')) {
      gamepad = true;
      keys.push(`手把 ${t.slice(3).toUpperCase().replace(/_/g, ' ')}`);
      continue;
    }
    const vk = low.replace(/^vk_/, '');
    if (/^(l|r|m|x)button\d?$/.test(vk)) mouse = true;
    if (VK_NAMES[vk]) keys.push(VK_NAMES[vk]);
    else if (/^numpad\d$/.test(vk)) keys.push(`數字鍵 ${vk.slice(6)}`);
    else if (/^f\d{1,2}$/.test(vk)) keys.push(vk.toUpperCase());
    else if (/^0x[0-9a-f]+$/i.test(t)) keys.push(t.toUpperCase());
    else keys.push(t.length === 1 ? t.toUpperCase() : t.toUpperCase());
  }
  const uniqMods = [...new Set(mods)];
  return { text: [...uniqMods, ...keys].join(' + ') || String(raw || '').trim(), gamepad, mouse };
}

const UTF8_DECODER = new TextDecoder('utf-8', { fatal: true });
const GB_DECODER = new TextDecoder('gb18030');

/** ini 文字（UTF-8 或 GBK / Big5 等）→ 字串 */
function decodeIni(buf) {
  try {
    return UTF8_DECODER.decode(buf).replace(/^﻿/, '');
  } catch {
    try { return GB_DECODER.decode(buf); } catch { return buf.toString('latin1'); }
  }
}

/** 註解行 → 說明文字（去掉分隔線用的 = - * # 與 ★ 這類裝飾） */
const DECOR = '[\\s=\\-*#_~★☆◆◇●○■□▲△▼▽※✦✧♥♡—–─━═]+';
const DECOR_RE = new RegExp(`^${DECOR}|${DECOR}$`, 'g');
function commentText(line) {
  return line.replace(/^\s*;+/, '').replace(DECOR_RE, '').trim();
}

const MARK_RE = /^MARK\s*:/i; // 編輯器小地圖用的標記（;MARK:Key），產生 ini 的工具會放在每個區段上方
const LINK_RE = /https?:\/\/|\bwww\.|\b(?:gamebanana|afdian|patreon|ko-fi|discord)\.(?:com|net|gg)\b/i; // 作者的宣傳連結
const GENERIC_RE = /^key\s?-?(?:bind(?:ing)?s?|s)?$/i; // 「Key Bindings」是整段的標題，不是這個鍵的說明
const DIVIDER_RE = /[=\-*#_~★—─━═]{4}/;

/**
 * 區段上方的註解 → 這個鍵的說明（沒有可用的就是空字串，之後改用區段名）
 * 用空行隔開的只取最靠近區段的一塊，上面的多半是檔案標題、作者資訊或別組按鍵的說明
 * @param pending 註解原文，空行是 ''
 * @param used Set，這個檔案已經當過說明的分隔線標題；同一條再出現就是那一組的結尾，不是下一個鍵的說明
 */
function labelFrom(pending, used) {
  const blocks = [[]];
  for (const raw of pending) {
    if (!raw) { if (blocks[blocks.length - 1].length) blocks.push([]); continue; }
    const text = commentText(raw);
    const divider = DIVIDER_RE.test(raw);
    if (!text || MARK_RE.test(text) || (divider && used.has(text))) continue;
    blocks[blocks.length - 1].push({ text, divider });
  }
  const last = blocks.filter((b) => b.length).pop() || [];
  const good = last.filter((c) => !LINK_RE.test(c.text) && !GENERIC_RE.test(c.text)).slice(-2);
  for (const c of good) if (c.divider) used.add(c.text);
  return good.map((c) => c.text).join(' · ');
}

const MAX_SAME_LABEL = 2;
/** 同一個 MOD 裡 3 個以上的鍵說明都一樣：那是整組的標題，分不出哪個鍵做什麼，改用區段名 */
function distinctLabels(binds) {
  const sections = new Map(); // 說明 → 用到它的區段（同一個區段在多個 ini 重複不算）
  for (const b of binds) {
    if (!sections.has(b.label)) sections.set(b.label, new Set());
    sections.get(b.label).add(b.section.toLowerCase());
  }
  return binds.map((b) => (sections.get(b.label).size > MAX_SAME_LABEL ? { ...b, label: prettySection(b.section) } : b));
}

/**
 * 解析一個 ini 的所有 [Key…] 區段
 * @returns [{ section, label, keys: [{ text, raw, gamepad, mouse }], back: [...], type, typeLabel, vars: [{ name, values }], condition, line }]
 */
function parseKeyBinds(text) {
  const lines = String(text || '').split(/\r?\n/);
  const out = [];
  let cur = null;
  let pendingComments = [];
  const usedDividers = new Set();
  const finish = () => { if (cur) out.push(cur); cur = null; };
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const trimmed = line.trim();
    const sec = /^\[([^\]]+)/.exec(trimmed); // 沒有「]」時 3DMigoto 用整行當名稱
    if (sec) {
      finish();
      const name = sec[1].trim();
      if (/^key/i.test(name)) {
        cur = { section: name, label: labelFrom(pendingComments, usedDividers), keys: [], back: [], type: 'activate', vars: [], condition: '', line: i + 1 };
      }
      pendingComments = [];
      continue;
    }
    if (!trimmed) { if (pendingComments.length) pendingComments.push(''); continue; } // 註解和區段之間隔空行也算說明
    // 註解先記著：下一個區段是 [Key…] 就當它的說明；中間出現設定值就清掉
    if (trimmed.startsWith(';')) { pendingComments.push(trimmed); continue; }
    pendingComments = [];
    if (!cur) continue;
    const kv = /^([^=]+?)\s*=\s*(.*)$/.exec(trimmed);
    if (!kv) continue;
    const k = kv[1].trim().toLowerCase();
    // 「ctrl ;」的分號是按鍵，不是註解
    const semi = (k === 'key' || k === 'back') && /^(?:(?:no_)?(?:modifiers|ctrl|alt|shift|windows)\s+)+;$/i.test(kv[2].trim());
    const v = (semi ? kv[2] : kv[2].replace(/\s;.*$/, '')).trim();
    if (k === 'key') cur.keys.push({ raw: v, ...formatKey(v) });
    else if (k === 'back') cur.back.push({ raw: v, ...formatKey(v) });
    else if (k === 'type') cur.type = v.toLowerCase();
    else if (k === 'condition') cur.condition = v;
    else if (k.startsWith('$')) {
      cur.vars.push({ name: kv[1].trim(), values: v.split(',').map((x) => x.trim()).filter((x) => x !== '') });
    }
  }
  finish();
  return out
    .filter((b) => b.keys.length || b.back.length)
    .map((b) => ({ ...b, typeLabel: TYPE_LABEL[b.type] || b.type, label: b.label || prettySection(b.section) }));
}

/** [KeySwap_0] → Swap 0；[KeyToggle_MiniMap] → Toggle MiniMap */
function prettySection(name) {
  return name.replace(/^key[_\s-]?/i, '').replace(/_/g, ' ').trim() || name;
}

function listInis(dir, depth = 0, out = [], limit = { files: MAX_FILES, depth: 6 }) {
  if (out.length >= limit.files) return out;
  for (const e of dirCache.list(dir)) {
    if (out.length >= limit.files) break;
    if (DISABLED_RE.test(e.name)) continue; // 3DMigoto 會略過 DISABLED 開頭的檔案與資料夾
    if (e.isFile() && e.name.toLowerCase().endsWith('.ini')) out.push(path.join(dir, e.name));
    else if (e.isDirectory() && depth < limit.depth) listInis(path.join(dir, e.name), depth + 1, out, limit);
  }
  return out;
}

/** 遊戲會載入的全部 ini：3DMigoto 沒有數量與層數限制，檢查與衝突偵測不能只看前 60 個（按鍵顯示才需要限制） */
const listAllInis = (dir) => listInis(dir, 0, [], { files: 5000, depth: 16 });

/**
 * 讀一個 MOD 資料夾的所有按鍵（依檔案大小 + 修改時間快取）
 * @param cache Map（跨掃描共用）
 * @returns [{ file（相對路徑）, ...binding }]
 */
function modKeyBinds(modDir, cache = new Map()) {
  const result = [];
  for (const file of listInis(modDir)) {
    let st;
    try { st = dirCache.stat(file); } catch { continue; }
    if (st.size > MAX_SIZE) continue;
    const sig = `${st.size}:${st.mtimeMs}`;
    let binds = cache.get(file);
    if (!binds || binds.sig !== sig) {
      let parsed = [];
      try { parsed = parseKeyBinds(decodeIni(fs.readFileSync(file))); } catch { parsed = []; }
      binds = { sig, list: parsed };
      cache.set(file, binds);
    }
    const rel = path.relative(modDir, file);
    for (const b of binds.list) result.push({ file: rel, ...b });
  }
  return distinctLabels(result);
}

/** 先在背景把一個 MOD 的 ini 讀進快取，並回傳去重後的按鍵數（之後 modKeyBinds 就不用等硬碟與防毒） */
async function warmKeyBinds(modDir, cache) {
  const result = [];
  for (const file of listInis(modDir)) {
    let st;
    try { st = await fs.promises.stat(file); } catch { continue; }
    if (st.size > MAX_SIZE) continue;
    const sig = `${st.size}:${st.mtimeMs}`;
    let binds = cache.get(file);
    if (!binds || binds.sig !== sig) {
      let list = [];
      try { list = parseKeyBinds(decodeIni(await fs.promises.readFile(file))); } catch { /* 讀不到就當作沒有 */ }
      binds = { sig, list };
      cache.set(file, binds);
    }
    const rel = path.relative(modDir, file);
    for (const b of binds.list) result.push({ file: rel, ...b });
  }
  return distinctLabels(result).length;
}

module.exports = { warmKeyBinds, parseKeyBinds, distinctLabels, formatKey, decodeIni, modKeyBinds, listInis, listAllInis, TYPE_LABEL };

// MOD 衝突偵測：讀啟用中 MOD 的 ini，找出 [TextureOverride…] 用到同一個 hash 的 MOD
// 3DMigoto 同一個 hash 只會套用一個（或互相覆蓋），兩個 MOD 改到同一個模型 / 貼圖時就會打架。
// 只看 TextureOverride：ShaderOverride 常是共用的修正，算進來會誤報太多。
// 略過 DISABLED 開頭的 ini 與資料夾（3DMigoto 也略過），依檔案大小 + 修改時間快取。只讀不寫。
const fs = require('node:fs');
const { decodeIni, listInis } = require('./keybinds.cjs');

const MAX_SIZE = 4 * 1024 * 1024;

/**
 * 一個 ini 的 TextureOverride hash
 * @returns [{ section, hash }]
 */
function parseOverrideHashes(text) {
  const out = [];
  let section = null;
  for (const raw of String(text || '').split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line.startsWith(';')) continue;
    const sec = /^\[([^\]]+)\]/.exec(line);
    if (sec) {
      section = /^textureoverride/i.test(sec[1].trim()) ? sec[1].trim() : null;
      continue;
    }
    if (!section) continue;
    const kv = /^hash\s*=\s*([0-9a-f]{6,16})\b/i.exec(line);
    if (kv) out.push({ section, hash: kv[1].toLowerCase() });
  }
  return out;
}

/** 一個 MOD 資料夾用到的所有 hash（Set） */
function modHashes(modDir, cache = new Map()) {
  const set = new Set();
  for (const file of listInis(modDir)) {
    let st;
    try { st = fs.statSync(file); } catch { continue; }
    if (st.size > MAX_SIZE) continue;
    const sig = `${st.size}:${st.mtimeMs}`;
    let c = cache.get(file);
    if (!c || c.sig !== sig) {
      let hashes = [];
      try { hashes = [...new Set(parseOverrideHashes(decodeIni(fs.readFileSync(file))).map((h) => h.hash))]; } catch {}
      c = { sig, hashes };
      cache.set(file, c);
    }
    for (const h of c.hashes) set.add(h);
  }
  return set;
}

/**
 * 找衝突
 * @param mods [{ path, name, category, enabled }]
 * @param hashesOf (modPath) => Set<hash>
 * @returns { pairs: [{ a, b, shared }], byMod: { [path]: [{ path, name, category, shared }] } }
 *   a / b 是 { path, name, category }；shared 是共用的 hash 數
 */
function findConflicts(mods, hashesOf) {
  const enabled = mods.filter((m) => m.enabled);
  const owners = new Map(); // hash → [mod index]
  enabled.forEach((m, i) => {
    for (const h of hashesOf(m.path)) {
      if (!owners.has(h)) owners.set(h, []);
      owners.get(h).push(i);
    }
  });
  const shared = new Map(); // "i:j" → 數量
  for (const list of owners.values()) {
    if (list.length < 2 || list.length > 30) continue; // 30 個以上都用到的通常是共用資源，不算
    for (let x = 0; x < list.length; x++) {
      for (let y = x + 1; y < list.length; y++) {
        const k = `${list[x]}:${list[y]}`;
        shared.set(k, (shared.get(k) || 0) + 1);
      }
    }
  }
  const brief = (m) => ({ path: m.path, name: m.name, category: m.category });
  const pairs = [];
  const byMod = {};
  for (const [k, n] of shared) {
    const [i, j] = k.split(':').map(Number);
    const a = enabled[i];
    const b = enabled[j];
    pairs.push({ a: brief(a), b: brief(b), shared: n });
    (byMod[a.path] ||= []).push({ ...brief(b), shared: n });
    (byMod[b.path] ||= []).push({ ...brief(a), shared: n });
  }
  pairs.sort((p, q) => q.shared - p.shared || p.a.name.localeCompare(q.a.name));
  return { pairs, byMod };
}

module.exports = { parseOverrideHashes, modHashes, findConflicts };

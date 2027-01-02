// 角色圖鑑：同步角色名單、頭像與屬性，快取在本機
//
// 星鐵 / 鳴潮 / 絕區零 / 原神 —— nanoka.cc 的靜態資料：
//   https://static.nanoka.cc/manifest.json                  → 各遊戲最新資料版本（含前瞻）
//   https://static.nanoka.cc/<game>/<version>/character.json → 角色清單（zh 為簡體，和 QAQ 資料夾命名一致）
//   https://static.nanoka.cc/assets/<game>/...               → 頭像
// 終末地 —— 森空島 wiki（wiki.skland.com/endfield），由 skland.cjs 讀取頁面資料後交給 buildEndfieldList

const fs = require('node:fs');
const path = require('node:path');
const endfieldEn = require('./endfield-en.cjs');

const BASE = 'https://static.nanoka.cc';
const net = require('./net.cjs');
// OpenCC 詞庫超過 1 MB：首次用到才載入與建立轉換器，純 ASCII 字串直接略過，加快冷啟動與掃描
const HAS_CJK = /[\u3400-\u9fff\uf900-\ufaff]/;
let _toTw = null;
let _toCn = null;
const toTwText = (s) => {
  const str = String(s ?? '');
  return HAS_CJK.test(str) ? (_toTw ||= require('opencc-js').Converter({ from: 'cn', to: 'tw' }))(str) : str;
};
// 人名 / 物品名：OpenCC 會把「里」轉成「裡」（例如 賽維里安 → 賽維裡安），名稱裡幾乎不會用「裡」，轉回來
const toTw = (s) => toTwText(s).replace(/裡/g, '里');

// XXMI 代號 → 圖鑑來源
const SOURCES = { SRMI: 'hsr', WWMI: 'ww', ZZMI: 'zzz', EFMI: 'endfield', GIMI: 'gi' };
const NANOKA_GAME = { SRMI: 'hsr', WWMI: 'ww', ZZMI: 'zzz', GIMI: 'gi' };

// ---- 屬性對照（顯示用，繁體） ----
const META = {
  hsr: {
    roleLabel: '命途',
    element: { Physical: '物理', Fire: '火', Ice: '冰', Thunder: '雷', Wind: '風', Quantum: '量子', Imaginary: '虛數' },
    role: { Warrior: '毀滅', Rogue: '巡獵', Mage: '智識', Shaman: '同諧', Warlock: '虛無', Knight: '存護', Priest: '豐饒', Memory: '記憶', Elation: '歡愉', Finality: '終末' },
  },
  ww: {
    roleLabel: '武器',
    element: { 1: '冷凝', 2: '熱熔', 3: '導電', 4: '氣動', 5: '衍射', 6: '湮滅' },
    role: { 1: '長刃', 2: '迅刀', 3: '佩槍', 4: '臂鎧', 5: '音感儀' },
  },
  zzz: {
    roleLabel: '特性',
    element: { 200: '物理', 201: '火', 202: '冰', 203: '電', 204: '風', 205: '以太', 300: '流明' },
    role: { 1: '強攻', 2: '擊破', 3: '異常', 4: '支援', 5: '防護', 6: '命破', 7: '鋒御' },
  },
  endfield: { roleLabel: '職業' },
  gi: {
    roleLabel: '武器',
    element: { Pyro: '火', Hydro: '水', Anemo: '風', Electro: '雷', Dendro: '草', Cryo: '冰', Geo: '岩' },
    role: { WEAPON_SWORD_ONE_HAND: '單手劍', WEAPON_CLAYMORE: '雙手劍', WEAPON_POLE: '長柄武器', WEAPON_BOW: '弓', WEAPON_CATALYST: '法器', WEAPON_CROSSBOW: '弩' },
    rarity: { QUALITY_ORANGE: 5, QUALITY_ORANGE_SP: 5, QUALITY_PURPLE: 4 },
  },
};

// 對照表補上之前就同步過的快取，這些代理人的屬性 / 特性存成空的，也沒有留下代碼：讀快取時照這裡補，不用重新同步
const LATE_META = {
  zzz: {
    1561: { element: 204 }, 1621: { element: 204 }, 1631: { element: 204 }, 1671: { element: 204 },
    1581: { element: 300 }, 1601: { role: 7 }, 1611: { role: 7 },
  },
};

/** 原神的日期字串（"2021-07-21 00:00:00"，伺服器時間 UTC+8）→ 毫秒；1970 年代表沒有日期 */
function giDate(s) {
  const m = /^(\d{4})-(\d{2})-(\d{2})(?:[ T](\d{2}):(\d{2}))?/.exec(String(s || ''));
  if (!m || Number(m[1]) < 2000) return null;
  return Date.UTC(+m[1], +m[2] - 1, +m[3], +(m[4] || 0) - 8, +(m[5] || 0));
}

function stripTags(s) {
  return String(s ?? '').replace(/<[^>]+>/g, '').trim();
}

/** 比對用的名稱正規化：去掉間隔號、連字號、引號、空白，轉小寫，繁體轉簡體比對也通 */
function normalizeName(s) {
  return stripTags(s)
    .toLowerCase()
    .replace(/^disabled_?/i, '')
    .replace(/[\s•·・‧\-_.「」『』"'&＆()（）:：★]/g, '');
}

const toCn = (s) => {
  const str = String(s ?? '');
  return HAS_CJK.test(str) ? (_toCn ||= require('opencc-js').Converter({ from: 'tw', to: 'cn' }))(str) : str;
};
/** 正規化後再轉成簡體，讓繁體資料夾名稱也對得上 */
function matchKey(s) {
  return toCn(normalizeName(s));
}

/** 建資料夾用的名稱：間隔號改成 -（Windows 資料夾比較好打） */
function folderSafeName(s) {
  return stripTags(s)
    .replace(/[「」『』]/g, '')
    .replace(/\s*[•·・‧]\s*/g, '-')
    .replace(/\s*[(（]\s*/g, '-')
    .replace(/\s*[)）]\s*/g, '')
    .replace(/[<>:"/\\|?*]/g, '')
    .trim();
}

function avatarUrl(game, id, c) {
  if (game === 'hsr') return `${BASE}/assets/hsr/avatarshopicon/${id}.webp`;
  // IconRole01（全身立繪）→ IconRoleSelect01（半身頭像）
  // 不用 IconRoleCircle：部分編號是舊資源（例如洛克茜 68 會變成別的角色）
  if (game === 'zzz') return c.icon ? `${BASE}/assets/zzz/${c.icon.replace(/^IconRole/, 'IconRoleSelect')}.webp` : null;
  if (game === 'ww') {
    // /Game/Aki/UI/UIResources/.../T_X_UI.T_X_UI → assets/ww/UIResources/.../T_X_UI.webp
    const m = /^\/Game\/Aki\/UI\/(.+?)(\.[^/]+)?$/.exec(c.icon || '');
    return m ? `${BASE}/assets/ww/${m[1]}.webp` : null;
  }
  if (game === 'gi') return c.icon ? `${BASE}/assets/gi/${c.icon}.webp` : null;
  return null;
}

// 主角：依 QAQ 慣例收成「男主 / 女主」
function trailblazerName(game, id, c) {
  if (game === 'hsr' && Number(id) >= 8001 && Number(id) <= 8999) return Number(id) % 2 === 1 ? '男主' : '女主';
  if (game === 'ww' && /漂泊者/.test(c.zh || '')) return /zhujuenan/i.test(c.background || '') ? '男主' : '女主';
  if (game === 'gi' && /旅行者/.test(c.zh || '')) return /PlayerGirl/i.test(c.icon || '') ? '女主' : '男主';
  return null;
}

function metaFor(game, id, c) {
  const M = META[game];
  if (game === 'hsr') {
    const rarity = Number(/(\d)$/.exec(c.rank || '')?.[1]) || null;
    const release = c.release ? c.release * 1000 : null;
    return {
      rarity,
      element: M.element[c.damageType] || c.damageType || null,
      role: M.role[c.baseType] || c.baseType || null,
      release,
      order: release || Number(id) * 1e6, // 沒有日期的（前瞻）排最後
      preview: !release || release > Date.now(),
    };
  }
  if (game === 'ww') {
    return { rarity: c.rank || null, element: M.element[c.element] || null, role: M.role[c.weapon] || null, release: null, order: Number(id), preview: false };
  }
  if (game === 'zzz') {
    // rank 3 = A 級、4 = S 級 → 顯示成 4★ / 5★
    return {
      rarity: c.rank ? c.rank + 1 : null, element: M.element[c.element] || null, role: M.role[c.type] || null, release: null, order: Number(id), preview: false,
      // 還不認得的代碼留著：之後的版本補上對照，讀快取時就能翻出來（fillMeta）
      ...(c.element && !M.element[c.element] ? { elementCode: c.element } : {}),
      ...(c.type && !M.role[c.type] ? { roleCode: c.type } : {}),
    };
  }
  if (game === 'gi') {
    const release = giDate(c.release);
    const traveler = /旅行者/.test(c.zh || '');
    return {
      rarity: M.rarity[c.rank] || null,
      element: M.element[c.element] || null,
      role: M.role[c.weapon] || null,
      release,
      order: release || (traveler ? 0 : Number.MAX_SAFE_INTEGER),
      preview: release ? release > Date.now() : !traveler, // 沒有實裝日期的新角色 = 前瞻
    };
  }
  return {};
}

// 與 QAQ 預設資料夾名稱不同的特例
const EXTRA_ALIASES = {
  hsr: {
    1001: { name: '三月七-存护', aliases: ['三月七', 'march7th', 'mar7th'] },
    1224: { name: '三月七-巡猎', aliases: ['march7thhunt'] },
    1507: { name: '刃-千治', aliases: ['千治刃'] },
    1303: { name: '阮梅' },
    1506: { name: '银狼LV.999' },
  },
  ww: {
    1412: { name: '希格莉卡', aliases: ['西格莉卡'] },
    1109: { aliases: ['露琪拉'] },
  },
  gi: {
    10000052: { aliases: ['雷神', 'raiden', 'shogun'] },
    10000075: { aliases: ['散兵', 'scaramouche', 'wanderer'] },
    10000033: { aliases: ['公子', 'childe'] },
  },
  zzz: {},
  endfield: {},
};
const TRAILBLAZER_ALIASES = {
  男主: ['开拓者', '穹', 'caelus', 'trailblazer', '漂泊者', 'rover', 'wise', '哲', '管理员男', 'endministratormale', 'maleendministrator', '旅行者', 'traveler', '空', 'aether'],
  女主: ['星', 'stelle', 'belle', '铃', '管理员女', 'endministratorfemale', 'femaleendministrator', '荧', 'lumine'],
};

function finishEntry(entry) {
  entry.nameTw = toTw(entry.name);
  entry.aliases = [...new Set([...entry.aliases, ...entry.aliases.map(toCn), normalizeName(entry.nameTw)])].filter(Boolean);
  return entry;
}

/** 把 nanoka 的 character.json 轉成 ModHub 角色清單 */
function buildCharacterList(game, raw) {
  const out = [];
  const byKey = new Map();
  for (const [id, c] of Object.entries(raw)) {
    const zh = stripTags(c.zh);
    const en = stripTags(c.en);
    const tb = trailblazerName(game, id, c);
    if ((!zh || zh.includes('{')) && !tb) continue; // HSR 主角的名字是 {NICKNAME}
    if (game === 'gi' && tb && (!c.element || c.element === 'None')) continue; // 原神：沒有元素的旅行者是佔位資料
    const extra = (EXTRA_ALIASES[game] || {})[id] || {};
    const name = tb || extra.name || folderSafeName(zh);
    const key = normalizeName(name);
    const aliases = [name, zh, en, c.code, ...(extra.aliases || []), ...(tb ? TRAILBLAZER_ALIASES[tb] : [])]
      .filter(Boolean).map(normalizeName).filter(Boolean);

    if (byKey.has(key)) {
      // 同名不同元素（例如漂泊者各屬性）→ 合併別名，保留第一個頭像
      const prev = byKey.get(key);
      prev.aliases = [...new Set([...prev.aliases, ...aliases])];
      if (prev.meta && metaFor(game, id, c).element !== prev.meta.element) prev.meta.element = '多屬性';
      continue;
    }
    const entry = {
      id: String(id),
      name,
      zh,
      en: en.includes('{') ? '' : en,
      avatarUrl: avatarUrl(game, id, c),
      meta: metaFor(game, id, c),
      aliases,
    };
    byKey.set(key, entry);
    out.push(entry);
  }
  // ZZZ 沒有可操作的主角資料，補上 QAQ 慣用的分類
  if (game === 'zzz') {
    for (const tb of ['男主', '女主']) {
      if (!byKey.has(tb)) {
        out.push({ id: `tb-${tb}`, name: tb, zh: tb, en: '', avatarUrl: null, meta: { order: 0 }, aliases: [tb, ...TRAILBLAZER_ALIASES[tb]].map(normalizeName) });
      }
    }
  }
  return addShortAliases(out.map(finishEntry), game);
}

// 終末地干員英文名（森空島 wiki 只有中文；MOD 網站多用英文命名）
const ENDFIELD_EN = {
  佩丽卡: 'Perlica', 陈千语: 'Chen Qianyu', 余烬: 'Ember', 赛希: 'Xaihi', 秋栗: 'Akekuri', 莱万汀: 'Laevatain',
  伊冯: 'Yvonne', 洁尔佩塔: 'Gilberta', 艾尔黛拉: 'Ardelia', 别礼: 'Last Rite', 黎风: 'Lifeng', 骏卫: 'Pogranichnik',
  阿列什: 'Alesh', 弧光: 'Arclight', 艾维文娜: 'Avywenna', 大潘: 'Da Pan', 昼雪: 'Snowshine', 狼卫: 'Wulfgard',
  安塔尔: 'Antal', 卡契尔: 'Catcher', 埃特拉: 'Estella', 萤石: 'Fluorite', 汤汤: 'Tangtang', 洛茜: 'Rossi',
  庄方宜: 'Zhuang Fangyi', 小刻: 'Kay', 管理员男: 'Endministrator', 管理员女: 'Endministrator',
  // endfield.gg 官方英文名（2026-11-28 依 endfield.gg/operators 的職業 / 陣營與讀音核對；米米诺依使用者提供補上）
  诀: 'Arcane', 明河: 'Argent Flow', 卡缪: 'Camille', 梨诺: 'Liino', 弭弗: 'Mi Fu', 祀: 'Si', 提弗洛斯: 'Typhoeus', 噗切娜: 'Purrchena', 米米诺: 'Mimino',
};

/**
 * 終末地：森空島 wiki 干員目錄 → ModHub 角色清單
 * @param {Array} items     catalog 裡「干员」的 items
 * @param {Array} tagTree   filterTagTree（星級/職業/屬性/武器的代碼對照）
 */
/**
 * 終末地英文名：先查手動表 ENDFIELD_EN，沒有再查從官網自動取得的對照（electron/endfield-en.cjs）
 * @param auto { [中文名]: 英文名 }（簡中 / 繁中）
 */
function endfieldEnFor(zh, auto = {}) {
  const n = normalizeName(zh);
  if (ENDFIELD_EN[n] || ENDFIELD_EN[zh]) return ENDFIELD_EN[n] || ENDFIELD_EN[zh];
  if (auto[zh]) return auto[zh];
  for (const [k, v] of Object.entries(auto)) if (normalizeName(k) === n) return v;
  return '';
}

function buildEndfieldList(items, tagTree, autoEn = {}) {
  const tagName = {};
  const groupOf = {};
  for (const g of tagTree || []) {
    for (const t of g.children || []) {
      tagName[t.id] = t.name;
      groupOf[t.id] = g.name;
    }
  }
  const out = [];
  const n = items.length;
  items.forEach((it, i) => {
    const raw = stripTags(it.name || it.brief?.name);
    if (!raw) return;
    const tags = (it.tagIds || []).map(String);
    const pick = (group) => {
      const id = tags.find((t) => groupOf[t] === group);
      return id ? tagName[id] : null;
    };
    const tb = /管理员\s*[(（]\s*男/.test(raw) ? '男主' : /管理员\s*[(（]\s*女/.test(raw) ? '女主' : null;
    const name = tb || folderSafeName(raw);
    const en = tb ? (ENDFIELD_EN[normalizeName(raw)] || ENDFIELD_EN[raw] || '') : endfieldEnFor(raw, autoEn);
    out.push({
      id: String(it.itemId),
      name,
      zh: raw,
      en,
      avatarUrl: it.brief?.cover || null,
      meta: {
        rarity: Number(/(\d)/.exec(pick('星级') || '')?.[1]) || null,
        element: pick('属性') ? toTw(pick('属性')) : null,
        role: pick('干员职业') ? toTw(pick('干员职业')) : null,
        weapon: pick('武器') ? toTw(pick('武器')) : null,
        release: null,
        order: n - i, // wiki 依新到舊排列
        preview: it.brief?.dotType === 'label_type_preview',
      },
      aliases: [name, raw, en && !tb ? en : '', ...(tb ? TRAILBLAZER_ALIASES[tb] : [])].map(normalizeName).filter(Boolean),
    });
  });
  return applyEndfieldTw(out.map(finishEntry));
}

async function fetchJson(url) {
  try { return await net.getText(url, { as: 'json' }); } catch (e) {
    // 斷線時底層丟的是英文「fetch failed」：換成看得懂的話
    if (!e.timeout && !e.status && net.isTransient(e)) throw new Error(`連不上伺服器，請檢查網路後再試（${e.message}）`);
    throw e;
  }
}

// ---- 頭像縮小：終末地的官方頭像是 500 KB 左右的大圖，畫面上最多顯示 56 px（高 DPI 也用不到 256） ----
const AVATAR_MAX_BYTES = 150 * 1024;
const AVATAR_MAX_SIDE = 256;
const PNG_HEAD = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

/** 用 Electron 把 PNG 縮到指定寬高（透明度保留）；不在 Electron 裡時回 null */
function nativeResize(buf, width, height) {
  const { nativeImage } = require('electron');
  if (!nativeImage) return null;
  return nativeImage.createFromBuffer(buf).resize({ width, height, quality: 'best' }).toPNG();
}

/**
 * 太大的 PNG 頭像就地縮小；任何一步失敗、或結果沒有比較小，原檔不動
 * @returns 有沒有換掉
 */
async function shrinkAvatar(file, resize = nativeResize) {
  const tmp = `${file}.tmp`;
  try {
    const st = await fs.promises.lstat(file);
    if (!st.isFile() || st.size <= AVATAR_MAX_BYTES) return false;
    const buf = await fs.promises.readFile(file);
    if (buf.length < 24 || !buf.subarray(0, 8).equals(PNG_HEAD)) return false;
    const w = buf.readUInt32BE(16); // IHDR 的寬、高
    const h = buf.readUInt32BE(20);
    const scale = AVATAR_MAX_SIDE / Math.max(w, h);
    if (!w || !h || scale >= 1) return false;
    const out = resize(buf, Math.max(1, Math.round(w * scale)), Math.max(1, Math.round(h * scale)));
    if (!out?.length || out.length >= buf.length) return false;
    await fs.promises.writeFile(tmp, out);
    await fs.promises.rename(tmp, file);
    return true;
  } catch {
    await fs.promises.rm(tmp, { force: true }).catch(() => {});
    return false;
  }
}

/** 之前存下來的大頭像，在背景一張一張縮（每張之間停一下，不搶主程序） */
async function shrinkStoredAvatars(userDataDir, { resize = nativeResize, pauseMs = 300 } = {}) {
  let done = 0;
  for (const gameId of Object.keys(SOURCES)) {
    const dir = path.join(cacheDir(userDataDir, gameId), 'avatars');
    let names;
    try { names = await fs.promises.readdir(dir); } catch { continue; }
    for (const name of names) {
      if (!/\.png$/i.test(name) || !await shrinkAvatar(path.join(dir, name), resize)) continue;
      done++;
      await new Promise((r) => setTimeout(r, pauseMs));
    }
  }
  return done;
}

async function downloadFile(url, dest) {
  const buf = Buffer.from(await net.getText(url, { as: 'arrayBuffer', timeoutMs: 60000 }));
  fs.mkdirSync(path.dirname(dest), { recursive: true });
  fs.writeFileSync(dest + '.part', buf);
  fs.renameSync(dest + '.part', dest);
}

function cacheDir(userDataDir, gameId) {
  return path.join(userDataDir, 'characters', gameId);
}

function loadCache(userDataDir, gameId) {
  let data;
  try {
    data = JSON.parse(fs.readFileSync(path.join(cacheDir(userDataDir, gameId), 'characters.json'), 'utf8'));
  } catch {
    return null;
  }
  if (gameId === 'EFMI') {
    applyEndfieldEn(data, loadEndfieldEn(userDataDir));
    applyEndfieldTw(data?.characters);
  }
  addShortAliases(data?.characters, SOURCES[gameId]);
  return fillMeta(data, SOURCES[gameId]);
}

// 常用的簡稱：MOD 網站和資料夾多半只寫名，不寫姓
const SHORT_ALIASES = {
  gi: {
    10000002: ['ayaka'], 10000047: ['kazuha'], 10000054: ['kokomi'], 10000056: ['sara'], 10000057: ['itto'],
    10000058: ['yaemiko', 'yae'], 10000059: ['heizou'], 10000065: ['shinobu'], 10000066: ['ayato'],
  },
  hsr: { 1213: ['danhengil'], 1414: ['danhengpt'] },
};
/**
 * 補上簡稱：表裡的，加上「A & B」的 A、「A • B」的 B（托帕&账账 → 托帕、丹恒•饮月 → 饮月）。
 * 已經是別的角色的名稱、或兩個角色都會有的不加。讀快取時也補，不用重新同步
 */
function addShortAliases(list, game) {
  const owner = new Map(); // 別名 → 有它的角色數
  for (const c of list || []) for (const a of new Set(c.aliases || [])) owner.set(a, (owner.get(a) || 0) + 1);
  const parts = (s) => {
    const [head, ...rest] = stripTags(s).split(/\s*[&＆]\s*/);
    const [, ...tail] = stripTags(s).split(/\s*[•·・‧]\s*/);
    return [...(rest.length ? [head] : []), ...(tail.length === 1 ? tail : [])];
  };
  const more = (list || []).map((c) => [...new Set([...(SHORT_ALIASES[game]?.[c.id] || []), ...parts(c.en), ...parts(c.zh)].map(normalizeName).filter((a) => a.length >= (/^[a-z0-9]+$/.test(a) ? 4 : 2) || SHORT_ALIASES[game]?.[c.id]?.includes(a)))]);
  const times = new Map();
  for (const m of more) for (const a of m) times.set(a, (times.get(a) || 0) + 1);
  (list || []).forEach((c, i) => {
    const own = new Set(c.aliases || []);
    c.aliases = [...own, ...more[i].filter((a) => !own.has(a) && !owner.has(a) && times.get(a) === 1)];
  });
  return list;
}

/** 屬性 / 命途 / 特性的對照是同步時寫進快取的；之後才補上的代碼，讀快取時補翻 */
function fillMeta(data, game) {
  const M = META[game];
  for (const c of data?.characters || []) {
    if (!c.meta) continue;
    if (c.meta.release) c.meta.preview = c.meta.release > Date.now(); // 同步之後才實裝的，不用再按一次同步
    for (const k of ['element', 'role']) {
      const code = c.meta[`${k}Code`] ?? c.meta[k] ?? LATE_META[game]?.[c.id]?.[k];
      if (code != null && M?.[k]?.[code]) c.meta[k] = M[k][code];
    }
  }
  return data;
}

// 官方繁中和「簡體轉繁體」用字不同的終末地幹員（遊戲、抽卡紀錄、戰績都是官方繁中）
const ENDFIELD_TW = { 洛茜: '洛西' };
/** 換成官方繁中名稱，兩種寫法都留在別名裡；同步與讀快取時都套用 */
function applyEndfieldTw(list) {
  for (const c of list || []) {
    const tw = ENDFIELD_TW[c.zh];
    if (!tw) continue;
    c.aliases = [...new Set([...(c.aliases || []), normalizeName(c.nameTw || c.zh), normalizeName(tw)])];
    c.nameTw = tw;
  }
  return list;
}

/**
 * 終末地英文名只在同步時寫進快取；對照表之後補上的名字，讀快取時也套用（不用重新同步）
 */
function applyEndfieldEn(data, autoEn = {}) {
  for (const c of data?.characters || []) {
    if (c.en || !c.zh || c.name === '男主' || c.name === '女主') continue;
    const en = endfieldEnFor(c.zh, autoEn);
    if (!en) continue;
    c.en = en;
    c.aliases = [...new Set([...(c.aliases || []), normalizeName(en)])];
  }
  return data;
}

// 從官網自動取得的終末地英文名，存在 characters\EFMI\en-names.json
function endfieldEnFile(userDataDir) {
  return path.join(cacheDir(userDataDir, 'EFMI'), 'en-names.json');
}
function loadEndfieldEn(userDataDir) {
  try { return JSON.parse(fs.readFileSync(endfieldEnFile(userDataDir), 'utf8')).names || {}; } catch { return {}; }
}
/** 頭像檔名：id 與網址都是網站給的，不能讓它帶路徑（../）或決定成圖片以外的副檔名 */
function avatarName(id, url) {
  const base = path.basename(new URL(url).pathname).replace(/[^\w.%-]/g, '_');
  return `${String(id).replace(/[^\w-]/g, '_')}_${base}${/\.(png|jpe?g|webp|gif|avif)$/i.test(base) ? '' : '.png'}`;
}

/** 同步圖鑑時順便更新；失敗就沿用上次的結果 */
async function refreshEndfieldEn(userDataDir, fetchText = defaultFetchText) {
  try {
    const names = await endfieldEn.fetchOperatorNames(fetchText);
    fs.mkdirSync(path.dirname(endfieldEnFile(userDataDir)), { recursive: true });
    fs.writeFileSync(endfieldEnFile(userDataDir), JSON.stringify({ fetchedAt: new Date().toISOString(), source: endfieldEn.SITE, names }, null, 2), 'utf8');
    return names;
  } catch {
    return loadEndfieldEn(userDataDir);
  }
}
async function defaultFetchText(url) {
  return net.getText(url);
}

async function loadNanoka(gameId) {
  const game = NANOKA_GAME[gameId];
  const manifest = await fetchJson(`${BASE}/manifest.json`);
  const version = manifest?.[game]?.latest;
  if (!version) throw new Error('nanoka manifest 沒有版本資訊');
  const raw = await fetchJson(`${BASE}/${game}/${encodeURIComponent(version)}/character.json`);
  return { source: 'nanoka.cc', version, characters: buildCharacterList(game, raw) };
}

/**
 * 同步一個遊戲的角色清單與頭像
 * @param {object} opts.loadEndfield  async () => ({ items, tagTree })，由主程序用隱藏視窗讀取 wiki
 */
async function syncCharacters(userDataDir, gameId, { onProgress, loadEndfield } = {}) {
  let result;
  if (NANOKA_GAME[gameId]) {
    result = await loadNanoka(gameId);
  } else if (gameId === 'EFMI' && loadEndfield) {
    const { items, tagTree } = await loadEndfield();
    const autoEn = await refreshEndfieldEn(userDataDir);
    result = { source: 'wiki.skland.com', version: new Date().toISOString().slice(0, 10), characters: buildEndfieldList(items, tagTree, autoEn) };
  } else {
    throw new Error(`${gameId} 目前沒有圖鑑來源`);
  }
  const list = result.characters;
  // 來源改格式時常常不會出錯，只是讀不出東西：不能拿來蓋掉原本好的名單
  const real = (l) => (l || []).filter((c) => !/^tb-/.test(c.id)).length; // tb-：自己補的主角
  if (!real(list) || real(list) * 2 < real(loadCache(userDataDir, gameId)?.characters)) {
    throw new Error(`來源的角色資料不完整（只讀到 ${real(list)} 位），格式可能改了；原本的名單沒有動到`);
  }

  const dir = cacheDir(userDataDir, gameId);
  const avatarDir = path.join(dir, 'avatars');
  fs.mkdirSync(avatarDir, { recursive: true });

  let done = 0;
  let failed = 0;
  const queue = list.filter((c) => c.avatarUrl);
  const worker = async () => {
    while (queue.length) {
      const c = queue.shift();
      const file = path.join(avatarDir, avatarName(c.id, c.avatarUrl));
      try {
        if (!fs.existsSync(file)) {
          await downloadFile(c.avatarUrl, file);
          await shrinkAvatar(file);
        }
        c.avatar = file;
      } catch {
        failed++;
      }
      done++;
      onProgress?.({ done, total: list.length });
    }
  };
  await Promise.all([worker(), worker(), worker(), worker()]);

  const data = {
    gameId,
    source: result.source,
    version: result.version,
    roleLabel: META[SOURCES[gameId]]?.roleLabel || '類型',
    syncedAt: new Date().toISOString(),
    failed,
    characters: list,
  };
  fs.writeFileSync(path.join(dir, 'characters.json'), JSON.stringify(data, null, 2), 'utf8');
  return data;
}

/**
 * 建立「別名 → 角色」索引
 * @param extra  其他來源的別名（例如 QAQ）：[{ alias, displayName, en }]，displayName 要能對到角色
 */
function buildIndex(characters, extra = []) {
  const idx = new Map();
  for (const c of characters || []) {
    for (const a of c.aliases || []) if (!idx.has(a)) idx.set(a, c);
  }
  for (const e of extra) {
    const c = idx.get(normalizeName(e.displayName)) || idx.get(matchKey(e.displayName));
    if (!c) continue;
    for (const a of [e.alias, e.en]) {
      const k = normalizeName(a);
      if (k && !idx.has(k)) idx.set(k, c);
    }
  }
  return idx;
}

function matchCharacter(index, folderName) {
  if (!index) return null;
  return index.get(normalizeName(folderName)) || index.get(matchKey(folderName)) || null;
}

/** 模糊猜測（只用於「建議分類」）：名稱中包含最長的角色別名 */
function guessCharacter(index, folderName) {
  if (!index) return null;
  const exact = matchCharacter(index, folderName);
  if (exact) return exact;
  const n = matchKey(folderName);
  // 英文要從一個字的開頭算起（Secret Chamber 不是 Amber）；夠長的也可以是字尾
  const flat = matchKey(String(folderName).replace(/[^\p{L}\p{N}]+/gu, ' ')); // 括號、逗號這些也去掉，位置才對得上
  const starts = new Set();
  const ends = new Set();
  let at = 0;
  for (const w of String(folderName).replace(/^disabled_?/i, '').replace(/([a-z])([A-Z])/g, '$1 $2').replace(/([A-Z])([A-Z][a-z])/g, '$1 $2').replace(/([A-Za-z])(\d)|(\d)([A-Za-z])/g, '$1$3 $2$4').split(/[^\p{L}\p{N}]+|(?<=[^\x00-\x7f])(?=[\x00-\x7f])|(?<=[\x00-\x7f])(?=[^\x00-\x7f])/u)) {
    const len = matchKey(w).length;
    if (!len) continue;
    starts.add(at);
    at += len;
    ends.add(at);
  }
  const inside = (a) => {
    for (let i = flat.indexOf(a); i >= 0; i = flat.indexOf(a, i + 1)) if ((starts.has(i) && (a !== 'sara' || ends.has(i + a.length))) || // Sarah 不是九條裟羅
       (a.length >= 6 && ends.has(i + a.length))) return true;
    return false;
  };
  let best = null;
  let bestLen = 0;
  for (const [alias, c] of index) {
    const ascii = /^[a-z0-9]+$/.test(alias);
    if (alias.length < (ascii ? 4 : 2) || alias.length <= bestLen) continue;
    if (ascii ? inside(alias) : n.includes(alias)) { best = c; bestLen = alias.length; }
  }
  return best;
}

module.exports = {
  META,
  giDate,
  SOURCES,
  NANOKA_GAME,
  toTw,
  toTwText,
  toCn,
  normalizeName,
  folderSafeName,
  buildCharacterList,
  buildEndfieldList,
  endfieldEnFor,
  loadEndfieldEn,
  syncCharacters,
  avatarName,
  shrinkAvatar,
  shrinkStoredAvatars,
  loadCache,
  buildIndex,
  matchCharacter,
  guessCharacter,
  cacheDir,
};

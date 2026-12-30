// 終末地官方養成計算機（SKPORT / 森空島「遊戲工具」）：倉庫庫存、幹員與武器進度、還沒實裝的預覽幹員與武器
// 介面都要帶登入的簽名：calculate/user-game-data、material-list、preview-data、rules
// 官方的 id 是否和遊戲資料表（akedata）一樣沒有保證：先比 id，再比名字
const { toTw } = require('../characters.cjs');

const API = '/web/v1/game/endfield';
const GOLD = 'item_gold';

// 國服（簡轉繁）和遊戲繁中用詞不同的字
const SAME = [/[紀記]/g, /[螢熒]/g, /[巖岩]/g, /[奈納]/g, /[迅快]/g, /[撿揀]/g];
const norm = (s) => SAME.reduce((t, re, i) => t.replace(re, String(i)), toTw(String(s || '')).toLowerCase().replace(/[\s·・\-_'’"「」()（）]/g, ''));
const list = (v) => (Array.isArray(v) ? v : v && typeof v === 'object' ? Object.entries(v).map(([id, x]) => ({ id, ...x })) : []).filter(Boolean);
const num = (v) => Number(v) || 0;
const iconOf = (o) => o?.avatarSqUrl || o?.iconUrl || o?.icon || o?.avatarRtUrl || null;
const rarityOf = (r) => num(String(r?.key ?? r ?? '').replace(/\D/g, '')) || null;

/** 官方材料 id → 養成資料的 id；對不到就用官方的 id（預覽幹員可能有全新的材料） */
function materialIds(materials, items) {
  const byName = new Map(Object.entries(items).map(([id, it]) => [norm(it.name), id]));
  const out = new Map();
  // 經驗道具另外列在 charExpMaterials、weaponExpMaterials
  for (const m of ['materials', 'charExpMaterials', 'weaponExpMaterials'].flatMap((k) => list(materials?.[k]))) if (!out.has(String(m.id)) || items[m.id] || byName.has(norm(m.name))) out.set(String(m.id), items[m.id] ? String(m.id) : byName.get(norm(m.name)) || String(m.id));
  for (const s of materials?.materialSpecials || []) if (s?.type === 'GOLD') out.set(String(s.id), GOLD);
  return out;
}

/** 倉庫 → { 養成資料的 id: 數量 }。官方清單裡有、庫存沒回傳的就是 0；官方清單沒有的、折金票沒回傳時都不動 */
function inventoryOf(itemCount, materials, items) {
  const ids = materialIds(materials, items);
  const got = new Map();
  for (const [id, n] of Object.entries(itemCount || {})) {
    const key = ids.get(id) || id;
    if (items[key]) got.set(key, (got.get(key) || 0) + num(n));
  }
  if (!got.size) return {};
  const listed = new Set(ids.values());
  return Object.fromEntries(Object.keys(items).filter((id) => got.has(id) || (listed.has(id) && id !== GOLD)).map((id) => [id, got.get(id) || 0]));
}

/** 自選箱（一個可以換 2 個高階材料）：不知道使用者想換哪種，只算有幾個 */
function boxCount(itemCount, materials) {
  return (materials?.materialSpecials || []).filter((s) => /^SELFSELECT_SKILLS_/.test(s?.type || '')).reduce((n, s) => n + num(itemCount?.[s.id]), 0);
}

const costOf = (gold, mats, ids) => {
  const out = new Map();
  for (const m of mats || []) {
    const id = ids.get(String(m.resourceId)) || String(m.resourceId);
    if (num(m.count)) out.set(id, (out.get(id) || 0) + num(m.count));
  }
  if (num(gold)) out.set(GOLD, (out.get(GOLD) || 0) + num(gold));
  return [...out].map(([id, count]) => ({ id, count }));
};

/**
 * 預覽資料＋花費規則 → 養成模型（和 endfield.cjs 整理出來的同一種格式）
 * 等級的經驗與花費每個幹員都一樣：沿用資料表的（base 是任一個同類的模型）
 */
function previewModels({ preview, rules, materials, data }) {
  const ids = materialIds(materials, data.items);
  const known = new Set([...data.characters, ...data.weapons].flatMap((m) => [String(m.id), norm(m.name)]));
  const isNew = (x) => x?.id && x.name && !known.has(String(x.id)) && !known.has(norm(x.name));
  const ruleOf = (arr, id) => list(arr).find((r) => String(r.id) === String(id));
  const head = (kind, x, base) => ({
    game: 'EFMI', kind, id: String(x.id), name: toTw(x.name), en: x.engName || '', icon: iconOf(x), rarity: rarityOf(x.rarity) || 6, preview: true,
    currencyId: GOLD, maxLevel: base.maxLevel, levels: base.levels, notes: ['預覽資料，實裝後可能變動'],
  });
  const characters = [];
  for (const c of list(preview?.char).filter(isNew)) {
    const r = ruleOf(rules?.chars, c.id);
    const base = data.characters.find((x) => x.levels?.length);
    if (!r || !base) continue;
    const info = new Map(list(c.skills).map((s) => [String(s.id), s]));
    const stages = (r.breakthroughs || []).map((b) => ({ level: num(b.startLevel), materials: costOf(b.gold, b.materials, ids) }))
      .filter((s) => s.level && s.materials.length).sort((a, b) => a.level - b.level).map((s, i) => ({ stage: i + 1, ...s }));
    const skills = (r.skills || []).map((s, i) => {
      const costs = Object.fromEntries((s.levels || []).map((l) => [num(l.targetLevel), costOf(l.gold, l.materials, ids)]));
      const meta = info.get(String(s.skillId));
      return { id: String(s.skillId), name: toTw(meta?.name || '') || `技能 ${i + 1}`, typeName: toTw(meta?.type?.value || ''), minLevel: 1, maxLevel: Math.max(1, ...Object.keys(costs).map(Number)), costs };
    }).filter((s) => s.maxLevel > 1);
    const nodes = (r.talents || []).map((t, i) => ({ id: String(t.talentId), name: `天賦節點 ${i + 1}`, group: '天賦', stage: 0, materials: costOf(t.activateRule?.gold, t.activateRule?.materials, ids) })).filter((n) => n.materials.length);
    if (stages.length || skills.length) characters.push({ ...head('character', c, base), stages, skills, nodes });
  }
  const weapons = [];
  for (const w of list(preview?.weapon).filter(isNew)) {
    const r = ruleOf(rules?.weapons, w.id);
    const rarity = rarityOf(w.rarity) || 6;
    const base = data.weapons.find((x) => x.rarity === rarity && x.levels?.length) || data.weapons.find((x) => x.levels?.length);
    if (!r || !base) continue;
    const cost = new Map((r.breakthroughs || []).map((b) => [num(b.levelStage), costOf(b.gold, b.materials, ids)]));
    const stages = base.stages.filter((s) => cost.get(s.stage)?.length).map((s) => ({ ...s, materials: cost.get(s.stage) }));
    if (stages.length) weapons.push({ ...head('weapon', w, base), stages, skills: [], nodes: [] });
  }
  // 養成資料裡還沒有的材料：名稱、圖示用官方的
  const used = new Set([...characters, ...weapons].flatMap((m) => [...m.stages, ...m.nodes].flatMap((s) => s.materials).concat(m.skills.flatMap((s) => Object.values(s.costs).flat())).map((x) => x.id)));
  const items = Object.fromEntries(list(materials?.materials).filter((m) => used.has(String(m.id)) && !data.items[m.id])
    .map((m) => [String(m.id), { name: toTw(m.name || m.id), icon: iconOf(m), rarity: rarityOf(m.rarity) || 1 }]));
  return { characters, weapons, items };
}

/** 登入後要的請求（同一個 session 只簽一次） */
function client(session, roleId) {
  const role = session.pickRole(roleId);
  const header = session.roleHeader(role);
  const get = (path, query = '') => session.signed(`${API}/${path}`, query, header);
  return {
    materials: () => get('calculate/material-list'),
    preview: () => get('calculate/preview-data'),
    rules: (charIds, weaponIds) => get('calculate/rules', [...weaponIds.map((id) => ['weaponIds', id]), ...charIds.map((id) => ['charIds', id])].map((p) => p.map(encodeURIComponent).join('=')).join('&')),
    user: async () => (await get('calculate/user-game-data'))?.userGameData || null,
    chars: async () => (await get('search-chars'))?.chars || [],
    weapons: async () => (await get('search-weapons'))?.weapons || [],
  };
}

/** 預覽幹員與武器；官方目前沒有預覽就回空的 */
async function fetchPreview(api, data) {
  const [materials, preview] = await Promise.all([api.materials(), api.preview()]);
  const ids = (v) => list(v).map((x) => String(x.id));
  const [c, w] = [ids(preview?.char), ids(preview?.weapon)];
  if (!c.length && !w.length) return { characters: [], weapons: [], items: {} };
  return previewModels({ preview, materials, rules: await api.rules(c, w), data });
}

/** 進度與倉庫，整理成名片的格式給 efSync 用 */
async function fetchUser(api, data) {
  const user = await api.user();
  if (!user) throw new Error('官方養成計算機沒有回傳資料');
  const chars = list(user.userChars).filter((c) => c.owned !== false && num(c.level));
  const weapons = list(user.userWeapons).filter((w) => num(w.level));
  // id 和養成資料一樣就不用再查名字
  const has = (arr, id) => arr.some((m) => String(m.id) === String(id));
  const cid = (c) => String(c.charId || c.id);
  const wid = (w) => String(w.weaponId || w.id);
  // 技能 id 對不上時要靠技能類型對，也要查
  const skillsKnown = (c) => {
    const m = data.characters.find((x) => String(x.id) === cid(c));
    const keys = Object.keys(c.userSkills || {});
    return Boolean(m) && (!keys.length || m.skills.some((s) => keys.includes(String(s.id))));
  };
  const [cn, wn] = await Promise.all([
    chars.every(skillsKnown) ? [] : api.chars(),
    weapons.every((w) => has(data.weapons, wid(w))) ? [] : api.weapons(),
  ]);
  const names = new Map([...cn, ...wn].map((x) => [String(x.id), x]));
  const weapon = (w) => (w && num(w.level) ? { weaponData: { id: wid(w), name: toTw(names.get(wid(w))?.name || '') }, level: num(w.level), breakthroughLevel: w.breakthroughLevel == null ? undefined : num(w.breakthroughLevel) } : null);
  const materials = await api.materials();
  return {
    chars: chars.map((c) => ({
      charData: { id: cid(c), name: toTw(names.get(cid(c))?.name || ''), skills: names.get(cid(c))?.skills },
      level: num(c.level), evolvePhase: num(c.evolvePhase), userSkills: c.userSkills || {}, talent: c.talent || null, weapon: weapon(c.weapon),
    })),
    weapons: weapons.map(weapon).filter(Boolean),
    inventory: inventoryOf(user.itemCount, materials, data.items),
    boxes: boxCount(user.itemCount, materials),
  };
}

/**
 * 有哪些幹員、武器和現在的等級 → { characters, weapons }：{ 養成資料的 id: { level, stage } }
 * 對不上的太多就回 null：寧可不標，也不要把有的說成沒有
 */
function ownedOf(user, data) {
  const match = (models, got) => {
    const out = {};
    let lost = 0;
    for (const x of got) {
      const hit = models.find((m) => String(m.id) === x.id) || (x.name && models.find((m) => norm(m.name) === norm(x.name)));
      if (!hit) { lost++; continue; }
      // 同名的（男女管理員、換外觀的武器）是同一個
      for (const m of models) if (m.name === hit.name && !(out[m.id]?.level > x.level)) out[m.id] = { level: x.level, stage: x.stage };
    }
    return got.length && lost <= 2 ? out : null;
  };
  return {
    characters: match(data.characters, user.chars.map((c) => ({ id: c.charData.id, name: c.charData.name, level: c.level, stage: c.evolvePhase }))),
    weapons: match(data.weapons, user.weapons.map((w) => ({ id: w.weaponData.id, name: w.weaponData.name, level: w.level, stage: w.breakthroughLevel }))),
  };
}

module.exports = { client, fetchPreview, fetchUser, ownedOf, previewModels, inventoryOf, boxCount };

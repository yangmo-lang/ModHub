// 展示櫃：把 Enka.Network 的回應整理成畫面要的樣子（純函式；查詢、快取在 showcase-main.cjs，對照表在 showcase-tables.cjs）
// take(json, tables, extras) → { name, level, region, characters, missing }
// extras = { lang: 'zh-tw' | 'en' | 'zh-cn', codex（圖鑑）, hsrSig（星鐵專武對照） }；missing 是對照表裡查不到的 id
const { normalizeName, toCn } = require('./characters.cjs');
const { isSignature } = require('./signature.cjs');
const { badgeOf, activeSets } = require('./records/shared.cjs');

const ENKA = 'https://enka.network';
const NANOKA = 'https://static.nanoka.cc';
const HOYO_ART = 'https://act-webstatic.hoyoverse.com/game_record';

const list = (v) => (Array.isArray(v) ? v : []);
const num = (v) => Number(v) || 0;
const enka = (p) => (p ? `${ENKA}${p}` : '');
const fileName = (p) => String(p || '').split('/').pop().replace(/\.\w+$/, '');

/** 百分比一位小數、固定值整數；星鐵、絕區零的遊戲畫面是無條件捨去（多加的極小值是補浮點誤差） */
const cut = (v, digits) => (Math.floor(v * 10 ** digits + 1e-6) / 10 ** digits).toFixed(digits);
const pct = (v) => `${v.toFixed(1)}%`;

function context(tables, extras = {}) {
  const lang = extras.lang || 'zh-tw';
  const missing = new Set();
  const loc = (key, l = lang) => tables?.locs?.[l]?.[String(key)] || '';
  /** 查對照表，查不到就記下來（讓呼叫端重抓一次表） */
  const find = (table, id) => {
    const hit = tables?.[table]?.[String(id)];
    if (!hit) missing.add(`${table}:${id}`);
    return hit;
  };
  const text = (key) => {
    if (key == null || key === '') return '';
    const s = loc(key) || loc(key, 'zh-tw');
    if (!s) missing.add(`locs:${key}`);
    return s;
  };
  const items = list(extras.codex?.sections).flatMap((s) => list(s.items));
  const codexById = (kind, id, element) => {
    const hits = items.filter((x) => x.kind === kind && String(x.id).split('-')[0] === String(id));
    return hits.find((x) => element && x.element === element) || hits[0];
  };
  const efKey = (s) => toCn(normalizeName(s));
  const codexByName = (kind, names) => {
    const want = new Set(names.filter(Boolean).map(efKey));
    return items.find((x) => x.kind === kind && [x.name, x.zh, x.en].some((n) => n && want.has(efKey(n))));
  };
  return { lang, missing, loc, find, text, codexById, codexByName };
}

function character(c, { id, name, rarity, cons, sigChar, sigWeapon, gameId, hsrSig }) {
  const weapon = c.weapon;
  const signed = isSignature(gameId, sigChar || { id, rarity }, sigWeapon || weapon, hsrSig);
  // 終末地的武器角標從 1 起算（跟戰績一樣）
  const forBadge = gameId === 'EFMI' && weapon ? { refineNum: weapon.refineNum + 1 } : weapon;
  return { id: String(id), name: name || String(id), ...c, rarity, badge: badgeOf(cons, forBadge, signed) };
}

const setsOf = (pieces, tiers) => activeSets(pieces.map((p) => ({ key: p.setKey, name: p.setName, icon: p.icon })), tiers);
const strip = (pieces) => pieces.map(({ setKey, order, ...p }) => p);

// ---- 原神 ----
const GI_ELEMENT = { Fire: '火', Water: '水', Wind: '風', Electric: '雷', Grass: '草', Ice: '冰', Rock: '岩' };
const GI_SLOTS = { EQUIP_BRACER: ['生之花', 0], EQUIP_NECKLACE: ['死之羽', 1], EQUIP_SHOES: ['時之沙', 2], EQUIP_RING: ['空之杯', 3], EQUIP_DRESS: ['理之冠', 4] };
/** affixes.json 的數字 PropType → FIGHT_PROP 名稱 */
const GI_PROP = { 2: 'HP', 3: 'HP_PERCENT', 5: 'ATTACK', 6: 'ATTACK_PERCENT', 8: 'DEFENSE', 9: 'DEFENSE_PERCENT', 20: 'CRITICAL', 22: 'CRITICAL_HURT', 23: 'CHARGE_EFFICIENCY', 28: 'ELEMENT_MASTERY' };
const GI_PERCENT = /_PERCENT$|CRITICAL$|CRITICAL_HURT$|CHARGE_EFFICIENCY$|_ADD_HURT$|HEAL_ADD$/;

function gi(json, tables, extras) {
  const t = context(tables, extras);
  const stat = (prop, v) => {
    const label = t.loc(prop) || t.loc(prop, 'zh-tw');
    if (!label || !Number.isFinite(Number(v))) return null;
    return { label, value: GI_PERCENT.test(prop) ? pct(Number(v)) : String(Math.round(v)) };
  };
  const characters = list(json?.avatarInfoList).filter(Boolean).map((a) => {
    const id = a.avatarId;
    const traveler = tables?.avatars?.[`${id}-${a.skillDepotId}`];
    const info = traveler || t.find('avatars', id);
    const element = GI_ELEMENT[info?.Element] || '';
    const rarity = info ? (/ORANGE/.test(info.QualityType) ? 5 : 4) : 0;
    const equips = list(a.equipList);
    const w = equips.find((e) => e?.flat?.itemType === 'ITEM_WEAPON');
    let weapon = null;
    if (w) {
      const refine = num(Object.values(w.weapon?.affixMap || {})[0]) + 1;
      weapon = {
        id: String(w.itemId), name: t.text(w.flat.nameTextMapHash) || String(w.itemId),
        icon: t.codexById('weapon', w.itemId)?.icon || (w.flat.icon ? enka(`/ui/${w.flat.icon}.png`) : ''),
        level: num(w.weapon?.level), refine: `精煉 ${refine}`, refineNum: refine, rarity: num(w.flat.rankLevel),
      };
    }
    const relics = equips.filter((e) => e?.flat?.itemType === 'ITEM_RELIQUARY').map((e) => {
      const f = e.flat;
      const rolls = {};
      for (const aid of list(e.reliquary?.appendPropIdList)) {
        const prop = GI_PROP[tables?.affixes?.[aid]];
        if (prop) rolls[`FIGHT_PROP_${prop}`] = (rolls[`FIGHT_PROP_${prop}`] || 0) + 1;
        else t.missing.add(`affixes:${aid}`);
      }
      const [slot, order] = GI_SLOTS[f.equipType] || ['', 9];
      const main = f.reliquaryMainstat;
      // flat 附的套裝名稱雜湊在 locs 裡查不到，要用 relics.json 的
      const set = f.setId != null ? t.find('sets', f.setId) : null;
      return {
        slot, order, icon: f.icon ? `${NANOKA}/assets/gi/${f.icon}.webp` : '', level: Math.max(0, num(e.reliquary?.level) - 1), rarity: num(f.rankLevel),
        setKey: f.setId, setName: set ? t.text(set.Name) : '',
        main: main ? stat(main.mainPropId, main.statValue) : null,
        subs: list(f.reliquarySubstats).map((s) => { const x = s && stat(s.appendPropId, s.statValue); return x && { ...x, rolls: rolls[s.appendPropId] }; }).filter(Boolean),
      };
    }).sort((x, y) => x.order - y.order);
    const hit = t.codexById('character', id, element);
    const art = info?.SideIconName ? String(info.SideIconName).replace('_Side', '') : '';
    return character({
      icon: hit?.icon || enka(art), image: hit?.portrait || enka(art.replace('UI_AvatarIcon_', 'UI_Gacha_AvatarImg_')),
      level: num(a.propMap?.['4001']?.val), element, weapon, sets: setsOf(relics, [4, 2]), relics: strip(relics),
    }, { gameId: 'GIMI', id, rarity, cons: list(a.talentIdList).length, name: info ? t.text(info.NameTextMapHash) : '' });
  });
  // 有些帳號遊戲不給個人資料：名字是假的「???」
  const p = json?.profileUnavailable ? {} : json?.playerInfo || {};
  return { name: p.nickname || '', level: num(p.level), region: json?.region || '', characters, missing: [...t.missing] };
}

// ---- 星鐵 ----
const HSR_ELEMENT = { Physical: '物理', Fire: '火', Ice: '冰', Thunder: '雷', Wind: '風', Quantum: '量子', Imaginary: '虛數' };
const HSR_SLOTS = ['頭部', '手部', '軀幹', '腳部', '位面球', '連結繩'];
const HSR_FLAT = new Set(['HPDelta', 'AttackDelta', 'DefenceDelta', 'SpeedDelta']);

function hsr(json, tables, extras) {
  const t = context(tables, extras);
  const stat = (p) => {
    const label = p?.type && (t.loc(p.type) || t.loc(p.type, 'zh-tw'));
    const v = Number(p?.value);
    if (!label || !Number.isFinite(v)) return null;
    if (p.type === 'SpeedDelta') return { label, value: cut(v, 1) };
    return { label, value: HSR_FLAT.has(p.type) ? cut(v, 0) : `${cut(v * 100, 1)}%` };
  };
  const seen = new Set();
  const d = json?.detailInfo || {};
  const characters = list(d.avatarDetailList).filter((a) => a && !seen.has(a.avatarId) && seen.add(a.avatarId)).map((a) => {
    const id = a.avatarId;
    const info = t.find('avatars', id);
    const e = a.equipment;
    let weapon = null;
    if (e?.tid) {
      const w = t.find('weapons', e.tid);
      const refine = num(e.rank) || 1;
      weapon = {
        id: String(e.tid), name: (w && t.text(w.EquipmentName?.Hash)) || String(e.tid),
        icon: t.codexById('lightcone', e.tid)?.icon || enka(w?.ImagePath),
        level: num(e.level), refine: `疊影 ${refine}`, refineNum: refine, rarity: num(w?.Rarity),
      };
    }
    const relics = list(a.relicList).filter(Boolean).map((r) => {
      const item = t.find('relics', r.tid);
      const set = r._flat?.setID ?? item?.SetID;
      const props = list(r._flat?.props);
      const nanoka = set && r.type ? `${NANOKA}/assets/hsr/relicfigures/IconRelic_${set}_${r.type}.webp` : '';
      return {
        slot: HSR_SLOTS[r.type - 1] || '', order: num(r.type), icon: nanoka, level: num(r.level), rarity: num(item?.Rarity),
        setKey: set, setName: t.text(r._flat?.setName),
        main: stat(props[0]),
        subs: props.slice(1).map((p, i) => { const x = stat(p); return x && { ...x, rolls: list(r.subAffixList)[i]?.cnt }; }).filter(Boolean),
      };
    }).sort((x, y) => x.order - y.order);
    const rarity = num(info?.Rarity);
    return character({
      icon: t.codexById('character', id)?.icon || enka(info?.AvatarSideIconPath), image: `${HOYO_ART}/hkrpg/custom/avatar_image/${id}@2x.png`,
      level: num(a.level), element: HSR_ELEMENT[info?.Element] || '', weapon, sets: setsOf(relics, [4, 2]), relics: strip(relics),
    }, { gameId: 'SRMI', id, rarity, cons: a.rank, hsrSig: extras?.hsrSig, name: info ? t.text(info.AvatarName?.Hash) : '' });
  });
  return { name: d.nickname || '', level: num(d.level), region: json?.region || '', characters, missing: [...t.missing] };
}

// ---- 絕區零 ----
// ElementTypes 的最後一個是基本屬性（雅：FireFrost、Ice）
const ZZZ_ELEMENT = { Physics: '物理', Fire: '火', Ice: '冰', Elec: '電', Wind: '風', Ether: '以太', Lumen: '流明' };
const ZZZ_RANK = { 4: 'S', 3: 'A', 2: 'B' };
const ZZZ_SCALE = { 4: 0.2, 3: 0.25, 2: 0.3 };

function zzz(json, tables, extras) {
  const t = context(tables, extras);
  const stat = (p, value) => {
    const def = t.find('property', p?.PropertyId);
    const raw = def && (t.loc(def.Name) || t.loc(def.Name, 'zh-tw'));
    if (!raw || !Number.isFinite(value)) return null;
    const label = raw.replace(/百分比$|^Percent /, '');
    return { label, value: String(def.Format).includes('%') ? `${cut(value / 100, 1)}%` : cut(value, 0) };
  };
  const p = json?.PlayerInfo?.SocialDetail?.ProfileDetail || {};
  const characters = list(json?.PlayerInfo?.ShowcaseDetail?.AvatarList).filter(Boolean).map((a) => {
    const id = a.Id;
    const info = t.find('avatars', id);
    let weapon = null;
    if (a.Weapon?.Id) {
      const wid = a.Weapon.Id;
      const w = t.find('weapons', wid);
      const refine = num(a.Weapon.UpgradeLevel) || 1;
      weapon = {
        id: String(wid), name: (w && t.text(w.ItemName)) || String(wid),
        icon: t.codexById('weapon', wid)?.icon || enka(w?.ImagePath),
        level: num(a.Weapon.Level), refine: `精煉 ${refine}`, refineNum: refine, rarity: ZZZ_RANK[w?.Rarity] || '',
      };
    }
    const relics = list(a.EquippedList).filter((x) => x?.Equipment).map(({ Slot, Equipment: e }) => {
      const item = t.find('items', e.Id);
      const suit = item && t.find('suits', item.SuitId);
      const main = list(e.MainPropertyList || e.MainStatList)[0];
      const scale = ZZZ_SCALE[item?.Rarity];
      return {
        slot: `${Slot} 號位`, order: num(Slot), icon: suit?.Icon ? `${NANOKA}/assets/zzz/${fileName(suit.Icon)}.webp` : '',
        level: num(e.Level), rarity: ZZZ_RANK[item?.Rarity] || '', setKey: item?.SuitId, setName: suit ? t.text(suit.Name) : '',
        // 稀有度查不到就不知道主屬性的成長，寧可不顯示
        main: main && scale ? stat(main, main.PropertyValue * (1 + num(e.Level) * scale)) : null,
        subs: list(e.RandomPropertyList).map((s) => { const x = s && stat(s, s.PropertyValue * s.PropertyLevel); return x && { ...x, rolls: s.PropertyLevel }; }).filter(Boolean),
      };
    }).sort((x, y) => x.order - y.order);
    const rarity = ZZZ_RANK[info?.Rarity] || '';
    return character({
      icon: t.codexById('character', id)?.icon || enka(info?.CircleIcon), image: `${HOYO_ART}/zzzv2/role_vertical_painting/role_vertical_painting_${id}.png`,
      level: num(a.Level), element: ZZZ_ELEMENT[list(info?.ElementTypes).at(-1)] || '', weapon, sets: setsOf(relics, [4, 2]), relics: strip(relics),
    }, { gameId: 'ZZMI', id, rarity, cons: a.TalentLevel, name: info ? t.text(info.Name) : '' });
  });
  return { name: p.Nickname || '', level: num(p.Level), region: json?.region || '', characters, missing: [...t.missing] };
}

// ---- 終末地 ----
const EF_ELEMENT = { Physical: '物理', Fire: '灼熱', Pulse: '電磁', Cryst: '寒冷', Natural: '自然' };
const EF_SLOTS = { 0: ['護手', 1], 1: ['護甲', 0], 2: ['配件', 2], 3: ['配件', 3] };
const EF_ATTR = {
  1: 'MaxHp', 2: 'Atk', 3: 'Def', 4: 'PhysicalDamageTakenScalar', 5: 'FireDamageTakenScalar', 6: 'PulseDamageTakenScalar', 7: 'CrystDamageTakenScalar',
  9: 'CriticalRate', 10: 'CriticalDamageIncrease', 17: 'NormalAttackDamageIncrease', 28: 'UltimateSkillDamageIncrease', 29: 'HealOutputIncrease',
  32: 'NormalSkillDamageIncrease', 33: 'ComboSkillDamageIncrease', 39: 'Str', 40: 'Agi', 41: 'Wisd', 42: 'Will', 44: 'UltimateSpGainScalar',
  48: 'NaturalDamageTakenScalar', 50: 'PhysicalDamageIncrease', 51: 'FireDamageIncrease', 52: 'PulseDamageIncrease', 53: 'CrystDamageIncrease',
  54: 'NaturalDamageIncrease', 60: 'EtherDamageTakenScalar', 61: 'DamageToBrokenUnitIncrease', 87: 'PhysicalAndSpellInflictionEnhance',
};
/** 固定值的屬性；其他的小數值是比率 */
const EF_FLAT = new Set([1, 2, 3, 39, 40, 41, 42, 87, 10000, 10001]);
const EF_OWN = {
  10000: { 'zh-tw': '主能力', 'zh-cn': '主能力', en: 'Main Attribute' },
  10001: { 'zh-tw': '副能力', 'zh-cn': '副能力', en: 'Secondary Attribute' },
  taken: { 'zh-tw': '全傷害減免', 'zh-cn': '全伤害减免', en: 'All DMG Reduction' },
  arts: { 'zh-tw': '法術傷害加成', 'zh-cn': '法术伤害加成', en: 'Arts DMG Bonus' },
};
// 遊戲裡的一條詞條可能拆成好幾個屬性（例如灼熱＋自然），數值完全一樣；強化也是整條一起算
const EF_GROUPS = [['taken', [4, 5, 6, 7, 48, 60]], ['arts', [51, 52, 53, 54]], ['', [28, 32, 33]]];

/** 「灼熱傷害加成」「自然傷害加成」→「灼熱、自然傷害加成」 */
function efJoin(names) {
  const tail = /(傷害加成|伤害加成)$/.exec(names[0] || '')?.[1];
  if (names.length < 2 || !tail || !names.every((n) => n.endsWith(tail))) return names.join(' / ');
  return `${names.map((n) => n.slice(0, -tail.length)).join('、')}${tail}`;
}

function ef(json, tables, extras) {
  const t = context(tables, extras);
  const stat = (m) => {
    const type = Number(m.AttrType);
    const attr = (x) => EF_OWN[x]?.[t.lang] || (EF_ATTR[x] && (t.loc(EF_ATTR[x]) || t.loc(EF_ATTR[x], 'zh-tw'))) || '';
    const label = m.group ? EF_OWN[m.group][t.lang] : efJoin((m.types || [type]).map(attr).filter(Boolean));
    const v = Number(m.value);
    if (!label || !Number.isFinite(v)) return null;
    if (m.Formula === 'BaseFinalMultiplier') return { label, value: pct((1 - v) * 100) };
    const rate = m.Formula === 'BaseMultiplier' || (!EF_FLAT.has(type) && Math.abs(v) < 5);
    return { label, value: rate ? pct(v * 100) : String(Math.round(v)) };
  };
  /** 屬性清單 → 詞條清單 */
  const entries = (mods) => {
    const out = [];
    for (const m of mods) {
      const type = Number(m?.AttrType);
      const values = JSON.stringify([m?.Formula, m?.Values]);
      const own = EF_GROUPS.find(([, types]) => types.includes(type));
      const same = own && out.find((x) => x.own === own && x.same === values);
      if (same) same.types.push(type); else out.push({ ...m, own, same: values, types: [type] });
    }
    return out.map((x) => ({ ...x, group: x.own?.[0] && x.types.length === x.own[1].length ? x.own[0] : '' }));
  };
  const card = json?.playerInfo?.businessCard || {};
  const characters = list(json?.playerInfo?.charData).filter(Boolean).map((c) => {
    const id = c.templateId;
    const info = t.find('avatars', id);
    const names = (hash) => ['zh-tw', 'zh-cn', 'en'].map((l) => t.loc(hash, l));
    const hit = info && t.codexByName('character', names(info.NameHash));
    const rarity = num(info?.Rarity);
    let weapon = null;
    let sigWeapon = null;
    if (c.weapon?.templateId != null) {
      const wid = c.weapon.templateId;
      const w = t.find('weapons', wid);
      const refine = num(c.weapon.refineLv);
      weapon = {
        id: String(wid), name: (w && t.text(w.NameHash)) || String(wid),
        // Enka 的武器圖在 itemicon 底下，對照表給的路徑少了這一層
        icon: (w && t.codexByName('weapon', names(w.NameHash))?.icon) || enka(w?.Icon?.replace('/ui/ef/wpn_', '/ui/ef/itemicon/wpn_')),
        level: num(c.weapon.weaponLv), refine: `潛能 ${refine}`, refineNum: refine, rarity: num(w?.Rarity),
      };
      sigWeapon = { id: weapon.id, rarity: weapon.rarity, name: (w && t.loc(w.NameHash, 'zh-cn')) || '' };
    }
    const relics = list(c.equip).filter((e) => e?.value).map(({ key, value }) => {
      const item = t.find('equips', value.templateid);
      const set = item?.SuitId && item.SuitId !== 'suit_generaltype' ? item.SuitId : '';
      const suit = set && t.find('suits', set);
      const levels = new Map(list(value.enhance).map((x) => [num(x?.key), num(x?.value)]));
      const mods = entries(list(item?.AttrModifiers)).map((m, i) => ({ ...m, value: m.Values?.[levels.get(i) || 0] }));
      const [slot, order] = EF_SLOTS[key] || ['', 9];
      return {
        slot, order, icon: enka(item?.Icon), level: null, rarity: num(item?.Rarity),
        setKey: set, setName: suit ? t.text(suit.NameHash) : '',
        main: mods[0] ? stat(mods[0]) : null,
        subs: mods.slice(1).map(stat).filter(Boolean),
      };
    }).sort((x, y) => x.order - y.order);
    return character({
      names: info ? names(info.NameHash).filter(Boolean) : [], // 給介面對照自己戰績裡的同一位（戰績的名字可能是繁體或簡體）
      icon: hit?.icon || '', image: hit && hit.portrait !== hit.icon ? hit.portrait || '' : '', // 森空島圖鑑多半只有大頭照
      level: num(c.level), element: EF_ELEMENT[info?.Element] || '', weapon, sets: setsOf(relics, [3]), relics: strip(relics),
    }, {
      gameId: 'EFMI', id, rarity, cons: c.potentialLevel, name: info ? t.text(info.NameHash) : '',
      sigChar: { id, rarity, name: (info && t.loc(info.NameHash, 'zh-cn')) || '' }, sigWeapon,
    });
  });
  return { name: card.name || '', level: num(card.adventureLevel), region: json?.region || '', characters, missing: [...t.missing] };
}

module.exports = { take: { GIMI: gi, SRMI: hsr, ZZMI: zzz, EFMI: ef } };

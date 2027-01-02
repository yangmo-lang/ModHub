// 圖鑑與前瞻：把 nanoka.cc（星鐵/鳴潮/絕區零/原神）和森空島 wiki（終末地）整理成同一種格式
//
// 回傳 { gameId, source, versions, fetchedAt, sections: [{ kind, label, items }], preview: {...} }
// item: { id, kind, name, zh, en, rarity, rarityLabel, element, role, icon, portrait, desc, release, preview, url, skins? }
//
// 前瞻判斷：
//   nanoka —— 「最新資料版本（測試服）」有、「正式服版本」沒有的項目；星鐵角色另外看實裝日期
//   森空島 —— wiki 標記為「前瞻」的項目，加上目前的 UP 卡池、活動、情報資訊
const fs = require('node:fs');
const path = require('node:path');
const net = require('./net.cjs');
const { writeJsonQuiet } = require('./json-store.cjs');
// 斷線時底層丟的是英文「fetch failed」：換成看得懂的話
const readable = (e) => (!e.timeout && net.isTransient(e) && !e.status ? new Error(`連不上伺服器，請檢查網路後再試（${e.message}）`) : e);
const fetchJson = (url) => net.fetchJson(url).catch((e) => { throw readable(e); });
const { META, toTw, toTwText, toCn, giDate } = require('./characters.cjs');
const schedule = require('./schedule.cjs');

const BASE = 'https://static.nanoka.cc';
const NANOKA_GAME = { SRMI: 'hsr', WWMI: 'ww', ZZMI: 'zzz', GIMI: 'gi' };
const TTL = 6 * 60 * 60 * 1000;
const RETRY_MS = 30 * 60 * 1000; // 有來源讀不到、或內容明顯不完整時，隔這麼久就再試

// ---- 文字清理 ----
function cleanText(s) {
  return String(s ?? '')
    .replace(/\{RUBY_B#[^}]*\}/g, '')
    .replace(/\{RUBY_E#\}/g, '')
    .replace(/\{NICKNAME\}/g, '開拓者')
    .replace(/\{TEXTJOIN#\d+\}/g, '')
    .replace(/\\n/g, '\n')
    .replace(/<te href=\d+>(.*?)<\/te>/g, '$1')
    .replace(/<[^>]+>/g, '')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}
const tw = (s) => toTwText(cleanText(s)); // 說明文字
const twName = (s) => toTw(cleanText(s)); // 名稱（避免 里→裡）

function wwAsset(p) {
  const m = /^\/Game\/Aki\/UI\/(.+?)(\.[^/]+)?$/.exec(p || '');
  return m ? `${BASE}/assets/ww/${m[1]}.webp` : null;
}

const ZZZ_RANK = { 2: 'B', 3: 'A', 4: 'S' };
const giAsset = (icon) => (icon ? `${BASE}/assets/gi/${icon}.webp` : null);
// 原神旅行者：每個元素一筆（10000005-x 空、10000007-x 熒）
const giTraveler = (c) => (/旅行者/.test(c.zh || '') ? (/PlayerGirl/i.test(c.icon || '') ? '熒' : '空') : null);
// 絕區零的 icon 有時是完整路徑（UI/Sprite/.../BangbooGarageRole49.png），只取檔名
const zzzIcon = (icon) => (icon ? `${BASE}/assets/zzz/${path.basename(String(icon), path.extname(String(icon)))}.webp` : null);

// ---- nanoka 各類資料的轉換 ----
const NANOKA_KINDS = {
  hsr: [
    {
      kind: 'character', label: '角色', file: 'character',
      map: (id, c) => {
        const tb = Number(id) >= 8001;
        const role = META.hsr.role[c.baseType] || c.baseType;
        const release = c.release ? c.release * 1000 : null;
        return {
          name: tb ? `開拓者・${role}（${Number(id) % 2 ? '穹' : '星'}）` : tw(c.zh),
          en: tb ? `Trailblazer (${role})` : cleanText(c.en),
          rarity: Number(/(\d)$/.exec(c.rank || '')?.[1]) || null,
          element: META.hsr.element[c.damageType] || c.damageType,
          role,
          icon: `${BASE}/assets/hsr/avatarshopicon/${id}.webp`,
          portrait: `${BASE}/assets/hsr/avatardrawcard/${id}.webp`,
          descEn: cleanText(c.desc),
          release,
          previewByDate: !release || release > Date.now(),
          url: `https://hsr.nanoka.cc/character/${id}`,
        };
      },
    },
    {
      kind: 'lightcone', label: '光錐', file: 'lightcone',
      map: (id, c) => ({
        name: twName(c.zh), en: cleanText(c.en),
        rarity: Number(/(\d)$/.exec(c.rank || '')?.[1]) || null,
        role: META.hsr.role[c.baseType] || c.baseType,
        icon: `${BASE}/assets/hsr/lightconemediumicon/${id}.webp`,
        portrait: `${BASE}/assets/hsr/lightconemediumicon/${id}.webp`,
        descEn: cleanText(c.desc),
        url: `https://hsr.nanoka.cc/lightcone/${id}`,
      }),
    },
  ],
  ww: [
    {
      kind: 'character', label: '角色', file: 'character',
      map: (id, c) => {
        const rover = /漂泊者/.test(c.zh || '');
        return {
          name: twName(c.zh) + (rover ? (/zhujuenan/i.test(c.background || '') ? '（男）' : '（女）') : ''),
          en: cleanText(c.en),
          rarity: c.rank || null,
          element: META.ww.element[c.element] || null,
          role: META.ww.role[c.weapon] || null,
          icon: wwAsset(c.icon),
          portrait: wwAsset(c.background) || wwAsset(c.icon),
          descEn: cleanText(c.desc),
          url: `https://ww.nanoka.cc/character/${id}`,
        };
      },
    },
    {
      kind: 'weapon', label: '武器', file: 'weapon',
      map: (id, c) => ({
        name: twName(c.zh), en: cleanText(c.en),
        rarity: c.rank || null,
        role: META.ww.role[c.type] || null,
        icon: wwAsset(c.icon), portrait: wwAsset(c.icon),
        descEn: cleanText(c.desc),
        url: `https://ww.nanoka.cc/weapon/${id}`,
      }),
    },
  ],
  zzz: [
    {
      kind: 'character', label: '代理人', file: 'character',
      map: (id, c) => ({
        name: twName(c.zh), en: cleanText(c.en),
        rarity: c.rank ? c.rank + 1 : null,
        rarityLabel: ZZZ_RANK[c.rank] || null,
        element: META.zzz.element[c.element] || null,
        role: META.zzz.role[c.type] || null,
        icon: c.icon ? `${BASE}/assets/zzz/${c.icon.replace(/^IconRole/, 'IconRoleSelect')}.webp` : null,
        portrait: c.icon ? `${BASE}/assets/zzz/${c.icon}.webp` : null,
        descEn: cleanText(c.desc),
        skins: Object.entries(c.skin || {}).map(([sid, s]) => ({
          id: sid, name: cleanText(s.name), desc: cleanText(s.desc),
          image: s.image ? `${BASE}/assets/zzz/${s.image}.webp` : null,
        })),
        url: `https://zzz.nanoka.cc/character/${id}`,
      }),
    },
    {
      kind: 'weapon', label: '音擎', file: 'weapon',
      map: (id, c) => ({
        name: twName(c.zh), en: cleanText(c.en),
        rarity: c.rank ? c.rank + 1 : null,
        rarityLabel: ZZZ_RANK[c.rank] || null,
        role: META.zzz.role[c.type] || null,
        icon: zzzIcon(c.icon),
        portrait: zzzIcon(c.icon),
        descEn: cleanText(c.desc),
        url: `https://zzz.nanoka.cc/weapon/${id}`,
      }),
    },
    {
      kind: 'bangboo', label: '邦布', file: 'bangboo',
      map: (id, c) => ({
        name: twName(c.zh), en: cleanText(c.en),
        rarity: c.rank ? c.rank + 1 : null,
        rarityLabel: ZZZ_RANK[c.rank] || null,
        icon: zzzIcon(c.icon),
        portrait: zzzIcon(c.icon),
        descEn: cleanText(c.desc),
        url: `https://zzz.nanoka.cc/bangboo/${id}`,
      }),
    },
  ],
  gi: [
    {
      kind: 'character', label: '角色', file: 'character',
      map: (id, c) => {
        const tb = giTraveler(c);
        const element = META.gi.element[c.element] || null;
        if (tb && !element) return {}; // 沒有元素的旅行者是佔位資料
        const release = giDate(c.release);
        return {
          name: tb ? `旅行者・${element || '無屬性'}（${tb}）` : twName(c.zh),
          en: cleanText(c.en),
          rarity: META.gi.rarity[c.rank] || null,
          element,
          role: META.gi.role[c.weapon] || null,
          icon: giAsset(c.icon),
          portrait: c.icon ? giAsset(String(c.icon).replace(/^UI_AvatarIcon_/, 'UI_Gacha_AvatarImg_')) : null,
          descEn: cleanText(c.desc),
          release,
          previewByDate: release ? release > Date.now() : !tb,
          url: `https://gi.nanoka.cc/character/${id}`,
        };
      },
    },
    {
      kind: 'weapon', label: '武器', file: 'weapon',
      map: (id, c) => (c.skin || c.type === 'ITEM_TPS_WEAPON' ? {} : {
        name: twName(c.zh), en: cleanText(c.en),
        rarity: c.rank || null,
        role: META.gi.role[c.type] || null,
        icon: giAsset(c.icon), portrait: giAsset(c.icon),
        descEn: cleanText(c.desc),
        url: `https://gi.nanoka.cc/weapon/${id}`,
      }),
    },
  ],
};

function versionKey(v) {
  return String(v).split('+')[0].split('.').map(Number);
}
function versionNewer(a, b) {
  const x = versionKey(a);
  const y = versionKey(b);
  for (let i = 0; i < Math.max(x.length, y.length); i++) {
    if ((x[i] || 0) !== (y[i] || 0)) return (x[i] || 0) > (y[i] || 0);
  }
  return false;
}

async function nanokaCodex(gameId, old = null) {
  const game = NANOKA_GAME[gameId];
  const manifest = await fetchJson(`${BASE}/manifest.json`);
  const m = manifest[game];
  if (!m) throw new Error('nanoka 沒有這個遊戲');
  const latest = m.latest;
  const live = m.live;
  const hasBeta = live && latest !== live && versionNewer(latest, live);
  const file = (ver, f) => fetchJson(`${BASE}/${game}/${encodeURIComponent(ver)}/${f}.json`);

  const sectionResults = await Promise.all(NANOKA_KINDS[game].map(async (def) => {
    const [raw, liveIds] = await Promise.all([
      file(latest, def.file),
      hasBeta ? file(live, def.file).then((o) => new Set(Object.keys(o))).catch(() => null) : Promise.resolve(null),
    ]);
    // 正式服的清單這次讀不到、分不出哪些是前瞻：照上次的，上次沒有的當成前瞻
    const was = hasBeta && !liveIds ? new Map((old?.sections?.find((s) => s.kind === def.kind)?.items || []).map((x) => [x.id, x.preview])) : null;
    const items = [];
    for (const [id, c] of Object.entries(raw)) {
      if (!c || (!c.zh && !c.en)) continue;
      const base = def.map(id, c);
      if (!base.name || base.name.includes('{')) continue;
      const preview = Boolean((liveIds && !liveIds.has(id)) || (was?.size && (was.get(String(id)) ?? true)) || (def.kind === 'character' && (game === 'hsr' || game === 'gi') && base.previewByDate));
      delete base.previewByDate;
      items.push({ id: String(id), kind: def.kind, zh: cleanText(c.zh), ...base, preview, order: Number(id) || 0 });
    }
    // 清單裡沒有圖示的（多半是新加入的邦布），從詳細資料補
    const noIcon = items.filter((x) => !x.icon).slice(0, 12);
    await Promise.all(noIcon.map(async (x) => {
      try {
        const d = await fetchJson(`${BASE}/${game}/${encodeURIComponent(latest)}/zh/${def.file}/${x.id}.json`);
        if (d.icon) x.icon = x.portrait = game === 'zzz' ? zzzIcon(d.icon) : game === 'gi' ? giAsset(d.icon) : wwAsset(d.icon);
      } catch {}
    }));
    items.sort((a, b) => (b.release || 0) - (a.release || 0) || b.order - a.order);
    return { def, items, partial: Boolean(was) };
  }));
  const sections = [];
  const previewGroups = [];
  for (const { def, items } of sectionResults) {
    sections.push({ kind: def.kind, label: def.label, items });
    const pv = items.filter((x) => x.preview);
    if (pv.length) previewGroups.push({ kind: def.kind, label: `前瞻${def.label}`, items: pv });
  }

  return {
    gameId,
    source: 'nanoka.cc',
    siteUrl: `https://${game}.nanoka.cc/`,
    versions: { live, latest, hasBeta },
    fetchedAt: Date.now(),
    ...(sectionResults.some((r) => r.partial) && { retryAt: Date.now() + RETRY_MS }),
    sections,
    preview: {
      note: hasBeta
        ? `正式服 ${live} · 前瞻資料 ${latest}：以下是測試資料裡才有、正式服還沒有的內容（未上線，內容可能變動）。`
        : previewGroups.length
          ? `以下是正式服 ${live} 的資料裡已經有、還沒到實裝日期的內容。`
          : `目前 nanoka 的最新資料就是正式服 ${live}，沒有額外的前瞻內容。`,
      groups: previewGroups,
      pools: [],
      activities: [],
      news: [],
    },
  };
}

/**
 * 點開項目時才抓的中文詳細資料（nanoka 的 /<game>/<ver>/zh/<kind>/<id>.json）
 * 回傳 { desc, facts: [[標題, 內容]], effect?: { name, desc } }
 */
async function nanokaDetail(gameId, kind, id, version) {
  const game = NANOKA_GAME[gameId];
  const d = await fetchJson(`${BASE}/${game}/${encodeURIComponent(version)}/zh/${kind}/${encodeURIComponent(id)}.json`);
  const facts = [];
  const add = (k, v) => { if (v) facts.push([k, tw(v)]); };
  let desc = '';
  let effect = null;
  // 效果說明裡的 #1[i]% 等參數換成「?」，避免顯示一堆代碼
  const fx = (s) => tw(String(s || '').replace(/#\d+\[[a-z0-9]+\]%?/gi, '?'));
  if (game === 'hsr') {
    desc = tw(d.desc);
    if (kind === 'lightcone' && d.refinements) effect = { name: twName(d.refinements.name), desc: fx(d.refinements.desc) };
  } else if (game === 'ww') {
    desc = tw(d.desc);
    add('稱號', d.nick_name);
    if (d.tag) add('定位', Object.values(d.tag).map((t) => t.name).join('、'));
    if (kind === 'weapon' && d.effect) effect = { name: twName(d.effect_name), desc: fx(d.effect) };
  } else if (game === 'zzz') {
    if (kind === 'character') {
      const p = d.partner_info || {};
      add('全名', p.full_name);
      add('生日', p.birthday);
      add('身高', p.stature ? `${p.stature} cm` : '');
      add('陣營', d.camp && Object.values(d.camp)[0]);
      add('屬性', d.element_type && Object.values(d.element_type)[0]);
      desc = tw(p.profile_desc || '');
      if (p.impressions) desc += `\n\n${tw(p.impressions)}`;
    } else if (kind === 'weapon') {
      desc = tw(d.desc && d.desc !== '...' ? d.desc : '');
      if (d.desc2) effect = { name: '效果', desc: fx(d.desc2) };
    } else {
      desc = tw(d.desc);
    }
  } else if (game === 'gi') {
    desc = tw(d.desc);
    if (kind === 'character') {
      const ci = d.chara_info || {};
      add('稱號', ci.title);
      add('神之眼', ci.vision);
      add('命之座', ci.constellation);
      add('所屬', ci.native);
      if (Array.isArray(ci.birth) && ci.birth[0]) facts.push(['生日', `${ci.birth[0]} 月 ${ci.birth[1]} 日`]);
      if (ci.detail && ci.detail !== d.desc) desc = tw(ci.detail);
    } else if (kind === 'weapon' && d.refinement) {
      const r = d.refinement['1'] || Object.values(d.refinement)[0];
      if (r) effect = { name: `${twName(r.name)}（精煉 1 階）`, desc: tw(r.desc) };
    }
  }
  return { desc: desc.trim(), facts, effect };
}

// ---- 森空島（終末地） ----
const ABILITY = /^(力量|敏捷|智識|意志)$/;
function tagHelpers(tree, kind) {
  // 武器的「武器」「類型」分組就是它的類型；幹員的武器類型只是其中一個標籤
  const roleGroup = kind === 'weapon' ? /类型|類型|武器/ : /职业|職業|^类型|^類型/;
  const name = {};
  const group = {};
  for (const g of tree || []) for (const t of g.children || []) { name[t.id] = t.name; group[t.id] = g.name; }
  return (tags) => {
    const out = { rarity: null, element: null, role: null, tags: [], main: [] };
    for (const t of tags || []) {
      const n = name[t];
      if (!n) continue;
      const g = group[t] || '';
      if (/星/.test(g)) out.rarity = Number(/(\d)/.exec(n)?.[1]) || null;
      else if (/属性|屬性/.test(g)) out.element = toTw(n);
      else if (roleGroup.test(g) && !out.role) out.role = toTw(n);
      else { out.tags.push(toTw(n)); if (/能力/.test(g)) out.main.push(toTw(n)); }
    }
    return out;
  };
}

const ENTRY_ID = (link) => /gameEntryId=(\d+)/.exec(link || '')?.[1] || null;

// 官方兩邊用詞不同的名字（森空島簡轉繁 ↔ SKPORT 繁中）
const sameName = (s) => toTw(String(s || '')).toLowerCase().replace(/[\s•·・\-_:：.()（）「」]/g, '').replace('洛茜', '洛西').replace(/熒/g, '螢');

/**
 * 卡池、活動用哪一站的。SKPORT 的活動清單常常是空的，空的就用森空島的；
 * 這次沒讀到 SKPORT、上次有的話，卡池當作沒讀到（沿用上次的），不要換成國服的
 */
function wikiEvents(w, old) {
  const { skport: sp } = w;
  if (!sp) return old?.intl ? { charPools: null, weaponPools: null, activities: w.activities } : w;
  return { charPools: sp.charPools, weaponPools: sp.weaponPools, activities: sp.activities?.length ? sp.activities : w.activities };
}

/**
 * w.skport 有讀到時，幹員、武器、卡池、活動用它的（官方繁中、新的較早出現），裝扮與情報用森空島的。
 * 編號一律沿用森空島的（本機 MOD 的角色對應靠它）；森空島還沒有的用「sp-編號」。
 * 這次沒讀到森空島就從上次的圖鑑（old）找編號，裝扮與情報也沿用
 */
function sklandCodex(w, DETAIL, old = null) {
  const sp = w.skport || null;
  const want = [['干员', 'character', '幹員'], ['武器', 'weapon', '武器'], ['装扮', 'outfit', '裝扮']];
  const oldItems = (kind) => old?.sections?.find((s) => s.kind === kind)?.items || [];
  const byId = new Map(); // 卡池連結裡的編號 → 項目（哪個站的卡池就用哪個站的編號）
  const sections = [];
  for (const [sub, kind, label] of want) {
    const cn = w.catalogs.find((c) => c.sub === sub);
    const intl = sp?.catalogs.find((c) => toTw(c.sub).replace('干', '幹') === toTw(sub).replace('干', '幹'));
    const cat = intl || cn;
    if (!cat) {
      if (w.missing && oldItems(kind).length) sections.push({ kind, label, items: oldItems(kind) });
      continue;
    }
    const tagsOf = tagHelpers((intl ? sp : w).tagTrees[`${cat.mainId}:${cat.subId}`], kind);
    const cnTags = cn && tagHelpers(w.tagTrees[`${cn.mainId}:${cn.subId}`], kind);
    const known = new Map((cn ? cn.items.map((x) => ({ id: String(x.id), zh: x.name, tagIds: x.tagIds })) : oldItems(kind)).map((x) => [sameName(x.zh), x]));
    // 這次沒讀到 SKPORT、上次有：名稱與英文名沿用，不要一下官方譯名、一下簡轉繁
    const before = new Map(!sp && old?.intl ? oldItems(kind).map((x) => [x.id, x]) : []);
    const build = (it, i, intl, cat, tagsOf, n) => {
      const t = tagsOf(it.tagIds);
      const mate = intl && known.get(sameName(it.name));
      // 主能力只有森空島有標；森空島讀不到就用上次的
      const main = !mate ? [] : cnTags ? cnTags(mate.tagIds).main : (mate.extraTags || []).filter((t2) => ABILITY.test(t2));
      const was = before.get(String(it.id));
      const item = {
        id: intl ? mate?.id || `sp-${it.id}` : String(it.id), kind, name: intl ? String(it.name).trim() : was?.name || toTw(it.name), zh: intl ? mate?.zh || toCn(it.name) : it.name, en: (intl && sp.names?.['en-US']?.[`${cat.subId}:${it.id}`]) || was?.en || '',
        rarity: t.rarity, element: t.element, role: t.role, extraTags: [...main, ...t.tags],
        icon: it.cover, portrait: it.cover,
        desc: intl ? String(it.caption || '') : toTwText(it.caption || ''),
        preview: it.dotType === 'label_type_preview',
        up: it.dotType === 'label_type_up',
        order: n - i,
        url: DETAIL(cat.mainId, cat.subId, it.id, Boolean(intl)),
      };
      if (Boolean(intl) === Boolean(sp)) byId.set(String(it.id), item);
      return item;
    };
    const items = cat.items.map((it, i) => build(it, i, Boolean(intl), cat, tagsOf, cat.items.length));
    // 只有森空島有的（通常是剛加的前瞻）也要列；森空島讀不到就用上次的
    const got = new Set(items.map((x) => x.id));
    if (intl && !cn) items.unshift(...oldItems(kind).filter((x) => !got.has(x.id) && !x.id.startsWith('sp-')));
    // 只有 SKPORT 有的（剛加的幹員）：這次讀不到 SKPORT 就用上次的
    if (!sp && old?.intl) {
      const names = new Set(items.map((x) => sameName(x.zh)));
      items.unshift(...oldItems(kind).filter((x) => x.id.startsWith('sp-') && !names.has(sameName(x.zh))));
    }
    if (intl && cn) {
      const rest = cn.items.filter((it) => !got.has(String(it.id)));
      items.unshift(...rest.map((it, i) => build(it, i, false, cn, cnTags, items.length + rest.length)));
    }
    sections.push({ kind, label, items });
  }

  const groups = sections
    .map((s) => ({ kind: s.kind, label: `前瞻${s.label}`, items: s.items.filter((x) => x.preview) }))
    .filter((g) => g.items.length);

  const ts = (x) => (Number(x) || 0) * 1000;
  const poolItems = (arr) => (arr || []).map((p) => {
    const id = ENTRY_ID(p.pcLink);
    const ref = id && byId.get(id);
    return { id: ref?.id || null, kind: ref?.kind || null, name: ref?.name || toTw(p.name || ''), icon: p.pic || ref?.icon || null, rarity: Number(/(\d)/.exec(p.rarity || '')?.[1]) || ref?.rarity || null, up: p.dotType === 'label_type_up' || undefined, url: p.pcLink }; // 沒標的也是卡池主打（例如復刻），不是「不是 UP」
  });
  const now = wikiEvents(w, old);
  const pools = [
    ...(now.charPools || []).map((p) => ({ type: '角色卡池', name: toTw(p.name), start: ts(p.poolStartAtTs || p.startAtTs), end: ts(p.poolEndAtTs || p.endAtTs), items: poolItems(p.chars) })),
    ...(now.weaponPools || []).map((p) => ({ type: '武器卡池', name: toTw(p.name), start: ts(p.poolStartAtTs || p.startAtTs), end: ts(p.poolEndAtTs || p.endAtTs), items: poolItems(p.weapons) })),
  ];
  const activities = (now.activities || []).map((a) => ({
    name: toTw(a.name), type: toTw(a.description || ''), pic: a.pic, url: a.pcLink,
    start: ts(a.activityStartAtTs || a.startAtTs), end: ts(a.activityEndAtTs || a.endAtTs),
  }));
  const newsCat = w.catalogs.find((c) => c.sub === '情报资讯');
  const news = newsCat ? newsCat.items.map((it) => ({ name: toTw(it.name), pic: it.cover, date: it.publishedAt, url: DETAIL(newsCat.mainId, newsCat.subId, it.id) })) : (w.missing && old?.preview?.news) || [];

  return {
    gameId: 'EFMI',
    source: sp ? 'wiki.skport.com' : 'wiki.skland.com',
    siteUrl: sp ? 'https://wiki.skport.com/endfield' : 'https://wiki.skland.com/endfield',
    versions: null,
    intl: Boolean(sp || old?.intl), // 內容來自 SKPORT（這次或上次）
    fetchedAt: Date.now(),
    sections,
    preview: {
      note: '官方 wiki 標記為「前瞻」的內容，以及目前的 UP 卡池、活動與官方情報。',
      groups,
      pools,
      activities,
      news,
    },
  };
}

// ---- 卡池時間表 / 活動排程（失敗不影響圖鑑） ----
const normName = (s) => String(s || '').toLowerCase().replace(/[\s•·・\-_:：「」]/g, '');

/** 依名稱找圖鑑項目：繁中名、簡中名、英文名 */
function itemFinder(sections) {
  const map = new Map();
  for (const sec of sections) {
    for (const it of sec.items) {
      for (const k of [it.name, it.zh, it.en]) {
        const n = normName(k);
        if (n && !map.has(n)) map.set(n, it);
      }
    }
  }
  return (...names) => {
    const keys = names.map(normName).filter(Boolean);
    for (const n of keys) {
      const hit = map.get(n);
      if (hit) return hit;
    }
    // 稱號前綴（例如「星神★阿哈」對「阿哈」）：圖鑑名稱以它結尾、且只有一個符合時才算
    for (const n of keys) {
      if (n.length < 2) continue;
      const hits = new Set([...map].filter(([k]) => k.endsWith(n) && /[★☆]/.test(k)).map(([, v]) => v));
      if (hits.size === 1) return [...hits][0];
    }
    return null;
  };
}

async function addSchedule(data, gameId, fetchSchedule = schedule.getSchedule, old = null) {
  let s;
  try { s = await fetchSchedule(gameId, { findItem: itemFinder(data.sections) }); } catch (e) {
    s = { pools: [], activities: [], sources: [], errors: [e.message], failed: ['bannerhistory', 'bwiki'] };
  }
  const failed = s.failed?.length > 0;
  if (failed) s = schedule.keepFailed(s, old?.preview, Date.now(), old?.preview?.poolsAt ?? old?.fetchedAt);
  data.preview.pools = s.pools;
  data.preview.activities = s.activities;
  data.preview.scheduleSources = s.sources;
  data.preview.scheduleErrors = s.errors;
  if (failed) poolsMissed(data, old);
}

/** 卡池這次沒讀完整：記下真正讀到的時間，早一點再試 */
function poolsMissed(data, old) {
  data.preview.poolsAt = old ? old.preview?.poolsAt ?? old.fetchedAt : 0;
  data.retryAt = Date.now() + RETRY_MS;
}

/** 森空島的卡池、活動是另外載入的，有時等不到（null）：沿用上次的 */
function keepWikiPools(data, w, old) {
  const wiki = wikiEvents(w, old);
  if (wiki.charPools && wiki.activities) return;
  const kept = (list) => (list || []).filter((x) => schedule.isRecent(x));
  // 這次讀到的武器卡池照用，只補回沒讀到的角色卡池
  if (!wiki.charPools) data.preview.pools = [...kept(old?.preview?.pools).filter((p) => p.type === '角色卡池' || !wiki.weaponPools), ...(data.preview.pools || [])];
  if (!wiki.activities) data.preview.activities = kept(old?.preview?.activities);
  data.preview.scheduleErrors = ['官方 wiki 的卡池或活動這次沒讀到'];
  poolsMissed(data, old);
}

// ---- 快取 ----
// 過期不久的快取先直接給（畫面秒開），背景更新完下次就是新的；太舊的才讓使用者等
const MAX_STALE = 7 * 24 * 60 * 60 * 1000;
const refreshing = new Map(); // 快取檔 → 進行中的更新（同一份不重複抓）

function cacheFile(userDataDir, gameId) {
  return path.join(userDataDir, 'codex', `${gameId}.json`);
}

/** 還不用更新；上次沒讀完整的（retryAt）早一點再試 */
function isFresh(d, now = Date.now()) {
  if (d.retryAt) return d.retryAt > now && d.retryAt - now <= RETRY_MS;
  return now - d.fetchedAt < TTL;
}

const charCount = (d) => d?.sections?.find((s) => s.kind === 'character')?.items?.length || 0;
/** 來源改格式時常常不會出錯，只是讀不出東西：角色是空的、或少了一半以上，就當作這次沒讀到 */
function checkComplete(data, old) {
  const n = charCount(data);
  if (!n || n * 2 < charCount(old)) throw Object.assign(new Error(`來源的角色資料不完整（只讀到 ${n} 位），格式可能改了`), { incomplete: true });
}

const memCache = new Map(); // file → { sig, data }
function clearCache() { memCache.clear(); }

async function getCodex(userDataDir, gameId, opts = {}) {
  const { force = false, loadWiki, DETAIL } = opts;
  const file = cacheFile(userDataDir, gameId);
  let old = null;
  try {
    const st = fs.statSync(file);
    const sig = `${st.size}:${st.mtimeMs}`;
    const hit = memCache.get(file);
    if (hit && hit.sig === sig) old = hit.data;
    else {
      old = JSON.parse(fs.readFileSync(file, 'utf8'));
      memCache.set(file, { sig, data: old });
    }
  } catch { memCache.delete(file); }
  // 1.1.18 以前存的終末地圖鑑沒有 SKPORT 的內容（沒有 intl 這一欄）：先給舊的，背景重抓
  const outdated = gameId === 'EFMI' && old && old.intl === undefined && !(old.retryAt > Date.now());
  if (!force && old && !outdated && isFresh(old)) return { ...old, cached: true };
  if (!NANOKA_GAME[gameId] && gameId !== 'EFMI') throw new Error('這個遊戲沒有圖鑑來源');
  let job = refreshing.get(file);
  if (!job) {
    job = refresh(file, gameId, old, { loadWiki, DETAIL, fetchSchedule: opts.fetchSchedule }).finally(() => refreshing.delete(file));
    refreshing.set(file, job);
  }
  // revalidating：介面看到後用 force 再要一次，會接上同一個背景更新
  if (!force && old?.sections && Date.now() - old.fetchedAt < MAX_STALE) {
    job.catch(() => {});
    return { ...old, cached: true, revalidating: true };
  }
  return job;
}

async function refresh(file, gameId, old, { loadWiki, DETAIL, fetchSchedule }) {
  let data;
  try {
    const wiki = gameId === 'EFMI' ? await loadWiki() : null;
    data = wiki ? sklandCodex(wiki, DETAIL, old) : await nanokaCodex(gameId, old);
    checkComplete(data, old);
    if (wiki) {
      keepWikiPools(data, wiki, old);
      if (wiki.missing || !wiki.skport) data.retryAt ??= Date.now() + RETRY_MS; // 少一站：早一點再試
    }
    else await addSchedule(data, gameId, fetchSchedule, old);
  } catch (e) {
    // 離線或來源掛掉：有上次的資料就先給（養成計算的角色清單也靠它），畫面上標明是舊的
    if (!old?.sections) throw e;
    const kept = { ...old, stale: true, error: e.message };
    // 內容不完整的話馬上再抓也一樣：記在快取裡，過一會兒再試（連不上的不記，網路恢復就能更新）
    if (e.incomplete) {
      const next = { ...kept, retryAt: Date.now() + RETRY_MS };
      writeJsonQuiet(file, next);
      memCache.delete(file);
    }
    return { ...kept, cached: true };
  }
  writeJsonQuiet(file, data); // 存不進去也照樣給畫面
  memCache.delete(file);
  return data;
}

/** 點開項目的詳細資料，記到關掉程式（上限 120 筆 LRU，含併發去重與可釋放）；資料版本換了要重抓 */
function createDetails(getData, fetchDetail = nanokaDetail) {
  const MAX = 120;
  const cache = new Map();
  const inflight = new Map();
  const fn = async (gameId, kind, id) => {
    const version = (await getData(gameId)).versions?.latest;
    if (!version) return null; // 終末地的說明已在清單資料裡
    const key = `${gameId}:${version}:${kind}:${id}`;
    if (cache.has(key)) {
      const v = cache.get(key);
      cache.delete(key);
      cache.set(key, v);
      return v;
    }
    if (!inflight.has(key)) {
      inflight.set(key, Promise.resolve().then(() => fetchDetail(gameId, kind, id, version)).then((v) => {
        if (cache.size >= MAX) cache.delete(cache.keys().next().value);
        cache.set(key, v);
        return v;
      }).finally(() => inflight.delete(key)));
    }
    return inflight.get(key);
  };
  fn.clear = () => cache.clear();
  return fn;
}

module.exports = { getCodex, createDetails, clearCache, nanokaCodex, nanokaDetail, sklandCodex, cleanText, versionNewer, itemFinder, addSchedule };

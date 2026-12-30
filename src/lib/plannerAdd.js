/** 從別的分頁（目前是戰績）把角色加進養成計畫：角色 id 對應、加入時帶入目前進度 */

const norm = (s) => String(s || '').toLowerCase().replace(/[\s·・\-_'’"「」()（）]/g, '');
// 森空島圖鑑、戰績和遊戲資料表寫法不同的字
const efName = (s) => norm(s).replace('洛茜', '洛西').replace(/[熒螢]/g, '荧');
const sameName = (e, name) => [e.name, e.cn, e.en].some((n) => n && efName(n) === name);
const only = (list) => (list.length === 1 ? list[0] : null);

/**
 * 戰績的角色是養成清單裡的哪一個；對不到或分不出來回 null（寧可不能按，也不要加錯人）
 * - 星鐵、絕區零：兩邊都是遊戲內的角色 id（和 HoYoLAB 同步用的是同一套對法）
 * - 原神：旅行者在養成資料是每個元素一筆「10000005-元素」，戰績只有前半，用屬性分
 * - 終末地：SKPORT 的 id 不保證和資料表一樣，和同步一樣先比 id 再比名字
 */
export function matchCharacter(gameId, c, entities) {
  const chars = (entities || []).filter((e) => e.kind === 'character');
  const id = String(c?.id || '');
  const exact = id && chars.find((e) => String(e.id) === id);
  if (exact) return exact;
  if (gameId === 'GIMI' && id) {
    const forms = chars.filter((e) => String(e.id).split('-')[0] === id);
    return only(forms) || only(forms.filter((e) => c.element && e.element === c.element));
  }
  if (gameId === 'EFMI') {
    const name = efName(c?.name);
    return name ? only(chars.filter((e) => sameName(e, name))) : null;
  }
  return null;
}

/**
 * 戰績裡有的角色在養成清單是哪些（選角視窗標「未擁有」用），回傳 id 的 Set；沒有戰績或角色清單不完整回 null。
 * 主角在養成清單有好幾筆（性別、元素、命途），戰績只有一筆：有一筆就全部當作擁有。
 */
export function ownedIds(gameId, record, entities) {
  const known = record?.characters;
  if (!known?.length || record.rosterPartial) return null;
  const ids = new Set(known.map((c) => String(c.id || '')).filter(Boolean));
  const names = [...new Set(known.map((c) => efName(c.name)).filter(Boolean))];
  const sameHero = (id) => (gameId === 'GIMI' && ids.has(id.split('-')[0]))
    || (gameId === 'SRMI' && /^8\d{3}$/.test(id) && [...ids].some((x) => /^8\d{3}$/.test(x)));
  return new Set((entities || []).filter((e) => e.kind === 'character')
    .filter((e) => ids.has(String(e.id)) || sameHero(String(e.id)) || names.some((n) => sameName(e, n)))
    .map((e) => String(e.id)));
}

/** 終末地圖鑑的項目是養成清單裡的哪一個（兩邊 id 不同，用名字對）；對不到回 null */
export function matchCodexItem(it, entities) {
  const hero = /^(管理[員员])\s*[(（]([男女])[)）]$/.exec(String(it?.name || '').trim());
  const name = efName(hero ? hero[1] : it?.name);
  const same = name ? (entities || []).filter((e) => e.kind === it.kind && efName(e.name) === name) : [];
  if (hero) return only(same.filter((e) => String(e.id).endsWith(hero[2] === '男' ? 'm' : 'f')));
  // 換外觀的武器在資料表另有一筆（同 id 加後綴），養成材料一樣：用本體
  return only(same) || same.find((e) => same.every((x) => String(x.id).startsWith(String(e.id)))) || null;
}

/** 計畫裡這個角色的目標；沒有回 undefined */
export const findTarget = (plan, entityId) => (plan?.entries || []).find((e) => e.kind === 'character' && String(e.id) === String(entityId));

/**
 * 把戰績知道的進度填進新目標的「目前」。只填確定的：等級、終末地的突破階段。
 * 技能字串的順序不保證對得上，不帶；突破和等級不一致時，養成計算會自己補齊。
 */
export function withProgress(cfg, c) {
  const level = Math.floor(Number(c?.level));
  if (!(level >= 1)) return cfg;
  const stage = typeof c.stage === 'number' ? c.stage : Number(/^突破 (\d+)$/.exec(c.stage || '')?.[1]); // 官方養成計算機給數字、戰績給文字
  return { ...cfg, cur: { ...cfg.cur, level, ...(Number.isFinite(stage) ? { stage } : {}) } };
}

/**
 * 加進養成計畫，回傳目標的 key。已經有就不重複加。
 * 每次都重新讀存檔：讀取失敗會丟錯，不會拿空的計畫存回去蓋掉原本的。
 */
export async function addCharacterToPlan(api, gameId, entityId, c) {
  const read = async () => {
    const plan = await api.plannerGet(gameId);
    if (!Array.isArray(plan?.entries)) throw new Error('養成清單讀取失敗');
    return plan;
  };
  const had = findTarget(await read(), entityId);
  if (had) return had.key;
  // 預設值可能要先下載資料，拿到後再讀一次，期間別處改過的內容才不會被舊的蓋回去
  const cfg = withProgress(await api.plannerDefault(gameId, 'character', entityId), c);
  const plan = await read();
  const again = findTarget(plan, entityId);
  if (again) return again.key;
  await api.plannerSave(gameId, { ...plan, entries: [...plan.entries, cfg] });
  return cfg.key;
}

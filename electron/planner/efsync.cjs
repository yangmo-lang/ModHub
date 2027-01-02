// 終末地養成計算：同步幹員與武器的目前進度。資料優先用官方養成計算機（efcalc.cjs，含倉庫與天賦），讀不到才用 SKPORT 名片
// 名片的欄位：charData { id, name, engName }、level、evolvePhase（突破）、potentialLevel、userSkills { [skillId]: { level } }、
// weapon { weaponData { id, name }, level, breakthroughLevel? }。名片沒有背包，只用名片時材料數量不會同步。
// 名片的 id 是否和養成資料表（CDN）的 id 一樣沒有用真實資料確認過：先比 id，再比中英文名字
const calc = require('./calc.cjs');
const { toTw } = require('../characters.cjs');
const { applyProgress, weaponProgress } = require('./hoyosync.cjs');

const norm = (s) => String(s || '').toLowerCase().replace(/[\s·・\-_'’"「」()（）]/g, '');

function indexBy(list, pick) {
  const m = new Map();
  for (const x of list) for (const k of pick(x)) if (k && !m.has(k)) m.set(k, x);
  return m;
}

/** 技能等級對到模型的技能：先用 id，再用技能類型（戰技、連攜技…），都對不上時照順序（只在數量一樣時） */
function skillLevels(model, userSkills, meta) {
  const entries = Object.entries(userSkills || {}).map(([k, v]) => ({ id: String(v?.skillId || v?.id || k), level: Number(v?.level) || 0 })).filter((x) => x.level);
  const out = {};
  const byId = new Map(entries.map((x) => [x.id, x.level]));
  for (const sk of model.skills) if (byId.has(String(sk.id))) out[sk.id] = byId.get(String(sk.id));
  if (!Object.keys(out).length && Array.isArray(meta)) {
    const typeOf = new Map(meta.map((s) => [String(s?.id), norm(toTw(s?.type?.value || ''))]));
    for (const sk of model.skills) {
      const hit = sk.typeName && entries.find((x) => typeOf.get(x.id) === norm(sk.typeName));
      if (hit) out[sk.id] = hit.level;
    }
  }
  if (!Object.keys(out).length && entries.length && entries.length === model.skills.length) {
    model.skills.forEach((sk, i) => { out[sk.id] = entries[i].level; });
  }
  return out;
}

/**
 * 官方計算機的天賦 → 已經點過的節點；每一組各自看，id 一個都對不上的那組保留使用者自己勾的
 * 天賦、基建技能只給最新的那一級（…_0_2）：同一條較低的級數也算點過。裝備突破官方沒給，沿用原本的
 */
function talentNodes(model, talent, cur = []) {
  if (!talent) return null;
  const upTo = (ids) => (ids || []).map(String).flatMap((id) => {
    const m = /^(.*_)(\d+)$/.exec(id);
    return m ? [id, ...Array.from({ length: Number(m[2]) }, (_, i) => m[1] + (i + 1))] : [id];
  });
  const got = { 屬性節點: (talent.attrNodes || []).map(String), 天賦: upTo(talent.latestPassiveSkillNodes), 基建技能: upTo(talent.latestSpaceshipSkillNodes) };
  const keep = new Set(cur);
  const sure = Object.fromEntries(Object.entries(got).map(([group, ids]) => [group, !ids.length || model.nodes.some((n) => n.group === group && ids.includes(String(n.id)))]));
  return model.nodes.filter((n) => (sure[n.group] ? got[n.group].includes(String(n.id)) : keep.has(n.id))).map((n) => n.id);
}

/** official：官方計算機的 { weapons（含沒裝備的）, inventory, boxes }；沒有就只用名片 */
async function efSync({ chars, entries, modelOf, official = null, uid = '' }) {
  const list = chars || [];
  const charIdx = indexBy(list, (c) => [String(c.charData?.id || c.id || ''), `n:${norm(c.charData?.name)}`, `e:${norm(c.charData?.engName)}`]);
  const equipped = list.map((c) => c.weapon).filter((w) => w?.weaponData);
  const weapons = [...equipped, ...(official?.weapons || [])].sort((a, b) => (Number(b.level) || 0) - (Number(a.level) || 0)); // 同一把有好幾支時用等級最高的
  const weapIdx = indexBy(weapons, (w) => [String(w.weaponData.id || w.weaponData.weaponId || ''), `n:${norm(w.weaponData.name)}`, `e:${norm(w.weaponData.engName)}`]);
  const results = [];
  let skillsMissing = 0;
  for (const e of entries || []) {
    const model = await modelOf(e);
    if (!model) { results.push({ key: e.key, status: 'unknown' }); continue; }
    const keys = [String(e.id), `n:${norm(model.name)}`, `e:${norm(model.en)}`];
    if (e.kind === 'character') {
      const c = keys.map((k) => charIdx.get(k)).find(Boolean);
      if (!c) { results.push({ key: e.key, status: 'not-owned' }); continue; }
      const lv = Math.max(1, Math.min(model.maxLevel, Number(c.level) || 1));
      const stage = Math.max(calc.minStageForLevel(model, lv), Number(c.evolvePhase) || 0);
      const skills = skillLevels(model, c.userSkills, c.charData?.skills);
      if (model.skills.length && !Object.keys(skills).length) skillsMissing++;
      results.push({ key: e.key, status: 'ok', cfg: applyProgress(model, e, { level: lv, stage, skills, nodes: talentNodes(model, c.talent, e.cur?.nodes) || e.cur?.nodes || [] }, { exactStage: c.evolvePhase != null }) });
    } else {
      const w = keys.map((k) => weapIdx.get(k)).find(Boolean);
      if (!w) { results.push({ key: e.key, status: 'unknown' }); continue; }
      const p = weaponProgress(model, w.level);
      const bt = Number(w.breakthroughLevel ?? w.evolvePhase);
      if (Number.isFinite(bt) && bt > p.stage) p.stage = bt;
      results.push({ key: e.key, status: 'ok', cfg: applyProgress(model, e, p, { exactStage: Number.isFinite(bt) }) });
    }
  }
  return {
    results,
    ...(uid && { role: { uid: String(uid) } }), // 換了帳號時，背包不能和上一個帳號的混在一起
    inventory: official?.inventory || {},
    inventoryError: official && Object.keys(official.inventory).length ? '' : '這次讀不到官方養成計算機的倉庫資料，材料數量請自己填',
    note: [
      skillsMissing ? `${skillsMissing} 位幹員的技能等級對不上，保留原本的設定` : '',
      official?.boxes ? `高階培養自選箱 ${official.boxes} 個沒有算進去` : '',
    ].filter(Boolean).join('，'),
  };
}

module.exports = { efSync, skillLevels, talentNodes, norm };

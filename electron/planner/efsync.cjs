// 終末地養成計算：從 SKPORT 名片（和戰績同一份資料）同步幹員與武器的目前進度
// 名片的欄位：charData { id, name, engName }、level、evolvePhase（突破）、potentialLevel、userSkills { [skillId]: { level } }、
// weapon { weaponData { id, name }, level, breakthroughLevel? }。名片沒有背包，所以材料數量不會同步。
// 名片的 id 是否和養成資料表（CDN）的 id 一樣沒有用真實資料確認過：先比 id，再比中英文名字
const calc = require('./calc.cjs');
const { applyProgress, weaponProgress } = require('./hoyosync.cjs');

const norm = (s) => String(s || '').toLowerCase().replace(/[\s·・\-_'’"「」()（）]/g, '');

function indexBy(list, pick) {
  const m = new Map();
  for (const x of list) for (const k of pick(x)) if (k && !m.has(k)) m.set(k, x);
  return m;
}

/** 名片的技能等級對到模型的技能：先用 id，id 都對不上時照順序（只在數量一樣時） */
function skillLevels(model, userSkills) {
  const entries = Object.entries(userSkills || {}).map(([k, v]) => ({ id: String(v?.skillId || v?.id || k), level: Number(v?.level) || 0 })).filter((x) => x.level);
  const out = {};
  const byId = new Map(entries.map((x) => [x.id, x.level]));
  for (const sk of model.skills) if (byId.has(String(sk.id))) out[sk.id] = byId.get(String(sk.id));
  if (!Object.keys(out).length && entries.length && entries.length === model.skills.length) {
    model.skills.forEach((sk, i) => { out[sk.id] = entries[i].level; });
  }
  return out;
}

async function efSync({ chars, entries, modelOf }) {
  const list = chars || [];
  const charIdx = indexBy(list, (c) => [String(c.charData?.id || c.id || ''), `n:${norm(c.charData?.name)}`, `e:${norm(c.charData?.engName)}`]);
  const weapons = list.map((c) => c.weapon).filter((w) => w?.weaponData);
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
      const skills = skillLevels(model, c.userSkills);
      if (model.skills.length && !Object.keys(skills).length) skillsMissing++;
      results.push({ key: e.key, status: 'ok', cfg: applyProgress(model, e, { level: lv, stage, skills, nodes: e.cur?.nodes || [] }) });
    } else {
      const w = keys.map((k) => weapIdx.get(k)).find(Boolean);
      if (!w) { results.push({ key: e.key, status: 'unknown' }); continue; }
      const p = weaponProgress(model, w.level);
      const bt = Number(w.breakthroughLevel ?? w.evolvePhase);
      if (Number.isFinite(bt) && bt > p.stage) p.stage = bt;
      results.push({ key: e.key, status: 'ok', cfg: applyProgress(model, e, p) });
    }
  }
  return {
    results,
    inventory: {},
    inventoryError: 'SKPORT 名片沒有背包資料，材料數量請自己填',
    note: skillsMissing ? `${skillsMissing} 位幹員的技能等級對不上，保留原本的設定` : '',
  };
}

module.exports = { efSync, skillLevels, norm };

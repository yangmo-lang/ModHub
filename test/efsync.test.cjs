const test = require('node:test');
const assert = require('node:assert');
const { efSync, skillLevels } = require('../electron/planner/efsync.cjs');
const calc = require('../electron/planner/calc.cjs');

const charModel = {
  game: 'EFMI', kind: 'character', id: 'chr_0001_a', name: '管理員', en: 'Endministrator', maxLevel: 90,
  levels: [], stages: [{ stage: 1, level: 20, materials: [] }, { stage: 2, level: 40, materials: [] }, { stage: 3, level: 60, materials: [] }, { stage: 4, level: 80, materials: [] }],
  skills: [{ id: 's1', minLevel: 1, maxLevel: 12 }, { id: 's2', minLevel: 1, maxLevel: 12 }], nodes: [{ id: 'n1' }],
};
const weapModel = { game: 'EFMI', kind: 'weapon', id: 'wpn_01', name: '寬刃', en: 'Wide', maxLevel: 90, levels: [], stages: [{ stage: 1, level: 20, materials: [] }, { stage: 2, level: 40, materials: [] }], skills: [], nodes: [] };
const models = { 'character:chr_0001_a': charModel, 'weapon:wpn_01': weapModel, 'character:chr_x': { ...charModel, id: 'chr_x', name: '別人', en: 'Other' } };
const modelOf = async (e) => models[`${e.kind}:${e.id}`];
const entry = (kind, id) => calc.defaultConfig(models[`${kind}:${id}`], `${kind}:${id}`);

test('efSync：用 id 或名字對到幹員，帶入等級、突破、技能；武器用等級推突破', async () => {
  const chars = [{
    charData: { id: 'other-id', name: '管理員', engName: 'Endministrator' }, level: 52, evolvePhase: 2, potentialLevel: 1,
    userSkills: { s1: { level: 7 }, s2: { level: 3 } },
    weapon: { weaponData: { id: 'wpn_01', name: '寬刃' }, level: 45 },
  }];
  const r = await efSync({ chars, entries: [entry('character', 'chr_0001_a'), entry('weapon', 'wpn_01'), entry('character', 'chr_x')], modelOf });
  const [c, w, x] = r.results;
  assert.equal(c.status, 'ok');
  assert.deepEqual([c.cfg.cur.level, c.cfg.cur.stage, c.cfg.cur.skills], [52, 2, { s1: 7, s2: 3 }]);
  assert.equal(c.cfg.tgt.level, 90);
  assert.equal(w.status, 'ok');
  assert.deepEqual([w.cfg.cur.level, w.cfg.cur.stage], [45, 2]);
  assert.equal(x.status, 'not-owned');
  assert.deepEqual(r.inventory, {});
  assert.equal(r.note, '');
});

test('skillLevels：id 對不上但數量一樣就照順序；數量不一樣就不動', () => {
  assert.deepEqual(skillLevels(charModel, { a: { level: 4 }, b: { level: 5 } }), { s1: 4, s2: 5 });
  assert.deepEqual(skillLevels(charModel, { a: { level: 4 } }), {});
});

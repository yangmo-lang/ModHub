import { expect, it } from 'vitest';
import { applySync, otherAccount, unsureAccount } from '../lib/plannerOps.js';
import { mergeSaved, SAVED_MAX } from '../lib/blueprintSaved.js';

const r = (uid, inventory, atLeast = []) => ({ role: { uid }, inventory, atLeast, results: [{ key: 'a', status: 'ok', cfg: { cur: { level: 50 } } }] });
const plan = { entries: [{ key: 'a', cur: { level: 1 }, tgt: { level: 90 } }, { key: 'b', cur: { level: 2 } }], inventory: { x: 500, y: 3 }, syncUid: '1' };

it('同帳號再同步：沒回的材料留著，「至少」不蓋掉較大的', () => {
  const p = applySync(plan, r('1', { x: 168, z: 1 }, ['x']));
  expect(p.inventory).toEqual({ x: 500, y: 3, z: 1 });
  expect(p.entries.map((e) => e.cur.level)).toEqual([50, 2]);
  expect(p.entries[0].tgt.level).toBe(90);
});

it('換帳號：背包整個換掉；沒抓到背包就先不動', () => {
  const b = r('2', { x: 168 }, ['x']);
  expect(otherAccount(plan, b)).toBe(true);
  expect(applySync(plan, b)).toMatchObject({ inventory: { x: 168 }, syncUid: '2' });
  expect(applySync(plan, b).inventory.y).toBeUndefined();
  expect(applySync(plan, r('2', {}))).toMatchObject({ inventory: { x: 500, y: 3 }, syncUid: '1' });
  const old = { ...plan, syncUid: undefined };
  expect(otherAccount(old, b)).toBe(false);
  // 舊版的計畫沒記是哪個帳號：不自己清掉，但要問
  expect(unsureAccount(old, b)).toBe(true);
  expect(unsureAccount(plan, b)).toBe(false);
  expect(unsureAccount({ ...old, inventory: { x: 1 } }, b)).toBe(false);
  expect(unsureAccount({ ...old, inventory: { x: 500 } }, r('2', { x: 100 }, ['x']))).toBe(true); // 「至少有」會沿用較大的舊數字
});

it('匯入收藏藍圖超過上限：這台電腦的先留', () => {
  const list = (p, n, at) => Array.from({ length: n }, (_, i) => ({ code: `${p}${i}`, savedAt: at + i }));
  const out = mergeSaved(list('M', 150, 1), list('N', 150, 1000));
  expect(out.length).toBe(SAVED_MAX);
  expect(out.filter((x) => x.code.startsWith('M')).length).toBe(150);
  expect(out.some((x) => x.code === 'N149')).toBe(true);
});

it('換帳號同步：新帳號沒有的角色不留著上一個帳號的進度', () => {
  const p = { entries: [{ key: 'a', cur: { level: 80 }, tgt: { level: 90 } }, { key: 'b', cur: { level: 70 } }], inventory: { x: 5 }, syncUid: '1' };
  const res = (uid) => ({ results: [{ key: 'a', status: 'not-owned' }, { key: 'b', status: 'unknown' }], inventory: { x: 1 }, role: { uid } });
  expect(applySync(p, res('2')).entries).toEqual([{ key: 'a', cur: { level: 1, stage: 0, skills: {}, nodes: [] }, tgt: { level: 90 } }, { key: 'b', cur: { level: 1, stage: 0, skills: {}, nodes: [] } }]);
  expect(applySync(p, res('1')).entries).toEqual(p.entries);
});

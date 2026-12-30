import { describe, it, expect } from 'vitest';
import { indexWeapons, weaponFor, termNames, termsOf, hasTerm, slotOf, sameTerms, placesOf, ownWeapons } from '../lib/essence.js';

const DATA = {
  slots: [[{ id: 1, tc: '力量', en: 'Strength' }], [{ id: 2, tc: '攻擊', en: '' }], [{ id: 3, tc: '壓制', en: 'Suppression' }, { id: 4, tc: '追襲', en: 'Pursuit' }]],
  places: [{ tc: '樞紐區' }, { tc: '源石研究園' }],
  weapons: [
    { id: 'wpn_a', cn: '甲剑', tc: '甲劍', rarity: 6, terms: [1, 2, 3], places: [1, 0, 9] },
    { id: 'wpn_b', cn: '乙剑', tc: '乙劍', rarity: 5, terms: [3, 2, 1], places: [] },
    { id: 'wpn_c', cn: '丙剑', tc: '丙劍', rarity: 3, terms: [1, 3], places: [] },
  ],
};

describe('基質詞條', () => {
  const index = indexWeapons(DATA);

  it('圖鑑項目：先比簡中名，再比繁中名；多餘的空白不管', () => {
    expect(weaponFor(index, { zh: ' 甲剑 ', name: 'x' }).id).toBe('wpn_a');
    expect(weaponFor(index, { zh: '?', name: '乙劍 ' }).id).toBe('wpn_b');
    expect(weaponFor(index, { zh: '無', name: '無' })).toBeNull();
    expect(weaponFor(indexWeapons(null), { name: '甲劍' })).toBeNull();
  });

  it('詞條名稱照介面語言，英文沒有就用繁中', () => {
    expect(termsOf(termNames(DATA, 'zh-TW'), DATA.weapons[0]).map((t) => t.name)).toEqual(['力量', '攻擊', '壓制']);
    expect(termsOf(termNames(DATA, 'en'), DATA.weapons[0]).map((t) => t.name)).toEqual(['Strength', '攻擊', 'Suppression']);
  });

  it('前瞻武器還沒公布的詞條：寫未公布，不能拿來找同組、不會誤中篩選', () => {
    const w = { id: 'n', terms: [1, 2, null], places: [] };
    expect(termsOf(termNames(DATA, 'zh-TW'), w).map((t) => [t.name, Boolean(t.hidden)])).toEqual([['力量', false], ['攻擊', false], ['未公布', true]]);
    expect(sameTerms({ weapons: [w, { ...w, id: 'm' }] }, w)).toEqual([]);
    expect(hasTerm(w, '3')).toBe(false);
  });

  it('篩選、欄位、同一組詞條、地點', () => {
    expect(DATA.weapons.filter((w) => hasTerm(w, '3')).map((w) => w.id)).toEqual(['wpn_a', 'wpn_b', 'wpn_c']);
    expect(hasTerm(null, '3')).toBe(false);
    expect(slotOf(DATA, '4')).toBe(2);
    expect(sameTerms(DATA, DATA.weapons[0]).map((w) => w.id)).toEqual(['wpn_b']);
    expect(sameTerms(DATA, DATA.weapons[2])).toEqual([]);
    expect(placesOf(DATA, DATA.weapons[0])).toEqual(['源石研究園', '樞紐區']);
  });

  it('戰績角色的武器：簡繁都認，名稱不同時經圖鑑轉一手，不重複', () => {
    const chars = ['甲剑', '乙劍', '甲劍', '丙的另一種寫法', '沒有'].map((name) => ({ weapon: { name } }));
    chars.push({ weapon: null });
    expect(ownWeapons(DATA, chars, [{ name: '丙的另一種寫法', zh: '丙剑' }]).map((w) => w.id)).toEqual(['wpn_a', 'wpn_b', 'wpn_c']);
    expect(ownWeapons(DATA, undefined)).toEqual([]);
  });
});

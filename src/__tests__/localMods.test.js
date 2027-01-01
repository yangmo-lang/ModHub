import { describe, it, expect } from 'vitest';
import { moveFocus } from '../lib/kbNav.js';
import { ALL, EMPTY_FACET, sortChars, sortMods, matchesQuery, toggleTagToken, splitCategories, missingCharsOf, filterMods, nextSelection, pruneSelection, followId, soloPlan, facetOptionsOf, passFacet, loadSidebarPrefs, saveSidebarPrefs, nameQuery } from '../lib/localMods.js';

const cat = (name, o = {}) => ({ name, displayName: o.displayName || name, total: o.total ?? 1, enabled: o.enabled ?? 0, character: o.character || null, virtual: o.virtual });
const mod = (id, category, o = {}) => ({ id, path: id, name: o.name || id, category, categoryTw: category, enabled: o.enabled ?? true });

describe('分類排序與篩選', () => {
  const chars = [
    cat('流萤', { displayName: '流螢', total: 3, character: { en: 'Firefly', meta: { rarity: 5, element: '火', role: '毀滅', order: 30 } } }),
    cat('三月七', { total: 0, character: { en: 'March 7th', meta: { rarity: 4, element: '冰', role: '存護', order: 1 } } }),
    cat('黄泉', { displayName: '黃泉', total: 1, character: { en: 'Acheron', meta: { rarity: 5, element: '雷', role: '虛無', order: 40 } } }),
    cat('UI'),
  ];
  const data = { categories: chars, mods: [mod('a', '流萤', { name: 'Swimsuit' }), mod('b', 'UI')] };

  it('預設依實裝新到舊、角色與其他分類分開', () => {
    const r = splitCategories(data);
    expect(r.charCats.map((c) => c.name)).toEqual(['黄泉', '流萤', '三月七']);
    expect(r.otherCats.map((c) => c.name)).toEqual(['UI']);
  });

  it('開著側欄篩選時搜 #標籤 或備註，分類仍然看得到（和右側清單一致）', () => {
    const tagged = { ...data, mods: [mod('a', '流萤', { name: 'Swimsuit' }), mod('b', 'UI')] };
    tagged.mods[0].tags = ['泳裝'];
    tagged.mods[0].note = '海邊';
    const facet = { ...EMPTY_FACET, hasMods: true };
    expect(splitCategories(tagged, { q: '#泳裝', facet }).charCats.map((c) => c.name)).toEqual(['流萤']);
    expect(splitCategories(tagged, { q: '海邊', facet }).charCats.map((c) => c.name)).toEqual(['流萤']);
    const visible = new Set(['流萤']);
    expect(filterMods(tagged.mods, { q: '#泳裝', facet, visibleCatNames: visible }).map((m) => m.id)).toEqual(['a']);
  });

  it('星級排序、只看有 MOD、屬性篩選時隱藏其他分類', () => {
    expect(sortChars(chars.slice(0, 3), 'rarity', (c) => c.character.meta, (c) => c.displayName, (c) => c.total).map((c) => c.name)).toEqual(['黄泉', '流萤', '三月七']);
    expect(splitCategories(data, { facet: { ...EMPTY_FACET, hasMods: true } }).charCats.map((c) => c.name)).toEqual(['黄泉', '流萤']);
    const r = splitCategories(data, { facet: { ...EMPTY_FACET, element: '火' } });
    expect(r.charCats.map((c) => c.name)).toEqual(['流萤']);
    expect(r.otherCats).toEqual([]);
  });

  it('搜尋比對英文名與分類裡的 MOD 名稱', () => {
    expect(splitCategories(data, { q: 'acheron' }).charCats.map((c) => c.name)).toEqual(['黄泉']);
    expect(splitCategories(data, { q: 'swimsuit' }).charCats.map((c) => c.name)).toEqual(['流萤']);
  });

  it('篩選選項與 passFacet', () => {
    const o = facetOptionsOf([{ meta: { rarity: 4, element: '冰' } }, { meta: { rarity: 5, element: '冰' } }]);
    expect(o).toEqual({ element: ['冰'], role: [], rarity: [5, 4] });
    expect(passFacet({ ...EMPTY_FACET, rarity: '5' }, { rarity: 5 })).toBe(true);
    expect(passFacet({ ...EMPTY_FACET, rarity: '5' }, null)).toBe(false);
  });

  it('尚未建立資料夾的角色：只看有 MOD 時不列', () => {
    const list = [{ id: '1', name: 'a', nameTw: '甲', en: 'A', meta: { order: 1 } }, { id: '2', name: 'b', nameTw: '乙', en: 'B', meta: { order: 2 } }];
    expect(missingCharsOf(list).map((c) => c.id)).toEqual(['2', '1']);
    expect(missingCharsOf(list, { facet: { ...EMPTY_FACET, hasMods: true } })).toEqual([]);
  });
});

describe('MOD 清單篩選', () => {
  const mods = [mod('a', '流萤'), mod('b', '流萤', { enabled: false }), mod('c', 'UI')];
  it('分類、啟用狀態、有更新、衝突', () => {
    expect(filterMods(mods, { category: '流萤' }).map((m) => m.id)).toEqual(['a', 'b']);
    expect(filterMods(mods, { filter: 'off' }).map((m) => m.id)).toEqual(['b']);
    expect(filterMods(mods, { filter: 'update', updates: new Map([['c', { hasUpdate: true }], ['a', { hasUpdate: false }]]) }).map((m) => m.id)).toEqual(['c']);
    expect(filterMods(mods, { filter: 'conflict', conflicts: new Map([['a', [{ path: 'c' }]]]) }).map((m) => m.id)).toEqual(['a']);
    expect(filterMods(mods, { category: ALL, facet: { ...EMPTY_FACET, hasMods: true }, visibleCatNames: new Set(['UI']) }).map((m) => m.id)).toEqual(['c']);
  });
});

describe('多選', () => {
  const list = ['a', 'b', 'c', 'd', 'e'].map((id) => ({ id }));
  it('點一下切換、Shift 選一整段', () => {
    let r = nextSelection(new Set(), list, 'b');
    expect([...r.selected]).toEqual(['b']);
    r = nextSelection(r.selected, list, 'd', { shift: true, anchor: r.anchor });
    expect([...r.selected].sort()).toEqual(['b', 'c', 'd']);
    r = nextSelection(r.selected, list, 'c');
    expect([...r.selected].sort()).toEqual(['b', 'd']);
  });
  it('重新掃描後拿掉不存在的；沒變時回傳同一個 Set', () => {
    const s = new Set(['a', 'x']);
    expect([...pruneSelection(s, list)]).toEqual(['a']);
    const same = new Set(['a']);
    expect(pruneSelection(same, list)).toBe(same);
  });
  it('只啟用這個：停用同分類其他啟用中的', () => {
    const mods = [mod('a', '流萤'), mod('b', '流萤', { enabled: false }), mod('c', '流萤'), mod('d', 'UI')];
    expect(soloPlan(mods, mods[1])).toEqual({ disable: ['a', 'c'], enable: ['b'] });
    expect(soloPlan(mods, mods[0])).toEqual({ disable: ['c'], enable: [] });
  });
});

describe('moveFocus', () => {
  it('格子裡上下左右，不超出範圍', () => {
    expect(moveFocus(-1, 'ArrowDown', 4, 10)).toBe(0);
    expect(moveFocus(0, 'ArrowDown', 4, 10)).toBe(4);
    expect(moveFocus(8, 'ArrowDown', 4, 10)).toBe(9);
    expect(moveFocus(2, 'ArrowUp', 4, 10)).toBe(0);
    expect(moveFocus(5, 'Home', 4, 10)).toBe(0);
    expect(moveFocus(5, 'End', 4, 10)).toBe(9);
    expect(moveFocus(0, 'ArrowLeft', 4, 0)).toBe(-1);
  });
});

describe('側欄偏好', () => {
  it('記住排序與「只看有 MOD」；壞掉或不認得的值用預設', () => {
    localStorage.removeItem('modhub.sidebar');
    expect(loadSidebarPrefs()).toEqual({ sort: 'release', hasMods: false });
    saveSidebarPrefs({ sort: 'mods', hasMods: true });
    expect(loadSidebarPrefs()).toEqual({ sort: 'mods', hasMods: true });
    localStorage.setItem('modhub.sidebar', '{"sort":"xx","hasMods":"1"}');
    expect(loadSidebarPrefs()).toEqual({ sort: 'release', hasMods: false });
    localStorage.setItem('modhub.sidebar', '{');
    expect(loadSidebarPrefs()).toEqual({ sort: 'release', hasMods: false });
  });
});

describe('啟用 / 停用後的選取與搜尋', () => {
  const at = (p) => ({ id: p, path: p });

  it('改了 DISABLED_ 前綴或搬到 mods_disabled，仍認得同一個 MOD', () => {
    const now = [at('D:\\Mods\\流萤\\DISABLED_A'), at('D:\\Mods\\流萤\\B')];
    const sel = pruneSelection(new Set(['D:\\Mods\\流萤\\A', 'D:\\Mods\\流萤\\DISABLED_B', 'D:\\Mods\\流萤\\Gone']), now);
    expect([...sel]).toEqual(now.map((m) => m.id));
    expect(followId('D:\\g\\plugin\\mods\\A', [at('D:\\g\\plugin\\mods_disabled\\A')])).toBe('D:\\g\\plugin\\mods_disabled\\A');
    expect(followId(null, now)).toBeNull();
  });

  it('搜尋會比對主程序給的英文名與繁簡寫法，且支援多關鍵字與排除語法', () => {
    const list = [
      { id: 'a', name: '泳装', category: '流萤', tags: ['拍照'], searchText: '泳装 流萤 流螢 firefly 泳裝' },
      { id: 'b', name: '舊版泳装', category: '流萤', tags: ['舊'], searchText: '舊版泳装 流萤 流螢 firefly' },
    ];
    expect(filterMods(list, { q: 'firefly' })).toHaveLength(2);
    expect(filterMods(list, { q: 'firefly #拍照' })).toHaveLength(1);
    expect(filterMods(list, { q: 'firefly -舊' }).map((m) => m.id)).toEqual(['a']);
    expect(matchesQuery('firefly swimsuit', 'firefly swim -old')).toBe(true);
    expect(matchesQuery('firefly old swimsuit', 'firefly -old')).toBe(false);
    expect(toggleTagToken('流螢', '拍照')).toBe('流螢 #拍照');
    expect(toggleTagToken('流螢 #拍照', '拍照')).toBe('流螢');
  });

  it('MOD 卡片排序：名稱、最近修改與已啟用優先', () => {
    const list = [
      { id: '1', name: 'B', enabled: false, mtime: 100 },
      { id: '2', name: 'A', enabled: true, mtime: 50, origin: { installedAt: 300 } },
      { id: '3', name: 'C', enabled: true, mtime: 200 },
    ];
    expect(sortMods(list, 'recent').map((m) => m.id)).toEqual(['2', '3', '1']);
    expect(sortMods(list, 'enabled').map((m) => m.id)).toEqual(['2', '3', '1']);
  });
});

describe('跳到指定 MOD 與標籤比對', () => {
  it('名稱裡的 -詞、#詞 不會變成排除或找標籤', () => {
    const list = [{ id: 'a', name: 'Kafka -Red #2', category: 'c', enabled: true }];
    expect(nameQuery('Kafka -Red #2')).toBe('Kafka Red 2');
    expect(filterMods(list, { q: nameQuery(list[0].name) })).toHaveLength(1);
  });
  it('有空白的標籤能用 chip 開關；完整的 #標籤 不會比到更長的標籤', () => {
    const list = [
      { id: 'a', name: 'A', category: 'c', enabled: true, tags: ['拍照'], searchText: '#拍照' },
      { id: 'b', name: 'B', category: 'c', enabled: true, tags: ['拍照用'], searchText: '#拍照用' },
      { id: 'c', name: 'C', category: 'c', enabled: true, tags: ['New Skin'], searchText: '#new skin' },
    ];
    const ids = (q) => filterMods(list, { q }).map((m) => m.id);
    expect(ids('#拍照')).toEqual(['a']);
    expect(ids('-#拍照')).toEqual(['b', 'c']);
    expect(ids('#拍')).toEqual(['a', 'b']); // 還沒打完：開頭比對
    const q = toggleTagToken('', 'New Skin');
    expect(q).toBe('#New_Skin');
    expect(ids(q)).toEqual(['c']);
    expect(toggleTagToken(q, 'New Skin')).toBe('');
  });
});

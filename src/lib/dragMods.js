/** 本機 MOD 卡片拖到左側分類：dataTransfer 用自己的格式，跟拖檔案安裝分開 */
export const MOD_MIME = 'application/x-modhub-mods';

export const hasMods = (e) => Array.from(e.dataTransfer?.types || []).includes(MOD_MIME);

/** 拖的是已選取的卡片 → 帶全部選取的；不然只帶這一張 */
export function dragPaths(m, selected, selectedMods) {
  return selected.has(m.id) && selectedMods.length ? selectedMods.map((x) => x.path) : [m.path];
}

export function readPaths(e) {
  try {
    const v = JSON.parse(e.dataTransfer.getData(MOD_MIME) || '[]');
    return Array.isArray(v) ? v.filter((p) => typeof p === 'string') : [];
  } catch {
    return [];
  }
}

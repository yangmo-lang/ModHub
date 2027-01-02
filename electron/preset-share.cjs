// 分享預設組合：匯出成一個 JSON 檔（每個 MOD 的位置、名稱與線上來源），別人匯入後看缺哪些、可以一鍵下載

const FORMAT = 1;
const cleanName = (n) => String(n || '').replace(/^DISABLED_/i, '');

/**
 * @param preset { name, enabled: [key] }
 * @param mods [{ key, name, category, origin }]（目前的 MOD，用來帶出來源）
 */
function buildShare(gameId, preset, mods, now = Date.now()) {
  const byKey = new Map([...(preset.wants || []), ...mods].map((m) => [m.key, m])); // 匯入後還沒裝的，來源照樣帶出去
  return {
    app: 'ModHub',
    kind: 'preset',
    format: FORMAT,
    gameId,
    name: preset.name,
    exportedAt: new Date(now).toISOString(),
    mods: preset.enabled.map((key) => {
      const m = byKey.get(key);
      const parts = key.split('/');
      const o = m?.origin;
      return {
        key,
        name: m?.name || cleanName(parts[parts.length - 1]),
        category: parts.length > 1 ? parts[0] : '',
        origin: o?.source && o?.modId ? { source: o.source, modId: String(o.modId), fileId: o.fileId || null, url: o.url || '', version: o.version || '', name: o.name || '' } : null,
      };
    }),
  };
}

function validateShare(data, gameId) {
  if (!data || data.app !== 'ModHub' || data.kind !== 'preset' || !Array.isArray(data.mods)) throw new Error('這不是 ModHub 匯出的預設組合');
  if (data.format !== FORMAT) throw new Error('不支援的組合檔版本，請更新 ModHub');
  if (data.gameId !== gameId) throw new Error(`這是其他遊戲（${data.gameId}）的組合，請切到那個遊戲再匯入`);
  return data;
}

/**
 * 對照本機的 MOD
 * @returns [{ ...shared, status: 'have' | 'download' | 'missing', localKey, localName }]
 *   have：本機有（先比線上來源，再比位置，最後比名稱）；download：沒有但知道來源；missing：沒有也不知道來源
 */
function matchShare(share, mods, charOf = () => null) {
  // 不同角色常有同名的造型（Swimsuit）：兩邊都認得出角色、或都有線上來源而且不同，就不是同一個
  const folder = (x) => x.category || String(x.key || '').split('/').slice(0, -1).join('/');
  const sameMod = (s, m) => {
    const [a, b] = [charOf(folder(s)), charOf(folder(m))];
    if (a && b && String(a) !== String(b)) return false;
    return !(s.origin?.modId && m.origin?.modId) || (s.origin.source === m.origin.source && String(s.origin.modId) === String(m.origin.modId));
  };
  const fileOf = (x) => `${x.origin?.source}:${x.origin?.modId}:${x.origin?.fileId || ''}`;
  const wanted = new Set(share.mods.filter((s) => s.origin?.fileId).map(fileOf));
  const byOrigin = new Map();
  const byKey = new Map();
  const byName = new Map();
  for (const m of mods) {
    if (m.origin?.source && m.origin?.modId) {
      const k = `${m.origin.source}:${m.origin.modId}`;
      byOrigin.set(k, [...(byOrigin.get(k) || []), m]);
    }
    byKey.set(m.key.toLowerCase(), m);
    const n = cleanName(m.name).toLowerCase();
    byName.set(n, [...(byName.get(n) || []), m]);
  }
  return share.mods.map((s) => {
    // 同一個網頁可能裝了好幾個造型：先比檔案；只裝了一個時，檔案不同（版本不一樣）也算有
    const page = (s.origin && byOrigin.get(`${s.origin.source}:${s.origin.modId}`)) || [];
    const hit = page.find((m) => s.origin.fileId && String(m.origin.fileId || '') === String(s.origin.fileId))
      || (page.length === 1 && !(page[0].origin.fileId && wanted.has(fileOf(page[0]))) && page[0]) // 裝的那個是組合裡的另一項：這一項還是沒有
      || byKey.get(String(s.key).toLowerCase())
      || (byName.get(cleanName(s.name).toLowerCase()) || []).find((m) => sameMod(s, m));
    if (hit) return { ...s, status: 'have', localKey: hit.key, localName: hit.name };
    return { ...s, status: s.origin ? 'download' : 'missing', localKey: null, localName: null };
  });
}

/** 匯入後組合要記的鍵：本機有的用本機的位置，其他照原本的（裝好後如果位置一樣就對得上） */
function presetKeys(matched) {
  return [...new Set(matched.map((m) => m.localKey || m.key))].sort();
}

/** 還沒裝的：記下來源，裝好後才對得上（資料夾名稱通常和分享的人不一樣） */
const wantsOf = (matched) => matched.filter((m) => !m.localKey).map((m) => ({ key: m.key, name: m.name, category: m.category, ...(m.origin && { origin: m.origin }) }));

const safeFileName = (s) => String(s).replace(/[<>:"/\\|?*\x00-\x1f]/g, '_').slice(0, 60) || 'preset';

module.exports = { FORMAT, buildShare, validateShare, matchShare, presetKeys, wantsOf, safeFileName };

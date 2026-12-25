// 抽卡紀錄比卡池舊：紀錄更新之後又開了新卡池，已墊可能不準。只讀已經有的快取（圖鑑卡池、卡池歷史、戰績），不連網
const { normalizeName, toTw } = require('../characters.cjs');
const visual = require('./visual.cjs');

const UP_TYPES = new Set(['角色卡池', '復刻卡池', '聯動卡池']); // 圖鑑快取的 type；「贈送」、武器池不算
const TOP = new Set(['5', '6', 'S']);
const norm = (s) => normalizeName(toTw(String(s || '')));

/**
 * @param updatedAt 抽卡紀錄更新時間
 * @param uid 抽卡帳號的 uid：戰績是同一個帳號才能拿來比
 * @param codex 圖鑑快取（preview.pools、sections）
 * @param banners bannerhistory 快取的 pools（星鐵 / 絕區零 / 原神，有完整歷史；舊版沒有 kind）
 * @param record 戰績快取
 * @returns { newest: 最近一次開池時間, owned: [已經有、但紀錄更新時還沒出過的 UP 角色] } | null（沒有新卡池）
 */
function poolGap({ updatedAt, uid, codex, banners = [], record, now = Date.now() }) {
  if (!updatedAt) return null;
  const listed = (codex?.preview?.pools || []).filter((p) => p?.start && !p.unannounced)
    .map((p) => ({ start: p.start, end: p.end, up: UP_TYPES.has(p.type), gift: p.type === '贈送', chars: (p.items || []).map((x) => ({ id: x.id, name: x.name })) }));
  const kinds = visual.hasPoolKinds(banners);
  const history = banners.filter((p) => p?.start)
    .map((p) => ({ start: p.start, end: p.end, up: kinds && visual.isUpPool(p), gift: kinds && !visual.isUpPool(p), chars: p.characters || [] }));
  const names = (p) => p.chars.map((c) => norm(c.name)).sort().join('|');
  // 圖鑑快取沒記自選這類名單，會寫成一般角色池：和卡池歷史對得上時以歷史為準
  const picks = new Set(history.filter((p) => p.gift).map((p) => `${p.start}|${names(p)}`));
  const all = [...listed, ...history];
  const fresh = all.filter((p) => p.up && p.start > updatedAt && p.start <= now && !picks.has(`${p.start}|${names(p)}`));
  if (!fresh.length) return null;

  const same = (c, x) => (x.id && String(x.id) === String(c.id)) || visual.matchesUp(c.name, [norm(x.name)]);
  const inPool = (c, p) => p.chars.some((x) => same(c, x));
  const release = new Map((codex?.sections || []).filter((s) => s.kind === 'character').flatMap((s) => (s.items || []).map((x) => [String(x.id), x.release])));
  /** 紀錄更新時還沒出過的角色：復刻的可能是很久以前抽的，不能說紀錄漏了；看不出來就不講 */
  const debuted = (c) => {
    if (banners.length) return all.filter((p) => inPool(c, p)).every((p) => p.start > updatedAt);
    return release.get(String(c.id)) > updatedAt;
  };
  const gifted = (c) => all.some((p) => p.gift && (p.end || Infinity) > updatedAt && inPool(c, p));
  const mine = uid && String(record?.role?.uid) === String(uid) ? record.characters || [] : [];
  const owned = mine
    .filter((c) => TOP.has(String(c.rarity).toUpperCase()) && fresh.some((p) => inPool(c, p)) && debuted(c) && !gifted(c))
    .map((c) => c.name);
  return { newest: Math.max(...fresh.map((p) => p.start)), owned: [...new Set(owned)] };
}

module.exports = { poolGap };

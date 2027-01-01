// Nexus Mods
//  瀏覽 / 搜尋 / 檔案清單：v2 GraphQL（不需登入）
//  下載：v1 download_link，需要使用者自己的 API 金鑰
//    - Premium 會員：可直接取得下載連結
//    - 免費會員：Nexus 規定要從網頁按「Mod Manager Download」，產生 nxm:// 連結（含 key/expires）才能下載
const { fetchJson, INTERACTIVE } = require('../net.cjs');

const GQL = 'https://api.nexusmods.com/v2/graphql';
const V1 = 'https://api.nexusmods.com/v1';
const DOMAINS = { SRMI: 'honkaistarrail', WWMI: 'wutheringwaves', ZZMI: 'zenlesszonezero', EFMI: 'arknightendfield', GIMI: 'genshinimpact' };
const SORTS = { new: { createdAt: { direction: 'DESC' } }, updated: { updatedAt: { direction: 'DESC' } }, popular: { endorsements: { direction: 'DESC' } } };
const PAGE = 20;

const gameIdCache = {};

/**
 * 保留 status / cause：離線快取與更新檢查才認得出是暫時性的錯誤，不會說成「可能已下架」
 * 只給 gql 用。這裡的 403 是整個網站擋下連線（防護、限制），不是某個 MOD 有問題，所以標 temporary；
 * 下載連結（downloadLink）的 401 / 403 是金鑰或連結的問題，不經過這裡
 */
function friendly(e) {
  const make = (message) => Object.assign(new Error(message), { status: e.status, cause: e });
  if (e?.status === 429) return make('Nexus 查詢太頻繁，請稍等一下再試');
  if (e?.status === 401 || e?.status === 403) return Object.assign(make(`Nexus 拒絕連線（HTTP ${e.status}），請稍後再試`), e.status === 403 && { temporary: true });
  if (e?.status >= 500) return make(`Nexus 伺服器暫時異常（HTTP ${e.status}），請稍後再試`);
  // 回來的是網頁不是資料（維護頁、人機驗證）：和 GameBanana 一樣當成暫時性錯誤
  if (e?.name === 'SyntaxError') return Object.assign(make(e.message), { status: 503 });
  return e;
}

async function gql(query, variables, retry) {
  let r;
  try {
    r = await fetchJson(GQL, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ query, variables }), retry: { retryPost: true, ...retry } });
  } catch (e) { throw friendly(e); }
  if (r.errors?.length) throw new Error(`Nexus：${r.errors[0].message}`);
  return r.data;
}

async function gameIdFor(domain) {
  if (!gameIdCache[domain]) {
    gameIdCache[domain] = gql('query($d:String!){ game(domainName:$d){ id } }', { d: domain })
      .then((d) => {
        if (!d?.game?.id) throw new Error('Nexus 回應的格式和預期不同，讀不到遊戲編號');
        return String(d.game.id);
      })
      .catch((e) => { delete gameIdCache[domain]; throw e; });
  }
  return gameIdCache[domain];
}

function stripBbcode(s) {
  return String(s || '')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/\[url=([^\]]+)\]([\s\S]*?)\[\/url\]/gi, '$2 ($1)')
    .replace(/\[img\][\s\S]*?\[\/img\]/gi, '')
    .replace(/\[\/?[a-z*]+(=[^\]]*)?\]/gi, '')
    .replace(/<[^>]+>/g, '')
    .replace(/&#92;/g, '\\')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#0?39;/g, "'")
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

const FIELDS = 'modId name summary version pictureUrl thumbnailUrl adultContent author updatedAt createdAt downloads endorsements modCategory { name }';

/** 格式對不上時要講出來，不要丟「Cannot read properties of undefined」 */
function nodesOf(d) {
  if (Array.isArray(d?.mods?.nodes)) return d.mods.nodes;
  throw new Error('Nexus 回應的格式和預期不同，讀不到資料（網站可能改版，請更新 ModHub）');
}

function normalize(n, domain) {
  return {
    source: 'nexus',
    id: String(n.modId),
    name: n.name,
    author: n.author || '',
    thumb: n.thumbnailUrl || n.pictureUrl || null,
    url: `https://www.nexusmods.com/${domain}/mods/${n.modId}`,
    updatedAt: Date.parse(n.updatedAt || n.createdAt) || 0,
    likes: n.endorsements || 0,
    downloads: n.downloads || 0,
    adult: Boolean(n.adultContent),
    category: n.modCategory?.name || '',
    version: n.version || '',
    summary: n.summary || '',
  };
}

async function list(gameId, { sort = 'new', page = 1, search = '' } = {}) {
  const domain = DOMAINS[gameId];
  if (!domain) throw new Error('Nexus 沒有這個遊戲');
  const filter = { gameDomainName: [{ value: domain, op: 'EQUALS' }] };
  if (search.trim()) filter.nameStemmed = [{ value: search.trim(), op: 'MATCHES' }];
  const d = await gql(
    `query($f: ModsFilter, $s: [ModsSort!], $o: Int, $c: Int) { mods(filter: $f, sort: $s, offset: $o, count: $c) { totalCount nodes { ${FIELDS} } } }`,
    { f: filter, s: [SORTS[sort] || SORTS.new], o: (page - 1) * PAGE, c: PAGE },
    INTERACTIVE,
  );
  const items = nodesOf(d).map((n) => normalize(n, domain));
  return { items, total: d.mods.totalCount, hasMore: page * PAGE < d.mods.totalCount };
}

// Nexus 的掃毒狀態（VirusScanStatus）→ 畫面用的；沒列到的（查詢出錯、以後新增的）不顯示，不要猜
const SCAN = {
  VERIFIED: 'clean', MANUALLY_VERIFIED: 'clean', INTERNALLY_VERIFIED: 'internal', PARTIAL: 'partial', TOO_LARGE: 'unscanned', NOT_SCANNED: 'unscanned',
  QUEUED: 'pending', WAITING_REPORT: 'pending', QUARANTINED: 'quarantined',
};
const reportUrl = (u) => (/^https:\/\/www\.virustotal\.com\//.test(u || '') ? u : '');

/** 被隔離或還在掃的檔案 Nexus 不開放下載：回傳要告訴使用者的話，可以下載就是空字串 */
function scanBlock(f) {
  if (f?.scan === 'quarantined') return `「${f.name}」沒通過 Nexus 的掃毒，已被隔離，等 Nexus 人工檢查過才能下載`;
  if (f?.scan === 'pending') return `「${f.name}」還在 Nexus 掃毒，晚點再下載`;
  return '';
}

async function details(gameId, modId) {
  const domain = DOMAINS[gameId];
  const gid = await gameIdFor(domain);
  const d = await gql(
    `query($f: ModsFilter, $m: ID!, $g: ID!) {
      mods(filter: $f) { nodes { ${FIELDS} description } }
      modFiles(modId: $m, gameId: $g) { fileId name version category sizeInBytes date description primary scannedV2 reportLink }
    }`,
    { f: { gameId: [{ value: gid, op: 'EQUALS' }], modId: [{ value: String(modId), op: 'EQUALS' }] }, m: String(modId), g: gid },
  );
  const n = nodesOf(d)[0];
  if (!n) throw new Error('找不到這個 Nexus MOD');
  const base = normalize(n, domain);
  const files = (d.modFiles || [])
    .filter((f) => !['ARCHIVED', 'REMOVED', 'DELETED'].includes(f.category))
    .sort((a, b) => (b.primary || 0) - (a.primary || 0) || b.date - a.date)
    .map((f) => ({
      id: String(f.fileId),
      name: f.name,
      size: Number(f.sizeInBytes) || 0,
      date: (f.date || 0) * 1000,
      description: stripBbcode(f.description),
      version: f.version || '',
      category: f.category,
      scan: SCAN[f.scannedV2] || '',
      scanUrl: reportUrl(f.reportLink),
      pageUrl: `https://www.nexusmods.com/${domain}/mods/${modId}?tab=files&file_id=${f.fileId}`,
    }));
  return { ...base, domain, images: [n.pictureUrl].filter(Boolean), description: stripBbcode(n.description || n.summary), files };
}

async function validateKey(apiKey) {
  const r = await fetchJson(`${V1}/users/validate.json`, { headers: { apikey: apiKey } });
  return { name: r.name, premium: Boolean(r.is_premium) };
}

/** 取得實際下載網址；免費會員要帶 nxm 連結裡的 key / expires */
async function downloadLink(domain, modId, fileId, apiKey, nxm) {
  const qs = nxm?.key && nxm.expires ? `?key=${encodeURIComponent(nxm.key)}&expires=${encodeURIComponent(nxm.expires)}` : '';
  const r = await fetchJson(`${V1}/games/${domain}/mods/${modId}/files/${fileId}/download_link.json${qs}`, { headers: { apikey: apiKey } });
  if (!Array.isArray(r) || !r[0]?.URI) throw new Error('Nexus 沒有回傳下載連結');
  return r[0].URI;
}

async function fileInfo(domain, modId, fileId, apiKey) {
  return fetchJson(`${V1}/games/${domain}/mods/${modId}/files/${fileId}.json`, { headers: { apikey: apiKey } });
}

/** nxm://<domain>/mods/<modId>/files/<fileId>?key=..&expires=..（key / expires 不一定有） */
function parseNxm(link) {
  const m = /^nxm:\/\/([^/]+)\/mods\/(\d+)\/files\/(\d+)\/?(?:\?(.*))?$/i.exec(String(link || '').trim());
  if (!m) return null;
  const q = new URLSearchParams(m[4] || '');
  return { domain: m[1].toLowerCase(), modId: m[2], fileId: m[3], key: q.get('key'), expires: q.get('expires') };
}

function gameIdForDomain(domain) {
  return Object.keys(DOMAINS).find((k) => DOMAINS[k] === domain) || null;
}

module.exports = { DOMAINS, list, details, scanBlock, validateKey, downloadLink, fileInfo, parseNxm, gameIdForDomain, stripBbcode };

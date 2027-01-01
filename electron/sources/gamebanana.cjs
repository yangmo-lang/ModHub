// GameBanana（apiv11，公開 API，不需登入）
const { fetchJson, INTERACTIVE } = require('../net.cjs');

const API = 'https://gamebanana.com/apiv11';
const GAME_IDS = { SRMI: 18366, WWMI: 20357, ZZMI: 19567, EFMI: 21842, GIMI: 8552 };
// 瀏覽用 Mod/Index：Subfeed 的 default 是最近活躍流，並不是熱門排行
const SORTS = { new: 'Generic_Newest', updated: 'Generic_LatestUpdated', popular: 'Generic_MostLiked', downloads: 'Generic_MostDownloaded' };
const SEARCH_SORTS = { match: 'best_match', new: 'date', updated: 'date', popular: 'popularity', downloads: 'popularity' };

function imageUrl(img, size = '530') {
  if (!img) return null;
  const f = img[`_sFile${size}`] || img._sFile;
  return f ? `${img._sBaseUrl}/${f}` : null;
}

function stripHtml(html) {
  return String(html || '')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/(p|div|li|h\d)>/gi, '\n')
    .replace(/<[^>]+>/g, '')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#0?39;/g, "'")
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

/** 網路與伺服器錯誤換成看得懂的話；保留 status / cause，離線快取才認得出是暫時性的錯誤 */
function friendly(e) {
  const make = (message, extra) => Object.assign(new Error(message), { status: e.status, cause: e }, extra);
  if (e.timeout) return e;
  if (e.status === 429) return make('GameBanana 暫時限制請求次數（HTTP 429），請等一下再試');
  if (e.status === 404) return make('GameBanana 上找不到這個項目（HTTP 404），可能已被刪除或隱藏');
  if (e.status >= 500) return make(`GameBanana 伺服器暫時出錯（HTTP ${e.status}），請稍後再試`);
  if (e.status) return e;
  // 回來的是網頁不是資料（維護頁、人機驗證）：當成暫時性錯誤
  if (e.name === 'SyntaxError') return make('GameBanana 回傳的不是資料（可能在維護或要求人機驗證），請稍後再試', { status: 503 });
  return make(`連不上 GameBanana，請檢查網路（${e.message}）`);
}
const get = async (url, retry) => { try { return await fetchJson(url, { retry }); } catch (e) { throw friendly(e); } };

// 格式對不上時要講出來：默默當成空列表會顯示「沒有結果」，還會把上次存的列表蓋掉
const changed = () => new Error('GameBanana 回應的格式和預期不同，讀不到資料（網站可能改版，請更新 ModHub）');
function records(r) {
  if (Array.isArray(r?._aRecords)) return r._aRecords;
  if (r?._aMetadata?._nRecordCount === 0) return [];
  throw changed();
}

function normalize(r) {
  const imgs = r._aPreviewMedia?._aImages || [];
  return {
    source: 'gamebanana',
    id: String(r._idRow),
    name: r._sName,
    author: r._aSubmitter?._sName || '',
    authorId: r._aSubmitter?._idRow ? String(r._aSubmitter._idRow) : '',
    authorAvatar: r._aSubmitter?._sAvatarUrl || '',
    addedAt: (r._tsDateAdded || 0) * 1000,
    thumb: imageUrl(imgs[0], '530') || imageUrl(imgs[0], '220'),
    url: r._sProfileUrl,
    // 最近更新排序看的是 _tsDateUpdated；取三者最新時間，卡片日期才會與排序一致
    updatedAt: Math.max(r._tsDateUpdated || 0, r._tsDateModified || 0, r._tsDateAdded || 0) * 1000,
    likes: r._nLikeCount || 0,
    views: r._nViewCount || 0,
    adult: Boolean(r._bHasContentRatings) || r._sInitialVisibility === 'hide',
    category: r._aSubCategory?._sName || r._aRootCategory?._sName || '',
    rootCategory: r._aRootCategory?._sName || '',
    version: r._sVersion || '',
  };
}

async function list(gameId, { sort = 'new', page = 1, search = '' } = {}) {
  const gid = GAME_IDS[gameId];
  if (!gid) throw new Error('GameBanana 沒有這個遊戲');
  let url;
  if (search.trim()) {
    const order = SEARCH_SORTS[sort] || 'best_match';
    url = `${API}/Util/Search/Results?_sModelName=Mod&_sOrder=${order}&_idGameRow=${gid}&_sSearchString=${encodeURIComponent(search.trim())}&_nPage=${page}`;
  } else {
    url = `${API}/Mod/Index?_nPerpage=15&_nPage=${page}&_sSort=${SORTS[sort] || 'Generic_Newest'}&_aFilters[Generic_Game]=${gid}`;
  }
  // 列表的 403 是網站擋下連線，不是某個 MOD 有問題：可以先顯示上次的列表。單一 MOD 的 403 可能是作者設為私人，不算暫時性
  const r = await get(url, INTERACTIVE).catch((e) => { throw e.status === 403 ? Object.assign(e, { temporary: true }) : e; });
  const items = records(r).filter((x) => !x._sModelName || x._sModelName === 'Mod').map(normalize);
  return { items, hasMore: r._aMetadata ? !r._aMetadata._bIsComplete : items.length > 0, total: r._aMetadata?._nRecordCount ?? null };
}

const fileOf = (f) => ({
  id: String(f._idRow),
  name: f._sFile,
  size: f._nFilesize || 0,
  date: (f._tsDateAdded || 0) * 1000,
  description: f._sDescription || '',
  version: f._sVersion || '',
  md5: f._sMd5Checksum || '',
  scan: f._sAvResult || '',
  downloadUrl: f._sDownloadUrl,
});

async function details(modId) {
  const p = await get(`${API}/Mod/${encodeURIComponent(modId)}/ProfilePage`);
  if (!p?._idRow) throw changed();
  const base = normalize({ ...p, _aSubCategory: p._aCategory, _aRootCategory: p._aSuperCategory });
  return {
    ...base,
    // 貼網址開的可能是別款遊戲的 MOD：讓畫面擋得下來
    game: p._aGame ? { id: Object.keys(GAME_IDS).find((k) => GAME_IDS[k] === p._aGame._idRow) || null, name: p._aGame._sName || '' } : null,
    adult: base.adult || Boolean(p._aContentRatings && Object.keys(p._aContentRatings).length),
    contentRatings: p._aContentRatings ? Object.values(p._aContentRatings) : [],
    images: (p._aPreviewMedia?._aImages || []).map((i) => imageUrl(i, '800') || imageUrl(i, '530')).filter(Boolean),
    description: stripHtml(p._sText),
    downloads: p._nDownloadCount || 0,
    files: (p._aFiles || []).map(fileOf),
    // 作者封存的舊檔案：不提供下載，只用來認出使用者裝的是哪一個
    archived: (p._aArchivedFiles || []).map(fileOf),
  };
}

/** 某個作者在這個遊戲的 MOD（新到舊） */
async function byAuthor(gameId, authorId, { page = 1, perPage = 15 } = {}) {
  const gid = GAME_IDS[gameId];
  if (!gid) throw new Error('GameBanana 沒有這個遊戲');
  const id = encodeURIComponent(String(authorId));
  const r = await get(`${API}/Mod/Index?_nPerpage=${perPage}&_nPage=${page}&_sSort=Generic_Newest&_aFilters[Generic_Submitter]=${id}&_aFilters[Generic_Game]=${gid}`, INTERACTIVE);
  const items = records(r).map(normalize);
  return { items, hasMore: r._aMetadata ? !r._aMetadata._bIsComplete : false, total: r._aMetadata?._nRecordCount ?? null };
}

/**
 * 作者資料（Member ProfilePage）。欄位名稱依 apiv11 慣例，取不到的就留空，
 * 呼叫端要能接受只有名字的結果。
 */
function normalizeMember(p, id) {
  p = p || {};
  const roles = [];
  for (const x of [p._sUserTitle, p._sHonoraryTitle]) if (x && !roles.includes(x)) roles.push(String(x));
  const levels = Array.isArray(p._aClearanceLevels) ? p._aClearanceLevels : [];
  for (const x of levels) if (typeof x === 'string' && x && !roles.includes(x)) roles.push(x);
  const avatar = p._sAvatarUrl || p._sUpicUrl || '';
  return {
    id: String(p._idRow || id || ''),
    name: p._sName || '',
    avatar,
    title: p._sUserTitle || '',
    honorary: p._sHonoraryTitle || '',
    roles,
    online: Boolean(p._bIsOnline),
    joinedAt: (p._tsJoinDate || 0) * 1000,
    location: p._sLocation || '',
    url: p._sProfileUrl || (id ? `https://gamebanana.com/members/${encodeURIComponent(String(id))}` : ''),
  };
}

async function member(memberId) {
  const p = await get(`${API}/Member/${encodeURIComponent(String(memberId))}/ProfilePage`);
  return normalizeMember(p, memberId);
}

/** 只查更新時間與版本（檢查本機 MOD 有沒有更新用，比 ProfilePage 輕很多） */
async function info(modId) {
  const r = await get(`${API}/Mod/${encodeURIComponent(modId)}?_csvProperties=_sName,_tsDateModified,_tsDateUpdated,_tsDateAdded,_sVersion`);
  return { name: r._sName || '', updatedAt: Math.max(r._tsDateUpdated || 0, r._tsDateModified || 0, r._tsDateAdded || 0) * 1000, version: r._sVersion || '' };
}

module.exports = { GAME_IDS, list, details, info, byAuthor, member, normalizeMember, stripHtml };

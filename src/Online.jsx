import { locale } from './i18n/index.js';
import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { api, errText, fmtSize } from './common.jsx';
import { useDialog } from './lib/useDialog.js';
import { pressable } from './lib/a11y.js';
import { useJobs } from './lib/jobsStore.js';
import { useZhName } from './lib/zhNames.js';

const fmtDate = (t) => (t ? new Date(t).toLocaleDateString(locale()) : '');
const SOURCES = [['gamebanana', 'GameBanana'], ['nexus', 'Nexus Mods']];
const AUTO_TR_KEY = 'modhub.autoTranslate';
const HIDE_INSTALLED_KEY = 'modhub.hideInstalled';
const LANG_NAME = { en: '英文', ja: '日文', ko: '韓文', ru: '俄文', es: '西班牙文', pt: '葡萄牙文', fr: '法文', de: '德文', vi: '越南文', th: '泰文', id: '印尼文' };
const SORTS_GB = [['new', '最新上傳'], ['updated', '最近更新'], ['popular', '熱門（最多讚）'], ['downloads', '最多下載']];
const SORTS_GB_SEARCH = [['match', '最相符'], ['new', '最新上傳'], ['popular', '熱門']];
const SORTS_NX = [['new', '最新上傳'], ['updated', '最近更新'], ['popular', '熱門']];

// 隱藏成人內容後一頁常只剩幾個：這次載入看得到的不到 MIN_VISIBLE 個就接著抓下一頁，最多連抓 MAX_PAGES 頁
const MIN_VISIBLE = 12;
const MAX_PAGES = 4;
/** 從第 p 頁開始抓，抓到夠看為止；fetchPage(p) → { items, hasMore, stale?… }，回傳合併後的結果與最後一頁的頁碼 */
export async function loadEnough(fetchPage, p, showAdult, hideInstalled = false) {
  const first = await fetchPage(p);
  let items = first.items;
  let hasMore = first.stale ? false : Boolean(first.hasMore);
  let last = p;
  const isShown = (x) => (showAdult || !x.adult) && (!hideInstalled || !x.installed || x.hasUpdate);
  const shown = () => items.filter(isShown).length;
  while ((!showAdult || hideInstalled) && hasMore && shown() < items.length && shown() < MIN_VISIBLE && last - p + 1 < MAX_PAGES) {
    let r;
    try { r = await fetchPage(last + 1); } catch { break; } // 後面的頁抓不到就先顯示已有的，按「載入更多」可再試
    if (r.stale) break;
    last += 1;
    items = [...items, ...r.items.filter((x) => !items.some((y) => y.id === x.id))];
    hasMore = Boolean(r.hasMore);
  }
  return { ...first, items, hasMore, page: last };
}

// 收藏的更新檢查結果在 App 開著時記 10 分鐘：切分頁再回來不重查，「有更新」也不會看一眼就沒了
const FAV_TTL = 10 * 60000;
const favCache = new Map(); // gameId → { at, news, unseen, running }
export const resetFavCache = () => favCache.clear();
const favKey = (x) => `${x.source}:${x.id}`;

/** 同一款遊戲同時只跑一輪檢查，切走再回來接著等同一輪 */
function checkFavs(gameId) {
  let c = favCache.get(gameId);
  if (!c) favCache.set(gameId, (c = { at: 0, news: new Set(), unseen: false, running: null }));
  c.running ||= api.favMods(gameId).then((list) => {
    // 10 分鐘內重查要留著之前標到的：那些已經記為看過，後端不會再說它是新的
    if (Date.now() - c.at >= FAV_TTL) c.news.clear();
    for (const x of list) if (x.hasNew) c.news.add(favKey(x));
    c.at = Date.now();
    c.unseen = true;
  }).finally(() => { c.running = null; });
  return c;
}

/** 已安裝且裝的就是最新版（或卡片已經標了「有更新」）時，不再另外掛一個「有更新」 */
const newBadge = (x) => Boolean(x.hasNew && !(x.installed && (x.hasUpdate || x.installed.updatedAt >= x.updatedAt - 60000)));
const needsLook = (x) => newBadge(x) || Boolean(x.installed && x.hasUpdate);
/** 有更新的排最前面，其餘維持原順序 */
const arrangeFavs = (list, news) => list
  .map((x) => (news?.has(favKey(x)) ? { ...x, hasNew: true } : x))
  .sort((a, b) => needsLook(b) - needsLook(a));

/** 下載清單裡的工作裝好了：把列表 / 詳細資料上同一個 MOD 標成已安裝（不用重新整理） */
export function markInstalled(it, job) {
  if (!it || job?.status !== 'done' || !job.meta || it.source !== job.source || String(it.id) !== String(job.modId)) return it;
  const parts = String(job.installedPath || '').split(/[\\/]/);
  const { updatedAt, fileId, version } = job.meta;
  const mine = {
    path: job.installedPath, name: parts.at(-1), category: parts.at(-2), loader: job.installedLoader, updatedAt, fileId, version,
    hasUpdate: Boolean(it.updatedAt && updatedAt && it.updatedAt > updatedAt + 60000),
  };
  // 同一頁裝的其他檔案還在；取代的那一個換成新的
  const installs = [...(it.installs || []).filter((x) => x.path !== job.installedPath && x.path !== job.replacePath), mine];
  const installed = installs.find((x) => x.hasUpdate) || mine;
  return { ...it, installed, installs, hasUpdate: installed.hasUpdate };
}
function useInstalledJobs(gameId, apply) {
  const ref = useRef(apply);
  ref.current = apply;
  useEffect(() => api.onJobUpdate?.((job) => {
    if (job.status === 'done' && job.gameId === gameId) ref.current((it) => markInstalled(it, job));
  }), [gameId]);
}

const NEXUS_DOMAINS = { SRMI: 'honkaistarrail', WWMI: 'wutheringwaves', ZZMI: 'zenlesszonezero', EFMI: 'arknightendfield', GIMI: 'genshinimpact' };
const NEXUS_GAME_NAME = { honkaistarrail: '星鐵', wutheringwaves: '鳴潮', zenlesszonezero: '絕區零', arknightendfield: '終末地', genshinimpact: '原神' };

/** GameBanana 的 MOD 網址 → 編號；不是網址就回空字串 */
export const modLinkId = (text) => /^(?:https?:\/\/)?(?:www\.)?gamebanana\.com\/mods\/(?:download\/)?(\d+)/i.exec(String(text).trim())?.[1] || '';

/** GameBanana 或 Nexus Mods 的網址 → { source, id }；不是網址回 null */
export function modLinkInfo(text) {
  const s = String(text || '').trim();
  const gb = modLinkId(s);
  if (gb) return { source: 'gamebanana', id: gb };
  const nx = /^(?:https?:\/\/)?(?:www\.|next\.)?nexusmods\.com\/(?:games\/)?([a-z0-9]+)\/mods\/(\d+)/i.exec(s);
  if (nx) return { source: 'nexus', id: nx[2], domain: nx[1].toLowerCase() };
  return null;
}

/** MOD 網站上的名稱多半是英文：搜尋字裡的角色中文名換成英文名（長的先換，避免被較短的名字搶走） */
export function toSearchTerm(text, characters = []) {
  const pairs = characters.flatMap((c) => (c.en ? [c.nameTw, c.name].filter((n) => n && n.length > 1 && n !== c.en).map((n) => [n, c.en]) : []))
    .sort((a, b) => b[0].length - a[0].length);
  let out = String(text || '').trim();
  for (const [zh, en] of pairs) out = out.split(zh).join(` ${en} `);
  return out.replace(/\s+/g, ' ').trim();
}

export default function Online({ gameId, characters, showAdult, setShowAdult, showToast, seed, memo, onShowInstalled, onOpenSettings, onOpenJobs }) {
  // memo：切到別的分頁再回來，搜尋條件還在（只記條件，列表重抓才會有最新的「已安裝」）
  const saved = useRef(memo?.current?.gameId === gameId ? memo.current : null).current;
  const [source, setSource] = useState(saved?.source || 'gamebanana');
  const [sort, setSort] = useState(saved?.sort || 'new');
  const [search, setSearch] = useState(saved?.search || '');
  const [query, setQuery] = useState(saved?.query || '');
  const [charId, setCharId] = useState(saved?.charId || '');
  const searchRef = useRef(null);
  const [page, setPage] = useState(1);
  const [items, setItems] = useState([]);
  const [hasMore, setHasMore] = useState(false);
  const [total, setTotal] = useState(null);
  const [stale, setStale] = useState(null); // 網路讀不到、改顯示上次存下來的列表：{ at, error }
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [moreError, setMoreError] = useState(''); // 「載入更多」失敗：已經看到的列表要留著
  const [detail, setDetail] = useState(null); // { id, data?, loading, error }
  const [view, setView] = useState(saved?.view || 'browse'); // browse | favs | authors
  useEffect(() => { if (memo) memo.current = { gameId, source, sort, search, query, charId, view }; });
  const [favKeys, setFavKeys] = useState({ mods: [], authors: [] });
  const [favState, setFavState] = useState(null); // { gameId, list, checking, error, checkError }
  const [favQ, setFavQ] = useState('');
  const [favOnlyNew, setFavOnlyNew] = useState(false);
  const [favOnlyUninstalled, setFavOnlyUninstalled] = useState(false);
  const favRun = useRef(0); // 換遊戲、離開收藏頁或按重新整理之後，較慢回來的舊回應丟掉
  const feedRun = useRef(0); // 追蹤作者也一樣：舊回應蓋上來的話，會把別款遊戲的 MOD 裝進目前這一款
  const [feed, setFeed] = useState(null);
  const [author, setAuthor] = useState(null); // 正在看的作者 { id, name, avatar }
  const listTop = useRef(null); // 去看作者之前捲到哪裡：{ gameId, view, top }
  const openAuthor = (a) => {
    if (!a?.id) return;
    if (!author) listTop.current = { gameId, view, top: document.querySelector('.online-body')?.scrollTop || 0 };
    setDetail(null);
    setAuthor({ id: String(a.id), name: a.name || '', avatar: a.avatar || '' });
  };
  useLayoutEffect(() => {
    if (author || !listTop.current) return;
    const at = listTop.current;
    listTop.current = null;
    const body = document.querySelector('.online-body');
    if (body && at.gameId === gameId && at.view === view) body.scrollTop = at.top;
  }, [author]); // eslint-disable-line react-hooks/exhaustive-deps
  // 詳細資料也要關：還開著的話，下載會裝到切過去的那一款
  useEffect(() => { setDetail(null); setAuthor(null); setFavQ(''); setFavOnlyNew(false); setFavOnlyUninstalled(false); }, [gameId]);
  useInstalledJobs(gameId, (mark) => {
    setItems((l) => l.map(mark));
    setFeed((f) => (f ? { ...f, items: f.items.map(mark) } : f));
    setFavState((f) => (f?.list ? { ...f, list: f.list.map(mark) } : f));
    setDetail((cur) => (cur ? { ...cur, item: mark(cur.item), data: cur.data && mark(cur.data) } : cur));
  });
  const refreshKeys = useCallback(() => {
    const g = gameId;
    return api.favKeys?.(g).then((k) => { if (g === gameRef.current) setFavKeys(k); }).catch(() => {});
  }, [gameId]);
  useEffect(() => { refreshKeys(); }, [refreshKeys]);
  /** 先畫存好的清單，再到背景查更新；查完才重排一次，卡片不會一直跳 */
  const loadFavs = async (force) => {
    const g = gameId;
    const run = ++favRun.current;
    const live = () => run === favRun.current;
    const old = favCache.get(g);
    const fresh = Boolean(old) && Date.now() - old.at < FAV_TTL;
    const check = force || !fresh || Boolean(old.running);
    try {
      const list = await api.favMods(g, true);
      if (!live()) return;
      setFavState({ gameId: g, list: arrangeFavs(list, fresh ? old.news : null), checking: check && list.length > 0 });
      if (!list.length) return;
      const c = check ? checkFavs(g) : old;
      if (check) {
        try { await c.running; } catch (e) {
          if (live()) setFavState((f) => (f ? { ...f, checking: false, checkError: errText(e) } : f));
          return;
        }
        if (!live()) return;
        const next = await api.favMods(g, true); // 重讀：查詢期間加入、移除的收藏以存檔為準
        if (!live()) return;
        setFavState({ gameId: g, list: arrangeFavs(next, c.news) });
      }
      // 畫面上真的看得到結果了才記為看過（下次啟動不再當新的）
      if (c.unseen) { c.unseen = false; api.favMarkSeen(g, 'mods'); }
    } catch (e) { if (live()) setFavState({ gameId: g, error: errText(e) }); }
  };
  useEffect(() => {
    if (view !== 'favs') return undefined;
    setFavState(null);
    loadFavs(false);
    return () => { favRun.current += 1; };
  }, [view, gameId]); // eslint-disable-line react-hooks/exhaustive-deps
  const loadAuthorsFeed = useCallback(() => {
    const run = ++feedRun.current;
    setFeed(null);
    api.favFeed(gameId)
      .then((r) => {
        if (run !== feedRun.current) return;
        setFeed(r);
        // 沒讀到的作者不能記成看過，不然下次讀到他的新作就不會標「新」
        api.favMarkSeen(gameId, r.failed?.length ? { kind: 'authors', except: r.failed } : 'authors');
      })
      .catch((e) => { if (run === feedRun.current) setFeed({ error: errText(e), items: [], authors: [] }); });
  }, [gameId]);
  useEffect(() => {
    if (view !== 'authors') return undefined;
    loadAuthorsFeed();
    return () => { feedRun.current += 1; };
  }, [view, loadAuthorsFeed]);
  const favModSet = useMemo(() => new Set(favKeys.mods), [favKeys.mods]);
  const isFav = (it) => favModSet.has(`${it.source}:${it.id}`);
  // 提示可能在切到別頁之後才按：用當下的畫面決定要不要重新讀
  const viewRef = useRef('');
  viewRef.current = `${gameId}|${view}`;
  const undoFav = async (kind, key) => {
    try {
      await api.favUndo(kind, key);
      refreshKeys();
      if (kind === 'authors' && viewRef.current === `${gameId}|authors`) loadAuthorsFeed();
      if (kind === 'mods' && viewRef.current === `${gameId}|favs`) {
        const list = await api.favMods(gameId, true);
        setFavState((f) => (f?.gameId === gameId ? { ...f, list: arrangeFavs(list, favCache.get(gameId)?.news) } : f));
      }
    } catch (e) { showToast(errText(e), 'error'); }
  };
  const toggleFav = async (it) => {
    try {
      const on = await api.favToggleMod(gameId, it);
      showToast(on ? `已收藏「${it.name}」` : `已取消收藏「${it.name}」`, 'info', on ? null : { label: '復原', plain: true, run: () => undoFav('mods', `${gameId}:${it.source}:${it.id}`) });
      refreshKeys();
      if (!on) favCache.get(gameId)?.news.delete(favKey(it));
      if (view !== 'favs') return;
      if (!on) { setFavState((f) => (f?.list ? { ...f, list: f.list.filter((x) => favKey(x) !== favKey(it)) } : f)); return; }
      const run = favRun.current;
      const list = await api.favMods(gameId, true);
      if (run === favRun.current) setFavState((f) => (f ? { ...f, list: arrangeFavs(list, favCache.get(gameId)?.news) } : f));
    } catch (e) { showToast(errText(e), 'error'); }
  };
  /** 詳細頁「已安裝」那一行的更新：和本機 MOD 的更新同一套，會挑對檔案、取代對的那一個 */
  const updateInstalled = async (x) => {
    try {
      const r = await api.updatesStart(gameId, x.path);
      if (r?.choose) showToast('分不出哪一個是新版：請在下面的檔案清單選，安裝時可以取代舊的');
      else if (r?.same) showToast('檔案沒有變，不用更新');
      else if (r?.needsBrowser) {
        showToast('Nexus 免費會員要從網頁按「Mod Manager Download」，已開啟 MOD 頁面', 'error');
        if (r.pageUrl) api.openExternal(r.pageUrl);
      } else if (r?.existing) showToast('新版已經在「下載」清單裡');
      else showToast(`開始下載「${x.name}」的新版，下載完會請你確認安裝`);
    } catch (e) { showToast(`「${x.name}」更新失敗：${errText(e)}`, 'error'); }
  };
  const toggleAuthor = async (a) => {
    try {
      const on = await api.favToggleAuthor(a);
      showToast(on ? `已追蹤作者 ${a.name}，可以在「追蹤作者」看他的新作` : `已取消追蹤 ${a.name}`, 'info', on ? null : { label: '復原', plain: true, run: () => undoFav('authors', String(a.id)) });
      refreshKeys();
      if (view === 'authors' && on) loadAuthorsFeed();
      else if (view === 'authors') setFeed((f) => (f ? { ...f, authors: f.authors.filter((x) => x.id !== a.id), items: f.items.filter((x) => x.authorId !== a.id) } : f));
    } catch (e) { showToast(errText(e), 'error'); }
  };

  const [hideInstalled, setHideInstalledState] = useState(() => localStorage.getItem(HIDE_INSTALLED_KEY) === '1');
  const setHideInstalled = (v) => { setHideInstalledState(v); localStorage.setItem(HIDE_INSTALLED_KEY, v ? '1' : '0'); };
  const hideInstalledRef = useRef(hideInstalled);
  hideInstalledRef.current = hideInstalled;
  const adultRef = useRef(showAdult); // 切換「顯示成人內容」不用重新載入
  adultRef.current = showAdult;
  const reqRef = useRef(0); // 快速換來源 / 遊戲 / 搜尋字時，晚回來的舊結果丟掉
  const load = useCallback(async (p, append) => {
    const req = ++reqRef.current;
    setLoading(true);
    setError('');
    setMoreError('');
    // 換來源 / 排序 / 搜尋字時舊結果先清掉，不然會掛在新的分頁名稱底下
    if (!append) { setItems([]); setTotal(null); setStale(null); setHasMore(false); }
    try {
      const effSort = source === 'gamebanana' && query && !SORTS_GB_SEARCH.some(([k]) => k === sort) ? 'match'
        : source === 'nexus' && !SORTS_NX.some(([k]) => k === sort) ? 'new'
          : sort;
      const r = await loadEnough((n) => api.onlineList(gameId, source, { sort: effSort, page: n, search: query }), p, adultRef.current, hideInstalledRef.current);
      if (req !== reqRef.current) return;
      setItems((prev) => (append ? [...prev, ...r.items.filter((x) => !prev.some((y) => y.id === x.id))] : r.items));
      setHasMore(r.hasMore);
      setTotal(r.total);
      if (!append) setStale(r.stale || null);
      setPage(r.page);
    } catch (e) {
      if (req !== reqRef.current) return;
      if (append) setMoreError(errText(e));
      else setError(errText(e));
    } finally {
      if (req === reqRef.current) setLoading(false);
    }
  }, [gameId, source, sort, query]);

  useEffect(() => { load(1, false); }, [load]);
  const started = useRef(false);
  useEffect(() => {
    const restored = !started.current && saved;
    started.current = true;
    // 從圖鑑「找 MOD」或點左側角色過來：直接帶入搜尋字，並離開收藏、作者頁與詳細資料，不然看不到結果
    if (seed && !seed.used && Date.now() - seed.n < 3000) {
      seed.used = true; // 只用一次：馬上切走再回來時，要回到後來改的搜尋
      setSearch(seed.term); setQuery(seed.term); setCharId(seed.charId || '');
      setView('browse'); setAuthor(null); setDetail(null);
      return;
    }
    if (restored) return;
    setSearch(''); setQuery(''); setCharId('');
  }, [gameId, seed]); // eslint-disable-line react-hooks/exhaustive-deps
  // Ctrl+F：跳到搜尋框
  useEffect(() => {
    const onKey = (e) => {
      if (!(e.ctrlKey || e.metaKey) || e.shiftKey || e.altKey || e.key.toLowerCase() !== 'f' || document.querySelector('.modal')) return;
      if (!searchRef.current) return;
      e.preventDefault();
      searchRef.current.focus();
      searchRef.current.select();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  const pickChar = (id) => {
    setCharId(id);
    const c = characters.find((x) => x.id === id);
    const term = c ? (c.en || c.name) : '';
    setSearch(term);
    setQuery(term);
  };

  const openDetail = async (it) => {
    setDetail({ id: it.id, item: it, loading: true });
    try {
      const d = await api.onlineDetails(gameId, it.source || source, it.id);
      setDetail((cur) => (cur && cur.id === it.id ? { id: it.id, item: it, data: d } : cur));
    } catch (e) {
      setDetail((cur) => (cur && cur.id === it.id ? { ...cur, loading: false, error: errText(e) } : cur));
    }
  };

  /** 搜尋框貼的是 GameBanana / Nexus 網址：直接開那個 MOD；別款遊戲的擋下來，不然會裝進目前這一款 */
  const openLink = async ({ source: src, id, domain }) => {
    const g = gameId;
    if (src === 'nexus' && domain && NEXUS_DOMAINS[g] && domain !== NEXUS_DOMAINS[g]) {
      const other = NEXUS_GAME_NAME[domain];
      showToast(`這是${other ? `「${other}」` : '其他遊戲'}的 Nexus MOD，不是目前這款。${other ? '請先切到那款遊戲再貼一次' : 'ModHub 不支援這款遊戲'}`, 'error');
      return;
    }
    const req = ++linkRef.current;
    showToast(src === 'nexus' ? '讀取這個 Nexus 連結…' : '讀取這個 GameBanana 連結…');
    try {
      const d = await api.onlineDetails(g, src, id);
      if (req !== linkRef.current || g !== gameRef.current) return;
      if (src === 'gamebanana' && d.game?.id !== g) { showToast(`這是${d.game?.name ? `「${d.game.name}」` : '其他遊戲'}的 MOD，不是目前這款。${d.game?.id ? '請先切到那款遊戲再貼一次' : 'ModHub 不支援這款遊戲'}`, 'error'); return; }
      setDetail({ id: d.id, item: d, data: d });
    } catch (e) { showToast(errText(e), 'error'); }
  };
  const linkRef = useRef(0);
  const gameRef = useRef(gameId);
  gameRef.current = gameId;
  const submitSearch = (e) => {
    e.preventDefault();
    const link = modLinkInfo(search);
    if (link) { openLink(link); return; }
    setCharId('');
    setQuery(toSearchTerm(search, characters));
  };

  const download = async (d, f) => {
    try {
      const r = await api.onlineDownload(gameId, d.source || source, d.id, f.id);
      if (r.needsBrowser) {
        // 金鑰和 nxm 都設好了就不用多按一下，直接開下載頁
        const opened = Boolean(r.hasKey && r.nxmRegistered);
        if (opened) {
          api.openExternal(r.pageUrl);
          showToast('已開啟 Nexus 下載頁，請按「Mod Manager Download」');
        }
        setDetail((cur) => (cur ? { ...cur, nexusHint: { ...r, fileId: f.id, opened } } : cur)); // 下載途中關掉詳細資料就不要再打開
        return;
      }
      if (r.existing && onOpenJobs) { setDetail(null); onOpenJobs(); return; } // 已經在清單裡：直接打開清單（詳細資料會蓋住它）
      showToast(r.existing ? `「${f.name}」已經在「下載」清單裡` : `開始下載：${f.name}`);
    } catch (e) {
      showToast(`下載失敗：${errText(e)}`, 'error');
    }
  };

  const allowed = showAdult ? items : items.filter((x) => !x.adult);
  const hidden = items.length - allowed.length;
  // 有新版的還是要看得到，不然會以為沒有更新
  const visible = hideInstalled ? allowed.filter((x) => !x.installed || x.hasUpdate) : allowed;
  const hiddenInstalled = allowed.length - visible.length;
  // 勾選「隱藏已安裝」後如果目前頁只剩幾張甚至一片空白，自動補抓下一頁
  // 上一次補抓失敗就停下來（按「載入更多」再試）：不停的話會一直重抓，被限流時更難恢復
  useEffect(() => {
    if (view === 'browse' && hideInstalled && !loading && !moreError && hasMore && !stale && items.length > 0 && visible.length < MIN_VISIBLE) {
      load(page + 1, true);
    }
  }, [hideInstalled, view, loading, moreError, hasMore, stale, items.length, visible.length, page, load]);
  const favs = favState?.gameId === gameId ? favState : null; // 剛換遊戲時不能閃出上一款的收藏
  const favAllowed = favs?.list?.filter((x) => showAdult || !x.adult) || [];
  const favNeedle = favQ.trim().toLowerCase();
  const favShown = favAllowed.filter((x) => {
    if (favOnlyNew && !newBadge(x)) return false;
    if (favOnlyUninstalled && x.installed) return false;
    if (favNeedle && !`${x.name || ''} ${x.author || ''}`.toLowerCase().includes(favNeedle)) return false;
    return true;
  });

  return (
    <div className="online">
      <header className="toolbar">
        <div className="seg" role="tablist" aria-label="線上下載">
          {[['browse', '瀏覽'], ['favs', `★ 收藏${favKeys.mods.length ? ` ${favKeys.mods.length}` : ''}`], ['authors', '追蹤作者']].map(([k, l]) => (
            <button key={k} role="tab" aria-selected={view === k} className={view === k ? 'active' : ''} onClick={() => { setView(k); setAuthor(null); }}>{l}</button>
          ))}
        </div>
        {view === 'browse' && !author && <>
        <div className="seg">
          {SOURCES.map(([k, l]) => <button key={k} className={source === k ? 'active' : ''} onClick={() => setSource(k)}>{l}</button>)}
        </div>
        <form className="search-form" onSubmit={submitSearch}>
          <input ref={searchRef} className="search" placeholder="搜尋，或貼 GameBanana / Nexus 網址" title="角色中文名會換成英文；按 Enter 送出（Ctrl+F）" value={search} onChange={(e) => setSearch(e.target.value)} />
        </form>
        {(query || charId) && <button className="btn small ghost" onClick={() => { setSearch(''); setQuery(''); setCharId(''); }}>✕ 清除</button>}
        <select className="sel" value={charId} onChange={(e) => pickChar(e.target.value)} title="依角色搜尋">
          <option value="">全部角色</option>
          {characters.map((c) => <option key={c.id} value={c.id}>{c.nameTw}{c.en ? `（${c.en}）` : ''}</option>)}
        </select>
        {(() => {
          const opts = source === 'gamebanana' ? (query ? SORTS_GB_SEARCH : SORTS_GB) : SORTS_NX;
          const val = opts.some(([k]) => k === sort) ? sort : opts[0][0];
          return (
            <select className="sel" aria-label="排序" value={val} onChange={(e) => setSort(e.target.value)} title="排序">
              {opts.map(([k, l]) => <option key={k} value={k}>{l}</option>)}
            </select>
          );
        })()}
        <label className="check" title="已安裝而且是最新版的不顯示；有更新的照樣列出"><input type="checkbox" checked={hideInstalled} onChange={(e) => setHideInstalled(e.target.checked)} />隱藏已安裝</label>
        </>}
        <label className="check"><input type="checkbox" checked={showAdult} onChange={(e) => setShowAdult(e.target.checked)} />顯示成人內容</label>
      </header>

      {author && (
        <AuthorPage gameId={gameId} author={author} showAdult={showAdult} onBack={() => setAuthor(null)}
          following={favKeys.authors.includes(author.id)} onFollow={toggleAuthor}
          isFav={isFav} onFav={toggleFav} onOpen={openDetail} />
      )}

      {!author && view === 'favs' && (
        <div className="online-body">
          {!favs && <div className="empty small">讀取中…</div>}
          {favs?.error && <div className="empty">讀取失敗：{favs.error}<br /><button className="btn" onClick={() => loadFavs(true)}>重試</button></div>}
          {favs?.list && !favs.list.length && <div className="empty">還沒有收藏。在 MOD 卡片或詳細資料按 ☆ 收藏，之後這裡會標出有更新的。</div>}
          {favs?.list?.length > 0 && (
            <>
              <div className="online-meta fav-meta">
                {favs.checking ? <span role="status">檢查更新中…</span> : <button className="link" onClick={() => loadFavs(true)}>重新整理</button>}
                {favs.checkError && <span className="error-text">檢查更新失敗：{favs.checkError}</span>}
                {favs.list.length > favAllowed.length && <span>（已隱藏 {favs.list.length - favAllowed.length} 個成人內容）</span>}
                {favAllowed.length > 3 && (
                  <>
                    <div className="search-wrap fav-search">
                      <input className="search" placeholder="篩選收藏名稱或作者…" aria-label="篩選收藏" value={favQ} onChange={(e) => setFavQ(e.target.value)}
                        onKeyDown={(e) => { if (e.key === 'Escape' && favQ) { e.stopPropagation(); setFavQ(''); } }} />
                      {favQ && <button type="button" className="search-clear" onClick={() => setFavQ('')} title="清除搜尋" aria-label="清除搜尋">✕</button>}
                    </div>
                    <label className="check"><input type="checkbox" checked={favOnlyNew} onChange={(e) => setFavOnlyNew(e.target.checked)} />只看有更新</label>
                    <label className="check"><input type="checkbox" checked={favOnlyUninstalled} onChange={(e) => setFavOnlyUninstalled(e.target.checked)} />只看未安裝</label>
                  </>
                )}
              </div>
              <div className="grid">
                {favShown.map((it) => (
                  <OnlineCard key={favKey(it)} it={{ ...it, likes: undefined }} fav onFav={() => toggleFav(it)} onOpen={() => openDetail(it)} onAuthor={openAuthor}
                    badge={newBadge(it) ? '有更新' : null} />
                ))}
              </div>
              {favAllowed.length > 0 && !favShown.length && (
                <div className="empty small">沒有符合條件的收藏 <button className="link" onClick={() => { setFavQ(''); setFavOnlyNew(false); setFavOnlyUninstalled(false); }}>清除篩選</button></div>
              )}
            </>
          )}
        </div>
      )}

      {!author && view === 'authors' && (
        <div className="online-body">
          {!feed && <div className="empty small">讀取中…</div>}
          {feed && (
            <>
              <div className="author-top">
                <div className="author-list">
                  {feed.authors.length === 0 && <span className="card-meta">還沒有追蹤作者。打開 GameBanana 的 MOD 詳細資料，按作者旁的「＋追蹤」。</span>}
                  {feed.authors.map((a) => (
                    <span key={a.id} className="author-chip">
                      <button className="link author-open" title={`看 ${a.name} 發布的 MOD`} onClick={() => openAuthor(a)}>
                        {a.avatar && <img src={a.avatar} alt="" referrerPolicy="no-referrer" />}{a.name}
                      </button>
                      <button className="link" aria-label={`取消追蹤 ${a.name}`} title="取消追蹤" onClick={() => toggleAuthor(a)}>×</button>
                    </span>
                  ))}
                  {feed.authors.length > 0 && <button className="link" onClick={loadAuthorsFeed}>↻ 重新整理</button>}
                </div>
                {feed.error && <div className="error-text">{feed.error} <button className="link" onClick={loadAuthorsFeed}>重試</button></div>}
                {feed.errors?.length > 0 && <div className="card-meta">部分作者讀取失敗：{feed.errors.slice(0, 3).join('；')}</div>}
              </div>
              <div className="grid">
                {feed.items.filter((x) => showAdult || !x.adult).map((it) => (
                  <OnlineCard key={`${it.source}:${it.id}`} it={it} fav={isFav(it)} onFav={() => toggleFav(it)} onOpen={() => openDetail(it)} onAuthor={openAuthor} badge={it.isNew ? '新' : null} />
                ))}
              </div>
            </>
          )}
        </div>
      )}

      {!author && view === 'browse' && (
      <div className="online-body">
        {error && <div className="empty">讀取失敗：{error}<br /><button className="btn" onClick={() => load(1, false)} disabled={loading}>重試</button></div>}
        {!error && stale && (
          <div className="warn-box stale-box">
            網路暫時連不上（{stale.error}），先顯示 {new Date(stale.at).toLocaleString(locale(), { hour12: false })} 存下來的列表。
            <button className="btn small" onClick={() => load(1, false)} disabled={loading}>重新整理</button>
          </div>
        )}
        {!error && (
          <>
            <div className="online-meta">
              {query && query !== search.trim() && <span>以「{query}」搜尋　</span>}
              {total != null && <span>共 {total} 個</span>}
              {hidden > 0 && <span>（已隱藏 {hidden} 個成人內容）</span>}
              {hiddenInstalled > 0 && <span>（已隱藏 {hiddenInstalled} 個已安裝）</span>}
            </div>
            <div className="grid">
              {visible.map((it) => <OnlineCard key={it.id} it={it} fav={isFav(it)} onFav={() => toggleFav(it)} onOpen={() => openDetail(it)} onAuthor={openAuthor} />)}
            </div>
            {loading && <div className="empty small">載入中…</div>}
            {!loading && moreError && <div className="more error-text">載入更多失敗：{moreError}</div>}
            {!loading && hasMore && <div className="more"><button className="btn" onClick={() => load(page + 1, true)}>載入更多</button></div>}
            {!loading && !items.length && <div className="empty">沒有結果{/\p{Script=Han}/u.test(query) ? '。網站上的名稱多半是英文，換英文關鍵字試試' : ''}</div>}
          </>
        )}
      </div>
      )}

      {detail && (
        <Detail gameId={gameId} detail={detail} source={source} onClose={() => setDetail(null)} onDownload={download} onUpdate={updateInstalled}
          onRetry={() => openDetail(detail.item)} onShowInstalled={onShowInstalled}
          fav={isFav(detail.data || detail.item)} onFav={() => toggleFav(detail.data || detail.item)}
          following={favKeys.authors} onFollow={toggleAuthor} onAuthor={openAuthor} onOpenSettings={onOpenSettings} />
      )}
    </div>
  );
}

/** 說明與檔案說明翻譯成繁體中文（預設自動翻譯，可切回原文） */
function useTranslation(gameId, d) {
  const [auto, setAutoState] = useState(() => localStorage.getItem(AUTO_TR_KEY) !== '0');
  const [tr, setTr] = useState(null); // { loading, error, desc, files, engine, lang }
  const [showOriginal, setShowOriginal] = useState(false);
  const reqRef = useRef(0);
  const setAuto = (v) => { setAutoState(v); localStorage.setItem(AUTO_TR_KEY, v ? '1' : '0'); };
  const run = useCallback(async () => {
    if (!d) return;
    const files = (d.files || []).filter((f) => f.description);
    const texts = [d.description || '', ...files.map((f) => f.description)];
    if (!texts.some((t) => t.trim())) return;
    const seq = ++reqRef.current;
    setTr({ loading: true });
    setShowOriginal(false);
    try {
      const r = await api.onlineTranslate(gameId, texts, { charId: d.suggest?.charId ?? null });
      if (seq !== reqRef.current) return;
      const google = r.find((x) => x.engine === 'google');
      const local = r.find((x) => x.engine === 'local');
      setTr({
        desc: r[0]?.text ?? (d.description || ''),
        files: Object.fromEntries(files.map((f, i) => [f.id, r[i + 1]?.text ?? f.description])),
        engine: google ? 'google' : local ? 'local' : 'opencc',
        lang: google?.lang || '',
      });
    } catch (e) {
      if (seq !== reqRef.current) return;
      setTr({ error: errText(e) });
    }
  }, [gameId, d]);
  useEffect(() => { reqRef.current++; setTr(null); if (d && auto) run(); }, [d]); // eslint-disable-line react-hooks/exhaustive-deps
  const active = tr && !tr.loading && !tr.error && !showOriginal;
  return { auto, setAuto, tr, run, showOriginal, setShowOriginal, active };
}

function TranslateBar({ t, hasText }) {
  if (!hasText) return null;
  const { tr } = t;
  return (
    <div className="tr-bar">
      {!tr && <button className="link" onClick={t.run}>譯為繁體中文</button>}
      {tr?.loading && <span>翻譯中…</span>}
      {tr?.error && <><span className="error-text">翻譯失敗：{tr.error}</span><button className="link" onClick={t.run}>重試</button></>}
      {tr && !tr.loading && !tr.error && (
        <>
          <span>{t.showOriginal ? '原文' : tr.engine === 'local' ? '離線翻譯' : tr.engine === 'google' ? `Google 翻譯${LANG_NAME[tr.lang] ? `（原文：${LANG_NAME[tr.lang]}）` : ''}` : '已轉為繁體中文'}</span>
          <button className="link" onClick={() => t.setShowOriginal((v) => !v)}>{t.showOriginal ? '顯示譯文' : '顯示原文'}</button>
        </>
      )}
      <label className="check" title="開啟 MOD 時自動翻譯說明"><input type="checkbox" checked={t.auto} onChange={(e) => t.setAuto(e.target.checked)} />自動翻譯</label>
    </div>
  );
}

/** 線上 MOD 卡片（瀏覽、收藏、追蹤作者共用） */
const OnlineCard = React.memo(function OnlineCard({ it, fav, onFav, onOpen, onAuthor, badge }) {
  const zh = useZhName(it.gameId, it.name, it.suggest?.charId);
  return (
    <article className="card online-card" onClick={onOpen} {...pressable(onOpen, it.name)}>
      <div className="thumb">
        {it.thumb ? <img src={it.thumb} alt="" loading="lazy" decoding="async" referrerPolicy="no-referrer" /> : <div className="noimg">無預覽圖</div>}
        {it.suggest && <span className="chip">{it.suggest.nameTw}</span>}
        {it.installed && <span className={`chip state ${it.hasUpdate ? 'update' : ''}`}>{it.hasUpdate ? '有更新' : '已安裝'}</span>}
        {badge && <span className="chip state update fav-badge">{badge}</span>}
        {it.adult && <span className="chip adult">18+</span>}
        <button className={`fav-btn ${fav ? 'on' : ''}`} onClick={(e) => { e.stopPropagation(); onFav(); }} aria-label={fav ? '取消收藏' : '收藏'} aria-pressed={fav} title={fav ? '取消收藏' : '收藏（之後在「★ 收藏」看有沒有更新）'}>{fav ? '★' : '☆'}</button>
      </div>
      <div className="card-body">
        <div className="card-title" title={it.name}>{it.name}</div>
        {zh && <div className="card-zh" title={zh}>{zh}</div>}
        <div className="card-meta"><AuthorName it={it} onAuthor={onAuthor} /> · {fmtDate(it.updatedAt)}</div>
        {it.likes !== undefined && <div className="card-meta">♥ {it.likes}{it.downloads ? ` · ⬇ ${it.downloads}` : ''}{it.category ? ` · ${it.category}` : ''}</div>}
      </div>
    </article>
  );
});

// 掃毒結果：[文字, 樣式, 補充說明, 不能下載時按鈕上的字]。GameBanana 其他結果照原文顯示
const SCAN = {
  clean: ['掃毒安全', 'ok'],
  internal: ['只過了 Nexus 自己的檢查', '', '沒有 VirusTotal 的掃毒結果'],
  partial: ['只掃了一部分', 'warn-text'],
  unscanned: ['沒有掃過毒', 'warn-text', '多半是很久以前上傳的，或檔案太大'],
  pending: ['還在掃毒', 'warn-text', 'Nexus 掃完才開放下載', '掃毒中'],
  quarantined: ['已被隔離', 'error-text', '沒通過 Nexus 的掃毒，要等人工檢查；不一定是病毒，但先不要下載', '已隔離'],
};

/** 詳細頁檔案列的「下載安裝」按鈕：直接反映目前佇列中的下載進度與狀態，避免誤連點 */
function FileDownloadButton({ gameId, d, f, blocked, onDownload }) {
  const jobs = useJobs();
  const [sending, setSending] = useState(false);
  const src = d.source || 'gamebanana';
  const active = jobs.find((j) => j.gameId === gameId && j.source === src && String(j.modId) === String(d.id) && String(j.fileId) === String(f.id)
    && !['done', 'cancelled', 'error'].includes(j.status));
  const pct = active?.total ? Math.min(100, Math.round((active.received / active.total) * 100)) : 0;
  let label = blocked || '下載安裝';
  let busy = Boolean(blocked) || sending;
  if (!blocked && active) {
    if (active.status === 'downloading') { label = `下載中 ${pct}%`; busy = true; }
    else if (active.status === 'queued') { label = '等待中…'; busy = true; }
    else if (active.status === 'verifying') { label = '校驗中…'; busy = true; }
    else if (active.status === 'extracting') { label = '解壓中…'; busy = true; }
    else if (active.status === 'installing') { label = '安裝中…'; busy = true; }
    else if (active.status === 'ready') { label = '待安裝（看清單）'; busy = false; }
    else if (active.status === 'paused' && !active.needsLink) { label = `繼續下載 ${pct}%`; busy = false; }
  } else if (sending && !blocked) {
    label = '準備中…';
  }
  const click = async () => {
    if (busy) return;
    setSending(true);
    try { await onDownload(d, f); } finally { setSending(false); }
  };
  return <button className="btn primary" disabled={busy} onClick={click}>{label}</button>;
}

/** 檔案的掃毒結果；Nexus 有報告的可以點開看 */
function ScanTag({ file }) {
  if (!file.scan) return null;
  const [text, cls, title] = SCAN[file.scan] || [`掃毒 ${file.scan}`, 'warn-text'];
  return (
    <span className={cls} title={title}> · {text}{file.scanUrl && <> <button className="link" onClick={() => api.openExternal(file.scanUrl)} title="在瀏覽器打開 VirusTotal 的報告">看報告</button></>}</span>
  );
}

function Detail({ gameId, detail, source, onClose, onDownload, onUpdate, onRetry, onShowInstalled, fav, onFav, following = [], onFollow, onAuthor, onOpenSettings }) {
  const dlg = useDialog({ onClose, label: (detail.data || detail.item)?.name || 'MOD 詳細資料' });
  const d = detail.data;
  const [img, setImg] = useState(0);
  const t = useTranslation(gameId, d);
  const it = d || detail.item;
  const installs = it.installs || (it.installed ? [{ ...it.installed, hasUpdate: it.hasUpdate }] : []); // 同一頁可能裝了好幾個檔案
  const images = d?.images?.length ? d.images : [it.thumb].filter(Boolean);
  const count = images.length;
  const shownImg = img < count ? img : 0;
  const step = (n) => setImg((i) => ((i < count ? i : 0) + n + count) % count);
  useEffect(() => { setImg(0); }, [detail.id]);
  useEffect(() => {
    if (count < 2) return undefined;
    const onKey = (e) => {
      const n = e.key === 'ArrowLeft' ? -1 : e.key === 'ArrowRight' ? 1 : 0;
      if (!n || e.defaultPrevented || e.ctrlKey || e.metaKey || e.altKey || e.shiftKey) return;
      if (e.target.closest?.('input:not([type="checkbox"]), textarea, select, [contenteditable="true"]')) return;
      if ([...document.querySelectorAll('[aria-modal="true"]')].some((m) => m !== dlg.ref.current)) return; // 上面還疊著別的對話框
      e.preventDefault();
      step(n);
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [count]); // eslint-disable-line react-hooks/exhaustive-deps
  const thumbRef = useRef(null);
  useEffect(() => { thumbRef.current?.scrollIntoView?.({ block: 'nearest', inline: 'nearest' }); }, [shownImg]);
  // 說明放在被按的那一列下面；檔案多時可能在畫面外，要捲過去
  const hintRef = useRef(null);
  useEffect(() => { hintRef.current?.scrollIntoView?.({ block: 'nearest' }); }, [detail.nexusHint]);
  const hint = detail.nexusHint;
  // data-install-ok：從這裡按下載，解壓完照樣要跳出安裝確認（App.jsx autoInstall）
  return (
    <div className="modal-bg" data-install-ok onClick={onClose}>
      <div className="modal detail" onClick={(e) => e.stopPropagation()} {...dlg}>
        <div className="detail-head">
          <div>
            <h3>{it.name}</h3>
            <div className="card-meta">
              <AuthorName it={it} onAuthor={onAuthor} />
              {onFollow && it.source === 'gamebanana' && it.authorId && (
                <button className="link follow-btn" onClick={() => onFollow({ id: it.authorId, name: it.author, avatar: it.authorAvatar })}>
                  {following.includes(it.authorId) ? '✓ 已追蹤' : '＋追蹤'}
                </button>
              )}
              {' '}· 更新 {fmtDate(it.updatedAt)} · ♥ {it.likes}{d?.downloads ? ` · ⬇ ${d.downloads}` : ''}{it.category ? ` · ${it.category}` : ''}
              {it.suggest && <> · 角色：<b>{it.suggest.nameTw}</b></>}
            </div>
            {installs.map((x) => (
              <div key={x.path} className={`installed-note ${x.hasUpdate ? 'update' : ''}`}>
                {x.hasUpdate ? '⬆ 網站上有新檔案' : '✓ 已安裝'}：{x.category} / {x.name}
                {x.hasUpdate && x.loader !== 'eff' && <> <button className="link" onClick={() => onUpdate(x)} title="下載新版並取代這一個（舊版會備份）">更新</button></>}
                {onShowInstalled && x.loader !== 'eff' && <> <button className="link" onClick={() => onShowInstalled(gameId, x.path)}>在清單裡看</button></>}
              </div>
            ))}
            {d?.contentRatings?.length > 0 && <div className="card-meta">內容分級：{d.contentRatings.join('、')}</div>}
          </div>
          <div className="row">
            {onFav && <button className="btn" onClick={onFav} aria-pressed={fav}>{fav ? '★ 已收藏' : '☆ 收藏'}</button>}
            <button className="btn" onClick={() => api.openExternal(it.url)}>在網站開啟</button>
            <button className="btn ghost" onClick={onClose}>關閉</button>
          </div>
        </div>
        <div className="detail-body">
          <div className="gallery">
            {images[shownImg] && <img className={`gallery-main ${count > 1 ? 'next' : ''}`} src={images[shownImg]} alt="" referrerPolicy="no-referrer"
              {...(count > 1 && { onClick: () => step(1), title: '點一下看下一張（也可以按 ← →）', ...pressable(() => step(1), '下一張圖') })} />}
            {count > 1 && (
              <>
                <div className="gallery-count">{shownImg + 1} / {count}</div>
                <div className="gallery-strip">
                  {images.map((u, i) => <img key={u} ref={i === shownImg ? thumbRef : null} src={u} alt="" loading="lazy" className={i === shownImg ? 'active' : ''} onClick={() => setImg(i)} {...pressable(() => setImg(i), `第 ${i + 1} 張圖`)} aria-pressed={i === shownImg} referrerPolicy="no-referrer" />)}
                </div>
              </>
            )}
          </div>
          <div className="detail-side">
            <h4>檔案</h4>
            {detail.loading && !d && <div className="card-meta">讀取中…</div>}
            {detail.error && <div className="error-text">{detail.error} <button className="link" onClick={onRetry}>重試</button></div>}
            {d?.files?.length === 0 && <div className="card-meta">沒有可下載的檔案</div>}
            {d?.files?.map((f) => (
              <React.Fragment key={f.id}>
              <div className="file-row">
                <div className="file-info">
                  <b translate="no" title={f.name}>{f.name}</b>
                  <small>
                    {fmtSize(f.size)} · {fmtDate(f.date)}{f.version ? ` · v${f.version}` : ''}{f.category ? ` · ${f.category}` : ''}
                    {installs.some((x) => x.fileId === f.id) && <span className="ok"> · ✓ 裝的是這個檔案</span>}
                    <ScanTag file={f} />
                  </small>
                  {f.description && <small className="file-desc">{t.active && t.tr.files?.[f.id] ? t.tr.files[f.id] : f.description}</small>}
                </div>
                <FileDownloadButton gameId={gameId} d={d} f={f} blocked={SCAN[f.scan]?.[3]} onDownload={onDownload} />
              </div>
              {hint?.fileId === f.id && (
                <div className="nexus-hint" ref={hintRef}>
                  {!hint.hasKey ? (
                    <p>Nexus 下載需要 API 金鑰。請到「⚙ 設定」貼上你的 Nexus API 金鑰。</p>
                  ) : (
                    <p>{hint.opened ? '已開啟下載頁。' : ''}Nexus 規定免費會員要從網頁下載。請在開啟的頁面按 <b>Mod Manager Download</b>
                      {hint.nxmRegistered ? '，ModHub 會自動接手下載。' : '。（先到「⚙ 設定」開啟「處理 nxm:// 連結」，ModHub 才能自動接手；或下載後把壓縮檔拖進 ModHub。）'}
                    </p>
                  )}
                  <div className="row">
                    {onOpenSettings && !(hint.hasKey && hint.nxmRegistered) && <button className="btn primary" onClick={() => onOpenSettings('Nexus Mods')}>開啟設定</button>}
                    <button className="btn" onClick={() => api.openExternal(hint.pageUrl)}>開啟 Nexus 下載頁</button>
                  </div>
                </div>
              )}
              </React.Fragment>
            ))}
            {d?.description && (
              <>
                <h4>說明</h4>
                <TranslateBar t={t} hasText />
                <div className="desc">{t.active ? t.tr.desc : d.description}</div>
              </>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}

/** 作者名字：GameBanana 有作者 id 時可以點，打開作者頁 */
function AuthorName({ it, onAuthor }) {
  if (!it.author) return null;
  const a = { id: it.authorId, name: it.author, avatar: it.authorAvatar };
  if (!onAuthor || it.source !== 'gamebanana' || !it.authorId) return <span className="author-name">{it.author}</span>;
  return (
    <button type="button" className="link author-link" title={`看 ${it.author} 發布的 MOD`}
      onClick={(e) => { e.stopPropagation(); onAuthor(a); }}>
      {it.authorAvatar && <img src={it.authorAvatar} alt="" referrerPolicy="no-referrer" />}
      {it.author}
    </button>
  );
}

const fmtJoin = (t) => (t ? new Date(t).toLocaleDateString(locale(), { year: 'numeric', month: 'long' }) : '');

/** 作者頁：作者資料 + 他在這個遊戲發布的 MOD */
function AuthorPage({ gameId, author, showAdult, onBack, following, onFollow, isFav, onFav, onOpen }) {
  const [profile, setProfile] = useState(null);
  const [items, setItems] = useState([]);
  const [page, setPage] = useState(1);
  const [hasMore, setHasMore] = useState(false);
  const [total, setTotal] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  useInstalledJobs(gameId, (mark) => setItems((l) => l.map(mark)));
  const adultRef = useRef(showAdult);
  adultRef.current = showAdult;
  const reqRef = useRef(0);
  const load = useCallback(async (p) => {
    const req = ++reqRef.current;
    setLoading(true);
    setError('');
    try {
      const r = await loadEnough((n) => api.authorPage(gameId, author.id, n), p, adultRef.current);
      if (req !== reqRef.current) return;
      if (p === 1 && r.profile) setProfile(r.profile);
      setItems((prev) => (p === 1 ? r.items : [...prev, ...r.items.filter((x) => !prev.some((y) => y.id === x.id))]));
      setHasMore(Boolean(r.hasMore));
      if (r.total != null) setTotal(r.total);
      setPage(r.page);
    } catch (e) {
      if (req === reqRef.current) setError(errText(e));
    } finally {
      if (req === reqRef.current) setLoading(false);
    }
  }, [gameId, author.id]);
  useEffect(() => {
    setProfile(null); setItems([]); setTotal(null); load(1);
    return () => { reqRef.current += 1; };
  }, [load]);

  const name = profile?.name || author.name;
  const avatar = profile?.avatar || author.avatar;
  const roles = profile?.roles || [];
  const url = profile?.url || `https://gamebanana.com/members/${encodeURIComponent(author.id)}`;
  const visible = showAdult ? items : items.filter((x) => !x.adult);
  const hidden = items.length - visible.length;
  const latest = items.reduce((m, x) => Math.max(m, x.updatedAt || 0), 0);

  return (
    <div className="online-body author-page">
      <div className="author-head">
        <button className="btn ghost" onClick={onBack} aria-label="返回">← 返回</button>
        {avatar ? <img className="author-avatar" src={avatar} alt="" referrerPolicy="no-referrer" /> : <div className="author-avatar noimg">{(name || '?').slice(0, 1)}</div>}
        <div className="author-info">
          <h3>{name}{profile?.online && <span className="author-online" title="目前在線上">●</span>}</h3>
          {roles.length > 0 && (
            <div className="author-roles">{roles.map((r) => <span key={r} className="chip">{r}</span>)}</div>
          )}
          <div className="card-meta">
            GameBanana 作者
            {total != null && ` · 這個遊戲共 ${total} 個 MOD`}
            {latest > 0 && ` · 最近更新 ${fmtDate(latest)}`}
            {profile?.joinedAt > 0 && ` · ${fmtJoin(profile.joinedAt)} 加入`}
            {profile?.location && ` · ${profile.location}`}
          </div>
        </div>
        <div className="row">
          <button className="btn" aria-pressed={following} onClick={() => onFollow({ id: author.id, name, avatar })}>{following ? '✓ 已追蹤' : '＋追蹤'}</button>
          <button className="btn" onClick={() => api.openExternal(url)}>在 GameBanana 開啟</button>
        </div>
      </div>
      {error && <div className="empty">讀取失敗：{error} <button className="btn small" onClick={() => load(items.length ? page + 1 : 1)}>↻ 重試</button></div>}
      {hidden > 0 && <div className="online-meta"><span>（已隱藏 {hidden} 個成人內容）</span></div>}
      <div className="grid">
        {visible.map((it) => <OnlineCard key={it.id} it={it} fav={isFav(it)} onFav={() => onFav(it)} onOpen={() => onOpen(it)} />)}
      </div>
      {loading && <div className="empty small">載入中…</div>}
      {!loading && hasMore && <div className="more"><button className="btn" onClick={() => load(page + 1)}>載入更多</button></div>}
      {!loading && !error && !items.length && <div className="empty">這位作者在這個遊戲還沒有發布 MOD</div>}
    </div>
  );
}

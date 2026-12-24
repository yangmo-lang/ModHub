import React, { useCallback, useEffect, useRef, useState } from 'react';
import { api, errText, fmtSize } from './common.jsx';
import { useDialog } from './lib/useDialog.js';
import { pressable } from './lib/a11y.js';

const fmtDate = (t) => (t ? new Date(t).toLocaleDateString() : '');
const SOURCES = [['gamebanana', 'GameBanana'], ['nexus', 'Nexus Mods']];
const AUTO_TR_KEY = 'modhub.autoTranslate';
const LANG_NAME = { en: '英文', ja: '日文', ko: '韓文', ru: '俄文', es: '西班牙文', pt: '葡萄牙文', fr: '法文', de: '德文', vi: '越南文', th: '泰文', id: '印尼文' };
const SORTS = [['new', '最新上傳'], ['updated', '最近更新'], ['popular', '熱門']];

// 隱藏成人內容後一頁常只剩幾個：這次載入看得到的不到 MIN_VISIBLE 個就接著抓下一頁，最多連抓 MAX_PAGES 頁
const MIN_VISIBLE = 12;
const MAX_PAGES = 4;
/** 從第 p 頁開始抓，抓到夠看為止；fetchPage(p) → { items, hasMore, stale?… }，回傳合併後的結果與最後一頁的頁碼 */
export async function loadEnough(fetchPage, p, showAdult) {
  const first = await fetchPage(p);
  let items = first.items;
  let hasMore = first.stale ? false : Boolean(first.hasMore);
  let last = p;
  const shown = () => items.filter((x) => !x.adult).length;
  while (!showAdult && hasMore && shown() < items.length && shown() < MIN_VISIBLE && last - p + 1 < MAX_PAGES) {
    let r;
    try { r = await fetchPage(last + 1); } catch { break; } // 後面的頁抓不到就先顯示已有的，按「載入更多」可再試
    if (r.stale) break;
    last += 1;
    items = [...items, ...r.items.filter((x) => !items.some((y) => y.id === x.id))];
    hasMore = Boolean(r.hasMore);
  }
  return { ...first, items, hasMore, page: last };
}

/** MOD 網站上的名稱多半是英文：搜尋字裡的角色中文名換成英文名（長的先換，避免被較短的名字搶走） */
export function toSearchTerm(text, characters = []) {
  const pairs = characters.flatMap((c) => (c.en ? [c.nameTw, c.name].filter((n) => n && n.length > 1 && n !== c.en).map((n) => [n, c.en]) : []))
    .sort((a, b) => b[0].length - a[0].length);
  let out = String(text || '').trim();
  for (const [zh, en] of pairs) out = out.split(zh).join(` ${en} `);
  return out.replace(/\s+/g, ' ').trim();
}

export default function Online({ gameId, characters, showAdult, setShowAdult, showToast, seed }) {
  const [source, setSource] = useState('gamebanana');
  const [sort, setSort] = useState('new');
  const [search, setSearch] = useState('');
  const [query, setQuery] = useState('');
  const [charId, setCharId] = useState('');
  const [page, setPage] = useState(1);
  const [items, setItems] = useState([]);
  const [hasMore, setHasMore] = useState(false);
  const [total, setTotal] = useState(null);
  const [stale, setStale] = useState(null); // 網路讀不到、改顯示上次存下來的列表：{ at, error }
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [detail, setDetail] = useState(null); // { id, data?, loading, error }
  const [view, setView] = useState('browse'); // browse | favs | authors
  const [favKeys, setFavKeys] = useState({ mods: [], authors: [] });
  const [favList, setFavList] = useState(null);
  const [feed, setFeed] = useState(null);
  const [author, setAuthor] = useState(null); // 正在看的作者 { id, name, avatar }
  const openAuthor = (a) => { if (a?.id) { setDetail(null); setAuthor({ id: String(a.id), name: a.name || '', avatar: a.avatar || '' }); } };
  useEffect(() => { setAuthor(null); }, [gameId]);
  const refreshKeys = useCallback(() => api.favKeys?.(gameId).then(setFavKeys).catch(() => {}), [gameId]);
  useEffect(() => { refreshKeys(); }, [refreshKeys]);
  useEffect(() => {
    let alive = true;
    if (view === 'favs') {
      setFavList(null);
      api.favMods(gameId).then((r) => { if (alive) { setFavList(r); api.favMarkSeen(gameId, 'mods'); } }).catch((e) => alive && setFavList({ error: errText(e) }));
    }
    if (view === 'authors') {
      setFeed(null);
      api.favFeed(gameId).then((r) => { if (alive) { setFeed(r); api.favMarkSeen(gameId, 'authors'); } }).catch((e) => alive && setFeed({ error: errText(e), items: [], authors: [] }));
    }
    return () => { alive = false; };
  }, [view, gameId]);
  const isFav = (it) => favKeys.mods.includes(`${it.source}:${it.id}`);
  const toggleFav = async (it) => {
    try {
      const on = await api.favToggleMod(gameId, it);
      showToast(on ? `已收藏「${it.name}」` : `已取消收藏「${it.name}」`);
      refreshKeys();
      if (view === 'favs' && !on) setFavList((l) => (Array.isArray(l) ? l.filter((x) => !(x.source === it.source && x.id === it.id)) : l));
    } catch (e) { showToast(errText(e), 'error'); }
  };
  const toggleAuthor = async (a) => {
    try {
      const on = await api.favToggleAuthor(a);
      showToast(on ? `已追蹤作者 ${a.name}，可以在「追蹤作者」看他的新作` : `已取消追蹤 ${a.name}`);
      refreshKeys();
      if (view === 'authors') setFeed((f) => (f ? { ...f, authors: f.authors.filter((x) => on || x.id !== a.id), items: on ? f.items : f.items.filter((x) => x.authorId !== a.id) } : f));
    } catch (e) { showToast(errText(e), 'error'); }
  };

  const adultRef = useRef(showAdult); // 切換「顯示成人內容」不用重新載入
  adultRef.current = showAdult;
  const reqRef = useRef(0); // 快速換來源 / 遊戲 / 搜尋字時，晚回來的舊結果丟掉
  const load = useCallback(async (p, append) => {
    const req = ++reqRef.current;
    setLoading(true);
    setError('');
    try {
      const r = await loadEnough((n) => api.onlineList(gameId, source, { sort, page: n, search: query }), p, adultRef.current);
      if (req !== reqRef.current) return;
      setItems((prev) => (append ? [...prev, ...r.items.filter((x) => !prev.some((y) => y.id === x.id))] : r.items));
      setHasMore(r.hasMore);
      setTotal(r.total);
      if (!append) setStale(r.stale || null);
      setPage(r.page);
    } catch (e) {
      if (req !== reqRef.current) return;
      setError(errText(e));
      if (!append) setItems([]);
    } finally {
      if (req === reqRef.current) setLoading(false);
    }
  }, [gameId, source, sort, query]);

  useEffect(() => { load(1, false); }, [load]);
  useEffect(() => {
    // 從圖鑑「找 MOD」過來：直接帶入搜尋字
    if (seed && Date.now() - seed.n < 3000) { setSearch(seed.term); setQuery(seed.term); setCharId(''); return; }
    setSearch(''); setQuery(''); setCharId('');
  }, [gameId, seed]);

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

  const download = async (d, f) => {
    try {
      const r = await api.onlineDownload(gameId, d.source || source, d.id, f.id);
      if (r.needsBrowser) {
        setDetail((cur) => ({ ...cur, nexusHint: { ...r, fileName: f.name } }));
        return;
      }
      showToast(r.existing ? `「${f.name}」已經在右下角的下載清單裡` : `開始下載：${f.name}`);
    } catch (e) {
      showToast(`下載失敗：${errText(e)}`, 'error');
    }
  };

  const visible = showAdult ? items : items.filter((x) => !x.adult);
  const hidden = items.length - visible.length;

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
        <form className="search-form" onSubmit={(e) => { e.preventDefault(); setCharId(''); setQuery(toSearchTerm(search, characters)); }}>
          <input className="search" placeholder="搜尋（角色中文名會換成英文），Enter 送出" value={search} onChange={(e) => setSearch(e.target.value)} />
        </form>
        <select className="sel" value={charId} onChange={(e) => pickChar(e.target.value)} title="依角色搜尋">
          <option value="">全部角色</option>
          {characters.map((c) => <option key={c.id} value={c.id}>{c.nameTw}{c.en ? `（${c.en}）` : ''}</option>)}
        </select>
        <select className="sel" value={sort} onChange={(e) => setSort(e.target.value)} disabled={Boolean(query) && source === 'gamebanana'} title={query && source === 'gamebanana' ? '搜尋時依相關度排序' : '排序'}>
          {SORTS.map(([k, l]) => <option key={k} value={k}>{l}</option>)}
        </select>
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
          {!favList && <div className="empty small">讀取中…</div>}
          {favList?.error && <div className="empty">讀取失敗：{favList.error}</div>}
          {Array.isArray(favList) && !favList.length && <div className="empty">還沒有收藏。在 MOD 卡片或詳細資料按 ☆ 收藏，之後這裡會標出有更新的。</div>}
          {Array.isArray(favList) && favList.length > 0 && (
            <div className="grid">
              {favList.filter((x) => showAdult || !x.adult).map((it) => (
                <OnlineCard key={`${it.source}:${it.id}`} it={{ ...it, likes: undefined }} fav onFav={() => toggleFav(it)} onOpen={() => openDetail(it)} onAuthor={openAuthor}
                  badge={it.hasNew ? '有更新' : null} />
              ))}
            </div>
          )}
        </div>
      )}

      {!author && view === 'authors' && (
        <div className="online-body">
          {!feed && <div className="empty small">讀取中…</div>}
          {feed && (
            <>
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
              </div>
              {feed.error && <div className="error-text">{feed.error}</div>}
              {feed.errors?.length > 0 && <div className="card-meta">部分作者讀取失敗：{feed.errors.slice(0, 3).join('；')}</div>}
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
        {error && <div className="empty">讀取失敗：{error}</div>}
        {!error && stale && (
          <div className="warn-box stale-box">
            網路暫時連不上（{stale.error}），先顯示 {new Date(stale.at).toLocaleString('zh-TW', { hour12: false })} 存下來的列表。
            <button className="btn small" onClick={() => load(1, false)} disabled={loading}>重新整理</button>
          </div>
        )}
        {!error && (
          <>
            <div className="online-meta">
              {query && query !== search.trim() && <span>以「{query}」搜尋　</span>}
              {total != null && <span>共 {total} 個</span>}
              {hidden > 0 && <span>（已隱藏 {hidden} 個成人內容）</span>}
            </div>
            <div className="grid">
              {visible.map((it) => <OnlineCard key={it.id} it={it} fav={isFav(it)} onFav={() => toggleFav(it)} onOpen={() => openDetail(it)} onAuthor={openAuthor} />)}
            </div>
            {loading && <div className="empty small">載入中…</div>}
            {!loading && hasMore && <div className="more"><button className="btn" onClick={() => load(page + 1, true)}>載入更多</button></div>}
            {!loading && !items.length && <div className="empty">沒有結果{/\p{Script=Han}/u.test(query) ? '。網站上的名稱多半是英文，換英文關鍵字試試' : ''}</div>}
          </>
        )}
      </div>
      )}

      {detail && (
        <Detail gameId={gameId} detail={detail} source={source} onClose={() => setDetail(null)} onDownload={download}
          fav={isFav(detail.data || detail.item)} onFav={() => toggleFav(detail.data || detail.item)}
          following={favKeys.authors} onFollow={toggleAuthor} onAuthor={openAuthor} />
      )}
    </div>
  );
}

/** 說明與檔案說明翻譯成繁體中文（預設自動翻譯，可切回原文） */
function useTranslation(gameId, d) {
  const [auto, setAutoState] = useState(() => localStorage.getItem(AUTO_TR_KEY) !== '0');
  const [tr, setTr] = useState(null); // { loading, error, desc, files, engine, lang }
  const [showOriginal, setShowOriginal] = useState(false);
  const setAuto = (v) => { setAutoState(v); localStorage.setItem(AUTO_TR_KEY, v ? '1' : '0'); };
  const run = useCallback(async () => {
    if (!d) return;
    const files = (d.files || []).filter((f) => f.description);
    const texts = [d.description || '', ...files.map((f) => f.description)];
    if (!texts.some((t) => t.trim())) return;
    setTr({ loading: true });
    setShowOriginal(false);
    try {
      const r = await api.onlineTranslate(gameId, texts, { charId: d.suggest?.charId ?? null });
      const google = r.find((x) => x.engine === 'google');
      setTr({
        desc: r[0].text,
        files: Object.fromEntries(files.map((f, i) => [f.id, r[i + 1].text])),
        engine: google ? 'google' : 'opencc',
        lang: google?.lang || '',
      });
    } catch (e) {
      setTr({ error: errText(e) });
    }
  }, [gameId, d]);
  useEffect(() => { setTr(null); if (d && auto) run(); }, [d]); // eslint-disable-line react-hooks/exhaustive-deps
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
          <span>{t.showOriginal ? '原文' : tr.engine === 'google' ? `Google 翻譯${LANG_NAME[tr.lang] ? `（原文：${LANG_NAME[tr.lang]}）` : ''}` : '已轉為繁體中文'}</span>
          <button className="link" onClick={() => t.setShowOriginal((v) => !v)}>{t.showOriginal ? '顯示譯文' : '顯示原文'}</button>
        </>
      )}
      <label className="check" title="開啟 MOD 時自動翻譯說明"><input type="checkbox" checked={t.auto} onChange={(e) => t.setAuto(e.target.checked)} />自動翻譯</label>
    </div>
  );
}

/** 線上 MOD 卡片（瀏覽、收藏、追蹤作者共用） */
function OnlineCard({ it, fav, onFav, onOpen, onAuthor, badge }) {
  return (
    <article className="card online-card" onClick={onOpen} {...pressable(onOpen, it.name)}>
      <div className="thumb">
        {it.thumb ? <img src={it.thumb} alt="" loading="lazy" referrerPolicy="no-referrer" /> : <div className="noimg">無預覽圖</div>}
        {it.suggest && <span className="chip">{it.suggest.nameTw}</span>}
        {it.installed && <span className={`chip state ${it.hasUpdate ? 'update' : ''}`}>{it.hasUpdate ? '有更新' : '已安裝'}</span>}
        {badge && <span className="chip state update fav-badge">{badge}</span>}
        {it.adult && <span className="chip adult">18+</span>}
        <button className={`fav-btn ${fav ? 'on' : ''}`} onClick={(e) => { e.stopPropagation(); onFav(); }} aria-label={fav ? '取消收藏' : '收藏'} aria-pressed={fav} title={fav ? '取消收藏' : '收藏（之後在「★ 收藏」看有沒有更新）'}>{fav ? '★' : '☆'}</button>
      </div>
      <div className="card-body">
        <div className="card-title" title={it.name}>{it.name}</div>
        <div className="card-meta"><AuthorName it={it} onAuthor={onAuthor} /> · {fmtDate(it.updatedAt)}</div>
        {it.likes !== undefined && <div className="card-meta">♥ {it.likes}{it.downloads ? ` · ⬇ ${it.downloads}` : ''}{it.category ? ` · ${it.category}` : ''}</div>}
      </div>
    </article>
  );
}

function Detail({ gameId, detail, source, onClose, onDownload, fav, onFav, following = [], onFollow, onAuthor }) {
  const dlg = useDialog({ onClose, label: detail?.name || 'MOD 詳細資料' });
  const d = detail.data;
  const [img, setImg] = useState(0);
  const t = useTranslation(gameId, d);
  const it = d || detail.item;
  const images = d?.images?.length ? d.images : [it.thumb].filter(Boolean);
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
            {it.installed && (
              <div className={`installed-note ${it.hasUpdate ? 'update' : ''}`}>
                {it.hasUpdate ? '⬆ 網站上有較新版本，下載後可選擇取代舊版' : '✓ 已安裝'}：{it.installed.category} / {it.installed.name}
              </div>
            )}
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
            {images[img] && <img className="gallery-main" src={images[img]} alt="" referrerPolicy="no-referrer" />}
            {images.length > 1 && (
              <div className="gallery-strip">
                {images.slice(0, 12).map((u, i) => <img key={u} src={u} alt="" className={i === img ? 'active' : ''} onClick={() => setImg(i)} {...pressable(() => setImg(i), `第 ${i + 1} 張圖`)} aria-pressed={i === img} referrerPolicy="no-referrer" />)}
              </div>
            )}
          </div>
          <div className="detail-side">
            <h4>檔案</h4>
            {detail.loading && !d && <div className="card-meta">讀取中…</div>}
            {detail.error && <div className="error-text">{detail.error}</div>}
            {d?.files?.length === 0 && <div className="card-meta">沒有可下載的檔案</div>}
            {d?.files?.map((f) => (
              <div key={f.id} className="file-row">
                <div className="file-info">
                  <b title={f.name}>{f.name}</b>
                  <small>
                    {fmtSize(f.size)} · {fmtDate(f.date)}{f.version ? ` · v${f.version}` : ''}{f.category ? ` · ${f.category}` : ''}
                    {f.scan && <span className={f.scan === 'clean' ? 'ok' : 'warn-text'}> · 掃毒 {f.scan === 'clean' ? '安全' : f.scan}</span>}
                  </small>
                  {f.description && <small className="file-desc">{t.active && t.tr.files?.[f.id] ? t.tr.files[f.id] : f.description}</small>}
                </div>
                <button className="btn primary" onClick={() => onDownload(d, f)}>下載安裝</button>
              </div>
            ))}
            {detail.nexusHint && (
              <div className="nexus-hint">
                {!detail.nexusHint.hasKey ? (
                  <p>Nexus 下載需要 API 金鑰。請到「⚙ 設定」貼上你的 Nexus API 金鑰。</p>
                ) : (
                  <p>Nexus 規定免費會員要從網頁下載。請在開啟的頁面按 <b>Mod Manager Download</b>
                    {detail.nexusHint.nxmRegistered ? '，ModHub 會自動接手下載。' : '。（先到「⚙ 設定」開啟「處理 nxm:// 連結」，ModHub 才能自動接手；或下載後把壓縮檔拖進 ModHub。）'}
                  </p>
                )}
                <button className="btn" onClick={() => api.openExternal(detail.nexusHint.pageUrl)}>開啟 Nexus 下載頁</button>
              </div>
            )}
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

const fmtJoin = (t) => (t ? new Date(t).toLocaleDateString('zh-TW', { year: 'numeric', month: 'long' }) : '');

/** 作者頁：作者資料 + 他在這個遊戲發布的 MOD */
function AuthorPage({ gameId, author, showAdult, onBack, following, onFollow, isFav, onFav, onOpen }) {
  const [profile, setProfile] = useState(null);
  const [items, setItems] = useState([]);
  const [page, setPage] = useState(1);
  const [hasMore, setHasMore] = useState(false);
  const [total, setTotal] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const adultRef = useRef(showAdult);
  adultRef.current = showAdult;
  const load = useCallback(async (p) => {
    setLoading(true);
    setError('');
    try {
      const r = await loadEnough((n) => api.authorPage(gameId, author.id, n), p, adultRef.current);
      if (p === 1 && r.profile) setProfile(r.profile);
      setItems((prev) => (p === 1 ? r.items : [...prev, ...r.items.filter((x) => !prev.some((y) => y.id === x.id))]));
      setHasMore(Boolean(r.hasMore));
      if (r.total != null) setTotal(r.total);
      setPage(r.page);
    } catch (e) {
      setError(errText(e));
    } finally {
      setLoading(false);
    }
  }, [gameId, author.id]);
  useEffect(() => { setProfile(null); setItems([]); setTotal(null); load(1); }, [load]);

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
      {error && <div className="empty">讀取失敗：{error}</div>}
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

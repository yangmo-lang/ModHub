import { locale, nameHit } from './i18n/index.js';
import React, { useEffect, useRef, useState } from 'react';
import BlueprintConvert, { loadRoute } from './BlueprintConvert.jsx';
import { convertQueue } from './lib/convertQueue.js';
import BlueprintImport from './BlueprintImport.jsx';
import { addToList, loadList, saveList, subscribeImportList } from './lib/importList.js';
import BlueprintSites from './BlueprintSites.jsx';
import BlueprintSaved from './BlueprintSaved.jsx';
import { addSaved, loadSaved, migrateFavs, removeSaved, restoreSaved, subscribeSaved } from './lib/blueprintSaved.js';
import { useFindKey } from './lib/useFindKey.js';
import { errText } from './lib/errText.js';

const api = window.modhub;
const fmtFull = (t) => (t ? new Date(t).toLocaleString(locale()) : '');
const SERVER_KEY = 'modhub.blueprint.server';
const MODE_KEY = 'modhub.blueprint.mode';

/** 依名稱（或分段標題）、分類與收藏過濾；底下沒有東西的分段標題不顯示 */
export function filterEntries(entries, q, favs, onlyFav, sectionFilter = '') {
  const qq = q.trim().toLowerCase();
  const out = [];
  let section = null;
  let sectionHit = false;
  let inPicked = !sectionFilter;
  for (const e of entries) {
    if (e.type === 'section') {
      section = e;
      inPicked = !sectionFilter || e.title === sectionFilter;
      sectionHit = Boolean(qq) && nameHit(qq, e.title);
      continue;
    }
    if (!inPicked) continue;
    if (onlyFav && !favs.has(e.code)) continue;
    if (qq && !sectionHit && !nameHit(qq, e.label)) continue;
    if (section) { out.push(section); section = null; }
    out.push(e);
  }
  return out;
}

/** 藍圖分頁：藍圖庫（一圖流）／更多網站（社群網站的原始網頁）／跨服轉換（AKEBluePrint）／匯入遊戲（MaaEnd）／我的收藏 */
let toldFull = false; // 舊 ★ 放不下只講一次，不要每次打開分頁都跳
export default function Blueprint({ showToast }) {
  const [mode, setMode] = useState(() => (['convert', 'sites', 'import', 'saved'].includes(localStorage.getItem(MODE_KEY)) ? localStorage.getItem(MODE_KEY) : 'library'));
  const [prefill, setPrefill] = useState(null);
  const [importCount, setImportCount] = useState(() => loadList().length);
  const [savedCount, setSavedCount] = useState(() => loadSaved().length);
  useEffect(() => subscribeImportList((list) => setImportCount(list.length)), []);
  useEffect(() => subscribeSaved((list) => setSavedCount(list.length)), []);
  useEffect(() => {
    if (migrateFavs().full && !toldFull) { toldFull = true; showToast('個人收藏已滿（最多 200 個），部分未加入', 'error'); }
  }, [showToast]);
  const pick = (m) => { setMode(m); localStorage.setItem(MODE_KEY, m); };
  // 藍圖庫的碼按「轉換」：帶到跨服轉換（一圖流的歐美服 key 是 eu-us）
  const toConvert = (code, region) => { setPrefill({ code, source: region === 'eu-us' ? 'eu' : region, n: Date.now() }); pick('convert'); };
  // 匯入清單裡別服的碼「全部轉換」：排進跨服轉換，目標是遊戲的伺服器（region：'cn' | 'global'）
  const toConvertAll = (items, region) => {
    const last = loadRoute();
    const route = region === 'cn'
      ? { source: last.source !== 'cn' ? last.source : 'asia', target: 'cn' }
      : { source: 'cn', target: last.target !== 'cn' ? last.target : 'asia' };
    // 一個一個按「轉換」：前面按的還沒轉就接在後面
    const q = convertQueue.get();
    const same = q.route.source === route.source && q.route.target === route.target;
    const before = items.length === 1 && same ? q.items.filter((x) => x.status === 'waiting' && x.code !== items[0].code) : [];
    if (!convertQueue.load([...before, ...items], route)) showToast('排隊轉換正在進行中，先等它做完或按「停止」', 'error');
    setPrefill(null);
    pick('convert');
  };
  const modeSwitch = (
    <div className="seg">
      <button className={mode === 'library' ? 'active' : ''} onClick={() => pick('library')}>藍圖庫</button>
      <button className={mode === 'sites' ? 'active' : ''} onClick={() => pick('sites')}>更多網站</button>
      <button className={mode === 'convert' ? 'active' : ''} onClick={() => pick('convert')}>跨服轉換</button>
      <button className={mode === 'import' ? 'active' : ''} onClick={() => pick('import')}>匯入遊戲{importCount > 0 ? `（${importCount}）` : ''}</button>
      <button className={mode === 'saved' ? 'active' : ''} onClick={() => pick('saved')}>★ 收藏{savedCount > 0 ? `（${savedCount}）` : ''}</button>
    </div>
  );
  if (mode === 'sites') return <BlueprintSites showToast={showToast} modeSwitch={modeSwitch} onConvert={toConvert} />;
  if (mode === 'import') return <BlueprintImport showToast={showToast} modeSwitch={modeSwitch} onConvertAll={toConvertAll} />;
  if (mode === 'saved') return <BlueprintSaved showToast={showToast} modeSwitch={modeSwitch} onConvert={toConvert} />;
  return mode === 'convert'
    ? <BlueprintConvert showToast={showToast} modeSwitch={modeSwitch} prefill={prefill} />
    : <BlueprintLibrary showToast={showToast} modeSwitch={modeSwitch} onConvert={toConvert} />;
}

/** 終末地 AIC 藍圖：執行時讀取「終末地一圖流」的公開資料，ModHub 不內建內容 */
function BlueprintLibrary({ showToast, modeSwitch, onConvert }) {
  const [data, setData] = useState(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [server, setServer] = useState(() => localStorage.getItem(SERVER_KEY) || 'cn');
  const [detectedRegion, setDetectedRegion] = useState(''); // 'cn' | 'global' | ''
  const [sectionFilter, setSectionFilter] = useState('');
  const [copied, setCopied] = useState('');
  const copyTimer = useRef(null);
  useEffect(() => () => clearTimeout(copyTimer.current), []);
  const [q, setQ] = useState('');
  const [onlyFav, setOnlyFav] = useState(false);
  // ★ 只看「★ 收藏」那一份清單
  const [favs, setFavs] = useState(() => new Set(loadSaved().map((x) => x.code)));
  useEffect(() => subscribeSaved((list) => setFavs(new Set(list.map((x) => x.code)))), []);
  const [inImport, setInImport] = useState(() => new Set(loadList().map((x) => x.code)));
  useEffect(() => subscribeImportList((list) => setInImport(new Set(list.map((x) => x.code)))), []);
  // 偵測本機終末地遊戲伺服器：尚未手動選過伺服器時自動切過去，並在伺服器按鈕上標記
  useEffect(() => {
    let alive = true;
    api?.meImportState?.().then((s) => {
      if (!alive || !s?.region) return;
      setDetectedRegion(s.region);
      if (!localStorage.getItem(SERVER_KEY)) {
        setServer(s.region === 'cn' ? 'cn' : 'asia');
      }
    }).catch(() => {});
    return () => { alive = false; };
  }, []);
  const toggleFav = (code, label = '', tag = '', regionKey = '') => {
    const list = loadSaved();
    const index = list.findIndex((x) => x.code === code);
    if (index < 0) {
      const r = addSaved({ code, label, tag, region: regionKey === 'cn' ? 'cn' : 'global', server: regionKey === 'eu-us' ? 'eu' : regionKey });
      if (r.full) showToast('個人收藏已滿（最多 200 個）', 'error');
      return;
    }
    const old = list[index];
    removeSaved(code);
    // 有自己寫的備註或改過名稱的，誤按要救得回來
    if (old.note || (old.label && old.label !== String(label).trim().slice(0, 80))) {
      showToast('已從個人收藏移除', 'info', {
        label: '復原',
        plain: true,
        run: () => { if (restoreSaved(old, index).full) showToast('個人收藏已滿（最多 200 個）', 'error'); },
      });
    }
  };

  const load = async (force) => {
    setBusy(true);
    setError('');
    try { setData(await api.blueprintGet(force)); } catch (e) { setError(errText(e)); } finally { setBusy(false); }
  };
  useEffect(() => { load(false); }, []);
  const searchRef = useRef(null);
  useFindKey(searchRef);

  const pick = (k) => { setServer(k); setSectionFilter(''); localStorage.setItem(SERVER_KEY, k); };
  const copy = async (code, label) => {
    try {
      await navigator.clipboard.writeText(code);
      setCopied(code);
      showToast(`已複製「${label}」的藍圖碼`);
      clearTimeout(copyTimer.current);
      copyTimer.current = setTimeout(() => setCopied((c) => (c === code ? '' : c)), 1500);
    } catch (e) { showToast(`複製失敗：${errText(e)}`, 'error'); }
  };
  const copyFiltered = async (items) => {
    if (!items.length) return;
    try {
      await navigator.clipboard.writeText(items.map((e) => `${e.label ? `[${e.label}] ` : ''}${e.code}`).join('\n'));
      showToast(`已複製 ${items.length} 組藍圖碼`);
    } catch (e) { showToast(`複製失敗：${errText(e)}`, 'error'); }
  };

  const region = data?.regions.find((r) => r.key === server) || data?.regions[0];
  const src = data?.source;
  const sections = [];
  if (region) {
    let cur = null;
    for (const e of region.entries) {
      if (e.type === 'section') { cur = { title: e.title, count: 0 }; sections.push(cur); }
      else if (cur) cur.count++;
    }
  }
  const activeSection = sections.some((s) => s.title === sectionFilter) ? sectionFilter : '';
  const shown = region ? filterEntries(region.entries, q, favs, onlyFav, activeSection) : [];
  const isMyServer = (key) => (detectedRegion === 'cn' && key === 'cn') || (detectedRegion === 'global' && (key === 'asia' || key === 'eu-us'));

  return (
    <div className="blueprint">
      <header className="toolbar">
        {modeSwitch}
        {data && (
          <div className="seg">
            {data.regions.map((r) => (
              <button
                key={r.key}
                className={r.key === region?.key ? 'active' : ''}
                onClick={() => pick(r.key)}
                title={isMyServer(r.key) ? '符合你本機安裝的遊戲伺服器' : undefined}
              >
                {r.title.replace(/藍圖碼$/, '')}{isMyServer(r.key) ? ' ●' : ''}
              </button>
            ))}
          </div>
        )}
        <div className="spacer" />
        {data && <span className="codex-src">更新於 {fmtFull(data.fetchedAt)}{data.stale ? '（離線，顯示上次的資料）' : ''}</span>}
        <button className="btn" onClick={() => load(true)} disabled={busy}>{busy ? '讀取中…' : '↻ 更新'}</button>
        <button className="btn" onClick={() => api.openExternal(src?.page || 'https://ef.yituliu.cn/aic/blueprint')}>原網頁</button>
      </header>

      <div className="blueprint-body">
        {error && <div className="warn-box">{error}</div>}
        {data?.stale && data.error && (
          <div className="warn-box">讀不到最新的藍圖（{data.error}），先顯示 {fmtFull(data.fetchedAt)} 的資料。最新內容請按「原網頁」查看。</div>
        )}
        {data?.source?.relocated && (
          <div className="card-meta">一圖流的藍圖原始檔已搬到 <code>{data.source.file.replace(/^https:\/\/raw\.githubusercontent\.com\/[^/]+\/[^/]+\//, '')}</code>，ModHub 已自動改讀新位置。</div>
        )}
        {!data && !error && <div className="empty">讀取藍圖中…</div>}

        {data && (
          <>
            <h2 className="bp-title">{data.title || '終末地 AIC 藍圖'}</h2>
            <p className="card-meta">在遊戲內 AIC 的藍圖介面貼上藍圖碼即可匯入。請選擇你的伺服器：國服、亞服、歐美服的藍圖碼不通用，其他伺服器的碼可以到「跨服轉換」換成你的伺服器。</p>

            {region && (() => {
              const allItems = region.entries.filter((e) => e.type !== 'section');
              const items = shown.filter((e) => e.type !== 'section');
              const addable = items.filter((e) => !inImport.has(e.code));
              const filtering = Boolean(q.trim() || onlyFav || activeSection);
              return (
              <>
              <div className="row bp-bar">
                <div className="search-wrap">
                  <input ref={searchRef} className="search" title="Ctrl+F" placeholder="搜尋藍圖名稱或分類" value={q} onChange={(e) => setQ(e.target.value)} aria-label="搜尋藍圖" />
                  {q && <button type="button" className="search-clear" onClick={() => setQ('')} title="清除搜尋" aria-label="清除搜尋">✕</button>}
                </div>
                <label className="check"><input type="checkbox" checked={onlyFav} onChange={(e) => setOnlyFav(e.target.checked)} /> 只看收藏</label>
                {filtering && <span className="card-meta">{items.length}/{allItems.length}</span>}
                {items.length > 1 && (
                  <button className="btn small ghost" onClick={() => copyFiltered(items)} title="複製目前清單中的所有藍圖碼">📋 複製全部碼（{items.length}）</button>
                )}
                {addable.length > 1 && (
                  <button className="btn small" onClick={() => addToList(showToast, addable.map((e) => ({ code: e.code, label: e.label })))}>
                    全部加入匯入（{addable.length}）
                  </button>
                )}
              </div>
              {sections.length >= 2 && (
                <div className="bp-cat-chips" role="group" aria-label="藍圖分類篩選">
                  <button type="button" className={`tag-chip ${!activeSection ? 'active' : 'ghost'}`} onClick={() => setSectionFilter('')}>全部分類</button>
                  {sections.map((s) => (
                    <button key={s.title} type="button" className={`tag-chip ${activeSection === s.title ? 'active' : 'ghost'}`} onClick={() => setSectionFilter(activeSection === s.title ? '' : s.title)}>
                      {s.title} <small>{s.count}</small>
                    </button>
                  ))}
                </div>
              )}
              </>
              );
            })()}
            {region && !shown.length && <div className="card-meta">{onlyFav && !q.trim() ? '這個伺服器還沒有收藏（按藍圖右邊的 ☆）' : '沒有符合的藍圖'}</div>}
            {region && (() => {
              let currentSec = '';
              return (
              <div className="bp-list">
                {shown.map((e, i) => {
                  if (e.type === 'section') { currentSec = e.title; return <h3 key={i} className="bp-section">{e.title}</h3>; }
                  const secTag = currentSec;
                  return (
                    <div key={i} className="bp-item">
                      <span className="bp-label">{e.label}</span>
                      <code className="bp-code">{e.code}</code>
                      <span className="bp-acts">
                        <button className="btn small" onClick={() => toggleFav(e.code, e.label, secTag, region.key)} aria-pressed={favs.has(e.code)} aria-label={`收藏 ${e.label}`} title={favs.has(e.code) ? '取消收藏' : '收藏'}>{favs.has(e.code) ? '★' : '☆'}</button>
                        {['cn', 'asia', 'eu-us'].includes(region.key) && <button className="btn small" onClick={() => onConvert(e.code, region.key)} title="轉成其他伺服器的藍圖碼">轉換</button>}
                        <button className={`btn small ${copied === e.code ? 'primary' : ''}`} onClick={() => copy(e.code, e.label)}>{copied === e.code ? '已複製' : '複製'}</button>
                        <button className={`btn small ${inImport.has(e.code) ? 'ghost' : ''}`}
                          onClick={() => {
                            if (inImport.has(e.code)) {
                              saveList(loadList().filter((x) => x.code !== e.code));
                              showToast('已從匯入清單移除');
                            } else {
                              addToList(showToast, [e.code], e.label);
                            }
                          }}
                          title={inImport.has(e.code) ? '從「匯入遊戲」清單移除' : '加到「匯入遊戲」的清單'}>
                          {inImport.has(e.code) ? '✓ 已加入' : '＋匯入'}
                        </button>
                      </span>
                    </div>
                  );
                })}
              </div>
              );
            })()}

            {data.videos?.length > 0 && (
              <>
                <h3 className="bp-section">教學影片</h3>
                <div className="bp-links">
                  {data.videos.map((u) => <button key={u} className="link" onClick={() => api.openExternal(u)}>{u.replace(/^https:\/\/(www\.)?/, '')}</button>)}
                </div>
              </>
            )}

            {data.images?.length > 0 && (
              <>
                <h3 className="bp-section">基地一圖流</h3>
                <div className="bp-images">
                  {data.images.map((u) => (
                    <button key={u} className="bp-img" onClick={() => api.openExternal(u)} title="在瀏覽器開啟原圖">
                      <img src={u} alt="" loading="lazy" referrerPolicy="no-referrer" />
                    </button>
                  ))}
                </div>
              </>
            )}

            <div className="bp-credit">
              資料來源：<button className="link" onClick={() => api.openExternal(src.page)}>終末地一圖流（ef.yituliu.cn/aic/blueprint）</button>，
              依 <button className="link" onClick={() => api.openExternal(src.license.url)}>{src.license.name}</button> 授權，禁止商業使用。
              ModHub 不內建這些內容，只在執行時讀取一圖流公開的
              <button className="link" onClick={() => api.openExternal(src.repo)}>原始碼頁面</button>
              並顯示；變更：標題與名稱轉為繁體中文，藍圖碼未修改。遊戲相關內容版權屬上海鷹角網路。
            </div>
          </>
        )}
      </div>
    </div>
  );
}

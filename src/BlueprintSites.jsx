import React, { useEffect, useRef, useState } from 'react';
import { api, errText } from './common.jsx';
import { SiteFrame } from './MapView.jsx';
import { PageTranslate } from './Translate.jsx';
import { addToList, loadList, subscribeImportList } from './lib/importList.js';
import { addSaved, guessRegion, loadSaved, subscribeSaved } from './lib/blueprintSaved.js';

const SITE_KEY = 'modhub.blueprint.site';
const AUTO_CLIP_KEY = 'modhub.blueprint.autoClip';
const AUTO_ADD_KEY = 'modhub.blueprint.autoAdd';

// 各網站的精簡標記：讓下拉選單與站點指南一眼看懂伺服器與語言
const SITE_META = {
  talos: { region: '亞 / 歐美', lang: '中 / 英', brief: '可依產物、尺寸篩選，附截圖' },
  eftools: { region: '全服', lang: '英', brief: '社群數量最多，可依版本篩選' },
  hongshan: { region: '國服', lang: '簡 / 英 / 日', brief: '照基地進度排好的圖文產線攻略' },
  gamewith: { region: '亞 / 歐美', lang: '英', brief: '攻略站精選，每張附亞服與歐美服碼' },
  gamerch: { region: '亞服', lang: '日', brief: '日文攻略 Wiki 整理，亞服專用' },
};

const readBool = (k, fallback) => {
  const v = localStorage.getItem(k);
  return v === null ? fallback : v === '1';
};

/**
 * 其他藍圖網站：在 ModHub 裡直接開他們的網頁，自己瀏覽、按網站上的複製；
 * 內容屬於各網站，ModHub 不抓取也不轉載。複製到藍圖碼時可自動偵測，一鍵加入匯入、收藏或跨服轉換
 */
export default function BlueprintSites({ showToast, modeSwitch, onConvert }) {
  const [sites, setSites] = useState([]);
  const [id, setId] = useState(() => localStorage.getItem(SITE_KEY) || '');
  const [showGuide, setShowGuide] = useState(false);
  const [autoClip, setAutoClip] = useState(() => readBool(AUTO_CLIP_KEY, true));
  const [autoAdd, setAutoAdd] = useState(() => readBool(AUTO_ADD_KEY, false));
  const [detected, setDetected] = useState(null); // { code, region, siteName }
  const [inImport, setInImport] = useState(() => new Set(loadList().map((x) => x.code)));
  const [inSaved, setInSaved] = useState(() => new Set(loadSaved().map((x) => x.code)));

  const lastSeenRef = useRef('');
  const autoAddRef = useRef(autoAdd);
  autoAddRef.current = autoAdd;
  const siteRef = useRef(null);

  useEffect(() => { api.blueprintSites().then(setSites).catch(() => setSites([])); }, []);
  useEffect(() => subscribeImportList((list) => setInImport(new Set(list.map((x) => x.code)))), []);
  useEffect(() => subscribeSaved((list) => setInSaved(new Set(list.map((x) => x.code)))), []);

  const site = sites.find((s) => s.id === id) || sites[0];
  siteRef.current = site;

  const pick = (k) => {
    setId(k);
    localStorage.setItem(SITE_KEY, k);
    setShowGuide(false);
  };

  const toggleAutoClip = (checked) => {
    setAutoClip(checked);
    localStorage.setItem(AUTO_CLIP_KEY, checked ? '1' : '0');
    if (!checked) setDetected(null);
  };

  const toggleAutoAdd = (checked) => {
    setAutoAdd(checked);
    localStorage.setItem(AUTO_ADD_KEY, checked ? '1' : '0');
  };

  // 開啟自動偵測時，僅在本分頁可見期間輕量檢查剪貼簿是否出現新的藍圖碼
  useEffect(() => {
    if (!autoClip) return undefined;
    let alive = true;
    // 進場先記錄目前剪貼簿裡的碼，避免一打開分頁就彈出舊的碼
    api.blueprintCopied().then((c) => { if (alive) lastSeenRef.current = c || ''; }).catch(() => {});
    const timer = setInterval(async () => {
      if (!alive || document.visibilityState === 'hidden') return;
      try {
        const code = await api.blueprintCopied();
        if (!alive || !code || code === lastSeenRef.current) return;
        lastSeenRef.current = code;
        const siteName = siteRef.current?.name || '';
        const region = guessRegion(code);
        setDetected({ code, region, siteName });
        if (autoAddRef.current) {
          addToList(showToast, [code], siteName);
        }
      } catch { /* 忽略偶發剪貼簿讀取失敗 */ }
    }, 1200);
    return () => { alive = false; clearInterval(timer); };
  }, [autoClip, showToast]);

  const convert = async () => {
    try {
      const code = await api.blueprintCopied();
      if (code) onConvert(code, /^EF01/.test(code) ? 'cn' : 'asia');
      else showToast('剪貼簿裡沒有藍圖碼：先在網頁上複製一個（EF01 或 EFO01 開頭）', 'error');
    } catch (e) { showToast(errText(e), 'error'); }
  };

  const addCopied = async () => {
    try {
      const code = await api.blueprintCopied();
      if (code) addToList(showToast, [code], site?.name || '');
      else showToast('剪貼簿裡沒有藍圖碼：先在網頁上複製一個（EF01 或 EFO01 開頭）', 'error');
    } catch (e) { showToast(errText(e), 'error'); }
  };

  const saveDetected = () => {
    if (!detected) return;
    const r = addSaved({ code: detected.code, label: detected.siteName ? `來自 ${detected.siteName}` : '', tag: detected.siteName || '', region: detected.region });
    if (r.full) showToast('個人收藏已滿（最多 200 個）', 'error');
    else showToast(r.added ? '已加入個人藍圖收藏' : '這個藍圖碼已在個人收藏中');
  };

  return (
    <div className="blueprint bp-sites">
      <header className="toolbar bp-sites-bar">
        {modeSwitch}
        <select
          className="bp-site-select"
          aria-label="藍圖網站"
          value={site?.id || ''}
          onChange={(e) => pick(e.target.value)}
        >
          {sites.map((s) => {
            const m = SITE_META[s.id];
            return (
              <option key={s.id} value={s.id}>
                {m ? `${s.name} · ${m.region}（${m.lang}）` : s.name}
              </option>
            );
          })}
        </select>
        <button
          type="button"
          className={`btn small ${showGuide ? 'primary' : 'ghost'}`}
          onClick={() => setShowGuide((v) => !v)}
          title="查看各藍圖網站的伺服器與語言特色，快速切換"
        >
          {showGuide ? '收合指南' : '站點指南'}
        </button>
        <div className="spacer" />
        <label className="check bp-auto-chk" title="在網頁上複製藍圖碼後，自動跳出快捷列方便加入匯入、收藏或轉換">
          <input type="checkbox" checked={autoClip} onChange={(e) => toggleAutoClip(e.target.checked)} />
          自動偵測複製
        </label>
        {autoClip && (
          <label className="check bp-auto-chk" title="偵測到新複製的藍圖碼時，直接加入「匯入遊戲」清單">
            <input type="checkbox" checked={autoAdd} onChange={(e) => toggleAutoAdd(e.target.checked)} />
            自動加入匯入
          </label>
        )}
        <button className="btn small" onClick={convert} title="在網頁上複製別的伺服器的藍圖碼後，按這裡帶去跨服轉換">⇄ 轉換</button>
        <button className="btn small" onClick={addCopied} title="在網頁上複製藍圖碼後，按這裡加到「匯入遊戲」的清單">＋ 匯入</button>
      </header>

      {showGuide && sites.length > 0 && (
        <div className="bp-sites-drawer" role="region" aria-label="藍圖網站指南">
          {sites.map((s) => {
            const m = SITE_META[s.id];
            const active = s.id === site?.id;
            return (
              <button
                key={s.id}
                type="button"
                className={`bp-site-card ${active ? 'active' : ''}`}
                onClick={() => pick(s.id)}
              >
                <div className="bp-site-card-head">
                  <strong translate="no">{s.name}</strong>
                  {m && <span className="bp-site-badge">{m.region}</span>}
                  {m && <span className="bp-site-badge muted">{m.lang}</span>}
                </div>
                <div className="bp-site-card-desc">{m?.brief || s.note}</div>
              </button>
            );
          })}
        </div>
      )}

      {detected && (
        <div className="bp-clip-bar" role="status">
          <span className="bp-site-badge">{detected.region === 'cn' ? '國服' : '國際服'}</span>
          <span>偵測到新藍圖碼</span>
          <code className="bp-code">{detected.code}</code>
          <div className="spacer" />
          <button
            type="button"
            className={`btn small ${inImport.has(detected.code) ? 'ghost' : 'primary'}`}
            onClick={() => addToList(showToast, [detected.code], detected.siteName)}
          >
            {inImport.has(detected.code) ? '✓ 已在匯入清單' : '＋ 加入匯入'}
          </button>
          <button
            type="button"
            className={`btn small ${inSaved.has(detected.code) ? 'ghost' : ''}`}
            onClick={saveDetected}
          >
            {inSaved.has(detected.code) ? '★ 已收藏' : '☆ 收藏'}
          </button>
          <button
            type="button"
            className="btn small"
            onClick={() => onConvert(detected.code, detected.region === 'cn' ? 'cn' : 'asia')}
          >
            ⇄ 跨服轉換
          </button>
          <button type="button" className="link" onClick={() => setDetected(null)} aria-label="關閉提示">✕</button>
        </div>
      )}

      {site && <SiteFrame key={site.id} site={site} partition="persist:modhub-blueprints" credit={site.note} tools={(getView) => <PageTranslate getView={getView} />} />}
    </div>
  );
}

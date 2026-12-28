import React, { useEffect, useState } from 'react';
import { api, errText } from './common.jsx';
import { SiteFrame } from './MapView.jsx';
import { addToList } from './lib/importList.js';

const SITE_KEY = 'modhub.blueprint.site';

/**
 * 其他藍圖網站：在 ModHub 裡直接開他們的網頁，自己瀏覽、按網站上的複製；
 * 內容屬於各網站，ModHub 不抓取也不轉載。複製到別的伺服器的碼時，可以直接帶去跨服轉換
 */
export default function BlueprintSites({ showToast, modeSwitch, onConvert }) {
  const [sites, setSites] = useState([]);
  const [id, setId] = useState(() => localStorage.getItem(SITE_KEY) || '');
  useEffect(() => { api.blueprintSites().then(setSites).catch(() => setSites([])); }, []);
  const site = sites.find((s) => s.id === id) || sites[0];
  const pick = (k) => { setId(k); localStorage.setItem(SITE_KEY, k); };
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
      if (code) addToList(showToast, [code]);
      else showToast('剪貼簿裡沒有藍圖碼：先在網頁上複製一個（EF01 或 EFO01 開頭）', 'error');
    } catch (e) { showToast(errText(e), 'error'); }
  };
  return (
    <div className="blueprint bp-sites">
      <header className="toolbar">
        {modeSwitch}
        <div className="seg" role="group" aria-label="藍圖網站">
          {sites.map((s) => <button key={s.id} translate="no" title={s.name} className={s.id === site?.id ? 'active' : ''} onClick={() => pick(s.id)}>{s.name}</button>)}
        </div>
        <div className="spacer" />
        <button className="btn" onClick={convert} title="在網頁上複製別的伺服器的藍圖碼後，按這裡帶去跨服轉換">⇄ 轉換剛複製的碼</button>
        <button className="btn" onClick={addCopied} title="在網頁上複製藍圖碼後，按這裡加到「匯入遊戲」的清單">＋ 加入剛複製的碼</button>
      </header>
      {site && <SiteFrame key={site.id} site={site} partition="persist:modhub-blueprints" credit={site.note} />}
    </div>
  );
}

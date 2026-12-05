// 戰績角色匯出成橫幅圖：產生一頁 HTML，在隱藏的離屏視窗載入（遠端頭像照常顯示），等圖片載完後截圖存成 PNG
const GAME_NAME = { SRMI: '崩壞：星穹鐵道', ZZMI: '絕區零', EFMI: '明日方舟：終末地', GIMI: '原神' };
const CHARS_WORD = { SRMI: '角色', ZZMI: '代理人', EFMI: '幹員', GIMI: '角色' };
const BANNER_WIDTH = 1600; // CSS 寬度；實際輸出 × SCALE
const SCALE = 2;
const COLS = 8;

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const RARITY_COLOR = (r) => {
  const k = String(r ?? '').toLowerCase();
  if (k === '6' || k === '5' || k === 's') return '#f59e0b';
  if (k === '4' || k === 'a') return '#a855f7';
  if (k === '3' || k === 'b') return '#3b82f6';
  return '#6b7280';
};
const pad2 = (n) => String(n).padStart(2, '0');
const fmtDate = (t) => { const d = new Date(t || Date.now()); return `${d.getFullYear()}/${pad2(d.getMonth() + 1)}/${pad2(d.getDate())}`; };

/** 橫幅 HTML（純函式，方便測試） */
function bannerHtml(data, characters = data?.characters || []) {
  const role = data?.role || {};
  const stats = (data?.stats || []).slice(0, 8);
  const cards = characters.map((c) => `
    <div class="c">
      <div class="f" style="border-color:${RARITY_COLOR(c.rarity)}">
        ${c.icon ? `<img src="${esc(c.icon)}" referrerpolicy="no-referrer">` : `<span class="ph">${esc(String(c.name || '?').slice(0, 1))}</span>`}
        ${c.badge ? `<em class="${String(c.badge).includes('+') ? 'sig' : ''}">${esc(c.badge)}</em>` : ''}
        <small>Lv.${esc(c.level)}</small>
      </div>
      <b>${esc(c.name)}</b>
      ${c.weapon ? `<i>${c.weapon.icon ? `<img src="${esc(c.weapon.icon)}" referrerpolicy="no-referrer">` : ''}<span>${esc(c.weapon.name)}</span></i>` : '<i class="none">—</i>'}
    </div>`).join('');
  return `<!doctype html><html><head><meta charset="utf-8"><style>
  * { box-sizing: border-box; margin: 0; }
  html, body { background: #12141b; }
  body { width: ${BANNER_WIDTH}px; padding: 28px 32px 24px; font-family: "Microsoft JhengHei UI", "Microsoft JhengHei", "Noto Sans TC", "PingFang TC", sans-serif; color: #e6e8ef; }
  header { display: flex; align-items: flex-end; gap: 24px; padding-bottom: 18px; border-bottom: 1px solid #2a2f3c; margin-bottom: 20px; }
  .who h1 { font-size: 30px; font-weight: 700; }
  .who p { color: #8b92a5; font-size: 14px; margin-top: 4px; }
  .stats { display: flex; gap: 10px; flex-wrap: wrap; flex: 1; justify-content: flex-end; }
  .stats div { background: #1f2330; border-radius: 10px; padding: 6px 14px; min-width: 84px; }
  .stats span { display: block; color: #8b92a5; font-size: 11px; }
  .stats b { font-size: 17px; font-variant-numeric: tabular-nums; }
  .grid { display: grid; grid-template-columns: repeat(${COLS}, 1fr); gap: 14px 12px; }
  .c { background: #1b1e27; border: 1px solid #2a2f3c; border-radius: 12px; padding: 10px 8px 9px; display: flex; flex-direction: column; align-items: center; gap: 6px; min-width: 0; }
  .f { position: relative; width: 104px; height: 104px; border-radius: 12px; overflow: hidden; background: #262b38; border-bottom: 4px solid; }
  .f > img { width: 100%; height: 100%; object-fit: cover; object-position: center top; }
  .ph { display: grid; place-items: center; height: 100%; font-size: 40px; font-weight: 700; color: #8b92a5; }
  .f em { position: absolute; top: 0; right: 0; font-style: normal; font-weight: 800; font-size: 15px; padding: 3px 7px; background: rgba(0,0,0,.72); color: #fff; border-bottom-left-radius: 9px; }
  .f em.sig { background: rgba(180,83,9,.95); }
  .f small { position: absolute; left: 0; bottom: 0; font-size: 11px; font-weight: 700; padding: 2px 5px; background: rgba(0,0,0,.65); color: #fff; border-top-right-radius: 7px; }
  .c > b { font-size: 15px; max-width: 100%; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  .c > i { font-style: normal; font-size: 12px; color: #a9b0c2; display: flex; align-items: center; gap: 4px; max-width: 100%; }
  .c > i img { width: 22px; height: 22px; object-fit: contain; flex: none; }
  .c > i span { white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  .c > i.none { color: #4b5263; }
  footer { margin-top: 18px; color: #5b6275; font-size: 12px; display: flex; justify-content: space-between; }
  </style></head><body>
  <header>
    <div class="who">
      <h1>${esc(role.name || '—')}</h1>
      <p>${esc(GAME_NAME[data?.gameId] || '')} · UID ${esc(role.uid || '')}${role.server ? ` · ${esc(role.server)}` : ''}${role.level ? ` · Lv.${esc(role.level)}` : ''}</p>
    </div>
    <div class="stats">${stats.map((s) => `<div><span>${esc(s.label)}</span><b>${esc(s.value)}</b></div>`).join('')}</div>
  </header>
  <div class="grid">${cards}</div>
  <footer><span>${esc(CHARS_WORD[data?.gameId] || '角色')} ${characters.length} 位 · 右上角：${data?.gameId === 'EFMI' ? '潛能' : data?.gameId === 'SRMI' ? '星魂' : data?.gameId === 'ZZMI' ? '影畫' : '命座'} + 專武${data?.gameId === 'SRMI' ? '疊影' : data?.gameId === 'EFMI' ? '潛能' : '精煉'}</span><span>${fmtDate(data?.fetchedAt)} · ModHub</span></footer>
  </body></html>`;
}

/** 在離屏視窗載入橫幅並截圖，回傳 PNG Buffer */
async function renderBanner(html, { BrowserWindow, timeoutMs = 20000 } = {}) {
  const win = new BrowserWindow({
    show: false, width: BANNER_WIDTH * SCALE, height: 800, useContentSize: true,
    webPreferences: { offscreen: true, sandbox: true, contextIsolation: true, nodeIntegration: false, javascript: true, zoomFactor: SCALE },
  });
  try {
    await win.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(html)}`);
    win.webContents.setZoomFactor(SCALE);
    // 等所有圖片載完（載不到的也算完成），最多 timeoutMs
    const h = await win.webContents.executeJavaScript(`new Promise((resolve) => {
      const imgs = [...document.images];
      let left = imgs.length;
      const done = () => resolve(Math.ceil(document.documentElement.scrollHeight));
      const timer = setTimeout(done, ${timeoutMs});
      if (!left) { clearTimeout(timer); return done(); }
      for (const im of imgs) {
        const fin = () => { im.onload = im.onerror = null; if (--left === 0) { clearTimeout(timer); done(); } };
        if (im.complete) fin(); else { im.onload = fin; im.onerror = () => { im.style.visibility = 'hidden'; fin(); }; }
      }
    })`, true);
    win.setContentSize(BANNER_WIDTH * SCALE, Math.max(200, h * SCALE));
    await new Promise((r) => setTimeout(r, 400)); // 等改尺寸後重新繪製
    const img = await win.webContents.capturePage();
    return img.toPNG();
  } finally {
    if (!win.isDestroyed()) win.destroy();
  }
}

module.exports = { bannerHtml, renderBanner, BANNER_WIDTH, SCALE, COLS };

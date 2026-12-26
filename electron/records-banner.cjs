// 戰績角色匯出成橫幅圖：產生一頁 HTML，在隱藏的離屏視窗載入（遠端頭像照常顯示），等圖片載完後截圖存成 PNG
const { createPng } = require('./png-stream.cjs');

const GAME_NAME = { SRMI: '崩壞：星穹鐵道', ZZMI: '絕區零', EFMI: '明日方舟：終末地', GIMI: '原神' };
const CHARS_WORD = { SRMI: '角色', ZZMI: '代理人', EFMI: '幹員', GIMI: '角色' };
const BANNER_WIDTH = 1600; // CSS 寬度；實際輸出 × SCALE
const SCALE = 2;
const COLS = 6; // 最高稀有度的大卡
const COLS_SMALL = 8; // 其他稀有度的小卡

// 各遊戲官方立繪的構圖不同：只取上半身那一塊，臉才看得清楚。view 是要裁掉的比例（上 右 下 左），ratio 是卡面的寬高比
const ART = {
  SRMI: { ratio: '4 / 5', view: '19% 17% 0 17%' }, // 750×1624 直幅插畫，人物在中間偏上，上下淡出
  ZZMI: { ratio: '1 / 1', view: '0 12% 0 12%' }, // 684×356 半身特寫
  EFMI: { ratio: '4 / 5', view: '4% 20% 0 20%' }, // 1200×1440 去背全身
  GIMI: { ratio: '4 / 5', view: '4% 36% 0 36%' }, // 2048×1024 去背全身
};
const DEFAULT_ART = { ratio: '4 / 5', view: '0' };
/** 立繪網址；HoYoLAB 的星鐵立繪一張超過 1 MB，請圖床轉成 webp（約十分之一），其他照原網址 */
const artUrl = (u) => (/^https:\/\/act-webstatic\.hoyoverse\.com\/game_record\/hkrpg\/.+\.png$/.test(u || '') ? `${u}?x-oss-process=image/format,webp` : u || '');

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const pad2 = (n) => String(n).padStart(2, '0');
const fmtDate = (t) => { const d = new Date(t || Date.now()); return `${d.getFullYear()}/${pad2(d.getMonth() + 1)}/${pad2(d.getDate())}`; };

// 各遊戲的主色（背景光暈、標題線）
const ACCENT = { SRMI: '#c8a2ff', ZZMI: '#d7f21c', EFMI: '#ffe14d', GIMI: '#f2d38b' };
const CONS_WORD = { SRMI: '星魂', ZZMI: '影畫', EFMI: '潛能', GIMI: '命座' };
const REFINE_WORD = { SRMI: '疊影', ZZMI: '精煉', EFMI: '潛能', GIMI: '精煉' };

/** 稀有度 → 等級（3 最高）與顏色 */
function rarityTier(r) {
  const k = String(r ?? '').toLowerCase();
  if (k === '6') return { tier: 3, color: '#ff8a1f', label: '6 星' };
  if (k === 's') return { tier: 3, color: '#f5a524', label: 'S 級' };
  if (k === '5') return { tier: 3, color: '#f5a524', label: '5 星' };
  if (k === '4' || k === 'a') return { tier: 2, color: '#b57cff', label: k === 'a' ? 'A 級' : '4 星' };
  return { tier: 1, color: '#5b8cff', label: k ? `${k.toUpperCase()}${/\d/.test(k) ? ' 星' : ' 級'}` : '其他' };
}
/** 終末地 6 星和 5 星分開；其他遊戲 5 星 / S 是最高 */
const groupKey = (c) => String(c.rarity ?? '').toUpperCase();

const ELEMENT_COLOR = {
  火: '#ff6b5b', 水: '#4aa8ff', 風: '#3ee0b5', 雷: '#b98cff', 草: '#8bd450', 冰: '#7fe3ff', 岩: '#f2c14e',
  物理: '#c8ccd6', 量子: '#7b7bff', 虛數: '#ffd65a', 電: '#4fc3ff', 以太: '#ff5fb0', 玄墨: '#9aa7bd', 流明: '#f2d98b',
  灼熱: '#ff7a45', 寒冷: '#6fd3ff', 電磁: '#c38bff', 自然: '#62d68b',
  fire: '#ff6b5b', ice: '#7fe3ff', lightning: '#b98cff', wind: '#3ee0b5', physical: '#c8ccd6', quantum: '#7b7bff', imaginary: '#ffd65a',
};
const ELEMENT_NAME = { fire: '火', ice: '冰', lightning: '雷', wind: '風', physical: '物理', quantum: '量子', imaginary: '虛數' }; // 舊紀錄存的是英文
const elementColor = (e) => ELEMENT_COLOR[e] || ELEMENT_COLOR[String(e || '').toLowerCase()] || '';

function card(c) {
  const r = rarityTier(c.rarity);
  const sig = String(c.badge || '').includes('+');
  const ec = elementColor(c.element);
  const w = c.weapon;
  // 立繪載不到時改用頭像（data-fb，見 renderBanner）
  const pic = c.image
    ? `<img class="art" src="${esc(artUrl(c.image))}"${c.icon ? ` data-fb="${esc(c.icon)}"` : ''} referrerpolicy="no-referrer">`
    : c.icon ? `<img src="${esc(c.icon)}" referrerpolicy="no-referrer">` : `<span class="ph">${esc(String(c.name || '?').slice(0, 1))}</span>`;
  return `
    <div class="c${sig ? ' sig' : ''}" style="--rc:${r.color};--ec:${ec || r.color}">
      <div class="f">
        ${pic}
        ${c.badge ? `<em>${esc(c.badge)}</em>` : ''}
        <div class="n">
          <b>${esc(c.name)}</b>
          <p>${ec ? `<i class="dot" style="background:${ec}"></i>` : ''}${c.element ? `<span>${esc(ELEMENT_NAME[String(c.element).toLowerCase()] || c.element)}</span>` : ''}<small>Lv.${esc(c.level)}</small></p>
        </div>
      </div>
      ${w
    ? `<div class="w" style="--wc:${rarityTier(w.rarity).color}">
        <div class="wi">${w.icon ? `<img src="${esc(w.icon)}" referrerpolicy="no-referrer">` : ''}</div>
        <div class="wt"><b>${esc(w.name)}</b><span>Lv.${esc(w.level)}${w.refine ? ` · ${esc(w.refine)}` : ''}</span></div>
      </div>`
    : '<div class="w none">沒有裝備武器</div>'}
    </div>`;
}

/** 原神的戰績沒有立繪：從圖鑑找（旅行者每個元素一筆，立繪都一樣）；圖鑑沒有的維持頭像 */
function withCodexArt(characters, codex) {
  const items = (codex?.sections || []).flatMap((s) => s.items || []).filter((x) => x.kind === 'character' && x.portrait);
  const byId = new Map(items.map((x) => [String(x.id).split('-')[0], x.portrait]));
  return characters.map((c) => (c.image || !byId.has(String(c.id)) ? c : { ...c, image: byId.get(String(c.id)) }));
}

/** 橫幅 HTML（純函式，方便測試）；opts.group：依稀有度分段（預設開）；opts.showName / showUid：顯示玩家名稱 / UID（預設開） */
function bannerHtml(data, characters = data?.characters || [], opts = {}) {
  const role = data?.role || {};
  const gid = data?.gameId;
  const accent = ACCENT[gid] || '#7c8cff';
  const art = ART[gid] || DEFAULT_ART;
  const stats = (data?.stats || []).slice(0, 6);
  const group = opts.group !== false;
  // opts.showName / opts.showUid：是否顯示玩家名稱與 UID（預設都顯示）
  const showName = opts.showName !== false;
  const showUid = opts.showUid !== false;
  const subLine = [showUid && role.uid ? `UID ${esc(role.uid)}` : '', role.server ? esc(role.server) : '', role.level ? `Lv.${esc(role.level)}` : ''].filter(Boolean).join(' · ');
  const sigCount = characters.filter((c) => String(c.badge || '').includes('+')).length;

  let body = '';
  if (group) {
    const groups = new Map();
    for (const c of characters) {
      const k = groupKey(c);
      if (!groups.has(k)) groups.set(k, []);
      groups.get(k).push(c);
    }
    const order = [...groups.keys()].sort((a, b) => (Number(b) || ({ S: 5, A: 4, B: 3 }[b] || 0)) - (Number(a) || ({ S: 5, A: 4, B: 3 }[a] || 0)));
    body = order.map((k, i) => {
      const list = groups.get(k);
      const r = rarityTier(k);
      return `<section><h2 style="--rc:${r.color}"><span>${esc(r.label)}</span><i></i><small>${list.length} 位</small></h2><div class="grid${i ? ' small' : ''}">${list.map(card).join('')}</div></section>`;
    }).join('');
  } else {
    body = `<div class="grid">${characters.map(card).join('')}</div>`;
  }

  return `<!doctype html><html><head><meta charset="utf-8"><style>
  * { box-sizing: border-box; margin: 0; padding: 0; }
  html, body { background: #0d0f15; }
  ::-webkit-scrollbar { display: none; }
  body {
    width: ${BANNER_WIDTH}px; padding: 36px 40px 28px; position: relative; overflow: hidden;
    font-family: "Microsoft JhengHei UI", "Microsoft JhengHei", "Noto Sans TC", "PingFang TC", sans-serif; color: #eef0f6;
    background:
      radial-gradient(900px 420px at 0% 0%, ${accent}22, transparent 70%),
      radial-gradient(700px 500px at 100% 100%, ${accent}14, transparent 70%),
      linear-gradient(180deg, #12141c, #0d0f15);
  }
  body::before { content: ""; position: absolute; inset: 0; background-image: radial-gradient(rgba(255,255,255,.035) 1px, transparent 1px); background-size: 18px 18px; pointer-events: none; }
  header { position: relative; display: flex; align-items: center; gap: 28px; padding-bottom: 22px; margin-bottom: 8px; }
  header::after { content: ""; position: absolute; left: 0; right: 0; bottom: 0; height: 1px; background: linear-gradient(90deg, ${accent}aa, rgba(255,255,255,.08) 40%, transparent); }
  .who { display: flex; flex-direction: column; gap: 6px; padding-left: 18px; border-left: 5px solid ${accent}; }
  .game { display: inline-block; align-self: flex-start; font-size: 12px; font-weight: 700; letter-spacing: 2px; color: #0d0f15; background: ${accent}; padding: 3px 10px; border-radius: 4px; }
  .who h1 { font-size: 38px; font-weight: 800; line-height: 1.1; letter-spacing: 1px; }
  .who p { color: #9aa1b5; font-size: 14px; letter-spacing: .5px; }
  .stats { display: flex; gap: 10px; flex: 1; justify-content: flex-end; flex-wrap: wrap; }
  .stats div { background: rgba(255,255,255,.045); border: 1px solid rgba(255,255,255,.07); border-radius: 12px; padding: 8px 16px; min-width: 92px; }
  .stats span { display: block; color: #8d94a8; font-size: 11px; letter-spacing: 1px; }
  .stats b { font-size: 20px; font-weight: 800; font-variant-numeric: tabular-nums; }
  section { margin-top: 18px; position: relative; }
  h2 { display: flex; align-items: center; gap: 12px; margin-bottom: 12px; font-size: 15px; }
  h2 span { color: var(--rc); font-weight: 800; letter-spacing: 2px; }
  h2 i { flex: 1; height: 1px; background: linear-gradient(90deg, color-mix(in srgb, var(--rc) 60%, transparent), transparent); }
  h2 small { color: #7d8498; font-size: 12px; }
  .grid { display: grid; grid-template-columns: repeat(${COLS}, minmax(0, 1fr)); gap: 16px; position: relative; }
  .grid.small { grid-template-columns: repeat(${COLS_SMALL}, minmax(0, 1fr)); gap: 12px; }
  .c { position: relative; border-radius: 16px; overflow: hidden; display: flex; flex-direction: column; min-width: 0; background: #171a24; box-shadow: inset 0 0 0 1px rgba(255,255,255,.09); }
  /* 立繪：底色用屬性色，去背的人物才不會和背景黏在一起 */
  .f { position: relative; aspect-ratio: ${art.ratio}; overflow: hidden;
       background:
         radial-gradient(95% 70% at 50% 34%, color-mix(in srgb, var(--ec) 48%, #232838), transparent 78%),
         linear-gradient(180deg, color-mix(in srgb, var(--ec) 26%, #1c2030), #12151e); }
  .f > img { position: absolute; inset: 0; width: 100%; height: 100%; object-fit: cover; object-position: center top; display: block; }
  .f > img.art { object-view-box: inset(${art.view}); }
  .f::after { content: ""; position: absolute; left: 0; right: 0; bottom: 0; height: 44%; background: linear-gradient(180deg, transparent, rgba(9,11,17,.62) 55%, rgba(9,11,17,.94)); }
  .ph { position: absolute; inset: 0; display: grid; place-items: center; font-size: 72px; font-weight: 800; color: rgba(255,255,255,.45); }
  .f em { position: absolute; z-index: 1; top: 10px; right: 10px; font-style: normal; font-weight: 800; font-size: 19px; line-height: 1; padding: 6px 10px; border-radius: 9px;
          background: rgba(9,11,17,.8); color: #fff; box-shadow: 0 0 0 1px rgba(255,255,255,.18); font-variant-numeric: tabular-nums; }
  .c.sig .f em { background: linear-gradient(135deg, #ffd873, #e8961c); color: #2a1700; box-shadow: 0 2px 10px rgba(0,0,0,.35); }
  .n { position: absolute; z-index: 1; left: 14px; right: 14px; bottom: 11px; }
  .n b { display: block; font-size: 23px; line-height: 1.2; font-weight: 800; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; text-shadow: 0 1px 6px rgba(0,0,0,.7); }
  .n p { display: flex; align-items: center; gap: 6px; margin-top: 4px; font-size: 14px; font-weight: 600; color: #d5d9e6; }
  .n small { margin-left: auto; font-size: 16px; font-weight: 800; color: #fff; font-variant-numeric: tabular-nums; }
  .dot { width: 10px; height: 10px; border-radius: 50%; flex: none; }
  /* 武器：獨立一格，圖示放大、名稱最多兩行 */
  .w { flex: 1; display: flex; align-items: center; gap: 12px; padding: 10px 12px 10px 10px; min-width: 0; min-height: 84px; border-top: 3px solid var(--rc); background: #1b1f2b; }
  .wi { width: 70px; height: 70px; flex: none; border-radius: 10px; display: grid; place-items: center; background: linear-gradient(160deg, color-mix(in srgb, var(--wc) 58%, #20242f), color-mix(in srgb, var(--wc) 16%, #20242f)); }
  .wi img { width: 66px; height: 66px; object-fit: contain; filter: drop-shadow(0 2px 3px rgba(0,0,0,.45)); }
  .wt { min-width: 0; flex: 1; }
  .wt b { display: -webkit-box; -webkit-box-orient: vertical; -webkit-line-clamp: 2; overflow: hidden; font-size: 17px; line-height: 1.25; font-weight: 700; color: #f3f5fb; }
  .wt span { display: block; margin-top: 4px; font-size: 13px; font-weight: 600; color: #aab1c4; font-variant-numeric: tabular-nums; white-space: nowrap; }
  .c.sig .wt span { color: #ffce69; }
  .w.none { justify-content: center; color: #9098ac; font-size: 14px; }
  .small .c { border-radius: 13px; }
  .small .f em { top: 7px; right: 7px; font-size: 16px; padding: 5px 8px; border-radius: 8px; }
  .small .n { left: 10px; right: 10px; bottom: 8px; }
  .small .n b { font-size: 18px; }
  .small .n p { font-size: 13px; margin-top: 2px; }
  .small .n small { font-size: 14px; }
  .small .w { gap: 8px; padding: 8px; min-height: 66px; border-top-width: 2px; }
  .small .wi { width: 48px; height: 48px; border-radius: 8px; }
  .small .wi img { width: 46px; height: 46px; }
  .small .wt b { font-size: 14px; }
  .small .wt span { font-size: 12px; margin-top: 2px; }
  footer { position: relative; margin-top: 22px; padding-top: 14px; border-top: 1px solid rgba(255,255,255,.06); color: #6b7286; font-size: 12px; display: flex; justify-content: space-between; align-items: center; gap: 16px; }
  footer .lg { display: flex; align-items: center; gap: 8px; }
  footer .lg em { font-style: normal; font-weight: 800; font-size: 11px; padding: 2px 6px; border-radius: 5px; background: linear-gradient(135deg, #ffcf5a, #e08a12); color: #2a1700; }
  footer b { color: #9aa1b5; }
  </style></head><body>
  <header>
    <div class="who">
      <span class="game">${esc(GAME_NAME[gid] || '')}</span>
      ${showName ? `<h1>${esc(role.name || '—')}</h1>` : `<h1>${esc(CHARS_WORD[gid] || '角色')}一覽</h1>`}
      ${subLine ? `<p>${subLine}</p>` : ''}
    </div>
    <div class="stats">${stats.map((st) => `<div><span>${esc(st.label)}</span><b>${esc(st.value)}</b></div>`).join('')}</div>
  </header>
  ${body}
  <footer>
    <span class="lg"><b>${esc(CHARS_WORD[gid] || '角色')} ${characters.length} 位</b>${sigCount ? ` · 專武 ${sigCount} 位` : ''} · 右上角 = ${CONS_WORD[gid] || '命座'}<em>+</em>專武${REFINE_WORD[gid] || '精煉'}</span>
    <span>${fmtDate(data?.fetchedAt)} · ModHub</span>
  </footer>
  </body></html>`;
}

// 一次截太高的畫面會失敗（實測約 5000 像素以上），所以分段捲動、截圖，再拼成一張
const SLICE = 1000;

/** 頁面裡執行：等圖片載完。立繪載不到或太慢就換成頭像，頭像也載不到就藏起來。回傳頁面高度 */
const WAIT_IMAGES = (timeoutMs) => `new Promise((resolve) => {
  const imgs = [...document.images];
  let left = imgs.length;
  const done = () => { clearTimeout(timer); resolve(Math.ceil(document.documentElement.scrollHeight)); };
  const useIcon = (im) => {
    const fb = im.dataset?.fb;
    if (!fb) return false;
    delete im.dataset.fb;
    im.classList.remove('art');
    im.src = fb;
    return true;
  };
  let timer = setTimeout(() => {
    for (const im of imgs) if (!im.complete) useIcon(im);
    timer = setTimeout(done, 4000); // 頭像通常已經快取，等一下就好
  }, ${timeoutMs});
  if (!left) return done();
  for (const im of imgs) {
    // 掛事件前就已經載入失敗的圖也要處理，不然匯出圖上是破圖圖示
    const fin = () => {
      if (!im.naturalWidth && useIcon(im)) return; // 等頭像載完再算
      im.onload = im.onerror = null;
      if (!im.naturalWidth) im.style.visibility = 'hidden';
      if (--left === 0) done();
    };
    im.onload = fin; im.onerror = fin;
    if (im.complete) fin();
  }
})`;

/** 在離屏視窗載入橫幅並截圖，回傳 PNG Buffer */
async function renderBanner(html, { BrowserWindow, timeoutMs = 25000 } = {}) {
  const win = new BrowserWindow({
    show: false, width: BANNER_WIDTH * SCALE, height: SLICE * SCALE, useContentSize: true,
    webPreferences: { offscreen: true, sandbox: true, contextIsolation: true, nodeIntegration: false, javascript: true, zoomFactor: SCALE },
  });
  const wc = win.webContents;
  try {
    await win.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(html)}`);
    wc.setZoomFactor(SCALE);
    win.setContentSize(BANNER_WIDTH * SCALE, SLICE * SCALE);
    const total = Math.max(100, await wc.executeJavaScript(WAIT_IMAGES(timeoutMs), true));
    let png = null;
    for (let y = 0; y < total;) {
      const h = Math.min(SLICE, total - y);
      win.setContentSize(BANNER_WIDTH * SCALE, h * SCALE);
      await wc.executeJavaScript(`new Promise((r) => { window.scrollTo(0, ${y}); requestAnimationFrame(() => requestAnimationFrame(() => r())); })`, true);
      await new Promise((r) => setTimeout(r, 250)); // 等改尺寸、捲動後重新繪製
      const img = await wc.capturePage();
      const { width, height } = img.getSize();
      png ||= createPng(width);
      await png.add(img.toBitmap(), height);
      y += h;
    }
    return await png.end();
  } finally {
    if (!win.isDestroyed()) win.destroy();
  }
}

module.exports = { bannerHtml, renderBanner, withCodexArt, artUrl, BANNER_WIDTH, SCALE, COLS };

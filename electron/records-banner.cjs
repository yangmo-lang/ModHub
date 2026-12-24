// 戰績角色匯出成橫幅圖：產生一頁 HTML，在隱藏的離屏視窗載入（遠端頭像照常顯示），等圖片載完後截圖存成 PNG
const GAME_NAME = { SRMI: '崩壞：星穹鐵道', ZZMI: '絕區零', EFMI: '明日方舟：終末地', GIMI: '原神' };
const CHARS_WORD = { SRMI: '角色', ZZMI: '代理人', EFMI: '幹員', GIMI: '角色' };
const BANNER_WIDTH = 1600; // CSS 寬度；實際輸出 × SCALE
const SCALE = 2;
const COLS = 8;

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
const elementColor = (e) => ELEMENT_COLOR[e] || ELEMENT_COLOR[String(e || '').toLowerCase()] || '';

function card(c) {
  const r = rarityTier(c.rarity);
  const sig = String(c.badge || '').includes('+');
  const ec = elementColor(c.element);
  return `
    <div class="c${sig ? ' sig' : ''}">
      <div class="f" style="--rc:${r.color}">
        ${c.icon ? `<img src="${esc(c.icon)}" referrerpolicy="no-referrer">` : `<span class="ph">${esc(String(c.name || '?').slice(0, 1))}</span>`}
        ${c.badge ? `<em>${esc(c.badge)}</em>` : ''}
        <small>Lv.${esc(c.level)}</small>
      </div>
      <b>${ec ? `<i class="dot" style="background:${ec}"></i>` : ''}<span>${esc(c.name)}</span></b>
      ${c.weapon
    ? `<div class="w">${c.weapon.icon ? `<img src="${esc(c.weapon.icon)}" referrerpolicy="no-referrer">` : ''}<span>${esc(c.weapon.name)}</span></div>`
    : '<div class="w none">未裝備</div>'}
    </div>`;
}

/** 橫幅 HTML（純函式，方便測試）；opts.group：依稀有度分段（預設開）；opts.showName / showUid：顯示玩家名稱 / UID（預設開） */
function bannerHtml(data, characters = data?.characters || [], opts = {}) {
  const role = data?.role || {};
  const gid = data?.gameId;
  const accent = ACCENT[gid] || '#7c8cff';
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
    body = order.map((k) => {
      const list = groups.get(k);
      const r = rarityTier(k);
      return `<section><h2 style="--rc:${r.color}"><span>${esc(r.label)}</span><i></i><small>${list.length} 位</small></h2><div class="grid">${list.map(card).join('')}</div></section>`;
    }).join('');
  } else {
    body = `<div class="grid">${characters.map(card).join('')}</div>`;
  }

  return `<!doctype html><html><head><meta charset="utf-8"><style>
  * { box-sizing: border-box; margin: 0; padding: 0; }
  html, body { background: #0d0f15; }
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
  .grid { display: grid; grid-template-columns: repeat(${COLS}, 1fr); gap: 14px; position: relative; }
  .c { background: linear-gradient(180deg, rgba(255,255,255,.055), rgba(255,255,255,.02)); border: 1px solid rgba(255,255,255,.07); border-radius: 14px; padding: 8px 8px 10px; display: flex; flex-direction: column; gap: 7px; min-width: 0; }
  .c.sig { border-color: rgba(245,165,36,.55); box-shadow: 0 0 0 1px rgba(245,165,36,.18), 0 6px 18px rgba(245,165,36,.12); }
  .f { position: relative; aspect-ratio: 1; border-radius: 10px; overflow: hidden;
       background: radial-gradient(120% 90% at 50% 0%, color-mix(in srgb, var(--rc) 55%, #1a1d27) 0%, #1a1d27 75%); }
  .f::after { content: ""; position: absolute; left: 0; right: 0; bottom: 0; height: 4px; background: var(--rc); }
  .f > img { width: 100%; height: 100%; object-fit: cover; object-position: center top; display: block; }
  .ph { display: grid; place-items: center; height: 100%; font-size: 48px; font-weight: 800; color: rgba(255,255,255,.55); }
  .f em { position: absolute; top: 6px; right: 6px; font-style: normal; font-weight: 800; font-size: 15px; line-height: 1; padding: 5px 8px; border-radius: 8px;
          background: rgba(10,12,18,.78); color: #fff; border: 1px solid rgba(255,255,255,.15); font-variant-numeric: tabular-nums; }
  .c.sig .f em { background: linear-gradient(135deg, #ffcf5a, #e08a12); color: #2a1700; border-color: rgba(255,230,160,.8); }
  .f small { position: absolute; left: 6px; bottom: 10px; font-size: 11px; font-weight: 800; padding: 3px 6px; border-radius: 6px; background: rgba(10,12,18,.72); color: #fff; }
  .c > b { display: flex; align-items: center; gap: 6px; font-size: 16px; font-weight: 800; padding: 0 2px; min-width: 0; }
  .c > b span { white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  .dot { width: 9px; height: 9px; border-radius: 50%; flex: none; box-shadow: 0 0 6px currentColor; }
  .w { display: flex; align-items: center; gap: 6px; font-size: 12px; color: #aeb4c5; background: rgba(0,0,0,.22); border-radius: 8px; padding: 4px 6px; min-width: 0; }
  .w img { width: 24px; height: 24px; object-fit: contain; flex: none; }
  .w span { white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  .w.none { color: #555c6e; justify-content: center; }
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
        // 掛事件前就已經載入失敗的圖也要藏起來，不然匯出圖上是破圖圖示
        const fin = () => { im.onload = im.onerror = null; if (!im.naturalWidth) im.style.visibility = 'hidden'; if (--left === 0) { clearTimeout(timer); done(); } };
        if (im.complete) fin(); else { im.onload = fin; im.onerror = fin; }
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

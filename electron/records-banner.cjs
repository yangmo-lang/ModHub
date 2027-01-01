// 戰績角色匯出成橫幅圖：產生一頁 HTML，在隱藏的離屏視窗載入（遠端頭像照常顯示），等圖片載完後截圖存成 PNG
const { createPng } = require('./png-stream.cjs');

const { t } = require('./i18n/main.cjs');
const GAME_NAME = { SRMI: '崩壞：星穹鐵道', ZZMI: '絕區零', EFMI: '明日方舟：終末地', GIMI: '原神' };
const CHARS_WORD = { SRMI: '角色', ZZMI: '代理人', EFMI: '幹員', GIMI: '角色' };
const BANNER_WIDTH = 1600; // CSS 寬度；實際輸出 × SCALE
const SCALE = 2;
const INNER = 1512; // 扣掉左右留白後的寬度
const GAP = 14;

// 各遊戲官方立繪的構圖不同：只取上半身那一塊，臉才看得清楚。view 是要裁掉的比例（上 右 下 左）
const ART = {
  SRMI: '19% 17% 0 17%', // 750×1624 直幅插畫，人物在中間偏上，上下淡出
  ZZMI: '0 12% 0 12%', // 684×356 半身特寫
  EFMI: '4% 20% 0 20%', // 1200×1440 去背全身
  GIMI: '4% 36% 0 36%', // 2048×1024 去背全身
};
// 封面主角用的大圖（圖鑑的完整立繪）：w 是圖框寬度、right 是離右邊多遠、view 同上
const HERO = {
  SRMI: { w: 1080, right: -40, view: '3% 9% 31% 9%' }, // 2048×2048
  ZZMI: { w: 660, right: 90, view: '0 0 34% 0' }, // 892×1936
  EFMI: { w: 900, right: 10, view: '1% 2% 18% 2%' }, // 1200×1440（戰績自己的圖）
  GIMI: { w: 1060, right: -30, view: '0 17% 0 17%' }, // 2048×1024
};
/** 人物不在正中間的立繪：個別調整 */
const ART_OF = { ZZMI: { 1211: '0 0 0 24%' } }; // 麗娜在右側
/** 立繪網址；HoYoLAB 的星鐵立繪一張超過 1 MB，請圖床轉成 webp（約十分之一），其他照原網址 */
const artUrl = (u) => (/^https:\/\/act-webstatic\.hoyoverse\.com\/game_record\/hkrpg\/.+\.png$/.test(u || '') ? `${u}?x-oss-process=image/format,webp` : u || '');

const escRaw = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const esc = (s) => escRaw(typeof s === 'string' ? t(s) : s); // 圖上的字跟著介面語言；暱稱用 escRaw，不能翻

// 各遊戲的色調與標頭圖紋：accent 主色、accent2 輔色、bg 深空星曜漸層（上、中、下）、card 卡片底色、pattern 細紋、motif 標頭線條、en 頁尾英文名
const ring = (r, o, extra = '') => `<circle cx="620" cy="60" r="${r}" opacity="${o}"${extra}/>`;
const THEME = {
  SRMI: { accent: '#d9b8ff', accent2: '#6eb5ff', en: 'HONKAI: STAR RAIL', bg: ['#1f193b', '#121024', '#0b0a18'], card: ['#322b58', '#17152c'], pattern: 'repeating-radial-gradient(circle at 50% 34%, transparent 0 2.9em, rgba(255,255,255,.14) 2.95em 3em)', motif: ring(90, 0.5) + ring(170, 0.35, ' stroke-dasharray="2 10"') + ring(260, 0.3) + ring(380, 0.16) + '<circle cx="533" cy="35" r="5" fill="currentColor"/><circle cx="783" cy="13" r="4" fill="currentColor"/>' },
  ZZMI: { accent: '#d8f22a', accent2: '#ff6b35', en: 'ZENLESS ZONE ZERO', bg: ['#25271d', '#151612', '#0d0e0b'], card: ['#3a3c34', '#1c1e19'], pattern: 'repeating-linear-gradient(116deg, rgba(255,255,255,.075) 0 1.1em, transparent 1.15em 2.6em)', motif: Array.from({ length: 9 }, (_, i) => `<path d="M${330 + i * 62} 330 L${530 + i * 62} -40" stroke-width="${3 + i * 4}" opacity="${0.07 + i * 0.012}"/>`).join('') },
  EFMI: { accent: '#ffe14d', accent2: '#55d6ff', en: 'ARKNIGHTS: ENDFIELD', bg: ['#272a30', '#16181c', '#0e1013'], card: ['#3f4349', '#1e2127'], pattern: 'linear-gradient(rgba(255,255,255,.1) 1px, transparent 1px) 0 0 / 2.9em 2.9em, linear-gradient(90deg, rgba(255,255,255,.1) 1px, transparent 1px) 0 0 / 2.9em 2.9em', motif: '<g opacity=".26">' + Array.from({ length: 8 }, (_, i) => `<path d="M${300 + i * 70} -40 V330"/>`).join('') + Array.from({ length: 5 }, (_, i) => `<path d="M260 ${20 + i * 70} H900"/>`).join('') + '</g><path d="M568 78 h24 M580 66 v24 M708 218 h24 M720 206 v24" stroke-width="3" opacity=".85"/>' },
  GIMI: { accent: '#f0d59a', accent2: '#7bc6ff', en: 'GENSHIN IMPACT', bg: ['#1a2d42', '#101a28', '#0a111a'], card: ['#2c4763', '#142231'], pattern: 'repeating-linear-gradient(45deg, rgba(255,255,255,.09) 0 1px, transparent 1px 2.4em), repeating-linear-gradient(-45deg, rgba(255,255,255,.09) 0 1px, transparent 1px 2.4em)', motif: [60, 120, 190, 270].map((r, i) => `<path d="M620 ${60 - r} L${620 + r} 60 L620 ${60 + r} L${620 - r} 60 Z" opacity="${0.5 - i * 0.1}"/>`).join('') + ring(95, 0.35) + ring(230, 0.2) },
};
const DEFAULT_THEME = { accent: '#aab6ff', accent2: '#66d9ff', en: 'MODHUB', bg: ['#1b1f30', '#111422', '#0a0c14'], card: ['#30364e', '#171b29'], pattern: 'none', motif: '' };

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
const rarityNum = (k) => Number(k) || ({ S: 5, A: 4, B: 3 }[k] || 0);

/** 練度高的排前面（稀有度、等級、命座＋專武、武器等級） */
const invest = (c) => String(c.badge || '').split('+').reduce((s, x) => s + (Number(x) || 0), 0) + (String(c.badge || '').includes('+') ? 1 : 0);
const byInvestment = (a, b) => rarityNum(groupKey(b)) - rarityNum(groupKey(a)) || (Number(b.level) || 0) - (Number(a.level) || 0) || invest(b) - invest(a) || (Number(b.weapon?.level) || 0) - (Number(a.weapon?.level) || 0);

/** n 張平均分成幾排，每排張數最多差 1（少的在前，所以越上面越大） */
function even(n, rows) {
  const base = Math.floor(n / rows);
  return Array.from({ length: rows }, (_, i) => base + (i >= rows - (n % rows) ? 1 : 0));
}
/** 每排放幾張：每排都填滿寬度，不留空洞。lead：第一組，卡片比較大 */
function rowsOf(n, lead) {
  if (!n) return [];
  if (!lead) return n <= 9 ? [n] : even(n, Math.ceil(n / 8));
  return fill(n);
}
/** 每排最多 6 張；只差一張就會剩下很空的一排時，寧可一排 7 張 */
function fill(n) {
  const rows = Math.ceil(n / 6);
  return even(n, Math.floor(n / rows) < 4 ? Math.max(1, rows - 1) : rows);
}

/**
 * 滿命／滿潛的特效等級：'ultra' 連專武也滿精煉、'max' 最高稀有度滿命、'low' 其他稀有度滿命（很常見，只加亮邊）、''。
 * 角標的專武數字從 1 起算：終末地滿潛能是 5+6，其他遊戲是 6+5
 */
function fxOf(c, gid) {
  const [cons, refine] = String(c.badge || '').split('+').map(Number);
  const ef = gid === 'EFMI';
  if (!(cons >= (ef ? 5 : 6))) return '';
  if (ef ? String(c.rarity) !== '6' : rarityTier(c.rarity).tier !== 3) return 'low';
  return refine >= (ef ? 6 : 5) ? 'ultra' : 'max';
}
const fxClass = (fx) => (fx === 'ultra' ? ' max ultra' : fx ? ` ${fx}` : '');
/** 右上角的命座（＋專武精煉）；0 命又沒有專武的不顯示 */
const badgeHtml = (c) => (c.badge && String(c.badge) !== '0' ? `<em>${esc(c.badge)}</em>` : '');
/** 武器：圖示、名稱、等級與精煉。沒有裝備就什麼都不放 */
const weaponHtml = (w) => (w ? `<div class="w" style="--wc:${rarityTier(w.rarity).color}">
          <div class="wi">${w.icon ? `<img src="${esc(w.icon)}" referrerpolicy="no-referrer">` : ''}</div>
          <div class="wt"><b>${esc(w.name)}</b><span>Lv.${esc(w.level)}${w.refine ? ` · ${esc(w.refine)}` : ''}</span></div>
        </div>` : '');

// 自訂角色圖（c.custom，圖片內容）：已經是 3:4，不裁，靠上對齊
const OWN = ' style="object-view-box:none;object-position:center top"';

/** more：武器下面再接的內容（配隊圖的套裝） */
function card(c, size, gid, more = '') {
  const sig = String(c.badge || '').includes('+');
  const view = ART_OF[gid]?.[c.id];
  const fx = fxOf(c, gid);
  // 立繪載不到時改用頭像（data-fb，見 renderBanner）
  const bk = c.custom || (c.image ? artUrl(c.image) : c.icon);
  const fb = c.image ? artUrl(c.image) : c.icon; // 自訂圖壞掉時用原本的
  const pic = c.custom ? `<img src="${c.custom}"${OWN}${fb ? ` data-fb="${esc(fb)}"` : ''} referrerpolicy="no-referrer">`
    : c.image
    ? `<img class="art"${view ? ` style="object-view-box:inset(${view})"` : ''} src="${esc(artUrl(c.image))}"${c.icon ? ` data-fb="${esc(c.icon)}"` : ''} referrerpolicy="no-referrer">`
    : c.icon ? `<img src="${esc(c.icon)}" referrerpolicy="no-referrer">` : `<span class="ph">${esc(String(c.name || '?').slice(0, 1))}</span>`;
  return `
    <div class="c${sig ? ' sig' : ''}${c.weapon ? '' : ' bare'}${fxClass(fx)}" style="${size}">
      ${bk ? `<img class="bk" src="${c.custom ? bk : esc(bk)}"${c.custom ? OWN : ''} referrerpolicy="no-referrer">` : ''}<div class="pt"></div>
      <div class="f">${pic}</div>
      <div class="sc"></div>
      ${badgeHtml(c)}
      <div class="t">
        <div class="nl"><b class="n">${esc(c.name)}</b><small>Lv.<strong>${esc(c.level)}</strong></small></div>
        ${weaponHtml(c.weapon)}${more}
      </div>
    </div>`;
}

/** 封面主角：指定的那位，沒指定就用最高稀有度裡練度最高的；只有兩三位時不用封面 */
function pickHero(sorted, wanted) {
  if (sorted.length === 2 || sorted.length === 3) return null;
  const c = sorted.find((x) => String(x.id || x.name) === String(wanted || '')) || sorted[0];
  return c && (c.custom || c.portrait || c.image) ? c : null;
}
function heroHtml(c, gid) {
  const fx = fxOf(c, gid).replace('low', '');
  const big = c.portrait || (gid === 'EFMI' ? c.image : '');
  const box = big && HERO[gid] ? HERO[gid] : { w: 700, right: 60, view: ART[gid] || '0' };
  const src = big || artUrl(c.image);
  const fb = [c.image && artUrl(c.image), c.icon].filter((u) => u && u !== src).join('\n');
  // 自訂圖是直幅：框用 3:4，整張看得到
  const own = c.custom && `<div class="ha" style="width:555px;right:60px"><img class="bk" src="${c.custom}" referrerpolicy="no-referrer"><img class="art"${OWN} src="${c.custom}"${[src, c.icon].some(Boolean) ? ` data-fb="${esc([src, c.icon].filter(Boolean).join('\n'))}"` : ''} referrerpolicy="no-referrer"></div>`;
  return {
    art: own || `<div class="ha" style="width:${box.w}px;right:${box.right}px"><img class="bk" src="${esc(src)}" referrerpolicy="no-referrer"><img class="art" style="object-view-box:inset(${box.view})" src="${esc(src)}"${fb ? ` data-fb="${esc(fb)}"` : ''} referrerpolicy="no-referrer"></div>`,
    text: `<div class="ht${String(c.badge || '').includes('+') ? ' sig' : ''}${fxClass(fx)}">
      <b class="hn${String(c.name).length > 6 ? ' long' : ''}">${esc(c.name)}</b>
      <p class="hl"><span>Lv.<strong>${esc(c.level)}</strong></span>${badgeHtml(c)}</p>
      ${weaponHtml(c.weapon)}
    </div>`,
  };
}

/** 一組卡片：依每排張數算出卡片寬高與字級，越少張的那一排越大 */
function rows(list, lead, gid) {
  let i = 0;
  const per = rowsOf(list.length, lead);
  return per.map((n) => {
    const fit = per.length === 1 ? Math.max(n, lead ? 3 : 6) : n; // 只有一兩張時不要撐到整排
    const wide = (INNER - GAP * (fit - 1)) / fit;
    const font = Math.round((9.4 + wide * 0.027) * 10) / 10;
    const size = `width:${wide.toFixed(2)}px;height:${Math.round(wide * 1.14 + font * 4.6)}px;font-size:${font}px`;
    return `<div class="row${n >= 8 ? ' tight' : ''}">${list.slice(i, (i += n)).map((c) => card(c, size, gid)).join('')}</div>`;
  }).join('');
}

const TEAM_DUO = 5; // 幾隊起一排放兩隊
const TEAM_COL_GAP = 40;
const SET_ROWS = 3; // 2+2+2 最多三套

/** 卡片下面的生效套裝；rows 是要留幾行的高度 */
const setsHtml = (c, rows) => (rows ? `<div class="ss" style="height:${(rows * 2.2).toFixed(1)}em">${(c.sets || []).slice(0, SET_ROWS).map((s) => `<div class="s"><i>${s.icon ? `<img src="${esc(s.icon)}" referrerpolicy="no-referrer">` : ''}</i><b>${esc(s.name)}</b><span>×${esc(s.n)}</span></div>`).join('')}</div>` : '');

/**
 * 配隊圖：每隊一段，一隊一排大卡。整張圖的卡片同高、同字級（以一排四張的寬度算），名字才會對齊；
 * 絕區零（半身特寫）人少的隊卡片變寬，最多 1.35 倍；其他遊戲的立繪是全身，變寬會把臉擠到名字後面，所以維持原寬靠左排。teams = [{ name, members: [角色], buddy }]
 */
function teamsHtml(teams, gid, named = true) {
  const duo = teams.length >= TEAM_DUO;
  const gap = duo ? 10 : GAP;
  const line = duo ? (INNER - TEAM_COL_GAP) / 2 : INNER;
  const std = (line - gap * 3) / 4;
  const font = Math.round((9.4 + std * 0.027) * 10) / 10;
  const all = teams.flatMap((x) => x.members);
  const armed = all.some((c) => c.weapon);
  const setRows = Math.min(SET_ROWS, Math.max(0, ...all.map((c) => c.sets?.length || 0)));
  // 文字區的高度（em）：名字、武器、套裝；沒有的那一張也照樣留位置
  const textEm = 2.13 + (armed ? 4.55 : 0) + (setRows ? 0.45 + setRows * 2.2 : 0);
  const textPx = Math.round((textEm + 0.85) * font);
  const height = Math.round(std * (duo ? 1.16 : 1.04)) + textPx;
  const size = (w) => `width:${w.toFixed(2)}px;height:${height}px;font-size:${font}px;--fb:${Math.round(textPx - font * 5)}px;--tx:${textPx}px`;

  // 沒裝武器的也佔住武器那一格
  const member = (c, w) => card(c, size(w), gid, `${armed && !c.weapon ? '<div class="w"></div>' : ''}${setsHtml(c, setRows)}`);
  const buddyCard = (b, w) => {
    // 邦布卡很窄：名字縮到一行放得下；行高跟著調，基線和隔壁的角色名字對齊
    const em = Math.max(0.95, Math.min(1.7, (w - font * 1.2) / (font * Math.max(1, Array.from(b.name).length))));
    return `
    <div class="c bd" style="${size(w)}">
      <div class="pt"></div>
      <div class="bi">${b.icon ? `<img src="${esc(b.icon)}" referrerpolicy="no-referrer">` : ''}</div>
      <div class="bn" style="height:${textEm.toFixed(2)}em"><b style="font-size:${em.toFixed(2)}em;line-height:${((2 * (1.66 - 0.35 * em)) / em).toFixed(2)}">${esc(b.name)}</b></div>
    </div>`;
  };

  const sections = teams.map((x) => {
    const buddy = gid === 'ZZMI' ? x.buddy : null;
    const n = x.members.length;
    const bw = buddy ? std * 0.5 : 0;
    const wide = Math.min(std * (gid === 'ZZMI' ? 1.35 : 1), (line - bw - gap * (n - 1 + (buddy ? 1 : 0))) / n);
    return `<section>${named ? `<h2>${escRaw(x.name) || '&nbsp;'}</h2>` : ''}<div class="row${duo ? ' tight' : ''}">${x.members.map((c) => member(c, wide)).join('')}${buddy ? buddyCard(buddy, bw) : ''}</div></section>`;
  }).join('');
  return `<div class="tm${duo ? ' duo' : ''}" style="--ac:${(THEME[gid] || DEFAULT_THEME).accent}">${sections}</div>`;
}

/** 背景的柔光：第一位角色的立繪放大柔焦，顏色跟人物搭 */
function teamGlow(c) {
  const src = c.custom || esc(c.image ? artUrl(c.image) : c.icon || '');
  return src ? `<img class="bk glow" src="${src}" referrerpolicy="no-referrer">` : '';
}

const TEAM_CSS = `
  .glow { position: absolute; left: -10%; top: -160px; width: 120%; height: 1100px; object-fit: cover; filter: blur(110px) saturate(1.4) brightness(.5); opacity: .24; -webkit-mask-image: linear-gradient(180deg, #000 40%, transparent); mask-image: linear-gradient(180deg, #000 40%, transparent); }
  .tm { position: relative; z-index: 2; counter-reset: team; }
  .tm section {
    counter-increment: team; margin: 0 -20px; padding: 20px 19px 20px 17px; border-radius: 8px;
    background: linear-gradient(180deg, rgba(22,25,35,.74), rgba(13,15,22,.86));
    border: 1px solid rgba(255,255,255,.13); border-left: 3.5px solid var(--ac);
    box-shadow: inset 0 1px 0 rgba(255,255,255,.1), 0 14px 32px rgba(0,0,0,.35);
    backdrop-filter: blur(10px);
  }
  .tm section + section { margin-top: 26px; }
  .tm h2 { display: flex; align-items: center; gap: 12px; margin-bottom: 16px; font-size: 24px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  .tm h2::before {
    content: "TEAM " counter(team, decimal-leading-zero); flex: none;
    font-family: Bahnschrift, "DIN Alternate", "Segoe UI", sans-serif; font-size: 14px; font-weight: 800; letter-spacing: 1.4px; line-height: 1;
    padding: 5px 11px; border-radius: 4px;
    background: color-mix(in srgb, var(--ac) 20%, transparent); color: var(--ac); border: 1px solid color-mix(in srgb, var(--ac) 44%, transparent);
  }
  .tm h2::after { content: ""; flex: 1; min-width: 24px; height: 1px; background: linear-gradient(90deg, color-mix(in srgb, var(--ac) 34%, rgba(255,255,255,.12)), transparent 85%); }
  .tm .row { gap: ${GAP}px; counter-reset: slot; }
  .tm.duo { display: grid; grid-template-columns: 1fr 1fr; margin: 0 -22px; gap: 24px 14px; }
  .tm.duo section { margin: 0; padding: 16px 16px 16px 15px; min-width: 0; }
  .tm.duo h2::after { display: none; }
  .tm.duo .row { gap: 10px; }
  .tm .c:not(.bd) { counter-increment: slot; }
  .tm .c:not(.bd) .f::after {
    content: counter(slot, decimal-leading-zero); position: absolute; top: .62em; left: .62em; z-index: 3;
    font-family: Bahnschrift, "DIN Alternate", "Segoe UI", sans-serif; font-size: .84em; font-weight: 700; line-height: 1;
    padding: .24em .48em; border-radius: .2em; background: rgba(10,12,20,.68); color: rgba(255,255,255,.78); border: 1px solid rgba(255,255,255,.16);
  }
  .tm .row > .c:first-child:not(.bd) .f::after {
    background: color-mix(in srgb, var(--ac) 26%, rgba(10,12,20,.82)); color: var(--ac); border-color: color-mix(in srgb, var(--ac) 58%, transparent);
  }
  .tm .c .f { inset: 0 0 var(--fb); }
  .tm .w:not(:empty) { margin-top: .4em; padding-top: .32em; border-top: 1px solid rgba(255,255,255,.11); }
  .ss { margin-top: .45em; overflow: hidden; display: flex; flex-direction: column; gap: .26em; }
  .s {
    display: flex; align-items: center; gap: .45em; height: 1.94em; padding: 0 .45em; border-radius: .26em;
    background: rgba(10,12,20,.62); border: 1px solid rgba(255,255,255,.11);
  }
  .s i { width: 1.55em; height: 1.55em; flex: none; }
  .s img { width: 100%; height: 100%; object-fit: contain; display: block; }
  .s b { min-width: 0; flex: 1; font-size: .98em; font-weight: 700; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  .s span {
    flex: none; font-family: Bahnschrift, "DIN Alternate", "Segoe UI", sans-serif; font-size: .92em; font-weight: 700; line-height: 1.2;
    padding: .08em .42em; border-radius: .2em;
    background: color-mix(in srgb, var(--ac) 20%, transparent); color: var(--ac); border: 1px solid color-mix(in srgb, var(--ac) 36%, transparent);
  }
  .tm .tight .s { gap: .28em; padding: 0 .32em; }
  .tm .tight .s i { width: 1.35em; height: 1.35em; }
  .tm .tight .s b { font-size: .94em; }
  .bi { position: absolute; left: 8%; right: 8%; top: 0; bottom: var(--tx); display: grid; place-items: center; }
  .bi img { position: absolute; width: 100%; height: 100%; object-fit: contain; }
  .bn { position: absolute; left: .5em; right: .5em; bottom: .85em; text-align: center; }
  .bn b { display: block; font-weight: 800; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  `;

/** 每種圖共用的樣式；art 是這個遊戲立繪要取的範圍 */
function pageCss(theme, art) {
  const accent = theme.accent;
  const accent2 = theme.accent2 || accent;
  return `<style>
  * { box-sizing: border-box; margin: 0; padding: 0; }
  html, body { background: ${theme.bg[2] || theme.bg[1]}; }
  ::-webkit-scrollbar { display: none; }
  body {
    --ac: ${accent}; --ac2: ${accent2};
    width: ${BANNER_WIDTH}px; padding: 52px 44px 32px; position: relative; overflow: hidden;
    font-family: "Microsoft JhengHei UI", "Microsoft JhengHei", "Noto Sans TC", "PingFang TC", sans-serif; color: #f4f5fa;
    background:
      radial-gradient(66% 720px at 84% 120px, color-mix(in srgb, ${accent} 28%, transparent), transparent 68%),
      radial-gradient(52% 660px at 10% 42%, color-mix(in srgb, ${accent2} 22%, transparent), transparent 70%),
      radial-gradient(58% 640px at 88% 92%, color-mix(in srgb, ${accent} 16%, transparent), transparent 72%),
      linear-gradient(180deg, ${theme.bg[0]} 0%, ${theme.bg[1]} 52%, ${theme.bg[2] || theme.bg[1]} 100%);
  }
  body::before { content: ""; position: absolute; top: 0; left: 0; right: 0; height: 4px; z-index: 6; background: linear-gradient(90deg, ${accent}, transparent 65%); opacity: .9; }
  .nebula {
    position: absolute; inset: 0; pointer-events: none; z-index: 0;
    background-image:
      radial-gradient(2px 2px at 14% 18%, rgba(255,255,255,.55), transparent),
      radial-gradient(1.5px 1.5px at 26% 72%, rgba(255,255,255,.35), transparent),
      radial-gradient(2.5px 2.5px at 48% 12%, rgba(255,255,255,.45), transparent),
      radial-gradient(1.5px 1.5px at 67% 28%, rgba(255,255,255,.4), transparent),
      radial-gradient(2px 2px at 84% 15%, rgba(255,255,255,.55), transparent),
      radial-gradient(1.5px 1.5px at 91% 64%, rgba(255,255,255,.35), transparent),
      radial-gradient(2px 2px at 36% 88%, rgba(255,255,255,.3), transparent),
      radial-gradient(1.5px 1.5px at 74% 84%, rgba(255,255,255,.4), transparent);
    opacity: .75;
  }
  .nebula::after { content: ""; position: absolute; inset: 0; background: repeating-radial-gradient(circle at 22% 35%, rgba(255,255,255,.022) 0 1px, transparent 1px 160px), linear-gradient(124deg, transparent 0 44%, rgba(255,255,255,.025) 44.5% 50%, transparent 50.5%); }
  .c em, .c strong, .wt span, h2 small { font-family: Bahnschrift, "DIN Alternate", "Segoe UI", "Microsoft JhengHei UI", "Microsoft JhengHei", sans-serif; font-variant-numeric: tabular-nums; }
  .motif { position: absolute; top: 0; right: 0; width: 900px; height: 330px; fill: none; stroke: currentColor; stroke-width: 1.5; color: ${accent}; opacity: .36; pointer-events: none; z-index: 1; -webkit-mask-image: linear-gradient(90deg, transparent, #000 55%), linear-gradient(180deg, #000 22%, transparent 65%); -webkit-mask-composite: source-in; mask-composite: intersect; }
  /* 標頭：終端儀表識別線＋抽卡資源毛玻璃面板 */
  header { position: relative; z-index: 2; display: flex; align-items: flex-end; justify-content: space-between; gap: 48px; margin-bottom: 38px; }
  .who { min-width: 0; }
  .game { display: flex; align-items: center; gap: 10px; font-size: 17px; font-weight: 700; letter-spacing: 3px; color: ${accent}; }
  .game::before { content: ""; width: 22px; height: 2.5px; background: ${accent}; flex: none; }
  .who h1 { font-size: 64px; font-weight: 800; line-height: 1.15; margin: 6px 0 8px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  .who p { color: #b8bfd2; font-size: 17px; }
  .rs {
    display: inline-flex; flex: none; align-items: center; gap: 0; padding: 14px 24px; border-radius: 7px;
    background: linear-gradient(180deg, rgba(22,25,35,.78), rgba(13,15,22,.86));
    border: 1px solid rgba(255,255,255,.13); border-left: 3.5px solid ${accent};
    box-shadow: inset 0 1px 0 rgba(255,255,255,.1), 0 10px 26px rgba(0,0,0,.32);
    backdrop-filter: blur(12px);
  }
  .rs > div + div { margin-left: 24px; padding-left: 24px; border-left: 1px solid rgba(255,255,255,.12); }
  .who .rs { margin-top: 22px; }
  .rs b { display: block; font-family: Bahnschrift, "DIN Alternate", "Segoe UI", sans-serif; font-size: 30px; font-weight: 700; line-height: 1.08; font-variant-numeric: tabular-nums; }
  .rs span { display: block; margin-top: 4px; font-size: 15px; color: #b4b9c9; }
  .rs .pl b { color: ${accent}; }
  /* 封面：主角大圖靠右＋虛線星環，玩家資料在左上，主角銘牌在左下 */
  .cover { position: relative; z-index: 2; height: 640px; margin-bottom: 34px; }
  .cover header { position: absolute; left: 0; right: 0; top: 0; }
  .ha { position: absolute; top: -52px; height: 740px; }
  .ha::before { content: ""; position: absolute; left: 16%; top: 108px; width: 460px; height: 460px; border-radius: 50%; border: 1.5px dashed color-mix(in srgb, ${accent} 32%, transparent); pointer-events: none; }
  .ha .bk { position: absolute; left: -22%; top: -6%; width: 144%; height: 108%; object-fit: cover; filter: blur(70px) saturate(1.6) brightness(.8); opacity: .55; -webkit-mask-image: radial-gradient(closest-side, #000 32%, transparent); mask-image: radial-gradient(closest-side, #000 32%, transparent); }
  .ha img.art, .ha img:not(.bk) { position: relative; width: 100%; height: 100%; object-fit: cover; object-position: center top; display: block; -webkit-mask-image: linear-gradient(90deg, transparent, #000 26%, #000 80%, transparent), linear-gradient(180deg, #000 58%, transparent 96%); -webkit-mask-composite: source-in; mask-composite: intersect; }
  .ha img:not(.art):not(.bk) { object-fit: contain; object-view-box: none !important; }
  .ht { position: absolute; left: 0; bottom: 14px; width: 700px; z-index: 3; font-size: 24px; text-shadow: 0 2px 16px rgba(0,0,0,.65); }
  .ht p { display: flex; gap: 18px; }
  .hn { display: block; font-size: 104px; line-height: 1.1; font-weight: 800; margin: 2px 0 8px -4px; white-space: nowrap; }
  .hn.long { font-size: 70px; }
  .ht .hl { gap: 18px; align-items: center; font-family: Bahnschrift, "DIN Alternate", "Segoe UI", "Microsoft JhengHei UI", sans-serif; font-size: 25px; color: #e3e6ef; }
  .hl strong { font-size: 40px; font-weight: 600; margin-left: 3px; }
  .hl em {
    font-style: normal; font-weight: 700; font-size: 28px; line-height: 1; padding: .24em .48em .2em; border-radius: 4px;
    background: rgba(10,12,18,.84); border: 1px solid rgba(255,255,255,.2); border-left: 3.5px solid ${accent};
  }
  .ht.sig .hl em { border-color: color-mix(in srgb, ${accent} 58%, #ffd76a); border-left-color: ${accent}; color: #ffd76a; }
  .ht .w {
    display: inline-flex; min-width: 360px; max-width: 100%; height: auto; min-height: 4.3em; margin-top: 16px; padding: .48em .95em .48em .7em; border-radius: 7px;
    background: linear-gradient(180deg, rgba(22,25,35,.78), rgba(13,15,22,.86));
    border: 1px solid rgba(255,255,255,.13); border-left: 3.5px solid ${accent};
    box-shadow: inset 0 1px 0 rgba(255,255,255,.1), 0 10px 24px rgba(0,0,0,.32); backdrop-filter: blur(10px);
  }
  .ht.sig .wt span { color: #ffd76a; }
  section { position: relative; z-index: 2; }
  section + section { margin-top: 34px; }
  /* 稀有度分組標題：星芒菱形＋人數膠囊＋漸層延伸分隔線 */
  h2 { display: flex; align-items: center; gap: 22px; margin-bottom: 16px; font-size: 24px; font-weight: 800; }
  h2::after { content: ""; flex: 1; height: 1px; background: linear-gradient(90deg, color-mix(in srgb, ${accent} 44%, rgba(255,255,255,.16)), transparent 88%); }
  h2 span { display: inline-flex; align-items: center; gap: 10px; color: var(--rc); }
  h2 span::before { content: ""; width: 10px; height: 10px; flex: none; background: var(--rc); transform: rotate(45deg); box-shadow: 0 0 12px var(--rc); }
  h2 small { margin-left: 2px; padding: 2px 10px; border-radius: 4px; background: rgba(255,255,255,.09); font-size: 16px; font-weight: 700; color: #dce0ec; }
  .row { display: flex; gap: ${GAP}px; }
  .row + .row { margin-top: ${GAP}px; }
  /* 卡片：方案 C 右上切角＋底部雙層暗化托底，確保任何立繪下文字清晰 */
  .c {
    --deep: ${theme.card[1]}; position: relative; flex: none; overflow: hidden; border-radius: .42em;
    background: linear-gradient(180deg, rgba(36,41,54,.94), var(--deep) 76%);
    box-shadow: 0 10px 24px rgba(0,0,0,.35);
    clip-path: polygon(0 0, calc(100% - 1.05em) 0, 100% 1.05em, 100% 100%, 0 100%);
  }
  .c::after { content: ""; position: absolute; inset: 0; border-radius: inherit; box-shadow: inset 0 0 0 1px rgba(255,255,255,.15); pointer-events: none; z-index: 4; }
  .c > .bk { position: absolute; left: -30%; top: -22%; width: 160%; height: 130%; object-fit: cover; object-position: center 30%; filter: blur(1.7em) saturate(1.9) brightness(.8); -webkit-mask-image: linear-gradient(180deg, #000 50%, transparent 88%); mask-image: linear-gradient(180deg, #000 50%, transparent 88%); }
  .c > img.bk { object-view-box: inset(${art}); }
  .pt { position: absolute; inset: 0; background: radial-gradient(58% 36% at 50% 34%, rgba(255,255,255,.12), transparent), ${theme.pattern}; -webkit-mask-image: linear-gradient(180deg, #000 30%, transparent 74%); mask-image: linear-gradient(180deg, #000 30%, transparent 74%); }
  .f { position: absolute; inset: 0 0 3.4em; -webkit-mask-image: linear-gradient(180deg, #000 56%, rgba(0,0,0,.25) 82%, transparent 97%); }
  .f > img { width: 100%; height: 100%; object-fit: cover; object-position: center top; display: block; }
  .f > img.art { object-view-box: inset(${art}); }
  .sc { position: absolute; inset: 0; pointer-events: none; z-index: 1; background: linear-gradient(180deg, transparent 36%, rgba(10,11,20,.72) 68%, rgba(10,11,20,.95) 100%); }
  .sc::before { content: ""; position: absolute; top: 0; right: 0; width: 1.55em; height: 1.55em; background: linear-gradient(225deg, color-mix(in srgb, ${accent} 68%, #fff) 0%, transparent 56%); opacity: .55; }
  .ph { display: grid; place-items: center; height: 100%; font-size: 5em; font-weight: 800; color: rgba(255,255,255,.4); }
  .c em {
    position: absolute; top: .62em; right: .98em; z-index: 3; font-style: normal; font-weight: 700; font-size: 1.15em; line-height: 1;
    padding: .32em .52em .26em; border-radius: .24em;
    background: rgba(10,12,18,.84); border: 1px solid rgba(255,255,255,.2); border-left: 3px solid ${accent}; color: #f4f5fa;
  }
  .c.sig em { border-color: color-mix(in srgb, ${accent} 58%, #ffd76a); border-left-color: ${accent}; color: #ffd76a; }
  .t { position: absolute; left: .95em; right: .95em; bottom: .85em; z-index: 2; }
  .bare .f { inset: 0; }
  .nl { display: flex; align-items: baseline; gap: .5em; text-shadow: 0 2px 8px rgba(0,0,0,.65); }
  .n { flex: 1; min-width: 0; font-size: 1.7em; line-height: 1.25; font-weight: 800; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  .c small { flex: none; font-size: .95em; color: #cfd4e2; }
  .c strong { font-size: 1.35em; font-weight: 600; margin-left: .1em; color: #fff; }
  /* 滿命／滿精：流光邊框搭配切角與強化角標 */
  .max { --fx: linear-gradient(145deg, #fff1c9, #d9a74e 42%, #f5dfa2 68%, #b38236); --line: rgba(245,220,162,.36); --ink: #fbe6b2; }
  .ultra { --fx: linear-gradient(145deg, #ffc0d8, #c8a4ff 50%, #86d0ff); --line: rgba(222,205,255,.4); --ink: #efe0ff; }
  .c.max::after { padding: 3px; background: var(--fx); box-shadow: none; -webkit-mask: linear-gradient(#000 0 0) content-box exclude, linear-gradient(#000 0 0); mask: linear-gradient(#000 0 0) content-box exclude, linear-gradient(#000 0 0); }
  .c.max::before { content: ""; position: absolute; z-index: 2; inset: 7px; border-radius: calc(.42em - 4px); border: 1px solid var(--line); pointer-events: none; }
  .c.low::after { box-shadow: inset 0 0 0 2px #c9d1e2; opacity: .52; }
  .c.max em, .ht.max .hl em { border: 1.5px solid transparent; border-left: 3px solid #ffd76a; background: linear-gradient(#12131d, #12131d) padding-box, var(--fx) border-box; color: var(--ink); }
  .c.ultra em, .ht.ultra .hl em { border-left-color: #d6b8ff; }
  .c.max em { top: .76em; right: 1.08em; }
  /* 武器：光暈托底 */
  .w { display: flex; align-items: center; gap: .7em; height: 4.2em; margin-top: .35em; }
  .wi { position: relative; width: 4.2em; height: 4.2em; flex: none; margin-left: -.25em; display: grid; place-items: center; }
  .wi::before { content: ""; position: absolute; inset: -.35em; border-radius: 50%; background: radial-gradient(circle, color-mix(in srgb, var(--wc) 72%, transparent), transparent 66%); }
  .wi img { position: relative; width: 100%; height: 100%; object-fit: contain; filter: drop-shadow(0 .12em .25em rgba(0,0,0,.55)); }
  .wt { min-width: 0; flex: 1; }
  .wt b { display: -webkit-box; -webkit-box-orient: vertical; -webkit-line-clamp: 2; overflow: hidden; font-size: 1.15em; line-height: 1.3; font-weight: 700; text-wrap: balance; }
  .wt span { display: block; margin-top: .25em; font-size: .95em; color: #c3c8d6; white-space: nowrap; }
  .c.sig .wt span { color: #ffd76a; }
  .tight .t { left: .75em; right: .6em; }
  .tight .w { gap: .5em; }
  .tight .wi { width: 3.7em; height: 3.7em; }
  /* 低調頁尾落款 */
  .ft {
    position: relative; z-index: 2; margin-top: 32px; padding-top: 14px; border-top: 1px solid rgba(255,255,255,.09);
    display: flex; align-items: center; justify-content: space-between;
    font-family: Bahnschrift, "DIN Alternate", "Segoe UI", sans-serif; font-size: 13px; letter-spacing: 1.8px; color: rgba(255,255,255,.38);
  }
  .ft span:first-child { display: inline-flex; align-items: center; gap: 9px; }
  .ft span:first-child::before { content: ""; width: 7px; height: 7px; border-radius: 1.5px; background: ${accent}; opacity: .88; }
  `;
}

/** 圖鑑的完整立繪放進 portrait（封面用）；戰績沒有附立繪的（原神）卡片也用它。旅行者每個元素一筆，立繪都一樣 */
function withCodexArt(characters, codex) {
  const items = (codex?.sections || []).flatMap((s) => s.items || []).filter((x) => x.kind === 'character' && x.portrait);
  const byId = new Map(items.map((x) => [String(x.id).split('-')[0], x.portrait]));
  return characters.map((c) => {
    const portrait = byId.get(String(c.id));
    return portrait ? { ...c, portrait, image: c.image || portrait } : c;
  });
}

/**
 * 橫幅 HTML（純函式，方便測試）；opts.group：依稀有度分段（預設開）；opts.showName / showUid：顯示玩家名稱 / UID（預設開）
 * opts.teams：有給就畫配隊圖（沒有封面、分段和抽卡資源），成員已經是角色物件；大標題沒給 opts.title 而且只有一隊就用隊名
 * opts.title：自訂大標題，玩家名稱改放下面一行
 */
function bannerHtml(data, characters = data?.characters || [], opts = {}) {
  const role = data?.role || {};
  const gid = data?.gameId;
  const theme = THEME[gid] || DEFAULT_THEME;
  const art = ART[gid] || '0';
  const teams = opts.teams?.length ? opts.teams : null;
  const group = opts.group !== false;
  // opts.showName / opts.showUid：是否顯示玩家名稱與 UID（預設都顯示）
  const showName = opts.showName !== false;
  const showUid = opts.showUid !== false;
  const solo = teams?.length === 1 && teams[0].name;
  const title = opts.title || solo || '';
  const sub = [title && showName && role.name ? escRaw(role.name) : '', showUid && role.uid ? `UID ${esc(role.uid)}` : ''].filter(Boolean).join(' · ');

  // 抽卡資源（使用者自己填的）：[{ label, value, pulls? }]，pulls 是換算出來的抽數
  const res = (!teams && Array.isArray(opts.res) ? opts.res : []).filter((x) => x && Number.isFinite(x.value)).slice(0, 6);
  const resHtml = res.length ? `<div class="rs">${res.map((x) => `<div${x.pulls ? ' class="pl"' : ''}><b>${Number(x.value).toLocaleString('en-US')}</b><span>${esc(String(x.label).slice(0, 12))}</span></div>`).join('')}</div>` : '';

  const sorted = [...characters].sort(byInvestment);
  const star = teams ? null : pickHero(sorted, opts.hero?.[gid]);
  const hero = star ? heroHtml(star, gid) : null;
  let body = '';
  if (teams) {
    body = teamsHtml(teams, gid, title !== solo);
  } else if (group) {
    const groups = new Map();
    for (const c of sorted) {
      const k = groupKey(c);
      if (!groups.has(k)) groups.set(k, []);
      groups.get(k).push(c);
    }
    const order = [...groups.keys()]; // sorted 已經是稀有度高的在前
    // 人數很少的低稀有度併到上一組，不要自己占一排又留一大片空白
    const sections = [];
    for (const k of order) {
      const all = groups.get(k);
      const part = { r: rarityTier(k), list: all.filter((c) => c !== star), total: all.length };
      if (!part.list.length) continue;
      const last = sections.at(-1);
      if (sections.length > 1 && part.list.length < 7) last.push(part); else sections.push([part]);
    }
    body = sections.map((parts, i) => `<section><h2>${parts.map(({ r, total }) => `<span style="--rc:${r.color}">${esc(r.label)}<small>${total}</small></span>`).join('')}</h2>${rows(parts.flatMap((x) => x.list), i === 0, gid)}</section>`).join('');
  } else {
    body = !sorted.some((c) => c !== star) ? '' : `<section>${rows(sorted.filter((c) => c !== star), true, gid)}</section>`;
  }

  return `<!doctype html><html><head><meta charset="utf-8">${pageCss(theme, art)}${teams ? TEAM_CSS : ''}</style></head><body>
  <div class="nebula"></div>${teams ? teamGlow(teams[0].members[0]) : ''}<svg class="motif" viewBox="0 0 900 330" preserveAspectRatio="xMaxYMin slice">${theme.motif}</svg>
  ${hero ? `<div class="cover">${hero.art}` : ''}
  <header>
    <div class="who">
      <span class="game">${esc(GAME_NAME[gid] || '')}</span>
      ${title ? `<h1>${escRaw(title)}</h1>` : showName ? `<h1>${escRaw(role.name || '—')}</h1>` : `<h1>${esc(teams ? '配隊' : `${CHARS_WORD[gid] || '角色'}一覽`)}</h1>`}
      ${sub ? `<p>${sub}</p>` : ''}
      ${hero ? resHtml : ''}
    </div>
    ${hero ? '' : resHtml}
  </header>
  ${hero ? `${hero.text}</div>` : ''}
  ${body}
  <footer class="ft"><span>${theme.en} · SHOWCASE</span><span>GENERATED BY MODHUB</span></footer>
  </body></html>`;
}

// 配裝圖：深空星曜流光大背景＋方案 C 終端儀表面板；強化 >= 3 次的副詞條自動金光高亮
// 星鐵用戰績的直幅立繪：圖鑑大圖的人物高低不一，臉常常被名字蓋到
const BUILD_ART = { ZZMI: { w: 660, left: 10 }, SRMI: { w: 690, left: 0, view: '13% 0 6% 0' } };
const BUILD_CSS = `
  body { padding: 0; }
  .bp { position: relative; height: var(--h); overflow: hidden; }
  .amb { position: absolute; left: -10%; top: -20%; width: 120%; height: 140%; object-fit: cover; filter: blur(110px) saturate(1.4) brightness(.5); opacity: .22; pointer-events: none; }
  .bp .motif { opacity: .32; }
  .shade { position: absolute; left: 0; top: 0; width: 760px; height: 100%; z-index: 2; pointer-events: none; background: radial-gradient(110% 62% at 0 100%, color-mix(in srgb, var(--bg) 90%, transparent), transparent 74%), radial-gradient(70% 20% at 0 0, color-mix(in srgb, var(--bg) 72%, transparent), transparent); }
  .ba { position: absolute; left: 0; top: 0; height: 100%; z-index: 1; }
  .ba::before { content: ""; position: absolute; left: 74px; top: 130px; width: 430px; height: 430px; border-radius: 50%; border: 1.5px dashed color-mix(in srgb, var(--ac) 30%, transparent); background: radial-gradient(circle, color-mix(in srgb, var(--ac) 22%, transparent), transparent 68%); pointer-events: none; }
  .ba img { position: relative; display: block; width: 100%; height: 100%; object-fit: cover; object-position: center top; -webkit-mask-image: linear-gradient(90deg, #000 72%, transparent), linear-gradient(180deg, #000 52%, transparent 92%); -webkit-mask-composite: source-in; mask-composite: intersect; }
  .ba img:not(.art) { object-fit: contain; }
  .bh { position: absolute; left: 48px; top: 40px; width: 600px; z-index: 3; text-shadow: 0 1px 10px rgba(0,0,0,.6); }
  .bh .game { font-size: 16px; }
  .bh h1 { margin-top: 4px; font-size: 38px; line-height: 1.25; font-weight: 800; overflow-wrap: anywhere; }
  .bh p { margin-top: 4px; font-size: 16px; color: #d5d9e4; }
  .bp .ht { left: 48px; bottom: 38px; width: 590px; z-index: 3; font-size: 22px; }
  .bp .hn { font-size: 86px; white-space: normal; overflow-wrap: anywhere; }
  .bp .hn.long { font-size: 56px; line-height: 1.15; }
  .bp .ht .w { margin-top: 14px; display: flex; min-width: 0; }
  .bp .ss { margin-top: 12px; height: auto !important; gap: 7px; }
  .bp .s { height: auto; min-height: 2.15em; padding: .28em .65em; border-radius: 5px; font-size: 19px; }
  .bp .s b { white-space: normal; overflow: visible; }
  .rl { position: absolute; left: 684px; right: 44px; top: 42px; bottom: 56px; z-index: 3; display: grid; grid-template-columns: 1fr 1fr; grid-template-rows: repeat(3, 1fr); gap: 14px; font-size: 17px; }
  .rl.four { grid-template-rows: repeat(2, 1fr); font-size: 19px; }
  .rl.five .r:last-child { grid-column: 1 / -1; }
  .rl.five .r:last-child .ru { display: grid; grid-template-columns: 1fr 1fr; align-content: space-evenly; gap: 0 40px; }
  .rl.none { grid-template: 1fr / 1fr; }
  .rl.none p { place-self: center; color: #a4aabb; }
  .r {
    display: flex; flex-direction: column; min-width: 0; padding: .95em 1.2em .8em; border-radius: 8px;
    background: linear-gradient(180deg, rgba(22,25,35,.8), rgba(13,15,22,.88));
    border: 1px solid rgba(255,255,255,.13); border-left: 3.5px solid var(--ac);
    box-shadow: inset 0 1px 0 rgba(255,255,255,.1), 0 10px 26px rgba(0,0,0,.32); backdrop-filter: blur(12px);
  }
  .rh { display: flex; align-items: center; gap: .85em; }
  .rh i { position: relative; width: 3.6em; height: 3.6em; flex: none; display: grid; place-items: center; }
  .rh i::before { content: ""; position: absolute; inset: -.25em; border-radius: 50%; background: radial-gradient(circle, color-mix(in srgb, var(--ac) 32%, transparent), transparent 70%); }
  .rh img { position: relative; width: 100%; height: 100%; object-fit: contain; display: block; filter: drop-shadow(0 3px 6px rgba(0,0,0,.45)); }
  .rm { flex: 1; min-width: 0; }
  .rm span { display: block; line-height: 1.3; color: #d5d9e4; overflow-wrap: anywhere; }
  .rm b, .ru b, .rh em { font-family: Bahnschrift, "DIN Alternate", "Segoe UI", "Microsoft JhengHei UI", sans-serif; font-variant-numeric: tabular-nums; }
  .rm b { display: block; font-size: 2.1em; font-weight: 700; line-height: 1.1; color: var(--ac); }
  .rp { flex: none; align-self: flex-start; text-align: right; color: #aeb4c4; font-size: .86em; line-height: 1.35; }
  .rh em {
    display: inline-block; margin: 3px 0 0 8px; padding: 2px 9px; border-radius: 4px; font-style: normal; font-weight: 700; font-size: 1.12em;
    background: rgba(255,255,255,.1); border: 1px solid rgba(255,255,255,.16); color: #f8f9fd;
  }
  .ru { flex: 1; display: flex; flex-direction: column; justify-content: space-evenly; margin-top: .5em; padding-top: .35em; border-top: 1px solid rgba(255,255,255,.1); }
  .ru div { display: flex; align-items: center; gap: .55em; line-height: 1.35; }
  .ru span { min-width: 0; overflow-wrap: anywhere; color: #e6e8f0; }
  .ru small { flex: 1; display: flex; align-items: center; gap: 4px; }
  .ru small u { width: 15px; height: 4.5px; border-radius: 1.5px; background: var(--ac); opacity: .85; }
  .ru b { flex: none; font-weight: 700; font-size: 1.14em; }
  .ru div:has(u:nth-child(3)) { background: linear-gradient(90deg, rgba(255,215,106,.14), transparent 88%); border-radius: 5px; padding: 2px 8px; margin: 0 -8px; }
  .ru div:has(u:nth-child(3)) span { color: #fff7dc; font-weight: 700; }
  .ru div:has(u:nth-child(3)) b { color: #ffe082; }
  .ru div:has(u:nth-child(3)) u { background: #ffd76a; box-shadow: 0 0 8px rgba(255,215,106,.75); opacity: 1; }
  .rn { margin-top: .3em; font-size: .82em; line-height: 1.35; color: #aeb4c4; overflow-wrap: anywhere; }
  .bp .bft { position: absolute; left: 684px; right: 44px; bottom: 16px; margin-top: 0; padding-top: 0; border-top: none; font-size: 12px; }
  `;

/** 一件裝備；副詞條後面的小圓點是強化的次數 */
function relicHtml(r) {
  const dots = (n) => '<u></u>'.repeat(Math.min(9, Math.max(0, (Number(n) || 0) - 1)));
  const subs = (r.subs || []).map((s) => `<div><span>${esc(s.label)}</span><small>${dots(s.rolls)}</small><b>${esc(s.value)}</b></div>`).join('');
  return `<div class="r">
      <div class="rh">${r.icon ? `<i><img src="${esc(r.icon)}" referrerpolicy="no-referrer"></i>` : ''}
        <div class="rm">${r.main ? `<span>${esc(r.main.label)}</span><b>${esc(r.main.value)}</b>` : ''}</div>
        <div class="rp">${esc(r.slot)}${r.level == null ? '' : `<em>+${esc(r.level)}</em>`}</div>
      </div>
      <div class="ru">${subs}</div>
      ${r.setName ? `<div class="rn">${esc(r.setName)}</div>` : ''}
    </div>`;
}

/** 配裝圖 HTML：左邊立繪與角色、右邊每件裝備的詞條；opts: { name, uid, title, showName, showUid } */
function buildHtml(gameId, c, opts = {}) {
  const theme = THEME[gameId] || DEFAULT_THEME;
  const relics = (c.relics || []).slice(0, 6);
  const four = relics.length > 0 && relics.length <= 4;
  const sub = [opts.showName !== false && opts.name ? escRaw(opts.name) : '', opts.showUid !== false && opts.uid ? `UID ${esc(opts.uid)}` : ''].filter(Boolean).join(' · ');
  const right = relics.length
    ? `<div class="rl${four ? ' four' : relics.length === 5 ? ' five' : ''}">${relics.map(relicHtml).join('')}</div>`
    : `<div class="rl none"><p>${esc('沒有裝備資料')}</p></div>`;
  // 立繪：自訂的圖 → 圖鑑大圖 → 戰績立繪 → 頭像
  const tall = gameId === 'SRMI' && c.image;
  const big = tall ? '' : c.portrait || (gameId === 'EFMI' ? c.image : '');
  const chain = [big || artUrl(c.image), c.image && artUrl(c.image), c.icon].filter((u, i, all) => u && all.indexOf(u) === i);
  const src = c.custom || esc(chain[0] || '');
  const fb = c.custom ? chain : chain.slice(1);
  const view = c.custom ? '' : tall ? BUILD_ART.SRMI.view : big && HERO[gameId] ? HERO[gameId].view : c.image ? ART[gameId] || '0' : '';
  const box = c.custom ? { w: 675, left: 0 } : BUILD_ART[gameId] || { w: 800, left: -60 };
  const isArt = c.custom || c.portrait || c.image;
  const pic = src ? `<div class="ba" style="width:${box.w}px;left:${box.left}px"><img${isArt ? ' class="art"' : ''}${view ? ` style="object-view-box:inset(${view})"` : ''} src="${src}"${fb.length ? ` data-fb="${esc(fb.join('\n'))}"` : ''} referrerpolicy="no-referrer"></div>` : '';
  const fx = fxOf(c, gameId).replace('low', '');
  return `<!doctype html><html><head><meta charset="utf-8">${pageCss(theme, ART[gameId] || '0')}${TEAM_CSS}${BUILD_CSS}</style></head><body>
  <section class="bp" style="--h:${four ? 780 : 900}px;--ac:${theme.accent};--bg:${theme.bg[1]}">
    <div class="nebula"></div>
    ${src ? `<img class="bk amb" src="${src}" referrerpolicy="no-referrer">` : ''}
    <svg class="motif" viewBox="0 0 900 330" preserveAspectRatio="xMaxYMin slice">${theme.motif}</svg>
    ${pic}
    <div class="shade"></div>
    <div class="bh">
      <span class="game">${esc(GAME_NAME[gameId] || '')}</span>
      ${opts.title ? `<h1>${escRaw(opts.title)}</h1>` : ''}
      ${sub ? `<p>${sub}</p>` : ''}
    </div>
    <div class="ht${String(c.badge || '').includes('+') ? ' sig' : ''}${fxClass(fx)}">
      <b class="hn${String(c.name).length > 6 ? ' long' : ''}">${esc(c.name)}</b>
      <p class="hl"><span>Lv.<strong>${esc(c.level)}</strong></span>${badgeHtml(c)}</p>
      ${weaponHtml(c.weapon)}
      ${setsHtml(c, c.sets?.length ? 1 : 0)}
    </div>
    ${right}
    <footer class="ft bft"><span>${theme.en} · BUILD SHOWCASE</span><span>GENERATED BY MODHUB</span></footer>
  </section>
  </body></html>`;
}

// 一次截太高的畫面會失敗（實測約 5000 像素以上），所以分段捲動、截圖，再拼成一張
const SLICE = 1000;

/** 頁面裡執行：開始載圖並等它們載完。立繪載不到或太慢就換成頭像，頭像也載不到就藏起來。回傳 { height, missing: 幾張圖沒載到 } */
// 在頁面裡執行的腳本（中文註解寫在外面，不然整段會被抽去翻譯）：
// - 高度不用 scrollHeight：內容比視窗短時會量到視窗高度
// - decoded：載好不等於解碼好，大立繪還沒解碼就截圖會是空白的，又不算「沒載到」；decoding = 'sync' 讓捲到下一段重畫時也等解碼
// - 逾時就改用頭像，再等 4 秒（通常已經快取）；載頭像的那次 onload 之後才算數
// - 掛事件前就已經載入失敗的圖也要處理，不然匯出圖上是破圖圖示
const WAIT_IMAGES = (timeoutMs) => `new Promise((resolve) => {
  const imgs = [...document.images];
  let left = imgs.length;
  const lost = (im) => im.lost || !im.naturalWidth;
  const decoded = () => Promise.race([Promise.all(imgs.map((im) => (im.naturalWidth && im.decode ? im.decode().catch(() => {}) : null))), new Promise((r) => setTimeout(r, 8000))]);
  const done = async () => { clearTimeout(timer); await decoded(); resolve({ height: Math.ceil(document.body.offsetHeight), missing: imgs.filter((im) => !im.classList?.contains?.('bk') && lost(im)).length }); };
  const useIcon = (im) => {
    const [fb, ...more] = (im.dataset?.fb || '').split('\\n');
    if (!fb) return false;
    im.dataset.fb = more.join('\\n');
    im.lost = true;
    im.classList.remove('art');
    im.src = fb;
    return true;
  };
  let timer = setTimeout(() => {
    for (const im of imgs) if (!im.complete) useIcon(im);
    timer = setTimeout(done, 4000);
  }, ${timeoutMs});
  if (!left) return done();
  for (const im of imgs) {
    im.decoding = 'sync';
    if (im.dataset?.src) im.src = im.dataset.src;
    const fin = () => {
      if (!im.naturalWidth && useIcon(im)) return;
      im.onload = im.onerror = null;
      if (!im.naturalWidth) im.style.visibility = 'hidden';
      if (--left === 0) done();
    };
    im.onload = fin; im.onerror = fin;
    if (im.complete) fin();
  }
})`;

const STALE_TRIES = 24; // 最多再等 6 秒；真的一樣（整段素色）就照收
/** 兩段的開頭四分之一完全相同 */
const sameTop = (a, b) => { const n = b ? Math.floor(Math.min(a.length, b.length) / 4) : 0; return n > 0 && a.subarray(0, n).equals(b.subarray(0, n)); };

/**
 * 在離屏視窗載入橫幅並截圖，回傳 { png: Buffer, missing: 幾張圖沒載到 }
 * onWindow(win)：呼叫端可以提早關掉它（例如主視窗關了）
 */
async function renderBanner(html, { BrowserWindow, timeoutMs = 25000, onWindow } = {}) {
  const win = new BrowserWindow({
    show: false, width: BANNER_WIDTH * SCALE, height: SLICE * SCALE, useContentSize: true,
    webPreferences: { offscreen: true, sandbox: true, contextIsolation: true, nodeIntegration: false, javascript: true, zoomFactor: SCALE },
  });
  const wc = win.webContents;
  onWindow?.(win);
  try {
    // loadURL 會等頁面上的圖片全部載完，圖床不回應就永遠等下去：頁面先不載圖，載好後再由 WAIT_IMAGES 開始載並計時
    // 自訂角色圖嵌在 HTML 裡會超過網址長度上限：先換成代號，頁面載好再放回去
    const data = new Map();
    const short = html.replace(/data:image\/(?:png|jpeg|webp);base64,[A-Za-z0-9+/=]+/g, (u) => {
      if (!data.has(u)) data.set(u, `art:${data.size}`);
      return data.get(u);
    });
    const page = short.replace(/(<img\b[^>]*?) src="/g, '$1 data-src="');
    await win.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(page)}`);
    wc.setZoomFactor(SCALE);
    win.setContentSize(BANNER_WIDTH * SCALE, SLICE * SCALE);
    if (data.size) await wc.executeJavaScript(`{ const art = ${JSON.stringify([...data.keys()])}; for (const im of document.images) { const m = /^art:(\\d+)$/.exec(im.dataset.src); if (m) im.dataset.src = art[m[1]]; } }`, true);
    const { height: tall, missing } = await wc.executeJavaScript(WAIT_IMAGES(timeoutMs), true);
    const total = Math.max(100, tall);
    let png = null;
    let last = null; // 上一段的畫面
    for (let y = 0; y < total;) {
      const h = Math.min(SLICE, total - y);
      win.setContentSize(BANNER_WIDTH * SCALE, h * SCALE);
      await wc.executeJavaScript(`new Promise((r) => { window.scrollTo(0, ${y}); requestAnimationFrame(() => requestAnimationFrame(() => r())); })`, true);
      await new Promise((r) => setTimeout(r, 250)); // 等改尺寸、捲動後重新繪製
      let img;
      let bits;
      // 畫得慢時截到的還是上一段，長圖會重複一段、少一段：開頭一模一樣就再等。還沒有畫面可截時會丟 UnknownVizError，一樣再等
      for (let i = 0; ; i++) {
        try {
          img = await wc.capturePage();
          bits = img.toBitmap();
          if (!sameTop(bits, last) || i >= STALE_TRIES) break;
        } catch (e) {
          if (i >= STALE_TRIES || win.isDestroyed()) throw e; // 視窗關了是取消，不用等
        }
        wc.invalidate?.();
        await new Promise((r) => setTimeout(r, 250));
      }
      last = bits;
      const { width, height } = img.getSize();
      png ||= createPng(width);
      await png.add(bits, height);
      y += h;
    }
    return { png: await png.end(), missing };
  } finally {
    if (!win.isDestroyed()) win.destroy();
  }
}

module.exports = { fxOf, bannerHtml, buildHtml, renderBanner, withCodexArt, artUrl, rowsOf, BANNER_WIDTH, SCALE };

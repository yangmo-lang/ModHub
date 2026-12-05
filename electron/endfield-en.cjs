// 終末地干員英文名自動取得：讀官方網站（endfield.gryphline.com）的前端資料
//   - "operator.content.<key>.name":"佩麗卡"   各語系的干員名（含繁中、簡中）
//   - {"key":"perlica",…"codename":"Perlica"}   干員的英文代號
// 用中文名對到英文名，補上 electron/characters.cjs 的手動對照表 ENDFIELD_EN 沒有的新干員。
// 網站改版抓不到時不影響同步，只是英文名維持手動表的內容。
const SITE = 'https://endfield.gryphline.com';
const CHUNK_RE = /(?:src|href)="(https:\/\/web-static\.hg-cdn\.com\/endfield\/[^"]*?\/_next\/static\/chunks\/[^"]+\.js)"/g;
const CJK = /[㐀-鿿]/;

/**
 * 從網站的 js 文字找出 中文名 → 英文名
 * @param texts 字串陣列
 * @returns { [中文名]: 英文名 }（簡中、繁中都有）
 */
function parseOperatorNames(texts) {
  const codename = {};
  const zh = {};
  for (const t of texts) {
    for (const m of String(t).matchAll(/"key":"([\w-]+)"[^{}]{0,300}?"codename":"([^"]+)"/g)) codename[m[1]] ||= m[2];
    for (const m of String(t).matchAll(/"operator\.content\.([\w-]+)\.name":"([^"]+)"/g)) {
      if (CJK.test(m[2])) (zh[m[1]] ||= new Set()).add(m[2]);
    }
  }
  const out = {};
  for (const [key, names] of Object.entries(zh)) {
    const en = codename[key];
    if (!en || /^endministrator/i.test(key)) continue; // 管理員男 / 女另外處理
    for (const n of names) out[n] = en;
  }
  return out;
}

/** 首頁 HTML 裡的 js chunk 網址 */
function chunkUrls(html) {
  return [...new Set([...String(html).matchAll(CHUNK_RE)].map((m) => m[1]))];
}

/**
 * 下載並解析（大約 4 MB、30 個檔案）
 * @param fetchText (url) => Promise<string>
 */
async function fetchOperatorNames(fetchText) {
  const html = await fetchText(`${SITE}/zh-tw`);
  const urls = chunkUrls(html);
  if (!urls.length) throw new Error('官網頁面格式改了，找不到資料檔');
  const texts = [];
  for (const u of urls) {
    try { texts.push(await fetchText(u)); } catch {}
  }
  const map = parseOperatorNames(texts);
  if (!Object.keys(map).length) throw new Error('官網資料裡找不到干員名稱');
  return map;
}

module.exports = { parseOperatorNames, chunkUrls, fetchOperatorNames, SITE };

// 星鐵遺器套裝的名稱與圖示：戰績只給單件，套裝編號從單件 id 推，名稱向 nanoka 查一次後存在本機
const fs = require('node:fs');
const path = require('node:path');

const NANOKA = 'https://static.nanoka.cc';
// 這幾件的 id 不照「第 2～4 碼是套裝編號」的規則
const ODD = { 55001: '101', 55002: '101', 55003: '102', 55004: '103', 55005: '103', 55006: '105' };

/** 台港澳服的正式譯名和簡轉繁的結果不同的 */
const TW_NAMES = { 109: '激奏雷電的樂團', 118: '機心戲夢的鐘錶匠', 129: '功勳閃耀的魔法少女', 324: '天國@直播頻道', 325: '零號關卡龐克洛德' };

/** 單件遺器 id → 套裝編號（61011 → 101）；看不懂回空字串 */
function relicSetId(pieceId) {
  const s = String(pieceId ?? '');
  return ODD[s] || (/^\d{5}$/.test(s) ? s.slice(1, 4) : '');
}

const iconUrl = (p) => { const m = /(\d+)\.png$/.exec(p || ''); return m ? `${NANOKA}/assets/hsr/itemfigures/${m[1]}.webp` : ''; };

/**
 * 先讀本機快取，有需要的編號不在裡面才重抓整份。不丟錯誤
 * @param ids 需要的套裝編號
 * @returns { 編號: { zh（簡體）, en, icon } }；需要名稱卻一份都拿不到時是 null
 */
async function relicSets(ids, { file, fetchJson }) {
  let sets = {};
  try { sets = JSON.parse(fs.readFileSync(file, 'utf8'))?.sets || {}; } catch {}
  if (ids.every((id) => sets[id])) return sets;
  try {
    const ver = (await fetchJson(`${NANOKA}/manifest.json`))?.hsr?.latest;
    if (ver) {
      const all = await fetchJson(`${NANOKA}/hsr/${encodeURIComponent(ver)}/relicset.json`);
      const got = Object.entries(all || {}).filter(([, v]) => v?.zh || v?.en).map(([id, v]) => [id, { zh: v.zh || '', en: v.en || '', icon: iconUrl(v.icon) }]);
      if (got.length) {
        sets = { ...sets, ...Object.fromEntries(got) };
        try {
          fs.mkdirSync(path.dirname(file), { recursive: true });
          fs.writeFileSync(file, JSON.stringify({ sets }));
        } catch {}
      }
    }
  } catch { /* 連不上就用舊的 */ }
  return Object.keys(sets).length ? sets : null;
}

module.exports = { relicSets, relicSetId, TW_NAMES };

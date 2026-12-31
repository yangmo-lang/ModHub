// 戰績頭像角標的「專武」判定：角色穿的是不是自己的專屬武器
// 共同條件：角色和武器都是最高稀有度（4★ / A 級角色沒有專武）。之後各遊戲：
// - 絕區零：S 級音擎的 id = 「14」+ 代理人 id 去掉最後一位（艾蓮 1191 → 深海訪客 14119），常駐代理人也一樣，不用對照表
// - 星鐵：nanoka 角色資料的推薦光錐（lightcones）第一個就是專武（常駐角色也是），查一次存在本機，之後不再查；
//         查不到的角色退回「不是別人的常駐光錐」；開拓者沒有專武
// - 原神、終末地：沒有現成的資料可查，用下面的對照表；表裡沒有的（還沒收錄的新角色）不標，標錯比沒標更誤導
const fs = require('node:fs');
const path = require('node:path');

const { normalizeName, toCn } = require('./characters.cjs');

const NANOKA = 'https://static.nanoka.cc';
const TOP = { SRMI: 5, ZZMI: 5, GIMI: 5, EFMI: 6 };
const RARITY_RANK = { S: 5, A: 4, B: 3 };
const rarityNum = (r) => (typeof r === 'number' ? r : RARITY_RANK[r] || Number(String(r || '').replace(/\D/g, '')) || 0);

// 原神限定 5★ 角色 → 專武 id。依武器活動祈願首次開放日和角色實裝日對照，武器類型也一致（溫迪、達達利亞的專武比角色晚出）。
// 專武是常駐武器的（魈、甘雨、可莉…）不列，常駐武器誰都抽得到
const GI_SIGNATURES = {
  10000002: ['11509'], 10000022: ['15503', '15515'], 10000030: ['13504'], 10000033: ['15507'], 10000046: ['13501'], 10000047: ['11503'],
  10000049: ['15509'], 10000051: ['12503'], 10000052: ['13509'], 10000054: ['14506'], 10000057: ['12510'], 10000058: ['14509'],
  10000060: ['15508'], 10000063: ['13507'], 10000066: ['11510'], 10000069: ['15511'], 10000070: ['11511'], 10000071: ['13511'],
  10000073: ['14511'], 10000075: ['14512'], 10000078: ['11512'], 10000079: ['12511'], 10000082: ['14505'], 10000084: ['15512'],
  10000086: ['14513'], 10000087: ['14514'], 10000089: ['11513'], 10000091: ['12512'], 10000093: ['14515'], 10000094: ['11514'],
  10000095: ['15513'], 10000096: ['13512'], 10000098: ['11515'], 10000099: ['13513'], 10000101: ['12513'], 10000102: ['14516'],
  10000103: ['11516'], 10000104: ['15514'], 10000106: ['12514'], 10000107: ['14517'], 10000109: ['14518'], 10000111: ['14519'],
  10000112: ['13514'], 10000114: ['11517'], 10000116: ['13515'], 10000119: ['14520'], 10000120: ['13516'], 10000122: ['14521'],
  10000123: ['11518'], 10000125: ['14522'], 10000126: ['11519'], 10000128: ['12515'], 10000129: ['13517'], 10000130: ['15516'],
  10000131: ['14523'], 10000133: ['12516'], 10000136: ['14525'], 10000140: ['14524'], 10000143: ['11522'], 10000147: ['12517'],
  10000149: ['15517'], 10000150: ['11520'],
};
// 終末地 6★ 幹員 → 專武（戰績沒有武器 id，用名稱對）。限定幹員依同期的特許尋訪與武器申領對照；
// 常駐五位依五個常駐申領的主打武器，類型與屬性一致（首次查詢 EFMI 時才建 Map，避免啟動期觸發 OpenCC）
const EF_SIGNATURE_PAIRS = [
  ['萊萬汀', '熔鑄火焰'], ['伊馮', '藝術暴君'], ['潔爾佩塔', '使命必達'], ['湯湯', '落草'], ['洛西', '狼之緋'], ['洛茜', '狼之緋'], ['莊方宜', '孤舟'],
  ['弭弗', '赤纓'], ['卡繆', '鍍紅祝福'], ['訣', '四二式·肅陣'], ['梨諾', '曜夜的首演'], ['提弗洛斯', '寒夜幽影'], ['祀', '玉中身'], ['明河', '喚月'], ['小刻', '甜美交易'],
  ['管理員', '宏願'], ['別禮', '赫拉芬格'], ['艾爾黛拉', '滄溟星夢'], ['駿衛', '不知歸'], ['黎風', '負山'], ['餘燼', '大雷斑'],
];
let efSigMap = null;
function getEfSignatures() {
  if (!efSigMap) efSigMap = new Map(EF_SIGNATURE_PAIRS.map((pair) => pair.map(efKey)));
  return efSigMap;
}
/** 國服（森空島）回簡體、國際服回繁體：都轉成簡體再比 */
function efKey(name) { return toCn(normalizeName(name)); }
// 星鐵常駐 5★ 角色與各自的光錐（姬子、克拉拉、布洛妮婭、瓦爾特、傑帕德、彥卿、白露），nanoka 連不上時也認得
const HSR_STANDARD_SIG = { 1003: '23000', 1107: '23002', 1101: '23003', 1004: '23004', 1104: '23005', 1209: '23012', 1211: '23013' };
const HSR_STANDARD_CONES = new Set(Object.values(HSR_STANDARD_SIG));
const isTrailblazer = (id) => Number(id) >= 8000;

/** 絕區零代理人的專屬音擎 id */
const zzzSignatureId = (agentId) => (Number(agentId) >= 1000 ? `14${Math.floor(Number(agentId) / 10)}` : '');

/**
 * @param gameId SRMI / ZZMI / GIMI / EFMI
 * @param char { id, rarity, name }（name 只有終末地用）
 * @param weapon { id, rarity, name } | null
 * @param hsrSig 星鐵 { 角色 id: 光錐 id }（hsrSignatures 查到的）
 */
function isSignature(gameId, char, weapon, hsrSig = {}) {
  const top = TOP[gameId];
  if (!top || !weapon || !char) return false;
  if (rarityNum(weapon.rarity) < top || rarityNum(char.rarity) < top) return false;
  const cid = String(char.id ?? '');
  const wid = String(weapon.id ?? '');
  if (gameId === 'GIMI') return Boolean(GI_SIGNATURES[cid]?.includes(wid));
  if (gameId === 'EFMI') return Boolean(weapon.name) && getEfSignatures().get(efKey(char.name)) === efKey(weapon.name);
  if (!wid) return true; // 舊的快取沒有武器 id：只能看稀有度
  if (gameId === 'ZZMI') return wid === zzzSignatureId(cid);
  if (gameId === 'SRMI') {
    if (isTrailblazer(cid)) return false;
    const known = hsrSig[cid] || HSR_STANDARD_SIG[cid];
    return known ? wid === String(known) : !HSR_STANDARD_CONES.has(wid);
  }
  return false;
}

/**
 * 星鐵角色的專武光錐：先讀本機快取，沒查過的 5★ 角色向 nanoka 查（同時最多 4 個），查到就存回去
 * 連不上時回傳已知的部分，不丟錯誤
 * @param ids 角色 id（只傳 5★ 的）
 * @returns { 角色 id: 光錐 id }
 */
async function hsrSignatures(ids, { file, fetchJson, concurrency = 4 }) {
  let cache = {};
  try { cache = JSON.parse(fs.readFileSync(file, 'utf8')) || {}; } catch {}
  const map = { ...(cache.SRMI || {}) };
  const missing = [...new Set(ids.map(String))].filter((id) => !(id in map) && !HSR_STANDARD_SIG[id] && !isTrailblazer(id));
  if (!missing.length) return map;
  let ver;
  try { ver = (await fetchJson(`${NANOKA}/manifest.json`))?.hsr?.latest; } catch { return map; }
  if (!ver) return map;
  let changed = false;
  const queue = [...missing];
  const worker = async () => {
    while (queue.length) {
      const id = queue.shift();
      try {
        const d = await fetchJson(`${NANOKA}/hsr/${encodeURIComponent(ver)}/zh/character/${id}.json`);
        const first = Array.isArray(d?.lightcones) ? d.lightcones[0] : null;
        if (first != null) { map[id] = String(first); changed = true; }
      } catch { /* 這個角色下次再查 */ }
    }
  };
  await Promise.all(Array.from({ length: Math.max(1, concurrency) }, worker));
  if (changed) {
    try {
      fs.mkdirSync(path.dirname(file), { recursive: true });
      fs.writeFileSync(file, JSON.stringify({ ...cache, SRMI: map }));
    } catch {}
  }
  return map;
}

module.exports = { isSignature, hsrSignatures, zzzSignatureId, HSR_STANDARD_SIG };

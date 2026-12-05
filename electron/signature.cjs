// 戰績頭像角標的「專武」判定：角色穿的是不是自己的專屬武器
// 共同條件：角色和武器都是最高稀有度（4★ / A 級角色沒有專武）。之後各遊戲：
// - 絕區零：S 級音擎的 id = 「14」+ 代理人 id 去掉最後一位（艾蓮 1191 → 深海訪客 14119），常駐代理人也一樣，不用對照表
// - 星鐵：nanoka 角色資料的推薦光錐（lightcones）第一個就是專武（常駐角色也是），查一次存在本機，之後不再查；
//         查不到的角色退回「不是別人的常駐光錐」；開拓者沒有專武
// - 原神：沒有公開的角色 ↔ 武器對照，只排除常駐 5★ 武器；旅行者沒有專武
// - 終末地：只看稀有度
const fs = require('node:fs');
const path = require('node:path');

const NANOKA = 'https://static.nanoka.cc';
const TOP = { SRMI: 5, ZZMI: 5, GIMI: 5, EFMI: 6 };
const RARITY_RANK = { S: 5, A: 4, B: 3 };
const rarityNum = (r) => (typeof r === 'number' ? r : RARITY_RANK[r] || Number(String(r || '').replace(/\D/g, '')) || 0);

// 原神常駐 5★ 武器：風鷹劍、天空之刃、天空之傲、狼的末路、天空之脊、和璞鳶、天空之卷、四風原典、天空之翼、阿莫斯之弓
const GI_STANDARD_WEAPONS = new Set(['11501', '11502', '12501', '12502', '13502', '13505', '14501', '14502', '15501', '15502']);
const GI_TRAVELER = new Set(['10000005', '10000007']);
// 星鐵常駐 5★ 角色與各自的光錐（姬子、克拉拉、布洛妮婭、瓦爾特、傑帕德、彥卿、白露），nanoka 連不上時也認得
const HSR_STANDARD_SIG = { 1003: '23000', 1107: '23002', 1101: '23003', 1004: '23004', 1104: '23005', 1209: '23012', 1211: '23013' };
const HSR_STANDARD_CONES = new Set(Object.values(HSR_STANDARD_SIG));
const isTrailblazer = (id) => Number(id) >= 8000;

/** 絕區零代理人的專屬音擎 id */
const zzzSignatureId = (agentId) => (Number(agentId) >= 1000 ? `14${Math.floor(Number(agentId) / 10)}` : '');

/**
 * @param gameId SRMI / ZZMI / GIMI / EFMI
 * @param char { id, rarity }
 * @param weapon { id, rarity } | null
 * @param hsrSig 星鐵 { 角色 id: 光錐 id }（hsrSignatures 查到的）
 */
function isSignature(gameId, char, weapon, hsrSig = {}) {
  const top = TOP[gameId];
  if (!top || !weapon || !char) return false;
  if (rarityNum(weapon.rarity) < top || rarityNum(char.rarity) < top) return false;
  const cid = String(char.id ?? '');
  const wid = String(weapon.id ?? '');
  if (!wid) return true; // 舊的快取沒有武器 id：只能看稀有度
  if (gameId === 'ZZMI') return wid === zzzSignatureId(cid);
  if (gameId === 'SRMI') {
    if (isTrailblazer(cid)) return false;
    const known = hsrSig[cid] || HSR_STANDARD_SIG[cid];
    return known ? wid === String(known) : !HSR_STANDARD_CONES.has(wid);
  }
  if (gameId === 'GIMI') return !GI_TRAVELER.has(cid) && !GI_STANDARD_WEAPONS.has(wid);
  return true;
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

module.exports = { isSignature, hsrSignatures, zzzSignatureId, GI_STANDARD_WEAPONS, HSR_STANDARD_SIG };

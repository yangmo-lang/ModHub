import { CURRENCY } from './gachaSpend.js';

/**
 * 角色圖上的抽卡資源：官方戰績沒有提供餘額，由使用者自己填，每款遊戲分開記在本機。
 * cur：抽卡貨幣、prem：可以換成抽卡貨幣的付費貨幣、pass：限定池的抽卡道具（一張一抽）、quota：終末地武庫配額（抽武器用，只能十連）
 */
export const RES_FIELDS = {
  GIMI: [['cur', '原石'], ['prem', '創世結晶'], ['pass', '糾纏之緣']],
  SRMI: [['cur', '星瓊'], ['prem', '古老夢華'], ['pass', '星軌專票']],
  ZZMI: [['cur', '菲林'], ['prem', '菲林底片'], ['pass', '加密母帶']],
  EFMI: [['cur', '嵌晶玉'], ['prem', '衍質源石'], ['pass', '特許尋訪憑證'], ['quota', '武庫配額']],
};
const PREM_RATE = { GIMI: 1, SRMI: 1, ZZMI: 1, EFMI: 75 }; // 1 個付費貨幣換多少抽卡貨幣
const QUOTA_TEN = 1980; // 武庫申領一次十連
const KEY = (g) => `modhub.gachaRes.${g}`;
const MAX = 9999999;
const PLAN_KEY = (g) => `modhub.gachaPlan.${g}`; // 和 GachaPlanner.jsx 相同
const parse = (s) => { try { return JSON.parse(s) || null; } catch { return null; } };
/** 空白或看不懂 → ''；其他取 0 以上的整數 */
const clean = (v) => (v === '' || v == null || !Number.isFinite(Number(v)) ? '' : Math.max(0, Math.min(MAX, Math.floor(Number(v)))));

/** 填過的數字（角色圖和抽卡規劃共用）；還沒填過就先帶入舊版抽卡規劃存的 */
export function loadRes(gameId) {
  const saved = parse(localStorage.getItem(KEY(gameId)));
  const from = saved || ((p) => ({ cur: p?.currency || '', pass: p?.pulls || '' }))(parse(localStorage.getItem(PLAN_KEY(gameId))));
  return Object.fromEntries((RES_FIELDS[gameId] || []).map(([k]) => [k, clean(from[k])]));
}
export function saveRes(gameId, values) {
  const v = Object.fromEntries((RES_FIELDS[gameId] || []).map(([k]) => [k, clean(values[k])]));
  try { localStorage.setItem(KEY(gameId), JSON.stringify(v)); } catch { /* 存不進去就只有這次有效 */ }
  return v;
}

/** 這些資源可以抽幾抽；weapon：終末地武器池用武庫配額，其他遊戲角色和武器用同一種 */
export function resPulls(gameId, values, weapon = false) {
  if (gameId === 'EFMI' && weapon) return Math.floor((clean(values.quota) || 0) / QUOTA_TEN) * 10;
  return Math.floor(((clean(values.cur) || 0) + (clean(values.prem) || 0) * PREM_RATE[gameId]) / CURRENCY[gameId].perPull) + (clean(values.pass) || 0);
}

/** 要畫在圖上的項目：[{ label, value, pulls? }]，最後加上換算的抽數（pulls）；都沒填就是空陣列 */
export function resItems(gameId, values) {
  const items = (RES_FIELDS[gameId] || []).filter(([k]) => clean(values[k]) !== '').map(([k, label]) => ({ label, value: clean(values[k]) }));
  const ef = gameId === 'EFMI';
  if (['cur', 'prem', 'pass'].some((k) => clean(values[k]) !== '')) {
    items.push({ label: ef ? '角色可抽' : '可抽', value: resPulls(gameId, values), pulls: true });
  }
  if (ef && clean(values.quota) !== '') items.push({ label: '武器可抽', value: resPulls(gameId, values, true), pulls: true });
  return items;
}

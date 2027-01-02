// 介面的翻譯：編譯時 scripts/i18n-babel.cjs 會把畫面上的文字包上 t / tx，這裡只管「顯示成什麼」
import { Fragment, createElement } from 'react';
import core from '../../electron/i18n/core.cjs';
import { pinyinHit } from '../lib/pinyin.js';

let tr = core.createTranslator('zh-TW');
export const lang = () => tr.lang;
/** 日期與數字的格式 */
export const locale = () => (tr.lang === 'en' ? 'en-US' : tr.lang);

/** 載入語言（main.jsx 在畫面出現前呼叫）；換語言時整頁重新載入 */
export async function initI18n(want) {
  const next = core.LANGS.includes(want) ? want : 'zh-TW';
  const data = next === 'en' ? (await import('../../electron/i18n/en.json')).default : next === 'zh-CN' ? (await import('../../electron/i18n/t2s.json')).default : {};
  tr = core.createTranslator(next, data);
  if (typeof document !== 'undefined') document.documentElement.lang = { 'zh-TW': 'zh-Hant', 'zh-CN': 'zh-Hans', en: 'en' }[next];
  if (next !== 'zh-TW' && typeof window !== 'undefined') {
    for (const fn of ['confirm', 'alert']) { const orig = window[fn]?.bind(window); if (orig) window[fn] = (m) => orig(t(m)); }
  }
}
/** 遊戲裡的名稱（角色、武器）→ 英文名；list：[[中文, 英文]] */
export const addNames = (list) => tr.addNames(list);

/** 要顯示的值：字串就翻譯，其他（數字、元素、函式）原樣 */
export function t(v) {
  if (typeof v === 'string') return tr.t(v);
  if (Array.isArray(v) && v.some((x) => typeof x === 'string')) return v.map(t);
  return v;
}

/** 搜尋用：原文加上畫面上看到的字（簡中、英文介面照著畫面打也找得到） */
export const searchable = (...parts) => {
  const list = parts.filter(Boolean).map(String);
  const s = list.join(' ');
  return `${tr.lang === 'zh-TW' ? s : `${s} ${list.map((p) => tr.t(p)).join(' ')}`}`.toLowerCase();
};
/** 名稱裡有沒有 q（已是小寫）；中文名稱也可以打拼音（英文介面不用） */
export const nameHit = (q, ...parts) => searchable(...parts).includes(q) || (tr.lang !== 'en' && pinyinHit(q.replace(/\s+/g, ''), parts.filter(Boolean).map(String)));

const split = (text) => text.split(/\{(\d+)\}/);
/** 文字和變數、元素混在一起的句子：key 是「今天完成 {0} 項」，整句翻才有正確的語序 */
export function tx(key, ...args) {
  let text = key;
  if (tr.lang === 'zh-CN') text = tr.t(key);
  else if (tr.lang === 'en') text = tr.phrase(key) ?? key;
  const same = text === key && tr.lang === 'en';
  const kids = split(text).map((p, i) => (i % 2 ? t(args[Number(p)]) : same ? t(p) : p)).filter((x) => x !== '');
  return createElement(Fragment, null, ...kids);
}
/** 同上，但結果要是純文字（<option> 裡面、屬性） */
export function ts(key, ...args) {
  const text = tr.lang === 'en' ? tr.phrase(key) ?? key : tr.t(key);
  return core.fill(text, args.map((a) => (a == null || typeof a === 'boolean' ? '' : String(t(a)))));
}

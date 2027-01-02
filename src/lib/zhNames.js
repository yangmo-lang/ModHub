// 標題、按鍵說明的中文翻譯：同一個畫面的一起送出，結果留在記憶體。沒裝離線翻譯時什麼都不做
import { useEffect, useState } from 'react';
import { api } from '../common.jsx';

const cache = new Map(); // key → 中文（'' = 不用翻）
const waiting = new Map(); // key → { gameId, name, charId, subs:Set }
const MAX = 4000;
let timer = null;
let ready = null; // 裝了哪些（'en'、'en+ja'；'' = 不能翻）；null = 還沒問
let watching = false;
const readySubs = new Set();

function setReady(st) {
  const now = st?.en?.installed && api.lang !== 'en' ? `en${st.ja?.installed ? '+ja' : ''}` : '';
  if (now === ready) return;
  ready = now;
  cache.clear();
  for (const f of [...readySubs]) f(now);
}
function watch() {
  if (watching) return;
  watching = true;
  api.onTranslateStatus?.(setReady);
  api.translateStatus?.().then(setReady).catch(() => setReady(null));
}

/** 離線翻譯裝了哪些（'' = 不能翻） */
export function useTranslateReady() {
  const [v, setV] = useState(ready || '');
  useEffect(() => { watch(); setV(ready || ''); readySubs.add(setV); return () => { readySubs.delete(setV); }; }, []);
  return v;
}

async function flush() {
  timer = null;
  const byGame = new Map();
  for (const [k, x] of waiting) { if (!byGame.has(x.gameId)) byGame.set(x.gameId, []); byGame.get(x.gameId).push([k, x]); }
  waiting.clear();
  const was = ready;
  for (const [gameId, all] of byGame) {
    for (let i = 0; i < all.length; i += 60) {
      const part = all.slice(i, i + 60);
      let r = [];
      try { r = await api.translateNames(gameId, part.map(([, x]) => ({ name: x.name, charId: x.charId }))); } catch { continue; } // 翻不了就只顯示原文
      if (was !== ready) return; // 途中又裝了別的語言：畫面會重新來要
      part.forEach(([k, x], n) => {
        if (cache.size >= MAX) cache.delete(cache.keys().next().value);
        cache.set(k, r[n] || '');
        for (const f of x.subs) f(r[n] || '');
      });
    }
  }
}

/** 名稱的中文；不用翻、翻不了、還在翻時回 '' */
export function useZhName(gameId, name, charId) {
  const on = useTranslateReady();
  const key = `${gameId}|${charId ?? ''}|${name}`;
  const [got, setGot] = useState({ key: '', zh: '' });
  useEffect(() => {
    if (!on || !gameId || !name || cache.has(key)) return undefined;
    const sub = (zh) => setGot({ key, zh });
    if (!waiting.has(key)) waiting.set(key, { gameId, name, charId, subs: new Set() });
    const w = waiting.get(key);
    w.subs.add(sub);
    timer = timer || setTimeout(flush, 80);
    return () => { w.subs.delete(sub); if (!w.subs.size) waiting.delete(key); };
  }, [on, key]); // eslint-disable-line react-hooks/exhaustive-deps
  if (!on) return '';
  return cache.get(key) ?? (got.key === key ? got.zh : '');
}

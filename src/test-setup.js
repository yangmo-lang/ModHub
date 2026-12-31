import { expect } from 'vitest';

// Node 22 以上內建一個 localStorage（沒給 --localstorage-file 時不能用），會蓋掉 jsdom 的；測試裡換成記憶體版
function memoryStorage() {
  const m = new Map();
  return {
    getItem: (k) => (m.has(String(k)) ? m.get(String(k)) : null),
    setItem: (k, v) => { m.set(String(k), String(v)); },
    removeItem: (k) => { m.delete(String(k)); },
    clear: () => m.clear(),
    key: (i) => [...m.keys()][i] ?? null,
    get length() { return m.size; },
  };
}

let ok = false;
try { ok = typeof globalThis.localStorage?.getItem === 'function'; } catch { ok = false; }
if (!ok) {
  const storage = memoryStorage();
  Object.defineProperty(globalThis, 'localStorage', { value: storage, configurable: true, writable: true });
  if (typeof window !== 'undefined' && window !== globalThis) Object.defineProperty(window, 'localStorage', { value: storage, configurable: true, writable: true });
}

// 很多畫面用到才載入：電腦忙的時候 1 秒等不到。等到了就會馬上往下，不會變慢
// 只有元件測試（.jsx）需要，純函式的測試不用多載入這一包
if (/\.jsx$/.test(expect.getState().testPath || '')) (await import('@testing-library/react')).configure({ asyncUtilTimeout: 4000 });

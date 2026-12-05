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

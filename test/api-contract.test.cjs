// 介面 ↔ preload 的 API 對照（不用 TypeScript 的輕量型別檢查）：
// - src/modhub-api.d.ts 是最新的（由 preload 產生，編輯器靠它提示）
// - 介面呼叫的 api.xxx / window.modhub.xxx 在 preload 裡都存在（拼錯或 API 被刪掉會在這裡抓到）
// - 傳的參數不超過 preload 收的數量（多的參數會被默默丟掉，常見於改了 IPC 參數順序卻漏改呼叫端）
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const types = require('../scripts/api-types.cjs');

const ROOT = path.join(__dirname, '..');
const SRC = path.join(ROOT, 'src');
const entries = types.parsePreload(fs.readFileSync(path.join(ROOT, 'electron', 'preload.cjs'), 'utf8'));
const byName = new Map(entries.map((e) => [e.name, e]));

function files(dir) {
  const out = [];
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) { if (e.name !== '__tests__') out.push(...files(p)); } else if (/\.(js|jsx)$/.test(e.name) && e.name !== 'test-setup.js') out.push(p);
  }
  return out;
}

/** 從 open（左括號的位置）開始數最外層有幾個參數；字串、樣板字串、註解裡的逗號不算 */
function countArgs(text, open) {
  let depth = 0; let n = 0; let any = false;
  for (let i = open; i < text.length; i++) {
    const c = text[i];
    if (c === '"' || c === "'" || c === '`') {
      const q = c;
      for (i++; i < text.length && text[i] !== q; i++) {
        if (text[i] === '\\') i++;
        else if (q === '`' && text[i] === '$' && text[i + 1] === '{') {
          let d = 1; i += 2;
          for (; i < text.length && d; i++) { if (text[i] === '{') d++; else if (text[i] === '}') d--; }
          i--;
        }
      }
      any = true;
      continue;
    }
    if (c === '/' && text[i + 1] === '/') { while (i < text.length && text[i] !== '\n') i++; continue; }
    if ('([{'.includes(c)) { depth++; if (depth > 1) any = true; continue; }
    if (')]}'.includes(c)) { depth--; if (depth === 0) return any ? n + 1 : 0; continue; }
    if (c === ',' && depth === 1) { n++; continue; }
    if (depth === 1 && !/\s/.test(c)) any = true;
  }
  return -1;
}

const CALL = /(?:\bapi\(\)|\bapi|window\.modhub)\??\.([A-Za-z_$][\w$]*)(\?\.)?\s*\(/g;
const calls = [];
for (const f of files(SRC)) {
  const text = fs.readFileSync(f, 'utf8');
  for (const m of text.matchAll(CALL)) {
    const open = m.index + m[0].length - 1;
    const line = text.slice(0, m.index).split('\n').length;
    calls.push({ name: m[1], args: countArgs(text, open), at: `${path.relative(ROOT, f)}:${line}` });
  }
  // useAutomationTool 的 TOOL = { status: 'm7aStatus', ... }：函式名稱以字串傳入
  for (const block of text.matchAll(/const TOOL = \{([\s\S]*?)\};/g)) {
    for (const s of block[1].matchAll(/\b(?:status|onProgress|onStage|run|download):\s*'([^']+)'/g)) calls.push({ name: s[1], args: 0, at: `${path.relative(ROOT, f)}（TOOL）` });
  }
}

test('modhub-api.d.ts 是最新的（改了 preload 要執行 node scripts/api-types.cjs）', () => {
  // Windows 的 git 取出時可能把換行改成 CRLF，比對前統一
  const lf = (s) => s.replace(/\r\n/g, '\n');
  assert.strictEqual(lf(fs.readFileSync(types.OUT, 'utf8')), lf(types.generate()));
});

test('有抓到呼叫（避免正規表示式失效時測試空跑）', () => {
  assert.ok(calls.length > 200, `只抓到 ${calls.length} 個呼叫`);
});

test('介面呼叫的 API 在 preload 裡都存在', () => {
  const missing = calls.filter((c) => !byName.has(c.name)).map((c) => `${c.name}（${c.at}）`);
  assert.deepStrictEqual(missing, [], `preload 沒有這些 API：${missing.join('、')}`);
});

test('傳的參數不超過 preload 收的數量', () => {
  const extra = calls.filter((c) => {
    const e = byName.get(c.name);
    if (!e || c.args < 0) return false;
    if (e.params.some((p) => p.startsWith('...'))) return false;
    return c.args > e.params.length;
  }).map((c) => `${c.name} 傳了 ${c.args} 個，只收 ${byName.get(c.name).params.length} 個（${c.at}）`);
  assert.deepStrictEqual(extra, [], extra.join('\n'));
});

test('countArgs 的規則', () => {
  const n = (s) => countArgs(s, s.indexOf('('));
  assert.strictEqual(n('f()'), 0);
  assert.strictEqual(n('f(a)'), 1);
  assert.strictEqual(n("f(a, 'x,y', `${b, c}`)"), 3);
  assert.strictEqual(n('f({ a, b }, [1, 2], (x, y) => x)'), 3);
  assert.strictEqual(n('f(a, // 註解, 不算\n b)'), 2);
});

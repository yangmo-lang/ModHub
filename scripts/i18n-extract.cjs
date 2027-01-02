// 找出所有會顯示的繁中文字（src 與 electron），產生翻譯用的清單
//   node scripts/i18n-extract.cjs            → 列出 en.json 還沒翻的（也清掉已經不用的）
//   node scripts/i18n-extract.cjs --check    → 有沒翻的就失敗（測試用）
// 同時重新產生簡中對照表 electron/i18n/t2s.json
const fs = require('node:fs');
const path = require('node:path');
const parser = require('@babel/parser');
const traverse = require('@babel/traverse').default;
const t = require('@babel/types');
const { sentence } = require('./i18n-babel.cjs');
const { text: cnText } = require('../electron/gacha/miyoushe.cjs');

const ROOT = path.join(__dirname, '..');
const CJK = /[\u3400-\u9fff]/;
const EN = path.join(ROOT, 'electron', 'i18n', 'en.json');
const T2S = path.join(ROOT, 'electron', 'i18n', 't2s.json');
// 給別的工具用的字串（辨識文字、設定檔的鍵），不會直接顯示
const SKIP_FILES = /maaend-ocrfix|maaend-zhtw|onedragon-zhtw|i18n[\\/]|signature\.cjs|farm-stages\.cjs|modhub-api/;

const walk = (dir) => fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
  const p = path.join(dir, e.name);
  if (e.isDirectory()) return /__tests__|assets|node_modules/.test(e.name) ? [] : walk(p);
  return /\.(jsx?|cjs)$/.test(e.name) && !SKIP_FILES.test(p) ? [p] : [];
});

const { Converter } = require('opencc-js');
const toTw = Converter({ from: 'cn', to: 'tw' });
const toCn = Converter({ from: 'tw', to: 'cn' });
/** 只有簡體專用字、沒有繁體專用字的，是要拿來比對官方資料的，不是介面文字 */
const isData = (s) => [...s].some((c) => toTw(c) !== c && !/[里后面干台制只周系面游群岩]/.test(c)) && ![...s].some((c) => toCn(c) !== c);

function isLog(p) {
  // console.warn('…')、logger.write('…')：只寫進紀錄檔
  const call = p.findParent((x) => x.isCallExpression());
  if (!call) return false;
  const c = call.node.callee;
  return t.isMemberExpression(c) && ((t.isIdentifier(c.object) && ['console', 'logger'].includes(c.object.name)) || (t.isIdentifier(c.property) && ['test', 'includes', 'startsWith', 'endsWith', 'indexOf', 'split', 'replace', 'match'].includes(c.property.name)));
}

function extract() {
  const keys = new Map(); // 鍵 → 第一次出現的檔案
  const add = (k, f) => { const s = k.trim(); if (s && CJK.test(s) && !isData(s) && !keys.has(s)) keys.set(s, f); };
  for (const file of [...walk(path.join(ROOT, 'src')), ...walk(path.join(ROOT, 'electron'))]) {
    const rel = path.relative(ROOT, file).replace(/\\/g, '/');
    const ast = parser.parse(fs.readFileSync(file, 'utf8'), { sourceType: 'unambiguous', plugins: ['jsx'] });
    const kids = (p) => { const s = sentence(p.node.children, t); if (s) add(s.key, rel); };
    traverse(ast, {
      JSXElement: { exit: kids },
      JSXFragment: { exit: kids },
      StringLiteral(p) {
        if (p.parentPath.isImportDeclaration() || (p.parentPath.isObjectProperty() && p.key === 'key') || p.parentPath.isMemberExpression() || isLog(p)) return;
        add(p.node.value, rel);
      },
      TemplateLiteral(p) {
        if (isLog(p)) return;
        const text = p.node.quasis.map((q, i) => q.value.cooked + (i < p.node.expressions.length ? `{${i}}` : '')).join('');
        if (!/<\w+[\s>]/.test(text)) add(text, rel);
      },
    });
  }
  // 從官方或別的網站來的固定句型（程式碼裡沒有）
  for (const k of require('../electron/i18n/extra.json')) add(k, 'electron/i18n/extra.json');
  // 國服帳號的訊息由 HoYoLAB 版換字而來（electron/gacha/miyoushe.cjs 的 text），英文也照樣換
  for (const k of [...keys.keys()]) if (k.includes('HoYoLAB') && cnText(k) !== k) add(cnText(k), k);
  return keys;
}
/** 米游社版的句子 → 英文直接由 HoYoLAB 版換 */
function fillCn(keys, en) {
  for (const [k, from] of keys) if (!en[k] && en[from]) en[k] = en[from].replace(/HoYoLAB/g, 'Miyoushe');
}

/** 簡中：台灣用語 → 大陸用語（只收介面真的用到的詞）＋ 繁簡字表 */
function buildT2s(keys) {
  const conv = Converter({ from: 'twp', to: 'cn' });
  const char = Converter({ from: 'tw', to: 'cn' });
  const chars = {};
  for (let c = 0x4e00; c <= 0x9fff; c++) { const s = String.fromCharCode(c); const v = char(s); if (v !== s && v.length === 1) chars[s] = v; }
  const phrases = {};
  // 手動校正：字典沒有、或轉得不自然的
  const own = require('../electron/i18n/terms-cn.json');
  const plain = (s) => [...s].map((c) => chars[c] || c).join('');
  for (const text of keys) {
    for (const run of text.match(/[\u3400-\u9fff]+/g) || []) {
      for (let len = 2; len <= 6; len++) for (let i = 0; i + len <= run.length; i++) {
        const w = run.slice(i, i + len);
        if (phrases[w] || own[w] !== undefined) continue;
        const v = conv(w);
        if (v === plain(w)) continue;
        // 只收最短的那個詞：裡面已經有收過的詞就不重複
        let inner = false;
        for (let l = 2; l < len && !inner; l++) for (let j = 0; j + l <= len; j++) if (phrases[w.slice(j, j + l)] || own[w.slice(j, j + l)] !== undefined) { inner = true; break; }
        if (!inner) phrases[w] = v;
      }
    }
  }
  // 介面文字裡寫在引號中的字（按「設定」）：簡中要轉；其他引號裡的是使用者取的名字，不轉
  const quoted = [...new Set(keys.flatMap((k) => [...k.matchAll(/「([^「」{}]*)」/g)].map((m) => m[1])).filter((s) => CJK.test(s)))].sort();
  return { quoted, phrases: Object.fromEntries(Object.entries({ ...phrases, ...own }).filter(([a, b]) => a !== b || plain(a) !== a || Object.keys(phrases).some((p) => p !== a && a.includes(p))).sort(([a], [b]) => (a < b ? -1 : 1))), chars };
}

if (require.main === module) {
  const keys = extract();
  const en = JSON.parse(fs.readFileSync(EN, 'utf8'));
  fillCn(keys, en);
  const missing = [...keys.keys()].filter((k) => !en[k]);
  if (process.argv.includes('--check')) {
    if (missing.length) { console.error(`還有 ${missing.length} 句沒有英文：\n${missing.slice(0, 20).join('\n')}`); process.exit(1); }
    console.log(`✓ ${keys.size} 句都有英文`);
  } else {
    const kept = Object.fromEntries(Object.entries(en).filter(([k]) => keys.has(k)).sort(([a], [b]) => (a < b ? -1 : 1)));
    fs.writeFileSync(EN, `${JSON.stringify(kept, null, 1)}\n`);
    const cn = buildT2s([...keys.keys()]);
    fs.writeFileSync(T2S, `${JSON.stringify(cn)}\n`);
    if (process.argv[2]) fs.writeFileSync(process.argv[2], JSON.stringify(Object.fromEntries(missing.map((k) => [k, keys.get(k)])), null, 1));
    console.log(`共 ${keys.size} 句，還沒翻 ${missing.length} 句；簡中用語 ${Object.keys(cn.phrases).length} 個、字 ${Object.keys(cn.chars).length} 個`);
  }
}
module.exports = { extract };

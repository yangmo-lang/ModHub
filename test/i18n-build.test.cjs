// 編譯時把畫面文字包上翻譯，以及「每一句都有英文」
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { transformSync } = require('@babel/core');
const plugin = require('../scripts/i18n-babel.cjs');

const build = (code, file = 'src/X.jsx') => transformSync(code, {
  filename: path.join(__dirname, '..', file), babelrc: false, configFile: false, parserOpts: { plugins: ['jsx'] }, plugins: [plugin], generatorOpts: { jsescOption: { minimal: true } },
}).code.replace(/^import .*\n+/, '').replace(/\s+/g, ' ');

test('文字、整句、變數、屬性', () => {
  assert.equal(build('x = <b>設定</b>;'), 'x = <b>{__i18n_t("設定")}</b>;');
  assert.equal(build('x = <p>今天完成 {n} 項</p>;'), 'x = <p>{__i18n_tx("今天完成 {0} 項", n)}</p>;');
  assert.equal(build('x = <b>{a.label}</b>;'), 'x = <b>{__i18n_t(a.label)}</b>;');
  assert.equal(build('x = <button title="重新掃描" className="btn">↻</button>;'), 'x = <button title={__i18n_t("重新掃描")} className="btn">↻</button>;');
  assert.equal(build('x = <option value="a">{n} 個</option>;'), 'x = <option value="a">{__i18n_ts("{0} 個", n)}</option>;', '選項裡只能是純文字');
});

test('選項沒寫 value 時補上原文：選到的值不能變成翻譯後的字', () => {
  assert.equal(build('x = <option key={a}>{a}</option>;'), 'x = <option key={a} value={a}>{__i18n_t(a)}</option>;');
  assert.equal(build('x = <option>風</option>;'), 'x = <option value={"風"}>{__i18n_t("風")}</option>;');
  assert.throws(() => build('x = <option>{n} 個</option>;'), /要寫 value/);
});

test('句子裡的元素當成變數，元素自己的文字另外翻', () => {
  assert.equal(build('x = <p>請按 <b>安裝</b> 繼續</p>;'), 'x = <p>{__i18n_tx("請按 {0} 繼續", <b>{__i18n_t("安裝")}</b>)}</p>;');
});

test('名字縮寫：先翻再取第一個字', () => {
  assert.equal(build("x = <i>{(name || '?').slice(0, 1)}</i>;"), "x = <i>{__i18n_t(name || '?').slice(0, 1)}</i>;");
});

test('不該碰的：標了 translate="no"、列表與元素、翻譯程式自己、元件的 props', () => {
  assert.equal(build('x = <b translate="no" title={m.path}>{m.name}</b>;'), 'x = <b translate="no" title={m.path}>{m.name}</b>;');
  assert.equal(build('x = <ul>{l.map((i) => <li key={i}>{i}</li>)}</ul>;'), 'x = <ul>{l.map(i => <li key={i}>{__i18n_t(i)}</li>)}</ul>;');
  assert.equal(build('x = <b>{on && <i />}</b>;'), 'x = <b>{on && <i />}</b>;');
  assert.equal(build('x = <Tabs title="設定" />;'), 'x = <Tabs title="設定" />;');
  assert.equal(build('x = <b>設定</b>;', 'src/i18n/y.jsx'), 'x = <b>設定</b>;');
  assert.equal(build('x = a.label === "設定";'), 'x = a.label === "設定";', '比對用的字串不動，換語言不會影響功能');
});

test('介面與主程序的每一句都有英文；佔位符一致、沒有殘留中文', () => {
  const { extract } = require('../scripts/i18n-extract.cjs');
  const en = require('../electron/i18n/en.json');
  const missing = [...extract().keys()].filter((k) => !en[k]);
  assert.deepEqual(missing.slice(0, 10), [], `還有 ${missing.length} 句沒有英文：補到 electron/i18n/en.json（node scripts/i18n-extract.cjs <清單.json> 會列出來）`);
  const marks = (s) => [...s.matchAll(/\{\d+\}/g)].map((m) => m[0]).sort().join();
  assert.deepEqual(Object.entries(en).filter(([k, v]) => marks(k) !== marks(v) || /[\u3400-\u9fff]/.test(v)).slice(0, 5), []);
});

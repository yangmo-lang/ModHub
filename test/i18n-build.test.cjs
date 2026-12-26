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

test('句子裡引用的分頁、區段、按鈕名稱，英文要和畫面上的一樣', () => {
  const en = require('../electron/i18n/en.json');
  const UI = ['本機 MOD', '線上下載', '圖鑑 / 前瞻', '養成計算', '抽卡紀錄', '戰績', '自動每日', '設定', '官方帳號', '錯誤紀錄', '備份', '遊戲內面板', '免確認啟動', '追蹤作者', '檢查更新', '↻ 更新', '養好了', '跑完這個就停', '🎲 隨機換裝', '安裝 EFF', '看戰績', '重新查詢', '貼上網址'];
  const PATH = new Set([...UI, 'EFF', '⋯', '終末地', '星鐵', '絕區零']);
  const bad = [];
  for (const [k, v] of Object.entries(en)) {
    if (/HoYoLAB.*「戰績 → 設定」|米游社.*「戰績 → 設定」/.test(k)) continue; // 官方網站自己的選單
    for (const m of k.matchAll(/「([^「」{}]+)」/g)) {
      const parts = m[1].split(' → ');
      if (!parts.every((p) => PATH.has(p)) || !UI.includes(parts.at(-1)) && parts.at(-1) !== 'EFF') continue;
      const want = parts.map((p) => en[p] || p).join(' → ');
      if (!v.toLowerCase().includes(want.toLowerCase())) bad.push([k, want, v]);
    }
  }
  assert.deepEqual(bad, []);
});

test('首次使用會看到的拼接句子都翻得到', () => {
  const { t } = require('../electron/i18n/core.cjs').createTranslator('en', require('../electron/i18n/en.json'));
  for (const s of ['找到 XXMI Launcher · 已有 MOD：星鐵、原神', '在遊戲中按 Alt+N 叫出 MOD 面板；點系統匣圖示可重新開啟，右鍵可啟動遊戲或結束。', '紀錄停在 11/27，12/2 開了新卡池；之後有抽的話，已墊會不準。']) assert.doesNotMatch(t(s), /[\u3400-\u9fff]/, s);
  assert.equal(t('你已經有「甲」，但抽卡紀錄沒有，已墊不準。').match(/[\u3400-\u9fff。]/g).join(''), '甲');
});

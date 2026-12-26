// 主程序的翻譯：系統對話框、系統匣選單、通知。介面自己的文字由 src/i18n 處理
const { createTranslator, LANGS } = require('./core.cjs');

/** 沒設定過語言：跟 Windows 走（繁中、簡中以外一律英文） */
function detect(locale) {
  const l = String(locale || '').toLowerCase();
  if (/^zh-(tw|hk|mo|hant)/.test(l)) return 'zh-TW';
  if (/^zh/.test(l)) return 'zh-CN';
  return 'en';
}
const resolve = (setting, locale) => (LANGS.includes(setting) ? setting : detect(locale));

let tr = createTranslator('zh-TW');
function setLang(lang, names = []) {
  if (tr.lang !== lang) tr = createTranslator(lang, lang === 'en' ? require('./en.json') : lang === 'zh-CN' ? require('./t2s.json') : {});
  tr.addNames(names);
}
const t = (s) => tr.t(s);

const TEXT_KEYS = ['title', 'message', 'detail', 'checkboxLabel', 'buttonLabel'];
function dialogOptions(o) {
  if (tr.lang === 'zh-TW' || !o || typeof o !== 'object') return o;
  const out = { ...o };
  for (const k of TEXT_KEYS) if (typeof out[k] === 'string') out[k] = t(out[k]);
  if (Array.isArray(out.buttons)) out.buttons = out.buttons.map(t);
  if (Array.isArray(out.filters)) out.filters = out.filters.map((f) => ({ ...f, name: t(f.name) }));
  return out;
}
const menuItems = (list) => list.map((m) => (m && typeof m === 'object' && !m.commandId ? { ...m, ...(m.label && { label: t(m.label) }), ...(Array.isArray(m.submenu) && { submenu: menuItems(m.submenu) }) } : m));

/** 對話框與選單在送給 Windows 之前翻譯；呼叫的地方照常寫中文 */
function install({ dialog, Menu }) {
  for (const fn of ['showMessageBox', 'showMessageBoxSync', 'showOpenDialog', 'showSaveDialog']) {
    const orig = dialog[fn]?.bind(dialog);
    if (orig) dialog[fn] = (...a) => orig(...a.map((x, i) => (i === a.length - 1 ? dialogOptions(x) : x)));
  }
  const box = dialog.showErrorBox?.bind(dialog);
  if (box) dialog.showErrorBox = (title, content) => box(t(title), t(content));
  const build = Menu?.buildFromTemplate?.bind(Menu);
  if (build) Menu.buildFromTemplate = (tpl) => build(tr.lang === 'zh-TW' ? tpl : menuItems(tpl));
}

/** HoYoLAB 查詢用的語言：英文介面就請官方回英文（關卡、武器名稱）；其他都用繁中，顯示時再轉 */
const apiLang = () => (tr.lang === 'en' ? 'en-us' : 'zh-tw');

module.exports = { apiLang, install, setLang, resolve, detect, t, lang: () => tr.lang };

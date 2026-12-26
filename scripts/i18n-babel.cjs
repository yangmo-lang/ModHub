// 編譯時把 JSX 裡的中文包上翻譯函式（src/i18n）。原始碼照常寫中文，不用手動加 t()
//   <b>設定</b>                     → <b>{t("設定")}</b>
//   <p>今天完成 {n} 項</p>          → <p>{tx("今天完成 {0} 項", n)}</p>      整句一起翻，語序才對
//   <b>{x.label}</b>                → <b>{t(x.label)}</b>                    執行時才知道內容的
//   <button title="重新掃描">       → title={t("重新掃描")}
// 使用者自己的內容（MOD 名稱、路徑）標 translate="no" 就不會碰
const CJK = /[\u3400-\u9fff]/;
const ATTRS = new Set(['title', 'placeholder', 'aria-label', 'alt', 'aria-description', 'aria-valuetext']);

/** 和 React 一樣整理 JSX 文字：去掉換行縮排 */
function cleanText(text) {
  const lines = text.split(/\r\n|\n|\r/);
  let last = 0;
  lines.forEach((l, i) => { if (/[^ \t]/.test(l)) last = i; });
  let out = '';
  lines.forEach((line, i) => {
    let s = line.replace(/\t/g, ' ');
    if (i !== 0) s = s.replace(/^ +/, '');
    if (i !== lines.length - 1) s = s.replace(/ +$/, '');
    if (s) out += i !== last ? `${s} ` : s;
  });
  return out;
}

/** 一個元素的子項 → { key, args }；沒有中文文字就是 null */
function sentence(children, t) {
  let key = '';
  const args = [];
  let text = false;
  for (const c of children) {
    if (t.isJSXText(c)) { const s = cleanText(c.value); if (CJK.test(s)) text = true; key += s.replace(/[{}]/g, ''); continue; }
    if (t.isJSXExpressionContainer(c)) {
      if (t.isJSXEmptyExpression(c.expression)) continue;
      if (t.isStringLiteral(c.expression)) { if (CJK.test(c.expression.value)) text = true; key += c.expression.value; continue; }
      key += `{${args.length}}`; args.push(c.expression); continue;
    }
    if (t.isJSXSpreadChild(c)) return null;
    key += `{${args.length}}`; args.push(c);
  }
  return text ? { key, args } : null;
}

module.exports = function i18nPlugin({ types: t }) {
  const raw = (el) => el.attributes.some((a) => t.isJSXAttribute(a) && a.name.name === 'translate' && a.value?.value === 'no');
  const tagOf = (el) => (t.isJSXIdentifier(el.name) ? el.name.name : '');
  /** 本來就是元素、函式、數字的不用包 */
  const plain = (e) => t.isJSXElement(e) || t.isJSXFragment(e) || t.isNumericLiteral(e) || t.isFunction(e) || t.isBooleanLiteral(e) || t.isNullLiteral(e)
    || (t.isLogicalExpression(e) && e.operator === '&&' && plain(e.right)) || (t.isConditionalExpression(e) && plain(e.consequent) && plain(e.alternate))
    || (t.isCallExpression(e) && t.isMemberExpression(e.callee) && ['map', 'flatMap'].includes(e.callee.property.name) && t.isArrowFunctionExpression(e.arguments[0]) && plain(e.arguments[0].body));
  const initial = (e) => t.isCallExpression(e) && t.isMemberExpression(e.callee) && e.callee.property.name === 'slice' && e.arguments.length === 2 && e.arguments.every((a, i) => t.isNumericLiteral(a) && a.value === i);
  const children = (path, tag) => {
    const { node } = path;
    const s = sentence(node.children, t);
    const use = (state, name, args) => { state.used.add(name); return t.callExpression(t.identifier(`__i18n_${name}`), args); };
    return (state) => {
      if (s) {
        const flat = tag === 'option' || tag === 'title' || tag === 'textarea';
        const name = s.args.length ? (flat ? 'ts' : 'tx') : 't';
        node.children = [t.jsxExpressionContainer(use(state, name, [t.stringLiteral(s.key), ...s.args]))];
        return;
      }
      node.children = node.children.map((c) => {
        if (!t.isJSXExpressionContainer(c) || t.isJSXEmptyExpression(c.expression) || plain(c.expression)) return c;
        const e = c.expression;
        // 沒有頭像時的名字縮寫：先翻名字再取第一個字，不然「三」會變成星期三
        if (initial(e)) return t.jsxExpressionContainer(t.callExpression(t.memberExpression(use(state, 't', [e.callee.object]), e.callee.property), e.arguments));
        return t.jsxExpressionContainer(use(state, 't', [e]));
      });
    };
  };
  /** <option>風</option> 沒寫 value 時，選到的值就是顯示的字：翻譯後會變成 Wind，篩選就對不起來。先把原文補成 value */
  const keepValue = (path) => {
    const { attributes } = path.node.openingElement;
    if (attributes.some((a) => t.isJSXSpreadAttribute(a) || a.name.name === 'value')) return;
    const kids = path.node.children.filter((c) => !(t.isJSXText(c) && !cleanText(c.value)));
    const only = kids.length === 1 ? kids[0] : null;
    const v = t.isJSXText(only) ? t.stringLiteral(cleanText(only.value)) : t.isJSXExpressionContainer(only) ? only.expression : null;
    if (!v) throw path.buildCodeFrameError('這個 <option> 要寫 value：內容會被翻譯，不能拿來當值');
    attributes.push(t.jsxAttribute(t.jsxIdentifier('value'), t.jsxExpressionContainer(t.cloneNode(v))));
  };
  return {
    name: 'modhub-i18n',
    visitor: {
      Program: {
        enter(_p, state) { state.used = new Set(); state.skip = /[\\/]src[\\/]i18n[\\/]|__tests__|node_modules/.test(state.filename || ''); },
        exit(path, state) {
          if (!state.used.size) return;
          const from = require('node:path').relative(require('node:path').dirname(state.filename), require('node:path').join(__dirname, '..', 'src', 'i18n', 'index.js')).replace(/\\/g, '/');
          path.unshiftContainer('body', t.importDeclaration([...state.used].map((n) => t.importSpecifier(t.identifier(`__i18n_${n}`), t.identifier(n))), t.stringLiteral(from.startsWith('.') ? from : `./${from}`)));
        },
      },
      JSXElement: {
        // 由內往外：裡面的元素先處理好，外層整句時當成一個變數
        exit(path, state) {
          if (state.skip || raw(path.node.openingElement)) return;
          const tag = tagOf(path.node.openingElement);
          if (tag === 'option') keepValue(path);
          children(path, tag)(state);
          if (!/^[a-z]/.test(tag)) return;
          for (const a of path.node.openingElement.attributes) {
            if (!t.isJSXAttribute(a) || !ATTRS.has(a.name.name || `${a.name.namespace?.name}:${a.name.name?.name}`) || !a.value) continue;
            const e = t.isJSXExpressionContainer(a.value) ? a.value.expression : a.value;
            if (t.isStringLiteral(e) && !CJK.test(e.value)) continue;
            state.used.add('t');
            a.value = t.jsxExpressionContainer(t.callExpression(t.identifier('__i18n_t'), [t.isStringLiteral(e) ? t.stringLiteral(e.value) : e]));
          }
        },
      },
      JSXFragment: { exit(path, state) { if (!state.skip) children(path, '')(state); } },
    },
  };
};
module.exports.sentence = sentence;
module.exports.cleanText = cleanText;

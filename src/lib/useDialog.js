// 對話框共用的無障礙行為：role="dialog"、aria-modal、焦點鎖在對話框裡（Tab / Shift+Tab 循環）、
// Esc 關閉（只關最上層那個）、關掉後焦點回到打開前的位置。
//
//   const dlg = useDialog({ onClose, label: '標籤' });
//   <div className="modal-bg" onClick={onClose}>
//     <div className="modal" onClick={stop} {...dlg}>…</div>
//   </div>
//
// onClose 傳 null 表示目前不能用 Esc 關閉（例如正在處理中）。
// dirty：() => 有沒有打了字還沒送出；有的話按 Esc 或點背景會先問（「取消」是明確要放棄，不問）。
// 在對話框裡按住、拖到背景才放開（選字時很常見）不算點背景。
// 對話框裡的輸入框自己處理 Esc 時呼叫 e.preventDefault()，就不會連對話框一起關掉。
import { useEffect, useRef } from 'react';
import { t } from '../i18n/index.js';

const FOCUSABLE = 'a[href], button:not([disabled]), input:not([disabled]):not([type="hidden"]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"]), [contenteditable="true"]';
const DISCARD = '關掉後，剛才輸入的內容會不見。要關閉嗎？';
const stack = []; // 目前開著的對話框
let seq = 0; // 第一次渲染的順序：外層先於內層、後開的較大（effect 是內層先跑，不能用它排順序）

export function focusables(root) {
  if (!root) return [];
  return [...root.querySelectorAll(FOCUSABLE)].filter((el) => !el.closest('[hidden]') && el.getAttribute('aria-hidden') !== 'true');
}

export function useDialog({ onClose, label, dirty } = {}) {
  const ref = useRef(null);
  const order = useRef(0);
  if (!order.current) order.current = ++seq;
  // 第一次渲染時就記：對話框裡有 autoFocus 的話，等到 effect 才看，焦點已經被搶走了
  const before = useRef(undefined);
  if (before.current === undefined) {
    const from = typeof document !== 'undefined' ? document.activeElement : null;
    // 從另一個對話框（指令面板）打開的：那個關掉後焦點元素就不在了，改回到它打開前的位置。
    // 這個對話框的程式還在下載時，面板會先被藏起來，焦點已經掉到 body
    const opener = stack.find((x) => x.el?.contains(from)) || (from === document.body ? stack.at(-1) : null);
    before.current = [from, opener?.el, ...(opener?.before || [])];
  }
  const closeRef = useRef(onClose);
  closeRef.current = onClose;
  const dirtyRef = useRef(dirty);
  dirtyRef.current = dirty;

  useEffect(() => {
    const el = ref.current;
    const token = { order: order.current, el, before: before.current };
    stack.push(token);
    const isTop = () => stack.every((t) => t.order <= token.order);
    // 對話框裡已經有自動聚焦的欄位就不搶；否則聚焦對話框本身，螢幕閱讀器會念出標題
    if (el && !el.contains(document.activeElement)) el.focus({ preventScroll: true });

    const mayClose = () => !dirtyRef.current?.() || window.confirm(DISCARD);
    const onKey = (e) => {
      if (!isTop()) return;
      if (e.key === 'Escape') {
        if (e.defaultPrevented || !closeRef.current) return;
        e.preventDefault();
        if (mayClose()) closeRef.current();
        return;
      }
      if (e.key !== 'Tab' || !el) return;
      const items = focusables(el);
      if (!items.length) { e.preventDefault(); el.focus(); return; }
      const first = items[0];
      const last = items[items.length - 1];
      const active = document.activeElement;
      if (e.shiftKey && (active === first || active === el || !el.contains(active))) { e.preventDefault(); last.focus(); }
      else if (!e.shiftKey && (active === last || !el.contains(active))) { e.preventDefault(); first.focus(); }
    };
    // 背景的 onClick 寫在各個對話框；搶在它前面決定這一下算不算
    let downInside = false;
    const onDown = (e) => { downInside = Boolean(el?.contains(e.target)); };
    const onClick = (e) => {
      const inside = downInside;
      downInside = false;
      if (!el || e.target !== el.parentElement || !e.target.classList.contains('modal-bg')) return;
      if (inside || (closeRef.current && !mayClose())) e.stopPropagation();
    };
    document.addEventListener('keydown', onKey);
    document.addEventListener('pointerdown', onDown, true);
    document.addEventListener('click', onClick, true);
    return () => {
      document.removeEventListener('keydown', onKey);
      document.removeEventListener('pointerdown', onDown, true);
      document.removeEventListener('click', onClick, true);
      const i = stack.indexOf(token);
      if (i >= 0) stack.splice(i, 1);
      const from = before.current.find((x) => x && x !== document.body && typeof x.focus === 'function' && document.contains(x));
      if (from) {
        try { from.focus({ preventScroll: true }); } catch { /* 元素已經不能聚焦 */ }
      }
    };
  }, []);

  return { ref, role: 'dialog', 'aria-modal': 'true', 'aria-label': t(label), tabIndex: -1 };
}

/** 給 onClick 用：點對話框內容不要傳到背景（背景點一下是關閉） */
export const stopClick = (e) => e.stopPropagation();

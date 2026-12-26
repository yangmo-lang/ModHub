// 對話框共用的無障礙行為：role="dialog"、aria-modal、焦點鎖在對話框裡（Tab / Shift+Tab 循環）、
// Esc 關閉（只關最上層那個）、關掉後焦點回到打開前的位置。
//
//   const dlg = useDialog({ onClose, label: '標籤' });
//   <div className="modal-bg" onClick={onClose}>
//     <div className="modal" onClick={stop} {...dlg}>…</div>
//   </div>
//
// onClose 傳 null 表示目前不能用 Esc 關閉（例如正在處理中）。
// 對話框裡的輸入框自己處理 Esc 時呼叫 e.preventDefault()，就不會連對話框一起關掉。
import { useEffect, useRef } from 'react';
import { t } from '../i18n/index.js';

const FOCUSABLE = 'a[href], button:not([disabled]), input:not([disabled]):not([type="hidden"]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"]), [contenteditable="true"]';
const stack = []; // 目前開著的對話框
let seq = 0; // 第一次渲染的順序：外層先於內層、後開的較大（effect 是內層先跑，不能用它排順序）

export function focusables(root) {
  if (!root) return [];
  return [...root.querySelectorAll(FOCUSABLE)].filter((el) => !el.closest('[hidden]') && el.getAttribute('aria-hidden') !== 'true');
}

export function useDialog({ onClose, label } = {}) {
  const ref = useRef(null);
  const order = useRef(0);
  if (!order.current) order.current = ++seq;
  // 第一次渲染時就記：對話框裡有 autoFocus 的話，等到 effect 才看，焦點已經被搶走了
  const before = useRef(undefined);
  if (before.current === undefined) before.current = typeof document !== 'undefined' ? document.activeElement : null;
  const closeRef = useRef(onClose);
  closeRef.current = onClose;

  useEffect(() => {
    const el = ref.current;
    const token = { order: order.current };
    stack.push(token);
    const isTop = () => stack.every((t) => t.order <= token.order);
    // 對話框裡已經有自動聚焦的欄位就不搶；否則聚焦對話框本身，螢幕閱讀器會念出標題
    if (el && !el.contains(document.activeElement)) el.focus({ preventScroll: true });

    const onKey = (e) => {
      if (!isTop()) return;
      if (e.key === 'Escape') {
        if (e.defaultPrevented || !closeRef.current) return;
        e.preventDefault();
        closeRef.current();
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
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('keydown', onKey);
      const i = stack.indexOf(token);
      if (i >= 0) stack.splice(i, 1);
      const from = before.current;
      if (from && typeof from.focus === 'function' && document.contains(from)) {
        try { from.focus({ preventScroll: true }); } catch { /* 元素已經不能聚焦 */ }
      }
    };
  }, []);

  return { ref, role: 'dialog', 'aria-modal': 'true', 'aria-label': t(label), tabIndex: -1 };
}

/** 給 onClick 用：點對話框內容不要傳到背景（背景點一下是關閉） */
export const stopClick = (e) => e.stopPropagation();

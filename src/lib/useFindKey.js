import { useEffect, useRef } from 'react';

/**
 * Ctrl+F：聚焦並全選這一頁的搜尋框。分頁切走時元件會卸載，監聽跟著拿掉，不會搶到別頁的按鍵。
 * @param ref 搜尋框的 ref
 * @param reveal 目前畫面沒有搜尋框時呼叫：切到有搜尋框的子分頁並回傳 true；切不過去回傳 false
 */
export function useFindKey(ref, reveal) {
  const revealRef = useRef(reveal);
  revealRef.current = reveal;
  const pending = useRef(false); // 剛切了子分頁，等搜尋框畫出來再聚焦

  const focus = () => { ref.current.focus(); ref.current.select(); };
  useEffect(() => {
    if (!pending.current || !ref.current) return;
    pending.current = false;
    focus();
  });
  useEffect(() => {
    const onKey = (e) => {
      if (!(e.ctrlKey || e.metaKey) || e.shiftKey || e.altKey || e.key.toLowerCase() !== 'f') return;
      // 對話框或指令面板開著時不搶游標
      if (document.querySelector('.modal, .modal-bg')) return;
      if (ref.current) focus();
      else if (revealRef.current?.()) pending.current = true;
      else return;
      e.preventDefault();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
}

import { useEffect, useRef } from 'react';
import { api } from './common.jsx';

/**
 * 切回視窗、一條龍跑完時重讀：設定可能在 OneDragon 裡改過，已完成次數也會變。
 * 正在存檔就不讀（存完的回應就是最新的）；正在填欄位就等離開欄位再讀，不蓋掉打到一半的內容
 * @param saving ref：正在存檔
 * @returns 掛在外層元素上的 ref
 */
export default function useOdReload(reload, saving) {
  const root = useRef(null);
  const latest = useRef(reload);
  latest.current = reload;
  useEffect(() => {
    let live = true;
    let owed = false;
    const go = () => {
      const el = document.activeElement;
      owed = Boolean(root.current?.contains(el) && el.matches('input:not([type="checkbox"]), select'));
      if (!owed && !saving.current) latest.current();
    };
    const onLeave = () => { if (owed) setTimeout(() => { if (live && owed) go(); }); };
    const off = api.onDailyResult?.((r) => { if (r?.tool === 'od') go(); });
    window.addEventListener('focus', go);
    document.addEventListener('focusout', onLeave);
    return () => {
      live = false;
      if (typeof off === 'function') off();
      window.removeEventListener('focus', go);
      document.removeEventListener('focusout', onLeave);
    };
  }, [saving]);
  return root;
}

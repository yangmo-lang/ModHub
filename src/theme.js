import { useEffect, useState } from 'react';

/** 外觀：主題（跟隨 Windows / 深色 / 淺色）與字體大小（整個畫面縮放） */
export const THEMES = [['system', '跟隨 Windows'], ['dark', '深色'], ['light', '淺色']];
/** 介面語言：各自用自己的文字寫，看不懂目前語言的人也找得到 */
export const LANGUAGES = [['zh-TW', '繁體中文'], ['zh-CN', '简体中文'], ['en', 'English']];
export const FONT_SIZES = [['small', '小'], ['normal', '標準'], ['large', '大']];
export const ZOOM = { small: 0.9, normal: 1, large: 1.15 };

export function resolveTheme(pref, prefersDark) {
  if (pref === 'light' || pref === 'dark') return pref;
  return prefersDark ? 'dark' : 'light';
}

const darkQuery = () => (typeof window !== 'undefined' && window.matchMedia ? window.matchMedia('(prefers-color-scheme: dark)') : null);

/** 套用到 <html>：data-theme 給 CSS 換顏色；字體大小用頁面縮放（Electron 用 webFrame，其他用 CSS zoom） */
export function useAppearance({ theme = 'dark', fontSize = 'normal' } = {}) {
  const [prefersDark, setPrefersDark] = useState(() => darkQuery()?.matches ?? true);
  useEffect(() => {
    const mq = darkQuery();
    if (!mq) return undefined;
    const on = (e) => setPrefersDark(e.matches);
    mq.addEventListener?.('change', on);
    return () => mq.removeEventListener?.('change', on);
  }, []);
  const resolved = resolveTheme(theme, prefersDark);
  useEffect(() => { document.documentElement.dataset.theme = resolved; }, [resolved]);
  useEffect(() => {
    const z = ZOOM[fontSize] || 1;
    if (window.modhub?.setZoom) {
      window.modhub.setZoom(z);
      document.documentElement.style.zoom = '';
    } else document.documentElement.style.zoom = z === 1 ? '' : String(z);
  }, [fontSize]);
  return resolved;
}

/** 自訂背景的預設遮罩濃度與模糊 */
export const BG_DEFAULTS = { bgDim: 60, bgBlur: 0 };

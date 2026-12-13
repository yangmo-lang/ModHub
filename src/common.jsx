import React from 'react';

// App / Picker / Settings 共用的小工具
export const api = window.modhub;
// opts.w：要縮圖時的寬度（主程序產生並快取 JPEG 縮圖）；opts.v：檔案換了時讓網址跟著變，避免讀到舊圖
export const img = (p, opts) => (p
  ? `modimg://img/?p=${encodeURIComponent(p)}${opts?.w ? `&w=${opts.w}` : ''}${opts?.v ? `&v=${encodeURIComponent(opts.v)}` : ''}`
  : null);
export const errText = (e) => String(e?.message || e).replace(/^Error invoking remote method '[^']+': (Error: )?/, '');
export const fmtSize = (n) => (n >= 1 << 30 ? `${(n / (1 << 30)).toFixed(2)} GB` : n >= 1 << 20 ? `${(n / (1 << 20)).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1024))} KB`);

export function metaLine(meta) {
  if (!meta) return '';
  return [meta.rarity ? `${meta.rarity}★` : null, meta.element, meta.role, meta.weapon].filter(Boolean).join(' · ');
}

/** 任務列的「⚙ 設定」按鈕：展開時變成「收起」並以強調色標示 */
export function GearButton({ open, onClick, title = '這個任務的設定', disabled }) {
  return (
    <button type="button" className={`icon-btn gear ${open ? 'active' : ''}`} onClick={onClick} title={title} aria-expanded={Boolean(open)} disabled={disabled}>
      <span className="ico" aria-hidden="true">⚙</span>{open ? '收起' : '設定'}
    </button>
  );
}

/** 任務列的上移 / 下移按鈕 */
export function MoveButtons({ index, count, disabled, onMove }) {
  return (
    <>
      <button type="button" className="icon-btn" disabled={disabled || index === 0} onClick={() => onMove(index, -1)} title="往前" aria-label="往前">↑</button>
      <button type="button" className="icon-btn" disabled={disabled || index === count - 1} onClick={() => onMove(index, 1)} title="往後" aria-label="往後">↓</button>
    </>
  );
}

export function Avatar({ src, name, className = 'cat-cover' }) {
  return src ? <img className={className} src={img(src)} alt="" loading="lazy" /> : <div className={className}>{(name || '?').slice(0, 1)}</div>;
}

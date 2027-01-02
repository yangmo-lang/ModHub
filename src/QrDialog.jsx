import React, { useMemo } from 'react';
import { renderSVG } from 'uqr';
import { useDialog } from './lib/useDialog.js';

/** 把一段文字變成 QR Code 給手機掃：在這台電腦上產生，不連網 */
export default function QrDialog({ text, title, note, onClose }) {
  const dlg = useDialog({ onClose, label: '用手機掃描' });
  const svg = useMemo(() => `data:image/svg+xml;utf8,${encodeURIComponent(renderSVG(text, { border: 3, ecc: 'M' }))}`, [text]);
  return (
    <div className="modal-bg" onClick={onClose}>
      <div className="modal qr-modal" onClick={(e) => e.stopPropagation()} {...dlg}>
        <h3>用手機掃描</h3>
        {title && <b className="qr-title" translate="no">{title}</b>}
        <img src={svg} alt="QR Code" />
        <code translate="no">{text}</code>
        <span className="card-meta">{note}</span>
        <div className="row end"><button className="btn" onClick={onClose}>關閉</button></div>
      </div>
    </div>
  );
}

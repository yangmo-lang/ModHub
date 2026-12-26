import { locale } from '../i18n/index.js';
import React, { useState } from 'react';
import { errText, fmtSize } from '../common.jsx';
import { useDialog } from '../lib/useDialog.js';

const day = (ms) => (ms ? new Date(ms).toLocaleDateString(locale()) : '');

/** 一頁裡的檔案，單選：檔名、上傳日期、大小、作者寫的說明（同一頁的造型常只差檔名一個數字，說明才看得出差別） */
export function FileList({ files, value, onChange, name, note }) {
  return files.map((f) => (
    <label key={f.id} className="check file-pick">
      <input type="radio" name={name} checked={value === f.id} onChange={() => onChange(f.id)} />
      <span>
        <b>{f.name}</b>
        <small>{[day(f.date) && `${day(f.date)} 上傳`, f.size > 0 && fmtSize(f.size), f.version && `v${String(f.version).replace(/^v/i, '')}`, f.current && '目前裝的', note].filter(Boolean).join(' · ')}</small>
        {f.description && <small>{f.description}</small>}
      </span>
    </label>
  ));
}

/**
 * 更新時分不出該換成哪一個檔案：請使用者選。不預選，免得按太快換成別的造型
 * @param pick updatesStart 回傳的 { files, fileName, version, known, gone, unsure } 加上 mod
 * @param rest 後面還有幾個要選
 */
export default function UpdateFileDialog({ pick, rest = 0, onPick, onClose }) {
  const [busy, setBusy] = useState(false);
  const dlg = useDialog({ onClose: busy ? null : onClose, label: '選擇要更新的檔案' });
  const [fileId, setFileId] = useState('');
  const [err, setErr] = useState('');
  const { mod, files, fileName, version, known, gone, unsure } = pick;
  const go = async () => {
    setBusy(true);
    setErr('');
    try { await onPick(mod, fileId); } catch (e) { setErr(errText(e)); setBusy(false); }
  };
  return (
    <div className="modal-bg" onClick={busy ? undefined : onClose}>
      <div className="modal file-dialog" onClick={(e) => e.stopPropagation()} {...dlg}>
        <h3>更新「{mod.name}」要用哪個檔案？</h3>
        <div className="card-meta">
          {unsure ? '連結來源時不確定裝的是哪個檔案。' : known && fileName ? `目前裝的：${fileName}${version ? `（v${String(version).replace(/^v/i, '')}）` : ''}。${gone ? '這個檔案已經不在頁面上。' : '有好幾個名稱相近的新檔案。'}` : '安裝時沒有記下是哪個檔案。'}
          同一頁常放不同造型，請看說明再選。
        </div>
        <div className="file-picks"><FileList files={files} value={fileId} onChange={setFileId} name="update-file" /></div>
        {err && <div className="error-text">{err}</div>}
        <div className="row end">
          {rest > 0 && <span className="card-meta">後面還有 {rest} 個要選</span>}
          <button className="btn ghost" disabled={busy} onClick={onClose}>{rest > 0 ? '跳過這個' : '取消'}</button>
          <button className="btn primary" disabled={busy || !fileId} onClick={go}>{busy ? '處理中…' : '下載這個檔案'}</button>
        </div>
      </div>
    </div>
  );
}

import React, { useState } from 'react';
import { api, errText } from '../common.jsx';
import { useDialog } from '../lib/useDialog.js';
import { FileList } from './UpdateFileDialog.jsx';

const UNSURE = '?';

/** 替自己放進 Mods 的 MOD 連結線上頁面：貼網址 → 選裝的是哪個檔案。按「確定」才寫入 */
export default function LinkDialog({ gameId, mod, onClose, onDone, showToast }) {
  const [busy, setBusy] = useState(false);
  const dlg = useDialog({ onClose: busy ? null : onClose, label: '連結線上來源', dirty: () => Boolean(url.trim()) && url !== (mod.origin?.url || '') });
  const [url, setUrl] = useState(mod.origin?.url || '');
  const [page, setPage] = useState(null);
  const [fileId, setFileId] = useState('');
  const [preview, setPreview] = useState(false);
  const [err, setErr] = useState('');
  const run = async (fn) => {
    setBusy(true);
    setErr('');
    try { await fn(); } catch (e) { setErr(errText(e)); } finally { setBusy(false); }
  };
  const lookup = (targetUrl) => {
    const u = String(targetUrl || '').trim();
    if (!u) return;
    run(async () => {
      setPage(null);
      setFileId('');
      const r = await api.linkLookup(gameId, u);
      setPage(r);
      const samePage = mod.origin?.fileId && r.source === mod.origin.source && String(r.modId) === String(mod.origin.modId);
      const cur = samePage ? [...(r.files || []), ...(r.archived || [])].find((f) => String(f.id) === String(mod.origin.fileId)) : null;
      if (cur) setFileId(cur.id);
      else if (r.files?.length === 1 && !r.archived?.length) setFileId(r.files[0].id);
    });
  };
  const read = (e) => {
    e.preventDefault();
    lookup(url);
  };
  const pasteUrl = async () => {
    try {
      const txt = (await navigator.clipboard?.readText?.())?.trim();
      if (txt) setUrl(txt);
    } catch {}
  };
  const save = () => run(async () => {
    const r = await api.linkSet(gameId, mod.path, { source: page.source, modId: page.modId, fileId: fileId === UNSURE ? null : fileId, preview });
    if (r?.previewError) showToast(`已連結「${mod.name}」，但預覽圖下載失敗：${r.previewError}`, 'error');
    else showToast(`已連結「${mod.name}」和「${page.name}」，之後會一起檢查更新`);
    onDone();
  });
  const remove = () => run(async () => {
    await api.linkRemove(gameId, mod.path);
    showToast(`已解除「${mod.name}」的線上來源`);
    onDone();
  });
  return (
    <div className="modal-bg" onClick={busy ? undefined : onClose}>
      <div className="modal file-dialog" onClick={(e) => e.stopPropagation()} {...dlg}>
        <h3>連結線上來源：<span translate="no">{mod.name}</span></h3>
        <div className="card-meta">連結後可以檢查更新、開啟線上頁面。只會在 MOD 資料夾加一個紀錄檔，不會動到 MOD。</div>
        <form className="row" onSubmit={read}>
          <input className="search" autoFocus value={url} onChange={(e) => setUrl(e.target.value)} aria-label="MOD 頁面網址" placeholder="貼上 GameBanana 或 Nexus 的 MOD 網址" />
          {navigator.clipboard?.readText && <button type="button" className="btn ghost" disabled={busy} onClick={pasteUrl} title="從剪貼簿貼上網址">📋 貼上</button>}
          <button type="submit" className={`btn ${page ? '' : 'primary'}`} disabled={busy || !url.trim()}>{busy && !page ? '讀取中…' : '讀取'}</button>
        </form>
        {page && (
          <>
            <div><b>{page.name}</b>{page.author && <span className="card-meta"> · {page.author}</span>}</div>
            <div className="card-meta">你裝的是哪一個檔案？</div>
            <div className="file-picks">
              <FileList files={page.files} value={fileId} onChange={setFileId} name="link-file" />
              <FileList files={page.archived} value={fileId} onChange={setFileId} name="link-file" note="作者封存的舊檔案" />
              <label className="check file-pick">
                <input type="radio" name="link-file" checked={fileId === UNSURE} onChange={() => setFileId(UNSURE)} />
                <span><b>不確定</b><small>頁面之後有更新時會提示，但不會自動下載取代</small></span>
              </label>
            </div>
            {page.hasThumb && !mod.preview && (
              <label className="check"><input type="checkbox" checked={preview} onChange={(e) => setPreview(e.target.checked)} />用頁面的圖片當預覽圖</label>
            )}
          </>
        )}
        {err && <div className="error-text">{err}</div>}
        <div className="row end">
          {mod.origin?.linked && <button className="btn danger" disabled={busy} onClick={remove}>解除連結</button>}
          <button className="btn ghost" disabled={busy} onClick={onClose}>取消</button>
          <button className="btn primary" disabled={busy || !page || !fileId} onClick={save}>確定</button>
        </div>
      </div>
    </div>
  );
}

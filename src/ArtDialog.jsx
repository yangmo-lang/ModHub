import React, { useEffect, useRef, useState } from 'react';
import { api, errText } from './common.jsx';
import { useDialog } from './lib/useDialog.js';
import { Portrait, useCodex } from './MemberCard.jsx';
import { MAX_ZOOM, clampView, cropRect, initialView, panView } from './lib/artCrop.js';
import * as artImage from './lib/artImage.js';

const MAX_BYTES = 50 * 1024 * 1024;
const ARROWS = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] };
const BAD_FILE = '讀不了這張圖片，換一張試試（支援 PNG、JPG、WebP、GIF、BMP、AVIF）';

/** 換一個角色的圖：選檔（或拖放、貼上）→ 在 3:4 的框裡移動縮放 → 儲存 */
export default function ArtDialog({ gameId, c, onClose, onSaved, showToast, io = artImage }) {
  const [pic, setPic] = useState(null); // { src, el, width, height }
  const [view, setView] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [dragging, setDragging] = useState(false);
  const dlg = useDialog({ onClose: busy ? null : onClose, label: '換角色圖', dirty: () => Boolean(pic) && !busy });
  const codex = useCodex(gameId);
  const frame = useRef(null);
  const file = useRef(null);
  const drag = useRef(null);
  const downOnBg = useRef(false);
  const seq = useRef(0); // 連續選兩張時只認最後一張
  const who = { id: c.id, name: c.name, names: c.names };

  const load = async (f) => {
    if (!f || busy) return;
    const n = ++seq.current;
    setError('');
    if (f.size > MAX_BYTES) { setError('圖片超過 50 MB，換一張小一點的'); return; }
    try {
      const src = await io.readImage(f);
      const img = await io.decodeImage(src);
      if (n !== seq.current) return;
      setPic({ ...img, src });
      setView(initialView(img));
    } catch {
      if (n === seq.current) setError(BAD_FILE);
    }
  };
  const loadRef = useRef(load);
  loadRef.current = load;
  useEffect(() => {
    const onPaste = (e) => {
      const data = e.clipboardData;
      const f = [...(data?.files || [])].find((x) => x.type.startsWith('image/'))
        || [...(data?.items || [])].find((x) => x.kind === 'file' && x.type.startsWith('image/'))?.getAsFile();
      if (!f) return;
      e.preventDefault();
      loadRef.current(f);
    };
    document.addEventListener('paste', onPaste);
    return () => document.removeEventListener('paste', onPaste);
  }, []);

  // React 的 onWheel 是 passive，擋不了後面的頁面跟著捲
  useEffect(() => {
    const el = frame.current;
    if (!el || !pic) return undefined;
    const onWheel = (e) => {
      e.preventDefault();
      setView((v) => clampView(pic, { ...v, zoom: v.zoom * Math.exp(-e.deltaY * 0.0015) }));
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => el.removeEventListener('wheel', onWheel);
  }, [pic]);

  const frameWidth = () => frame.current?.clientWidth || 300;
  const move = (dx, dy) => { const w = frameWidth(); setView((v) => panView(pic, v, dx, dy, w)); };
  const pointerDown = (e) => {
    if (!pic || e.button > 0) return;
    e.preventDefault();
    frame.current.focus({ preventScroll: true });
    e.currentTarget.setPointerCapture?.(e.pointerId);
    drag.current = { x: e.clientX, y: e.clientY };
  };
  const pointerMove = (e) => {
    const from = drag.current;
    if (!from) return;
    drag.current = { x: e.clientX, y: e.clientY };
    move(e.clientX - from.x, e.clientY - from.y);
  };
  const pointerEnd = () => { drag.current = null; };
  const keyDown = (e) => {
    if (!pic) return;
    if (e.key === '+' || e.key === '=') { e.preventDefault(); e.stopPropagation(); setView((v) => clampView(pic, { ...v, zoom: v.zoom * 1.1 })); return; }
    if (e.key === '-') { e.preventDefault(); e.stopPropagation(); setView((v) => clampView(pic, { ...v, zoom: v.zoom / 1.1 })); return; }
    if (e.key === '0') { e.preventDefault(); e.stopPropagation(); setView(initialView(pic)); return; }
    const d = ARROWS[e.key];
    if (!d) return;
    e.preventDefault();
    e.stopPropagation();
    const step = e.shiftKey ? 40 : 8;
    move(d[0] * step, d[1] * step);
  };

  const done = async (job, url) => {
    setBusy(true); setError('');
    try {
      await job();
      onSaved?.(c, url);
      onClose();
    } catch (e) {
      setError(errText(e));
      setBusy(false);
    }
  };
  const save = () => {
    let url;
    try { url = io.exportArt(pic.el, cropRect(pic, view)); } catch { setError(BAD_FILE); return; }
    done(() => api.charArtSet(gameId, who, url), url);
  };
  const reset = () => done(async () => {
    await api.charArtClear(gameId, who);
    showToast?.('已恢復原圖');
  });

  // 拖放不能傳到外面：整個視窗的拖放是拿來安裝 MOD 的
  const over = (e) => { e.preventDefault(); e.stopPropagation(); if (!dragging) setDragging(true); };
  const leave = (e) => { if (!e.currentTarget.contains(e.relatedTarget)) setDragging(false); };
  const drop = (e) => {
    e.preventDefault();
    e.stopPropagation();
    setDragging(false);
    const files = [...(e.dataTransfer?.files || [])];
    load(files.find((x) => x.type.startsWith('image/')) || files[0]);
  };
  const onModalKey = (e) => {
    if ((e.ctrlKey || e.metaKey) && e.key === 'Enter' && pic && !busy) { e.preventDefault(); save(); }
  };
  const r = pic && cropRect(pic, view);

  return (
    <div className="modal-bg" onDragOver={over} onDragLeave={leave} onDrop={drop}
      onPointerDown={(e) => { downOnBg.current = e.target === e.currentTarget; }}
      // 拖圖片時在框外放開，不能當成點背景
      onClick={(e) => { if (e.target === e.currentTarget && downOnBg.current && !busy) onClose(); }}>
      <div className="modal art-modal" onKeyDown={onModalKey} {...dlg}>
        <h3>換角色圖<span className="art-name" translate="no">{c.name}</span></h3>
        <div ref={frame} className={`art-frame team-art ${pic ? 'art-live' : ''} ${dragging ? 'drop-over' : ''}`} tabIndex={pic ? 0 : -1} role="group" aria-label="圖片位置"
          onPointerDown={pointerDown} onPointerMove={pointerMove} onPointerUp={pointerEnd} onPointerCancel={pointerEnd} onKeyDown={keyDown}>
          {pic
            ? <img className="art-img" alt="" draggable={false} src={pic.src}
              style={{ width: `${(pic.width / r.sw) * 100}%`, height: `${(pic.height / r.sh) * 100}%`, left: `${(-r.sx / r.sw) * 100}%`, top: `${(-r.sy / r.sh) * 100}%` }} />
            : <Portrait key={c.art || ''} c={c} gameId={gameId} codex={codex} />}
        </div>
        <div className="art-tools">
          <button type="button" className="btn" disabled={busy} onClick={() => file.current.click()}>選圖片</button>
          <input ref={file} type="file" hidden accept="image/png,image/jpeg,image/webp,image/gif,image/bmp,image/avif"
            onChange={(e) => { load(e.target.files?.[0]); e.target.value = ''; }} />
          {pic && (
            <>
              <input className="art-zoom" type="range" aria-label="縮放" title="縮放" min="1" max={MAX_ZOOM} step="0.01" value={view.zoom} disabled={busy}
                onChange={(e) => setView((v) => clampView(pic, { ...v, zoom: Number(e.target.value) }))} />
              <button type="button" className="btn small ghost" disabled={busy} onClick={() => setView(initialView(pic))}>重設位置</button>
            </>
          )}
        </div>
        <p className="card-meta art-note">{dragging ? '放開滑鼠以載入這張圖片' : pic ? '拖曳移動，滾輪、滑桿或 +/- 縮放，Ctrl+Enter 儲存' : '也可以把圖片拖進來，或按 Ctrl+V 貼上'}</p>
        {error && <div className="warn-box" role="alert">{error}</div>}
        <p className="card-meta art-note">只存在這台電腦，配隊、展示櫃和輸出的圖片都會用這張</p>
        <div className="row end art-foot">
          {c.art && <button type="button" className="btn art-reset" disabled={busy} onClick={reset}>恢復原圖</button>}
          <button type="button" className="btn" disabled={busy} onClick={onClose}>取消</button>
          <button type="button" className="btn primary" disabled={!pic || busy} onClick={save}>儲存</button>
        </div>
      </div>
    </div>
  );
}

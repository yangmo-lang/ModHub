import React, { useEffect, useRef, useState } from 'react';
import { api, errText } from '../common.jsx';
import { useDialog } from '../lib/useDialog.js';
import { originalsOn, readyOriginals } from '../lib/originals.js';

/** 一次替沒有預覽圖的 MOD 補圖：用 MOD 自己的 3D 模型拍一張正面 */
export default function FillPreviews({ scanId, mods, onClose, onDone, showView = (c, m, o) => import('../lib/modelView.js').then((l) => l.showModel(c, m, o)), takePicture = (list, o) => import('../lib/modelView.js').then((l) => l.showPictures(list, o)) }) {
  const [list] = useState(mods); // 補到一半清單會重新掃描，以打開時的為準
  const [run, setRun] = useState(null); // { at, name, done, none, failed, end }
  const canvas = useRef(null);
  const stop = useRef(false);
  const halt = useRef(() => {});
  const working = Boolean(run && !run.end);
  const end = () => { stop.current = true; halt.current(); };
  const close = () => { end(); onClose(); };
  const dlg = useDialog({ onClose: close, label: '補上預覽圖' });
  useEffect(() => () => { stop.current = true; halt.current(); }, []);

  const start = async () => {
    stop.current = false;
    const stopped = new Promise((r) => { halt.current = r; });
    const r = { at: 0, name: '', done: 0, none: 0, failed: [] };
    let view = null;
    let path = '';
    const fetchImage = (id) => api.modImage(scanId, path, id);
    for (const m of list) {
      if (stop.current) break;
      r.at += 1; r.name = m.name; path = m.path;
      setRun({ ...r });
      try {
        const kind = await api.modHasModel(scanId, m.path);
        const fill = kind === 'model' && originalsOn();
        if (fill) await Promise.race([readyOriginals(scanId, m.path).catch(() => null), stopped]); // 下載不到就只畫 MOD 的；按停止不用等它
        if (stop.current) break;
        const model = kind ? await api.modModel(scanId, m.path, undefined, fill) : null;
        if (stop.current) break;
        if (!model?.parts.length && model?.pictures?.length) {
          let url = '';
          await takePicture(model.pictures.slice(0, 1), { fetchImage, onPicture: (p) => { url = p.url; } });
          if (stop.current) break;
          if (url && await api.setModPreview(scanId, m.path, { dataUrl: url })) r.done += 1; else r.none += 1;
          continue;
        }
        if (!model?.parts.length) { r.none += 1; continue; }
        if (view) await view.load(model); else view = await showView(canvas.current, model, { fetchImage });
        if (stop.current) break;
        if (await api.setModPreview(scanId, m.path, { dataUrl: view.shot() })) r.done += 1;
      } catch (e) { r.failed.push(`${m.name}：${errText(e)}`); }
    }
    view?.dispose();
    setRun({ ...r, end: true });
    if (r.done) onDone?.();
  };
  return (
    <div className="modal-bg" onClick={working ? undefined : close}>
      <div className="modal model-modal" onClick={(e) => e.stopPropagation()} {...dlg}>
        <h3>補上預覽圖</h3>
        {!run && <span>有 {list.length} 個 MOD 沒有預覽圖。可以用它們自己的 3D 模型拍一張正面，只換圖片的就用裡面最大的那張，已經有圖的不會動。</span>}
        {run && <div className="model-stage fill-stage" hidden={run.end}><canvas ref={canvas} aria-label="MOD 的 3D 模型" /></div>}
        {working && <span>{run.at}/{list.length}：<span translate="no">{run.name}</span></span>}
        {run?.end && (
          <span role="status">補好 {run.done} 個{run.none > 0 && `，${run.none} 個沒有模型也沒有圖片`}{run.failed.length > 0 && `，${run.failed.length} 個失敗`}</span>
        )}
        {run?.end && run.failed.length > 0 && <div className="error-text">{run.failed.slice(0, 5).map((x) => <div key={x}>{x}</div>)}</div>}
        <div className="row end">
          {working ? <button className="btn" onClick={end}>停止</button> : <button className="btn" onClick={close}>{run ? '關閉' : '取消'}</button>}
          {!run && <button className="btn primary" onClick={start}>開始</button>}
        </div>
      </div>
    </div>
  );
}

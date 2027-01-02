import React, { useEffect, useRef, useState } from 'react';
import { api, errText } from '../common.jsx';
import { useDialog } from '../lib/useDialog.js';

/** 一次替沒有預覽圖的 MOD 補圖：用 MOD 自己的 3D 模型拍一張正面 */
export default function FillPreviews({ scanId, mods, onClose, onDone, showView = (c, m) => import('../lib/modelView.js').then((l) => l.showModel(c, m)) }) {
  const [list] = useState(mods); // 補到一半清單會重新掃描，以打開時的為準
  const [run, setRun] = useState(null); // { at, name, done, none, failed, end }
  const canvas = useRef(null);
  const stop = useRef(false);
  const working = Boolean(run && !run.end);
  const close = () => { stop.current = true; onClose(); };
  const dlg = useDialog({ onClose: close, label: '補上預覽圖' });
  useEffect(() => () => { stop.current = true; }, []);

  const start = async () => {
    stop.current = false;
    const r = { at: 0, name: '', done: 0, none: 0, failed: [] };
    let view = null;
    for (const m of list) {
      if (stop.current) break;
      r.at += 1; r.name = m.name;
      setRun({ ...r });
      try {
        const model = await api.modHasModel(scanId, m.path) ? await api.modModel(scanId, m.path) : null;
        if (stop.current) break;
        if (!model?.parts.length) { r.none += 1; continue; }
        if (view) await view.load(model); else view = await showView(canvas.current, model);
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
        {!run && <span>有 {list.length} 個 MOD 沒有預覽圖。可以用它們自己的 3D 模型各拍一張正面當預覽圖，已經有圖的不會動。</span>}
        {run && <div className="model-stage fill-stage" hidden={run.end}><canvas ref={canvas} aria-label="MOD 的 3D 模型" /></div>}
        {working && <span>{run.at}/{list.length}：<span translate="no">{run.name}</span></span>}
        {run?.end && (
          <span role="status">補好 {run.done} 個{run.none > 0 && `，${run.none} 個沒有看得懂的模型`}{run.failed.length > 0 && `，${run.failed.length} 個失敗`}</span>
        )}
        {run?.end && run.failed.length > 0 && <div className="error-text">{run.failed.slice(0, 5).map((x) => <div key={x}>{x}</div>)}</div>}
        <div className="row end">
          {working ? <button className="btn" onClick={() => { stop.current = true; }}>停止</button> : <button className="btn" onClick={close}>{run ? '關閉' : '取消'}</button>}
          {!run && <button className="btn primary" onClick={start}>開始</button>}
        </div>
      </div>
    </div>
  );
}

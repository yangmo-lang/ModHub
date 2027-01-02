import React, { useEffect, useRef, useState } from 'react';
import { api, errText } from '../common.jsx';
import { useDialog } from '../lib/useDialog.js';

/** 不開遊戲就看 MOD 的 3D 模型；轉到喜歡的角度可以存成預覽圖 */
export default function ModelDialog({ scanId, mod, onClose, onUse }) {
  const dlg = useDialog({ onClose, label: `3D 預覽：${mod.name}` });
  const canvas = useRef(null);
  const view = useRef(null);
  const [state, setState] = useState('loading'); // loading | ready | empty | error
  const [note, setNote] = useState('');
  useEffect(() => {
    let live = true;
    (async () => {
      try {
        const [model, lib] = await Promise.all([api.modModel(scanId, mod.path), import('../lib/modelView.js')]);
        if (!live) return;
        if (!model.parts.length) { setState('empty'); return; }
        const v = await lib.showModel(canvas.current, model);
        if (!live) { v.dispose(); return; }
        view.current = v;
        if (model.truncated) setNote('模型太大，只顯示一部分');
        setState('ready');
      } catch (e) { if (live) { setNote(errText(e)); setState('error'); } }
    })();
    return () => { live = false; view.current?.dispose(); view.current = null; };
  }, [scanId, mod.path]);
  return (
    <div className="modal-bg" onClick={onClose}>
      <div className="modal model-modal" onClick={(e) => e.stopPropagation()} {...dlg}>
        <h3>3D 預覽：<span translate="no">{mod.name}</span></h3>
        <div className="model-stage">
          <canvas ref={canvas} aria-label="MOD 的 3D 模型" />
          {state === 'loading' && <div className="model-note">讀取模型中…</div>}
          {state === 'empty' && <div className="model-note">這個 MOD 沒有看得懂的模型（可能只換貼圖，或格式不同）</div>}
          {state === 'error' && <div className="model-note error-text">{note}</div>}
        </div>
        <div className="row end">
          <span className="card-meta">{state === 'ready' && note ? note : '拖曳旋轉、滾輪縮放、右鍵平移。光影和遊戲裡不同'}</span>
          <span className="spacer" />
          <button className="btn ghost" disabled={state !== 'ready'} onClick={() => view.current?.reset()}>回到正面</button>
          <button className="btn" onClick={onClose}>關閉</button>
          <button className="btn primary" disabled={state !== 'ready'} onClick={() => onUse(view.current.shot())}>用這個畫面當預覽圖</button>
        </div>
      </div>
    </div>
  );
}

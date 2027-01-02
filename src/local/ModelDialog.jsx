import React, { useEffect, useRef, useState } from 'react';
import { api, errText } from '../common.jsx';
import { useDialog } from '../lib/useDialog.js';

/** 不開遊戲就看 MOD 的 3D 模型：可以直接切換造型；轉到喜歡的角度可以存成預覽圖 */
export default function ModelDialog({ scanId, mod, onClose, onUse, showToast }) {
  const dlg = useDialog({ onClose, label: `3D 預覽：${mod.name}` });
  const canvas = useRef(null);
  const view = useRef(null);
  const [state, setState] = useState('loading'); // loading | ready | empty | error
  const [note, setNote] = useState('');
  const [switches, setSwitches] = useState([]);
  const [picked, setPicked] = useState({}); // { $變數: 值 }
  const [busy, setBusy] = useState(false);
  const alive = useRef(true);
  useEffect(() => {
    let live = true;
    alive.current = true;
    (async () => {
      try {
        const [model, lib] = await Promise.all([api.modModel(scanId, mod.path), import('../lib/modelView.js')]);
        if (!live) return;
        setSwitches(model.switches || []);
        if (!model.parts.length) { setState('empty'); return; }
        const v = await lib.showModel(canvas.current, model);
        if (!live) { v.dispose(); return; }
        view.current = v;
        if (model.truncated) setNote('模型太大，只顯示一部分');
        setState('ready');
      } catch (e) { if (live) { setNote(errText(e)); setState('error'); } }
    })();
    return () => { live = false; alive.current = false; view.current?.dispose(); view.current = null; };
  }, [scanId, mod.path]);

  /** 切換造型：角度不變，只換畫的東西 */
  const pick = async (o, value) => {
    const next = { ...picked, [o.name]: value };
    setBusy(true);
    try {
      const model = await api.modModel(scanId, mod.path, next);
      if (!alive.current) return;
      if (!model.parts.length) { showToast?.('這個組合沒有東西可以畫', 'error'); return; }
      await view.current.load(model, { keep: true });
      if (!alive.current) return;
      setPicked(next);
      // 有些選項要先開了別的才有作用：已經出現的不要因此消失
      setSwitches((old) => [...old.map((x) => model.switches.find((y) => y.name === x.name) || (x.name === o.name ? { ...x, current: value } : x)), ...model.switches.filter((y) => !old.some((x) => x.name === y.name))]);
    } catch (e) { if (alive.current) showToast?.(errText(e), 'error'); } finally { if (alive.current) setBusy(false); }
  };
  /** 把現在看到的造型存成進遊戲的預設值（和「按鍵說明」裡的選項預設值同一個做法） */
  const keep = async () => {
    setBusy(true);
    try {
      for (const o of switches) {
        if (!(o.name in picked)) continue;
        // 同名但沒有這個值的 ini 不要寫，會變成它不認得的狀態
        for (const { file, values } of o.files) if (values.includes(picked[o.name])) await api.setModOption(scanId, mod.path, file, o.name, picked[o.name]);
      }
      if (alive.current) setPicked({});
      showToast?.(`「${mod.name}」進遊戲就會是這個造型。遊戲開著的話按 F10 重新載入`);
    } catch (e) { showToast?.(errText(e), 'error'); } finally { if (alive.current) setBusy(false); }
  };
  const ready = state === 'ready';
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
        {ready && switches.length > 0 && (
          <div className="model-switches" role="group" aria-label="造型">
            {switches.map((o) => (
              <label key={o.name} title={o.keys.length ? `遊戲裡按 ${o.keys.join('、')} 切換` : o.name}>
                <span translate="no">{o.label}</span>
                <select className="sel" value={o.current} disabled={busy} onChange={(e) => pick(o, e.target.value)}>
                  {(o.values.includes(o.current) ? o.values : [o.current, ...o.values]).map((v) => <option key={v} value={v}>{v}</option>)}
                </select>
              </label>
            ))}
            {Object.keys(picked).length > 0 && <button className="btn small" disabled={busy} onClick={keep} title="改 MOD 的 ini 預設值；第一次修改會先備份，可以在「按鍵說明」還原">進遊戲就用這個造型</button>}
          </div>
        )}
        <div className="row end">
          <span className="card-meta">{ready && note ? note : '拖曳旋轉、滾輪縮放、右鍵平移'}<br />MOD 沒附的部位（多半是臉）這裡看不到或是灰色，進遊戲正常</span>
          <span className="spacer" />
          <button className="btn ghost" disabled={!ready} onClick={() => view.current?.reset()}>回到正面</button>
          <button className="btn" onClick={onClose}>關閉</button>
          <button className="btn primary" disabled={!ready || busy} onClick={() => onUse(view.current.shot())}>用這個畫面當預覽圖</button>
        </div>
      </div>
    </div>
  );
}

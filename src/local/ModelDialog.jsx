import React, { useEffect, useRef, useState } from 'react';
import { api, errText } from '../common.jsx';
import { useDialog } from '../lib/useDialog.js';
import { originalsOn, readyOriginals, setOriginalsOn } from '../lib/originals.js';

const VIEWS = [['front', '正面'], ['side', '側面'], ['back', '背面'], ['face', '特寫']];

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
  const [spin, setSpin] = useState(false);
  const [shots, setShots] = useState([]); // 只換圖片的 MOD：[{ name, url }]
  const [chosen, setChosen] = useState(0);
  const [original, setOriginal] = useState(null); // 遊戲原版能補什麼：{ who, count, bytes }；null 認不出來或不用補
  const [filled, setFilled] = useState(originalsOn);
  const [getting, setGetting] = useState(false);
  const chosenNow = useRef({}); // 現在選的造型：下載原版部位的時候也可能換
  const alive = useRef(true);
  useEffect(() => {
    let live = true;
    alive.current = true;
    (async () => {
      try {
        const [model, lib] = await Promise.all([api.modModel(scanId, mod.path), import('../lib/modelView.js')]);
        if (!live) return;
        setSwitches(model.switches || []);
        const fetchImage = (id) => api.modImage(scanId, mod.path, id);
        if (!model.parts.length && model.pictures?.length) {
          const list = [];
          await lib.showPictures(model.pictures, { fetchImage, alive: () => live, onPicture: (p) => { list.push(p); setShots([...list]); setState('pictures'); } });
          if (live && !list.length) setState('empty');
          return;
        }
        if (!model.parts.length) { setState('empty'); return; }
        const v = await lib.showModel(canvas.current, model, { fetchImage, onTouch: () => setSpin(false) });
        if (!live) { v.dispose(); return; }
        view.current = v;
        if (model.truncated) setNote('模型太大，只顯示一部分');
        setState('ready');
        const found = await api.modOriginals?.(scanId, mod.path).catch(() => null);
        if (!live || !found?.count) return;
        setOriginal(found);
        if (originalsOn()) fill(true, () => live);
      } catch (e) { if (live) { setNote(errText(e)); setState('error'); } }
    })();
    return () => { live = false; alive.current = false; view.current?.dispose(); view.current = null; };
  }, [scanId, mod.path]); // eslint-disable-line react-hooks/exhaustive-deps

  /** 沒改的部位換成（或不用）遊戲原版的 */
  const fill = async (on, live = () => alive.current) => {
    setFilled(on);
    setGetting(on);
    try {
      if (on) await readyOriginals(scanId, mod.path);
      if (!live()) return;
      const model = await api.modModel(scanId, mod.path, chosenNow.current, on);
      if (!live() || !model.parts.length) return;
      await view.current.load(model, { keep: true });
      if (live()) view.current.reset(); // 多了頭髮、身體，重新取景
    } catch (e) { if (live()) { setFilled(false); showToast?.(`原版部位下載失敗：${errText(e)}`, 'error'); } } finally { if (live()) setGetting(false); }
  };
  const toggleFill = (on) => { setOriginalsOn(on); fill(on); };

  /** 切換造型：角度不變，只換畫的東西 */
  const pick = async (o, value) => {
    const next = { ...picked, [o.name]: value };
    setBusy(true);
    const before = chosenNow.current;
    chosenNow.current = next;
    let done = false;
    try {
      const use = filled && Boolean(original);
      let model = await api.modModel(scanId, mod.path, next, use);
      // 這個造型缺的部位可能不一樣
      if (use && model.parts.length) { const more = await readyOriginals(scanId, mod.path).catch(() => null); if (more?.changed && alive.current) model = await api.modModel(scanId, mod.path, next, use); }
      if (!alive.current) return;
      if (!model.parts.length) { showToast?.('這個組合沒有東西可以畫', 'error'); return; }
      await view.current.load(model, { keep: true });
      if (!alive.current) return;
      done = true;
      setPicked(next);
      // 有些選項要先開了別的才有作用：已經出現的不要因此消失
      setSwitches((old) => [...old.map((x) => model.switches.find((y) => y.name === x.name) || (x.name === o.name ? { ...x, current: value } : x)), ...model.switches.filter((y) => !old.some((x) => x.name === y.name))]);
    } catch (e) { if (alive.current) showToast?.(errText(e), 'error'); } finally { if (!done) chosenNow.current = before; if (alive.current) setBusy(false); }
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
  const go = (name) => { setSpin(false); view.current.spin(false); view.current.look(name); };
  const toggleSpin = () => { view.current.spin(!spin); setSpin(!spin); };
  return (
    <div className="modal-bg" onClick={onClose}>
      <div className="modal model-modal" onClick={(e) => e.stopPropagation()} {...dlg}>
        <h3>{state === 'pictures' ? 'MOD 的圖片：' : '3D 預覽：'}<span translate="no">{mod.name}</span></h3>
        {state === 'pictures' && (
          <div className="model-pictures">
            <img className="model-picture" src={shots[chosen].url} alt={shots[chosen].name} />
            {shots.length > 1 && (
              <div className="model-strip" role="group" aria-label="MOD 的圖片">
                {shots.map((p, i) => <button key={p.name + i} type="button" aria-pressed={i === chosen} title={p.name} onClick={() => setChosen(i)}><img src={p.url} alt={p.name} /></button>)}
              </div>
            )}
          </div>
        )}
        <div className="model-stage" hidden={state === 'pictures'}>
          <canvas ref={canvas} aria-label="MOD 的 3D 模型" />
          {ready && (
            <div className="model-views" role="group" aria-label="鏡位">
              {VIEWS.map(([k, label]) => <button key={k} type="button" onClick={() => go(k)}>{label}</button>)}
              <button type="button" aria-pressed={spin} className={spin ? 'on' : ''} onClick={toggleSpin}>自動旋轉</button>
            </div>
          )}
          {getting && <div className="model-busy" role="status">補上原版部位中…</div>}
          {state === 'loading' && <div className="model-note">讀取模型中…</div>}
          {state === 'empty' && <div className="model-note">這個 MOD 沒有看得懂的模型（可能只換貼圖，或格式不同）</div>}
          {state === 'error' && <div className="model-note error-text">{note}</div>}
        </div>
        {ready && switches.length > 0 && (
          <div className="model-switches" role="group" aria-label="造型">
            {switches.map((o) => (
              <label key={o.name} title={o.keys.length ? `遊戲裡按 ${o.keys.join('、')} 切換` : o.name}>
                <span translate="no">{o.label}</span>
                <select className="sel" value={o.current} disabled={busy || getting} onChange={(e) => pick(o, e.target.value)}>
                  {(o.values.includes(o.current) ? o.values : [o.current, ...o.values]).map((v) => <option key={v} value={v}>{v}</option>)}
                </select>
              </label>
            ))}
            {switches.some((o) => o.name in picked && o.files.length > 0) && <button className="btn small" disabled={busy} onClick={keep} title="改 MOD 的 ini 預設值；第一次修改會先備份，可以在「按鍵說明」還原">進遊戲就用這個造型</button>}
          </div>
        )}
        {ready && original && (
          <label className="check">
            <input type="checkbox" checked={filled} disabled={busy || getting} onChange={(e) => toggleFill(e.target.checked)} />
            <span>MOD 沒改的部位用遊戲原版補上</span>
            {!filled && original.bytes > 0 && <span>（下載約 {Math.max(1, Math.round(original.bytes / 1048576))} MB）</span>}
          </label>
        )}
        <div className="row end">
          {state === 'pictures' ? <span className="card-meta">這個 MOD 只換圖片，沒有 3D 模型</span> : <span className="card-meta">{ready && note ? note : '拖曳旋轉、滾輪縮放、右鍵平移'}<br />MOD 沒附的臉、眼珠和貼圖是補上去的，和遊戲裡不完全一樣</span>}
          <span className="spacer" />
          <button className="btn" onClick={onClose}>關閉</button>
          <button className="btn primary" disabled={!(ready || state === 'pictures') || busy || getting} onClick={() => onUse(ready ? view.current.shot() : shots[chosen].url)}>用這個畫面當預覽圖</button>
        </div>
      </div>
    </div>
  );
}

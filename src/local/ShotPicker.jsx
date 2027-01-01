import { locale } from '../i18n/index.js';
import React, { useEffect, useState } from 'react';
import { api, img, errText } from '../common.jsx';
import { useDialog } from '../lib/useDialog.js';

const ago = (t) => {
  const m = Math.round((Date.now() - t) / 60000);
  if (m < 1) return '剛剛';
  if (m < 60) return `${m} 分鐘前`;
  if (m < 60 * 24) return `${Math.round(m / 60)} 小時前`;
  return new Date(t).toLocaleDateString(locale());
};

/**
 * 換預覽圖：列出最近的遊戲截圖（遊戲 ScreenShot 資料夾、Windows 截圖、Xbox Game Bar），點一下就用；
 * 也可以「從檔案選…」，或關掉視窗後把圖片拖到卡片上 / Ctrl+V 貼上
 */
export default function ShotPicker({ scanId, mod, onPick, onClose }) {
  const dlg = useDialog({ onClose, label: '選擇預覽圖' });
  const [res, setRes] = useState(null);
  const [err, setErr] = useState('');
  const [tick, setTick] = useState(0);
  const [drag, setDrag] = useState(false);

  useEffect(() => {
    let alive = true;
    setErr('');
    api.listScreenshots(scanId).then((r) => alive && setRes(r)).catch((e) => alive && setErr(errText(e)));
    return () => { alive = false; };
  }, [scanId, tick]);

  // 對話框開著時直接按 Ctrl+V 貼上剪貼簿圖片，並阻斷避免貼到背後卡片
  useEffect(() => {
    const onPaste = (e) => {
      const item = [...(e.clipboardData?.items || [])].find((it) => it.type.startsWith('image/'));
      const file = item?.getAsFile();
      if (!file) return;
      e.preventDefault();
      e.stopImmediatePropagation();
      const rd = new FileReader();
      rd.onload = () => onPick({ dataUrl: rd.result });
      rd.readAsDataURL(file);
    };
    document.addEventListener('paste', onPaste, true);
    return () => document.removeEventListener('paste', onPaste, true);
  }, [onPick]);

  const onDrop = (e) => {
    e.preventDefault();
    e.stopPropagation();
    setDrag(false);
    const file = [...(e.dataTransfer?.files || [])].find((f) => /\.(png|jpe?g|webp|gif)$/i.test(f.name) || f.type.startsWith('image/'));
    if (!file) return;
    const p = api.pathForFile?.(file);
    if (p) { onPick({ path: p }); return; }
    const rd = new FileReader();
    rd.onload = () => onPick({ dataUrl: rd.result });
    rd.readAsDataURL(file);
  };

  return (
    // 拖曳掛在整個背景上：只掛在視窗上的話，經過背景時後面的頁面會以為要放到卡片上，提示收不掉
    <div className="modal-bg" onClick={onClose}
      onDragOver={(e) => { e.preventDefault(); e.stopPropagation(); setDrag(true); }}
      onDragLeave={(e) => { if (!e.currentTarget.contains(e.relatedTarget)) setDrag(false); }}
      onDrop={onDrop}>
      <div className={`modal shot-picker${drag ? ' drop-hover' : ''}`}
        onClick={(e) => e.stopPropagation()}
        {...dlg}>
        <h3>「{mod.name}」的預覽圖</h3>
        <span className="card-meta">最近的遊戲截圖，點一下就換成這張（原本的 _cover 會移到資源回收筒）。也可以直接把圖片拖進這個視窗，或按 Ctrl+V 貼上。</span>
        {err && <div className="warn-box">{err}</div>}
        {!res && !err && <div className="card-meta">讀取截圖中…</div>}
        {res && res.files.length === 0 && (
          <div className="info-box">
            找不到截圖。會找這些地方：遊戲資料夾裡的 ScreenShot、圖片\Screenshots（Win + PrtScn）、影片\Captures（Xbox Game Bar）；
            截圖放在別的地方的話，可以在「設定 → 外觀」指定截圖資料夾。
          </div>
        )}
        {res && res.files.length > 0 && (
          <div className="shot-grid">
            {res.files.map((f) => (
              <button key={f.path} type="button" className="shot" onClick={() => onPick({ path: f.path })} title={f.path}>
                <img src={img(f.path, { w: 320, v: f.mtime })} alt="" loading="lazy" />
                <small>{ago(f.mtime)}</small>
              </button>
            ))}
          </div>
        )}
        {res?.dirs?.length > 0 && <small className="muted shot-dirs">從 {res.dirs.join('、')}</small>}
        <div className="row end">
          <button className="btn ghost" onClick={() => setTick((n) => n + 1)} title="剛在遊戲內截圖的話，按一下重新掃描">↻ 重新讀取</button>
          <span className="spacer" />
          <button className="btn ghost" onClick={onClose}>取消</button>
          <button className="btn" onClick={() => onPick(undefined)}>從檔案選…</button>
        </div>
      </div>
    </div>
  );
}

import React, { useEffect, useState } from 'react';
import { api, errText } from './common.jsx';
import { useDialog } from './lib/useDialog.js';
import DataTransfer from './DataTransfer.jsx';

const GAME_NAME = { SRMI: '星鐵', WWMI: '鳴潮', ZZMI: '絕區零', EFMI: '終末地', GIMI: '原神' };
const TOUR = [
  ['📁', '本機 MOD', '左邊選角色、右邊開關 MOD；雙擊預覽圖或按空白鍵切換，Ctrl+Z 復原。卡片可以拖到左邊的角色上移動'],
  ['⬇', '線上下載', '在 GameBanana 找 MOD，一鍵下載、自動放進角色資料夾；也可以把 zip / 7z / rar 直接拖進視窗'],
  ['🗂', '預設組合與 🎲 隨機', '把一整套 MOD 存起來隨時切換，或讓每個角色隨機換一套'],
  ['⌨', 'Ctrl+K', '任何畫面按 Ctrl+K 搜尋：切遊戲、找角色或 MOD、執行常用動作'],
  ['🎮', '遊戲內面板', null], // 說明文字依目前的快捷鍵產生
  ['📊', '抽卡、養成與戰績', '抽卡保底與花費統計、養成材料計算；登入官方帳號後可以看戰績、每天自動簽到'],
];
const XXMI_DOWNLOAD = 'https://github.com/SpectrumQT/XXMI-Launcher/releases';
const overlayText = (hotkey) => (hotkey
  ? `遊戲中按 ${hotkey} 叫出小面板開關 MOD，回遊戲按 F10 重新載入`
  : '目前沒有可用的快捷鍵，到「設定 → 遊戲內面板」設定一組，就能在遊戲中叫出小面板開關 MOD');

/**
 * 第一次使用的導引：先確認 XXMI 的位置（自動找常見位置），再帶一遍主要功能
 * onDone(patch)：存設定（onboarded，以及選了別的 XXMI 資料夾時的 xxmiRoot）
 */
export default function Welcome({ onDone, onClose, reload = () => window.location.reload() }) {
  const dlg = useDialog({ onClose, label: '歡迎使用 ModHub' });
  const [step, setStep] = useState(0);
  const [det, setDet] = useState(null);
  const [root, setRoot] = useState('');
  const [err, setErr] = useState('');
  const [hotkey, setHotkey] = useState('Alt+N');
  const detect = () => {
    setDet(null);
    setPicked(null);
    setErr('');
    api.xxmiDetect().then((d) => {
      setDet(d);
      const ok = d.currentInfo && (d.currentInfo.exe || d.currentInfo.games.length);
      // 什麼都沒找到時不要把不存在的預設路徑當成「選好了」
      setRoot(ok ? d.current : d.found[0]?.root || '');
    }).catch((e) => setErr(errText(e)));
  };
  useEffect(() => {
    detect();
    api.overlayGetHotkey?.().then((h) => setHotkey(h.hotkey || '')).catch(() => {});
  }, []);
  const [picked, setPicked] = useState(null); // 自己選的資料夾：{ root, ok, exe, games }
  const pick = async () => {
    const p = await api.pickFolder();
    if (!p) return;
    const info = await Promise.resolve(api.xxmiInspect?.(p)).catch(() => null);
    const r = info?.root || p; // 選到裡面或外面一層時，用找到的那一層
    setRoot(r);
    setPicked({ root: r, ok: Boolean(info && (info.exe || info.games.length)), exe: Boolean(info?.exe), games: info?.games || [] });
  };
  const [importing, setImporting] = useState(false);
  // 匯入的設定帶有「看過導引」，但舊電腦的 XXMI 路徑在這裡可能不存在（匯入時會略過）：
  // 重新載入前先確認找不找得到 MOD，找不到就讓導引再出現一次，不然使用者沒有地方選資料夾
  const afterImport = async () => {
    try {
      const d = await api.xxmiDetect();
      if (!d.currentInfo?.games.length) await api.saveSettings({ onboarded: false });
    } catch { /* 查不到就照設定裡匯入的行為 */ }
    reload();
  };
  const wrong = picked?.root === root && !picked.ok;
  const next = () => { if (!wrong || window.confirm('這個資料夾裡沒有 XXMI Launcher，ModHub 會找不到 MOD。還是要用它嗎？')) setStep(1); };
  const finish = () => onDone({ onboarded: true, ...(det && root && root !== det.current ? { xxmiRoot: root } : {}) });
  const options = det ? [...(det.currentInfo ? [det.currentInfo] : []), ...det.found.filter((f) => f.root.toLowerCase() !== det.current.toLowerCase())] : [];
  const chosen = options.find((o) => o.root === root);

  return (
    <div className="modal-bg">
      <div className="modal welcome" onClick={(e) => e.stopPropagation()} {...dlg}>
        {step === 0 ? (
          <>
            <h3>歡迎使用 ModHub <small className="card-meta">1 / 2</small></h3>
            <span className="card-meta">ModHub 管理 XXMI Launcher 的 MOD（星鐵、鳴潮、絕區零、終末地、原神）。先確認 XXMI 裝在哪裡：</span>
            {err && <div className="error-text">{err}</div>}
            {!det && !err && <div className="card-meta">尋找 XXMI 中…</div>}
            {det && (
              <div className="wl-roots">
                {options.map((o) => (
                  <label key={o.root} className={`wl-root ${root === o.root ? 'on' : ''}`}>
                    <input type="radio" name="xxmi" checked={root === o.root} onChange={() => setRoot(o.root)} />
                    <span>
                      <b>{o.root}</b>
                      <small>{o.exe ? '找到 XXMI Launcher' : '沒有 XXMI Launcher.exe'}{o.games.length ? ` · 已有 MOD：${o.games.map((g) => GAME_NAME[g] || g).join('、')}` : ' · 還沒有 MOD 資料夾'}</small>
                    </span>
                  </label>
                ))}
                {options.length === 0 && (
                  <div className="info-box">
                    在常見位置找不到 XXMI Launcher。還沒裝的話：①<button className="link" onClick={() => api.openExternal(XXMI_DOWNLOAD)}>到官方 GitHub 下載</button>安裝 ②在 XXMI 裡選遊戲，啟動一次 ③回來按「重新尋找」。裝在別的地方的話按「選擇資料夾…」。
                  </div>
                )}
                {picked?.root && !options.some((o) => o.root === picked.root) && (
                  <label className={`wl-root ${root === picked.root ? 'on' : ''}`}>
                    <input type="radio" name="xxmi" checked={root === picked.root} onChange={() => setRoot(picked.root)} />
                    <span>
                      <b>{picked.root}</b>
                      <small>
                        {picked.ok
                          ? `${picked.exe ? '找到 XXMI Launcher' : '沒有 XXMI Launcher.exe'}${picked.games.length ? ` · 已有 MOD：${picked.games.map((g) => GAME_NAME[g] || g).join('、')}` : ' · 還沒有 MOD 資料夾'}`
                          : '自己選的資料夾（要選裡面有 Resources 和 SRMI、WWMI 等子資料夾的那一層）'}
                      </small>
                    </span>
                  </label>
                )}
                {picked?.root === root && !picked.ok && (
                  <div className="warn-box" role="alert">這個資料夾裡沒有 XXMI Launcher，選錯的話 ModHub 會找不到 MOD。請選裡面有 Resources 和 SRMI、WWMI 等子資料夾的那一層。</div>
                )}
                {(chosen || (picked?.root === root && picked.ok && picked)) && !(chosen || picked).games.length && (
                  <div className="info-box">還沒有任何遊戲的 Mods 資料夾：打開 XXMI Launcher，選你要玩的遊戲啟動一次（沒裝遊戲的話先裝遊戲），再回來按「重新尋找」。</div>
                )}
              </div>
            )}
            {importing ? (
              <>
                <span className="card-meta">在舊電腦的 ModHub 到「設定 → 匯出 / 匯入設定與資料」按「匯出…」，把那個檔案拿到這台，再按下面的「匯入…」。檔案不含 MOD 本身，MOD 資料夾要自己搬。</span>
                <DataTransfer onImported={afterImport} />
              </>
            ) : (
              <button className="link wl-import" onClick={() => setImporting(true)}>換電腦？從舊電腦匯入設定與資料</button>
            )}
            <div className="row end">
              {root ? <button className="btn ghost" onClick={onClose}>之後再說</button>
                : <button className="btn ghost" disabled={!det && !err} onClick={next}>先跳過</button>}
              <button className="btn" disabled={!det && !err} onClick={detect}>重新尋找</button>
              <button className={`btn ${root ? '' : 'primary'}`} onClick={pick}>選擇資料夾…</button>
              {root && <button className="btn primary" onClick={next}>下一步</button>}
            </div>
          </>
        ) : (
          <>
            <h3>主要功能 <small className="card-meta">2 / 2</small></h3>
            <div className="wl-tour">
              {TOUR.map(([ico, title, text]) => (
                <div key={title} className="wl-item"><span className="wl-ico">{ico}</span><div><b>{title}</b><small>{text || overlayText(hotkey)}</small></div></div>
              ))}
            </div>
            <span className="card-meta">之後可以在「設定 → 外觀」重新看這份導引。</span>
            <div className="row end">
              <button className="btn ghost" onClick={() => setStep(0)}>上一步</button>
              <button className="btn primary" onClick={finish}>開始使用</button>
            </div>
          </>
        )}
      </div>
    </div>
  );
}

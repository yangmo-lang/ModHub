import React, { useEffect, useMemo, useRef, useState } from 'react';
import { api, errText, img } from './common.jsx';
import ElevatedSettings from './Elevated.jsx';
import BackupSettings from './Backups.jsx';
import DataTransfer from './DataTransfer.jsx';
import { TranslateSettings } from './Translate.jsx';
import StorageSettings from './StorageSettings.jsx';
import { locale, searchable, t } from './i18n/index.js';
import { LANGUAGES, THEMES, FONT_SIZES, BG_DEFAULTS } from './theme.js';
import { useUpdate } from './UpdateBar.jsx';
import { useDialog } from './lib/useDialog.js';
import { sectionsFor } from './lib/settingsSections.js';
import HotkeyRecorder from './HotkeyRecorder.jsx';
import { VIDEO_HOTKEYS } from './lib/videoUrl.js';

function NexusSettings() {
  const [st, setSt] = useState(null);
  const [key, setKey] = useState('');
  const [msg, setMsg] = useState('');
  const [busy, setBusy] = useState(false);
  const refresh = () => api.nexusStatus().then(setSt);
  useEffect(() => { refresh(); }, []);
  const run = async (fn) => {
    setBusy(true);
    setMsg('');
    try { await fn(); } catch (e) { setMsg(errText(e)); } finally { setBusy(false); refresh(); }
  };
  if (!st) return null;
  return (
    <div className="nexus-settings">
      <div className="ns-title">Nexus Mods</div>
      {st.hasKey ? (
        <div className="row">
          <span className="ns-status">已連結：{st.user || '（未知）'} · {st.premium ? 'Premium（可直接下載）' : '免費會員（需從網頁按 Mod Manager Download）'}</span>
          <button className="btn" disabled={busy} onClick={() => run(() => api.nexusClearKey())}>移除金鑰</button>
        </div>
      ) : (
        <>
          <div className="row">
            <input type="password" placeholder="貼上你的 Nexus API 金鑰" value={key} onChange={(e) => setKey(e.target.value)} />
            <button className="btn primary" disabled={busy || !key.trim()} onClick={() => run(async () => { await api.nexusSetKey(key); setKey(''); })}>驗證並儲存</button>
          </div>
          <small>到 Nexus 帳號的 API Keys 頁面取得個人金鑰（<button className="link" onClick={() => api.openExternal('https://next.nexusmods.com/settings/api-keys')}>開啟</button>）。金鑰會用 Windows 加密存在本機。</small>
        </>
      )}
      <div className="row">
        <span className="ns-status">nxm:// 連結：{st.nxmRegistered ? '由 ModHub 處理' : '未設定'}</span>
        <button className="btn" disabled={busy} onClick={() => run(() => (st.nxmRegistered ? api.nxmUnregister() : api.nxmRegister()))}>
          {st.nxmRegistered ? '取消處理' : '讓 ModHub 處理 nxm:// 連結'}
        </button>
      </div>
      <small>免費會員在 Nexus 網頁按「Mod Manager Download」時，會用 nxm:// 連結交給 ModHub 下載。開啟後會取代 Vortex / MO2 的同一設定。</small>
      {msg && <div className="error-text">{msg}</div>}
    </div>
  );
}

/** 遊戲內疊加介面的快捷鍵，以及攻略影片視窗 */
function OverlaySettings({ gameId }) {
  const [info, setInfo] = useState(null);
  const [err, setErr] = useState('');
  const refresh = () => api.overlayGetHotkey().then((h) => { setInfo(h); if (h.error) setErr(h.error); }).catch(() => {});
  useEffect(() => { refresh(); }, []);

  const apply = async (key) => {
    setErr('');
    try { await api.overlaySetHotkey(key); } catch (e) { setErr(errText(e)); }
    refresh();
  };

  if (!info) return null;
  return (
    <div className="update-settings">
      <b>遊戲內面板</b>
      <span className="card-meta">在遊戲中按快捷鍵叫出 MOD 開關面板（遊戲需為視窗化或無邊框全螢幕）</span>
      <div className="row">
        <HotkeyRecorder value={info.hotkey} onApply={apply} suspend={(v) => api.overlaySuspend(v)} onStart={() => setErr('')} />
        <button className="btn small" onClick={() => apply(info.default)} disabled={info.hotkey === info.default}>恢復預設（{info.default}）</button>
        <button className="btn small" onClick={() => apply('')} disabled={!info.hotkey}>停用</button>
      </div>
      {err && <div className="error-text">{err}</div>}
      <VideoGuideSettings gameId={gameId} />
    </div>
  );
}

/** 攻略影片視窗：打開，以及五個快捷鍵 */
function VideoGuideSettings({ gameId }) {
  const [st, setSt] = useState(null);
  const [errs, setErrs] = useState({});
  const [err, setErr] = useState('');
  const [open, setOpen] = useState(false);
  const refresh = () => api.videoState?.().then(setSt).catch(() => {});
  useEffect(() => {
    refresh();
    return api.onVideoState?.(setSt);
  }, []);
  useEffect(() => {
    if (st?.hotkeyErrors && Object.values(st.hotkeyErrors).some(Boolean)) setOpen(true);
  }, [st]);

  const apply = async (name, key) => {
    setErrs((e) => ({ ...e, [name]: '' }));
    try { await api.videoSetHotkey(name, key); } catch (e) { setErrs((old) => ({ ...old, [name]: errText(e) })); }
    refresh();
  };
  const reset = async () => {
    setErrs({});
    try { await api.videoResetHotkeys(); } catch (e) { setErr(errText(e)); }
    refresh();
  };

  return (
    <div className="vw-settings">
      <div className="row">
        <span>攻略影片視窗</span>
        <button className="btn small" onClick={() => { setErr(''); api.videoOpen({ gameId }).catch((e) => setErr(errText(e))); }}>打開</button>
      </div>
      {err && <div className="error-text">{err}</div>}
      {st && (
        <details open={open} onToggle={(e) => setOpen(e.currentTarget.open)}>
          <summary>快捷鍵</summary>
          {VIDEO_HOTKEYS.map(([name, label]) => {
            const problem = errs[name] || st.hotkeyErrors?.[name];
            return (
              <div className="row vw-hotkey" key={name}>
                <span>{label}</span>
                <HotkeyRecorder label={label} value={st.hotkeys?.[name]} onApply={(k) => apply(name, k)} suspend={(v) => api.overlaySuspend(v)} />
                <button className="btn small" disabled={!st.hotkeys?.[name]} onClick={() => apply(name, '')}>停用</button>
                {problem && <span className="error-text">{problem}</span>}
              </div>
            );
          })}
          <button className="btn small" onClick={reset}>恢復預設</button>
        </details>
      )}
    </div>
  );
}

/** 錯誤紀錄與診斷資訊（回報問題用） */
function DiagSettings() {
  const [msg, setMsg] = useState('');
  const run = async () => {
    setMsg('');
    try { const f = await api.diagExport(); if (f) setMsg(`已存到 ${f}`); } catch (e) { setMsg(errText(e)); }
  };
  const copy = async () => {
    setMsg('');
    try { await api.diagCopy?.(); setMsg('已複製診斷資訊到剪貼簿'); } catch (e) { setMsg(errText(e)); }
  };
  return (
    <div className="update-settings">
      <b>錯誤紀錄</b>
      <span className="card-meta">程式出錯時會記在紀錄檔。回報問題時附上診斷資訊（版本、系統、設定與最近的紀錄；不含金鑰，使用者名稱會遮掉）。</span>
      <div className="row">
        <button className="btn small" onClick={run}>匯出診斷資訊…</button>
        {api.diagCopy && <button className="btn small" onClick={copy}>📋 複製診斷資訊</button>}
        <button className="btn small ghost" onClick={() => api.diagOpenLogs()}>開啟紀錄資料夾</button>
      </div>
      {msg && <span className="card-meta" style={{ wordBreak: 'break-all' }}>{msg}</span>}
    </div>
  );
}


/** 自訂背景：選圖、移除，遮罩濃度與模糊立即套用 */

/** 外觀：主題與字體大小，選了立刻套用並存檔 */
export function AppearanceSettings({ settings, onChange, onShowWelcome, mayReload = () => true }) {
  const [err, setErr] = useState('');
  const set = (patch) => {
    onChange({ ...settings, ...patch });
    setErr('');
    api.saveSettings(patch).catch((e) => setErr(`沒有存到：${errText(e)}`));
  };
  const theme = settings.theme || 'dark';
  const language = api.lang || 'zh-TW'; // 目前真的在用的語言；存好後整頁重新載入才會變
  const fontSize = settings.fontSize || 'normal';
  return (
    <div className="update-settings appearance">
      <b>外觀</b>
      {err && <div className="warn-box" role="alert">{err}</div>}
      <div className="row">
        <span className="card-meta">語言</span>
        <div className="seg small" role="group" aria-label="語言">
          {LANGUAGES.map(([k, label]) => <button key={k} type="button" translate="no" className={language === k ? 'active' : ''} onClick={() => { if (k !== language && mayReload()) set({ language: k }); }}>{label}</button>)}
        </div>
      </div>
      <div className="row">
        <span className="card-meta">主題</span>
        <div className="seg small" role="group" aria-label="主題">
          {THEMES.map(([k, label]) => <button key={k} type="button" className={theme === k ? 'active' : ''} onClick={() => set({ theme: k })}>{label}</button>)}
        </div>
        <span className="card-meta">字體大小</span>
        <div className="seg small" role="group" aria-label="字體大小">
          {FONT_SIZES.map(([k, label]) => <button key={k} type="button" className={fontSize === k ? 'active' : ''} onClick={() => set({ fontSize: k })}>{label}</button>)}
        </div>
      </div>
      <span className="card-meta">「跟隨 Windows」會照 Windows 設定 →「個人化」→「色彩」的應用程式模式自動切換；字體大小會等比例縮放整個畫面。</span>
      <div className="row">
        <span className="card-meta">截圖資料夾</span>
        <span className="shot-dir">{settings.screenshotDir || '自動（遊戲的 ScreenShot、圖片\\Screenshots、影片\\Captures）'}</span>
        <button type="button" className="btn small" onClick={async () => { const p = await api.pickFolder(); if (p) set({ screenshotDir: p }); }}>選擇…</button>
        {settings.screenshotDir && <button type="button" className="btn small ghost" onClick={() => set({ screenshotDir: '' })}>改回自動</button>}
      </div>
      <span className="card-meta">換 MOD 預覽圖時會列出這裡最近的截圖。</span>
      {onShowWelcome && <div className="row"><button type="button" className="btn small" onClick={onShowWelcome}>重新看第一次使用導引（也會重新尋找 XXMI）</button></div>}
    </div>
  );
}

function BackgroundSettings({ settings, onChange }) {
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  const timer = useRef(null);
  const pending = useRef(null); // 拖完還沒存的樣式
  const flush = () => {
    clearTimeout(timer.current);
    if (pending.current) api.bgStyle(pending.current).catch(() => {});
    pending.current = null;
  };
  const dim = settings.bgDim ?? BG_DEFAULTS.bgDim;
  const blur = settings.bgBlur ?? BG_DEFAULTS.bgBlur;
  useEffect(() => flush, []); // 拖完馬上關掉設定也要存到

  const run = async (fn) => {
    setErr('');
    setBusy(true);
    try { const s = await fn(); if (s) onChange(s); } catch (e) { setErr(errText(e)); } finally { setBusy(false); }
  };
  // 拖動滑桿時先即時預覽，停下來再存檔
  const slide = (patch) => {
    onChange({ ...settings, ...patch });
    clearTimeout(timer.current);
    pending.current = { bgDim: dim, bgBlur: blur, ...patch };
    timer.current = setTimeout(flush, 300);
  };

  return (
    <div className="update-settings bg-settings">
      <b>自訂背景</b>
      <div className="bg-row">
        <div className="bg-preview" style={settings.bgImage ? { backgroundImage: `url("${img(settings.bgImage)}")` } : undefined}>
          {!settings.bgImage && '預設'}
        </div>
        <div className="bg-ctl">
          <div className="row">
            <button className="btn small" disabled={busy} onClick={() => run(() => api.bgPick())}>{settings.bgImage ? '更換圖片…' : '選擇圖片…'}</button>
            {settings.bgImage && <button className="btn small" disabled={busy} onClick={() => { clearTimeout(timer.current); pending.current = null; run(() => api.bgClear()); }}>移除背景</button>}
            {settings.bgImage && (dim !== BG_DEFAULTS.bgDim || blur !== BG_DEFAULTS.bgBlur) && (
              <button className="btn small ghost" disabled={busy} onClick={() => slide({ bgDim: BG_DEFAULTS.bgDim, bgBlur: BG_DEFAULTS.bgBlur })}>恢復預設</button>
            )}
          </div>
          {settings.bgImage && (
            <>
              <label className="bg-slider" title="越高介面越不透明、文字越清楚">
                <span>介面遮罩</span>
                <input type="range" min="0" max="95" value={dim} onChange={(e) => slide({ bgDim: Number(e.target.value) })} />
                <output>{dim}%</output>
              </label>
              <label className="bg-slider">
                <span>背景模糊</span>
                <input type="range" min="0" max="30" value={blur} onChange={(e) => slide({ bgBlur: Number(e.target.value) })} />
                <output>{blur}px</output>
              </label>
            </>
          )}
        </div>
      </div>
      <span className="card-meta">支援 PNG / JPG / WebP / GIF，圖片會複製一份到 ModHub 的設定資料夾；變更立即套用。</span>
      {err && <div className="error-text">{err}</div>}
    </div>
  );
}

export default function Settings({ settings, onClose, onSave, onBgChange, onShowWelcome, onOpenDaily, section, gameId }) {
  // 點到視窗外或按 Esc 很容易誤觸：有還沒儲存的欄位時先問一聲（「取消」是明確要放棄，不問）
  const dirtyRef = useRef(false);
  const mayDiscard = () => !dirtyRef.current || window.confirm('有變更還沒按「儲存」，要放棄嗎？');
  const dismiss = () => { if (mayDiscard()) onClose(); };
  const dlg = useDialog({ onClose: dismiss, label: '設定' });
  const [saveErr, setSaveErr] = useState('');
  // 「儲存空間」的「管理備份」打開備份清單；備份有變動時重算大小
  const [showBackups, setShowBackups] = useState(0);
  const [backupsRev, setBackupsRev] = useState(0);
  const jump = (title) => {
    const heads = [...(dlg.ref.current?.querySelectorAll('.update-settings b, .ns-title') || [])];
    // 「儲存空間 · 共 5 GB」後面會接大小
    const head = heads.find((el) => el.textContent === t(title)) || heads.find((el) => el.textContent.startsWith(`${t(title)} ·`));
    (head?.closest('.update-settings, .nexus-settings') || head?.parentElement)?.scrollIntoView?.({ block: 'start' });
  };
  // 從 Ctrl+K 指定區段打開；上面的區段（免確認啟動、Nexus…）是讀到資料才長出來的，稍後再對一次位置
  useEffect(() => {
    if (!section) return undefined;
    jump(section);
    const t = setTimeout(() => jump(section), 400);
    return () => clearTimeout(t);
  }, [section]); // eslint-disable-line react-hooks/exhaustive-deps
  const [xxmiRoot, setXxmiRoot] = useState(settings.xxmiRoot);
  const [qaqRoot, setQaqRoot] = useState(settings.qaqRoot);
  const [trayOnMinimize, setTrayOnMinimize] = useState(settings.trayOnMinimize ?? true);
  const [trayOnClose, setTrayOnClose] = useState(settings.trayOnClose ?? true);
  const [openAtLogin, setOpenAtLogin] = useState(Boolean(settings.openAtLogin));
  const [dailyCatchUp, setDailyCatchUp] = useState(Boolean(settings.dailyCatchUp));
  const [prelaunchCheck, setPrelaunchCheck] = useState(settings.prelaunchCheck ?? true);
  const [effGameDir, setEffGameDir] = useState(settings.effGameDir || '');
  const [effAuto, setEffAuto] = useState('');
  const [saving, setSaving] = useState(false);
  const savingRef = useRef(false);
  useEffect(() => {
    if (settings.effGameDir) { setEffAuto(''); return undefined; }
    let alive = true;
    api.effStatus().then((s) => alive && setEffAuto(s.gameDir || '')).catch(() => {});
    return () => { alive = false; };
  }, [settings.effGameDir]);
  // 這兩項在「自動每日」分頁也能開：打開設定時讀最新的值，並只存使用者在這裡改過的，免得用舊值蓋回去
  const base = useRef({ openAtLogin: Boolean(settings.openAtLogin), dailyCatchUp: Boolean(settings.dailyCatchUp) });
  useEffect(() => {
    let alive = true;
    Promise.resolve(api.getState?.()).then((s) => {
      if (!alive || !s?.settings) return;
      const now = { openAtLogin: Boolean(s.settings.openAtLogin), dailyCatchUp: Boolean(s.settings.dailyCatchUp) };
      const was = base.current;
      setOpenAtLogin((v) => (v === was.openAtLogin ? now.openAtLogin : v));
      setDailyCatchUp((v) => (v === was.dailyCatchUp ? now.dailyCatchUp : v));
      base.current = now;
    }).catch(() => {});
    return () => { alive = false; };
  }, []);
  const pick = async (set) => {
    const p = await api.pickFolder();
    if (p) set(p);
  };
  const shared = () => ({
    ...(openAtLogin !== base.current.openAtLogin && { openAtLogin }),
    ...(dailyCatchUp !== base.current.dailyCatchUp && { dailyCatchUp }),
  });
  const dirty = xxmiRoot !== settings.xxmiRoot || qaqRoot !== settings.qaqRoot
    || trayOnMinimize !== (settings.trayOnMinimize ?? true) || trayOnClose !== (settings.trayOnClose ?? true)
    || prelaunchCheck !== (settings.prelaunchCheck ?? true) || effGameDir.trim() !== (settings.effGameDir || '')
    || Object.keys(shared()).length > 0;
  dirtyRef.current = dirty;
  const [setQ, setSetQ] = useState('');
  const saveRef = useRef(null);
  const filteredSections = useMemo(() => {
    const qq = setQ.trim().toLowerCase();
    const all = sectionsFor(api.lang);
    return qq ? all.filter((x) => searchable(x.label, x.title, x.keywords).includes(qq)) : all;
  }, [setQ]);
  useEffect(() => {
    const onKey = (e) => {
      if ((e.ctrlKey || e.metaKey) && !e.shiftKey && !e.altKey && e.key.toLowerCase() === 's') {
        e.preventDefault();
        saveRef.current?.();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);
  const save = async () => {
    if (savingRef.current) return;
    savingRef.current = true;
    setSaveErr('');
    const unlock = () => { savingRef.current = false; setSaving(false); };
    try {
      // 檔案總管「複製路徑」會帶引號；XXMI 選到裡面或外面一層就用找到的那一層
      const clean = (p) => String(p || '').trim().replace(/^"(.*)"$/, '$1').trim();
      let xxmi = clean(xxmiRoot);
      if (xxmi && xxmi !== settings.xxmiRoot) {
        setSaving(true);
        const info = await Promise.resolve(api.xxmiInspect?.(xxmi)).catch(() => undefined);
        if (info?.root) xxmi = info.root;
        else if (info === null && !window.confirm(`「${xxmi}」裡沒有 XXMI Launcher，ModHub 會找不到 MOD。還是要用這個資料夾嗎？`)) { unlock(); return; }
        setXxmiRoot(xxmi);
      }
      const res = onSave({ xxmiRoot: xxmi, qaqRoot: clean(qaqRoot), trayOnMinimize, trayOnClose, ...shared(), prelaunchCheck, effGameDir: clean(effGameDir) });
      if (res && typeof res.then === 'function') {
        setSaving(true);
        await res;
      }
      unlock();
    } catch (e) { setSaveErr(`儲存失敗：${errText(e)}`); unlock(); }
  };
  saveRef.current = save;
  return (
    <div className="modal-bg" onClick={dismiss}>
      <div className="modal" onClick={(e) => e.stopPropagation()} {...dlg}>
        <div className="row" style={{ alignItems: 'center', gap: 10 }}>
          <h3 style={{ margin: 0 }}>設定</h3>
          <div className="search-wrap" style={{ maxWidth: 220, marginLeft: 'auto' }}>
            <input
              className="search"
              placeholder="快速找設定區段…"
              aria-label="篩選設定區段"
              value={setQ}
              onChange={(e) => setSetQ(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Escape' && setQ) { e.stopPropagation(); setSetQ(''); }
                else if (e.key === 'Enter' && filteredSections.length) { e.preventDefault(); jump(filteredSections[0].title); }
              }}
            />
            {setQ && <button type="button" className="search-clear" onClick={() => setSetQ('')} title="清除搜尋" aria-label="清除搜尋">✕</button>}
          </div>
        </div>
        <nav className="set-jump" aria-label="跳到設定區段">
          {filteredSections.map((x) => <button key={x.title} type="button" className="btn small" onClick={() => jump(x.title)}>{x.label}</button>)}
          {setQ.trim() && filteredSections.length === 0 && <span className="card-meta">找不到相關設定區段</span>}
        </nav>
        {onBgChange && <AppearanceSettings settings={settings} onChange={onBgChange} mayReload={mayDiscard} onShowWelcome={onShowWelcome && (() => { if (mayDiscard()) onShowWelcome(); })} />}
        {onBgChange && <BackgroundSettings settings={settings} onChange={onBgChange} />}
        <div className="update-settings">
          <b>資料夾</b>
          <label>XXMI Launcher 資料夾
            <div className="row"><input value={xxmiRoot} onChange={(e) => setXxmiRoot(e.target.value)} /><button className="btn" onClick={() => pick(setXxmiRoot)}>瀏覽</button></div>
          </label>
          <label>QAQ Manager 安裝資料夾（選填，用來辨識角色分類）
            <div className="row"><input value={qaqRoot} onChange={(e) => setQaqRoot(e.target.value)} /><button className="btn" onClick={() => pick(setQaqRoot)}>瀏覽</button></div>
          </label>
          <label>終末地遊戲資料夾（EFF 用，Endfield.exe 所在處；留空 = 使用 XXMI 的設定）
            <div className="row">
              <input value={effGameDir} placeholder={effAuto ? `自動：${effAuto}` : '例如 D:\\Hypergryph Launcher\\games\\Endfield Game'} onChange={(e) => setEffGameDir(e.target.value)} />
              <button className="btn" onClick={() => pick(setEffGameDir)}>瀏覽</button>
            </div>
          </label>
        </div>
        <div className="update-settings">
          <b>啟動遊戲</b>
          <label className="check"><input type="checkbox" checked={prelaunchCheck} onChange={(e) => setPrelaunchCheck(e.target.checked)} />按「▶ 啟動」前先檢查啟用中的 MOD（衝突、缺檔、有新版），有問題時先提醒</label>
          <span className="card-meta">只看本機的檔案與上次「檢查更新」的結果，不會連網；從系統匣啟動時不檢查。</span>
        </div>
        <OverlaySettings gameId={gameId} />
        <div className="update-settings">
          <b>系統匣</b>
          <label className="check"><input type="checkbox" checked={trayOnMinimize} onChange={(e) => setTrayOnMinimize(e.target.checked)} />最小化時縮到系統匣</label>
          <label className="check"><input type="checkbox" checked={trayOnClose} onChange={(e) => setTrayOnClose(e.target.checked)} />按 ✕ 關閉時縮到系統匣（右鍵系統匣圖示 →「結束 ModHub」才會真的結束）</label>
          <label className="check"><input type="checkbox" checked={openAtLogin} onChange={(e) => setOpenAtLogin(e.target.checked)} />開機時自動啟動 ModHub（直接縮在系統匣，不跳出視窗）</label>
          <span className="card-meta">縮到系統匣時，遊戲內面板的快捷鍵仍然有效；定時簽到、自動每日也要 ModHub 開著才會執行</span>
        </div>
        <ElevatedSettings />
        <div className="update-settings">
          <b>自動每日</b>
          <span className="card-meta">各工具的設定在「自動每日」分頁：
            {onOpenDaily ? [['SRMI', '星鐵（三月七小助手）'], ['ZZMI', '絕區零（OneDragon）'], ['EFMI', '終末地（MaaEnd）']].map(([g, l], i) => <React.Fragment key={g}>{i > 0 && '、'}<button type="button" className="link" onClick={() => { if (mayDiscard()) onOpenDaily(g); }}>{l}</button></React.Fragment>)
              : '星鐵（三月七小助手）、絕區零（OneDragon）、終末地（MaaEnd）'}
          </span>
          <label className="check"><input type="checkbox" checked={dailyCatchUp} onChange={(e) => setDailyCatchUp(e.target.checked)} />錯過定時的話，當天之後打開 ModHub（或開機）仍補跑一次</label>
          <span className="card-meta">沒勾時只在定時後 30 分鐘內執行，免得晚上打開 ModHub 突然啟動遊戲。</span>
        </div>
        <NexusSettings />
        <TranslateSettings />
        <BackupSettings keep={settings.backupKeep} onSaved={onBgChange} openSignal={showBackups} onChanged={() => setBackupsRev((v) => v + 1)} />
        <StorageSettings refresh={backupsRev} onManageBackups={() => { setShowBackups((v) => v + 1); jump('MOD 備份'); }} />
        <DataTransfer />
        <DiagSettings />
        <UpdateSettings />
        <div className="row end settings-footer">
          <span className={`set-note ${saveErr ? 'error-text' : dirty ? 'warn-text' : 'card-meta'}`}>
            {saveErr || (dirty ? '有變更還沒儲存' : '外觀、背景、快捷鍵、備份改了立即生效；其他項目按「儲存」')}
          </span>
          <button className="btn ghost" disabled={saving} onClick={onClose}>取消</button>
          <button className="btn primary" disabled={saving} onClick={save} title="儲存設定（Ctrl+S）">{saving ? '儲存中…' : '儲存'}</button>
        </div>
      </div>
    </div>
  );
}

const UPDATE_TEXT = {
  idle: '', checking: '檢查中…', latest: '已是最新版本', dev: '開發模式不檢查更新',
  available: '有新版本', downloading: '下載中…', downloaded: '已下載，重新啟動即可更新', error: '檢查失敗',
};

/** 設定視窗裡的版本與「檢查更新」 */
function UpdateSettings() {
  const s = useUpdate();
  // 打開設定時，上次檢查太舊就自動重查（例如開著很久，期間有新版發布）
  useEffect(() => { api.updateCheckIfStale().catch(() => {}); }, []);
  if (!s) return null;
  const checked = s.checkedAt ? new Date(s.checkedAt) : null;
  const checkedText = checked
    ? (checked.toDateString() === new Date().toDateString()
      ? checked.toLocaleTimeString(locale(), { hour: '2-digit', minute: '2-digit' })
      : checked.toLocaleString(locale(), { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' }))
    : '';
  return (
    <div className="update-settings">
      <b>版本</b>
      <span>ModHub v{s.version}{s.mode === 'portable' ? '（免安裝版：有新版時請到下載頁面更新）' : s.mode === 'dev' ? '（開發模式）' : ''}</span>
      <span className="card-meta">
        {UPDATE_TEXT[s.status] || ''}
        {s.latest && s.status !== 'latest' ? ` v${s.latest}` : ''}
        {s.status === 'latest' && s.latest ? `（GitHub 最新為 v${s.latest}）` : ''}
        {s.status === 'downloading' ? ` ${s.percent || 0}%` : ''}
        {s.status === 'error' && s.error ? `：${s.error}` : ''}
        {checkedText && s.status !== 'checking' ? ` · 上次檢查 ${checkedText}` : ''}
      </span>
      <div className="row">
        <button className="btn small" disabled={s.mode === 'dev' || s.status === 'checking' || s.status === 'downloading'} onClick={() => api.updateCheck()}>檢查更新</button>
        {s.status === 'available' && <button className="btn small primary" onClick={() => api.updateDownload()}>{s.mode === 'portable' ? '到下載頁面' : '下載更新'}</button>}
        {s.status === 'downloaded' && <button className="btn small primary" onClick={() => api.updateInstall()}>重新啟動並更新</button>}
        <button className="link" onClick={() => api.updateOpenReleases()}>更新紀錄</button>
      </div>
    </div>
  );
}

export { useUpdate, UpdateBar } from './UpdateBar.jsx';

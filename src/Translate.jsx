import React, { useEffect, useRef, useState } from 'react';
import { api, errText } from './common.jsx';
import { formatSize } from './hooks.js';
import { applyJs, collectJs, forgetJs, restoreJs } from './lib/pageTranslate.js';

const PACKS = [['en', '英文'], ['ja', '日文']];
const PAGE_KEY = 'modhub.pageTranslate';
const IDLE_TICK = 1200;
const RETRY_TICK = 10000;

function useStatus() {
  const [st, setSt] = useState(null);
  useEffect(() => {
    let live = true;
    api.translateStatus().then((s) => { if (live) setSt((old) => old || s); }).catch(() => {});
    const off = api.onTranslateStatus((s) => setSt(s));
    return () => { live = false; off?.(); };
  }, []);
  return [st, setSt];
}

/** 離線翻譯的下載清單：設定頁與藍圖網站共用 */
export function TranslatePacks() {
  const [st, setSt] = useStatus();
  const [err, setErr] = useState('');
  const run = async (fn) => {
    setErr('');
    try { const s = await fn(); if (s) setSt(s); } catch (e) { setErr(errText(e)); }
  };
  if (!st?.en || !st.ja) return null;
  return (
    <>
      {PACKS.map(([k, name]) => {
        const s = st[k];
        return (
          <div key={k} className="storage-row">
            <span>{name}</span>
            <span className="storage-size">{s.downloading ? `${Math.min(99, Math.floor((s.received / s.size) * 100))}%` : s.installed ? '已下載' : formatSize(s.size)}</span>
            {s.downloading ? <button className="btn small ghost" onClick={() => run(() => api.translateCancel(k))}>取消</button>
              : s.installed ? <button className="btn small ghost" onClick={() => run(() => api.translateRemove(k))}>移除</button>
                : <button className="btn small" onClick={() => run(() => api.translateInstall(k))}>下載</button>}
          </div>
        );
      })}
      {st.ja.installed && !st.en.installed && !st.en.downloading && <span className="card-meta warn-text">日文是先翻成英文再翻成中文，英文也要下載</span>}
      {err && <div className="error-text">{err}</div>}
    </>
  );
}

/** 設定頁的「翻譯」 */
export function TranslateSettings() {
  if (api.lang === 'en') return null; // 只能翻成中文
  return (
    <div className="update-settings">
      <b>翻譯</b>
      <span className="card-meta">下載後在這台電腦上翻譯，不連網。用在線上 MOD 的標題、MOD 的按鍵說明、藍圖網站（日文、英文）。</span>
      <TranslatePacks />
      <span className="card-meta">使用 Firefox 的翻譯引擎 Bergamot（MPL-2.0），檔案從 Mozilla 下載。MOD 的長篇說明用 Google 翻譯（譯文較好），連不上時改用這裡的。</span>
    </div>
  );
}

/**
 * 內嵌網頁的翻譯按鈕；開著時換頁、往下捲都會接著翻
 * getView：取得 <webview>
 */
export function PageTranslate({ getView }) {
  const [st] = useStatus();
  const [on, setOn] = useState(() => localStorage.getItem(PAGE_KEY) === '1');
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState('');
  const viewRef = useRef(getView);
  viewRef.current = getView;
  const ready = Boolean(st?.en?.installed);
  const active = on && ready;
  const hasJa = Boolean(st?.ja?.installed);

  useEffect(() => {
    if (!active) return undefined;
    let live = true;
    let timer = null;
    const js = (code) => { const v = viewRef.current(); return v ? v.executeJavaScript(code) : Promise.reject(new Error('no view')); };
    const tick = async () => {
      let more = false;
      let wait = IDLE_TICK;
      let asked = [];
      try {
        if (document.visibilityState !== 'hidden') {
          const page = await js(collectJs());
          if (live && page?.items?.length) {
            setBusy(true);
            asked = page.items.map((x) => x.id);
            const zh = await api.translatePage(page.items.map((x) => x.text), page.lang);
            if (!live) return;
            await js(applyJs(page.items.map((x, i) => [x.id, zh[i]])));
            more = true;
            setNote(!hasJa && /^ja/i.test(page.lang) && zh.some((x) => x === null) ? '這個網站是日文，要再下載日文' : '');
          }
        }
      } catch (e) {
        // 網頁還沒載入好時叫不到，下一輪再試；翻譯本身失敗才告訴使用者，過一下再試
        const msg = errText(e);
        if (live && asked.length) {
          js(forgetJs(asked)).catch(() => {});
          if (/翻譯/.test(msg)) { setNote(msg); wait = RETRY_TICK; }
        }
      } finally {
        if (live && !more) setBusy(false);
      }
      if (live) timer = setTimeout(tick, more ? 50 : wait);
    };
    tick();
    return () => {
      live = false;
      clearTimeout(timer);
      setBusy(false);
      setNote('');
      try { js(restoreJs()).catch(() => {}); } catch {}
    };
  }, [active, hasJa]);

  if (api.lang === 'en' || !st?.en) return null;
  const toggle = () => {
    if (!ready) { setOpen((v) => !v); return; }
    setOn(!on);
    setOpen(false);
    localStorage.setItem(PAGE_KEY, on ? '0' : '1');
  };
  return (
    <span className="page-tr">
      {note && <button className="link warn-text" onClick={() => setOpen((v) => !v)}>{note}</button>}
      <button className={`btn small ${active ? 'primary' : ''}`} aria-pressed={active} onClick={toggle}
        title={active ? '換回原文' : '把網頁上的日文、英文翻成中文（在這台電腦上翻，不會送到網路）'}>
        {busy && active ? '翻譯中…' : active ? '顯示原文' : '翻譯網頁'}
      </button>
      {open && (
        <div className="page-tr-pop" role="dialog" aria-label="下載離線翻譯" onKeyDown={(e) => { if (e.key === 'Escape') setOpen(false); }}>
          <b>下載離線翻譯</b>
          <span className="card-meta">下載後在這台電腦上翻譯，文字不會送到網路</span>
          <TranslatePacks />
          <div className="row end"><button className="btn small ghost" onClick={() => setOpen(false)}>關閉</button>{ready && !on && <button className="btn small primary" onClick={toggle}>翻譯網頁</button>}</div>
        </div>
      )}
    </span>
  );
}

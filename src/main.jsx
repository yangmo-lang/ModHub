import React, { Suspense, lazy } from 'react';
import { createRoot } from 'react-dom/client';
const App = lazy(() => import('./App.jsx'));
// 遊戲內疊加介面只有 #overlay 視窗用得到，主視窗不載入
const Overlay = lazy(() => import('./Overlay.jsx'));
// 攻略影片小視窗只有 #video 用得到
const VideoWindow = lazy(() => import('./VideoWindow.jsx'));
import './styles.css';
import { addNames, initI18n } from './i18n/index.js';
import { preloadOnSearch } from './lib/pinyin.js';

// 介面的錯誤寫進主程序的紀錄檔（%APPDATA%\modhub\logs）
const report = (level, e) => {
  try { window.modhub?.logError?.(level, e?.stack || e?.message || String(e)); } catch {}
};
window.addEventListener('error', (ev) => report('error', ev.error || ev.message));
window.addEventListener('unhandledrejection', (ev) => report('error', ev.reason));

/** 畫面某處壞掉時顯示訊息，不要整個變空白 */
class ErrorBoundary extends React.Component {
  constructor(props) { super(props); this.state = { error: null }; }
  static getDerivedStateFromError(error) { return { error }; }
  componentDidCatch(error, info) { report('error', `${error?.stack || error}\n${info?.componentStack || ''}`); }
  render() {
    if (!this.state.error) return this.props.children;
    return (
      <div className="crash">
        <h3>畫面發生錯誤</h3>
        <p className="card-meta">{String(this.state.error?.message || this.state.error)}</p>
        <p className="card-meta">錯誤已寫進紀錄檔。可以到「設定 → 錯誤紀錄」匯出診斷資訊回報。</p>
        <button className="btn primary" onClick={() => window.location.reload()}>重新載入</button>
      </div>
    );
  }
}

if (window.modhub?.lang !== 'en') preloadOnSearch();

// 同一份前端：#overlay 是遊戲內疊加介面
const isOverlay = window.location.hash === '#overlay';
if (isOverlay) document.body.classList.add('overlay-body');
const isVideo = window.location.hash === '#video';
if (isVideo) document.body.classList.add('video-body');
const Small = isOverlay ? Overlay : isVideo ? VideoWindow : null;
const root = createRoot(document.getElementById('root'));
// 翻譯檔要先載好：畫面不會先閃一下中文（繁體中文不用載）
initI18n(window.modhub?.lang).then(async () => {
  if (window.modhub?.lang === 'en') addNames(await window.modhub.i18nNames?.().catch(() => []));
}).catch((e) => report('error', e)).finally(() => root.render(<ErrorBoundary><Suspense fallback={null}>{Small ? <Small /> : <App />}</Suspense></ErrorBoundary>));

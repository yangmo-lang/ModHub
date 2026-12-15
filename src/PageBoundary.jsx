import React, { lazy } from 'react';

// 分頁層級的錯誤邊界：某個分頁（抽卡、戰績…）出錯時只有那一塊顯示錯誤與「重試」，
// 側欄、分頁列、其他分頁照常可用。resetKey 改變（切換遊戲 / 分頁）時自動清掉錯誤。

const CHUNK_ERR = /dynamically imported module|Importing a module script failed|Loading chunk|Failed to fetch/i;

export function isChunkError(e) {
  return CHUNK_ERR.test(String(e?.message || e || ''));
}

/** React.lazy，但載入失敗會再試兩次（中間稍等），避免一次讀檔失敗就整頁壞掉 */
export function lazyRetry(factory, { tries = 3, delayMs = 300 } = {}) {
  return lazy(async () => {
    let last;
    for (let i = 0; i < tries; i++) {
      try { return await factory(); } catch (e) {
        last = e;
        if (i < tries - 1) await new Promise((r) => setTimeout(r, delayMs * (i + 1)));
      }
    }
    throw last;
  });
}

function report(e, info) {
  try { window.modhub?.logError?.('error', `${e?.stack || e}\n${info?.componentStack || ''}`); } catch { /* 紀錄失敗不影響畫面 */ }
}

export default class PageBoundary extends React.Component {
  constructor(props) {
    super(props);
    this.state = { error: null };
    this.retry = () => this.setState({ error: null });
  }

  static getDerivedStateFromError(error) { return { error }; }

  componentDidCatch(error, info) { report(error, info); }

  componentDidUpdate(prev) {
    if (this.state.error && prev.resetKey !== this.props.resetKey) this.setState({ error: null });
  }

  render() {
    const { error } = this.state;
    if (!error) return this.props.children;
    const chunk = isChunkError(error);
    const { label = '這個畫面', onClose, floating } = this.props;
    return (
      <div className={`crash page-crash${floating ? ' floating' : ''}`} role="alert">
        <h3>{label}發生錯誤</h3>
        <p className="card-meta">{String(error?.message || error)}</p>
        <p className="card-meta">其他分頁不受影響。錯誤已寫進紀錄檔，可以到「設定 → 錯誤紀錄」匯出診斷資訊回報。</p>
        <div className="row-actions">
          {chunk
            ? <button className="btn primary" onClick={() => window.location.reload()}>重新載入</button>
            : <button className="btn primary" onClick={this.retry}>重試</button>}
          {onClose && <button className="btn" onClick={onClose}>關閉</button>}
        </div>
      </div>
    );
  }
}

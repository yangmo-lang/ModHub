import React, { useEffect, useState } from 'react';

/**
 * 隨機換裝：每個角色從它的 MOD 裡隨機挑一個啟用（可以只從某個標籤挑）
 * 「每次啟動前自動換」存在設定 randomOnLaunch[gameId] = { on, tag }
 */
export default function RandomDialog({ gameName, allTags = [], saved, busy, onRun, onSaveAuto, onClose }) {
  const [tag, setTag] = useState(saved?.tag || '');
  const [auto, setAuto] = useState(Boolean(saved?.on));
  useEffect(() => {
    const k = (e) => { if (e.key === 'Escape') onClose(); };
    window.addEventListener('keydown', k);
    return () => window.removeEventListener('keydown', k);
  }, [onClose]);
  const toggleAuto = (on) => { setAuto(on); onSaveAuto({ on, tag }); };
  const pickTag = (t) => { setTag(t); if (auto) onSaveAuto({ on: true, tag: t }); };
  return (
    <div className="modal-bg" onClick={onClose}>
      <div className="modal random-dialog" onClick={(e) => e.stopPropagation()}>
        <h3>🎲 隨機換裝 · {gameName}</h3>
        <span className="card-meta">每個角色分類從它的 MOD 裡隨機挑一個啟用，同分類其他的停用；「未分類」不動。換完可以按「復原」或 Ctrl+Z 換回來。</span>
        <label>從哪些 MOD 挑
          <select className="sel" value={tag} onChange={(e) => pickTag(e.target.value)} aria-label="從哪些 MOD 挑">
            <option value="">全部 MOD</option>
            {allTags.map((t) => <option key={t.tag} value={t.tag}>只挑 #{t.tag}（{t.count} 個）</option>)}
          </select>
        </label>
        {tag && <small className="card-meta">分類裡沒有 #{tag} 的角色維持原樣。</small>}
        <label className="check"><input type="checkbox" checked={auto} onChange={(e) => toggleAuto(e.target.checked)} />每次按「▶ 啟動」或從系統匣啟動前自動換一套</label>
        <div className="row end">
          <button className="btn ghost" onClick={onClose}>關閉</button>
          <button className="btn primary" disabled={busy} onClick={() => onRun(tag)}>換一套</button>
        </div>
      </div>
    </div>
  );
}

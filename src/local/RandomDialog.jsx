import React, { useState } from 'react';
import { useDialog } from '../lib/useDialog.js';

/**
 * 隨機換裝：每個角色從它的 MOD 裡隨機挑一個啟用（可以只從某個標籤挑、排除某個標籤、或只換已有啟用 MOD 的角色）
 * 「每次啟動前自動換」存在設定 randomOnLaunch[gameId] = { on, tag, excludeTag?, onlyActive? }
 */
export default function RandomDialog({ gameName, allTags = [], saved, busy, onRun, onSaveAuto, onClose }) {
  const dlg = useDialog({ onClose, label: '隨機換裝' });
  const [tag, setTag] = useState(saved?.tag || '');
  const [excludeTag, setExcludeTag] = useState(saved?.excludeTag || '');
  const [onlyActive, setOnlyActive] = useState(Boolean(saved?.onlyActive));
  const [auto, setAuto] = useState(Boolean(saved?.on));
  const payload = (on, t = tag, ex = excludeTag, oa = onlyActive) => ({
    on,
    tag: t,
    ...(ex ? { excludeTag: ex } : {}),
    ...(oa ? { onlyActive: true } : {}),
  });
  const toggleAuto = (on) => { setAuto(on); onSaveAuto(payload(on)); };
  const pickTag = (t) => { setTag(t); if (auto) onSaveAuto(payload(true, t)); };
  const pickExclude = (ex) => { setExcludeTag(ex); if (auto) onSaveAuto(payload(true, tag, ex)); };
  const toggleOnlyActive = (oa) => { setOnlyActive(oa); if (auto) onSaveAuto(payload(true, tag, excludeTag, oa)); };
  const run = () => (excludeTag || onlyActive ? onRun(tag, { excludeTag, onlyActive }) : onRun(tag));
  return (
    <div className="modal-bg" onClick={onClose}>
      <div className="modal random-dialog" onClick={(e) => e.stopPropagation()} {...dlg}>
        <h3>🎲 隨機換裝 · {gameName}</h3>
        <span className="card-meta">每個角色分類從它的 MOD 裡隨機挑一個啟用，同分類其他的停用；「未分類」不動。換完可以按「復原」或 Ctrl+Z 換回來。</span>
        <label>從哪些 MOD 挑
          <select className="sel" value={tag} onChange={(e) => pickTag(e.target.value)} aria-label="從哪些 MOD 挑">
            <option value="">全部 MOD</option>
            {allTags.map((t) => <option key={t.tag} value={t.tag}>只挑 #{t.tag}（{t.count} 個）</option>)}
          </select>
        </label>
        {allTags.length > 0 && (
          <label>排除標籤
            <select className="sel" value={excludeTag} onChange={(e) => pickExclude(e.target.value)} aria-label="排除標籤">
              <option value="">不排除</option>
              {allTags.map((t) => <option key={t.tag} value={t.tag}>排除 #{t.tag}（{t.count} 個）</option>)}
            </select>
          </label>
        )}
        {tag && <small className="card-meta">分類裡沒有 #{tag} 的角色維持原樣。</small>}
        <label className="check"><input type="checkbox" checked={onlyActive} onChange={(e) => toggleOnlyActive(e.target.checked)} />只換目前已有啟用 MOD 的角色（尚未啟用的角色不動）</label>
        <label className="check"><input type="checkbox" checked={auto} onChange={(e) => toggleAuto(e.target.checked)} />每次按「▶ 啟動」或從系統匣啟動前自動換一套</label>
        <div className="row end">
          <button className="btn ghost" onClick={onClose}>關閉</button>
          <button className="btn primary" disabled={busy} onClick={run}>換一套</button>
        </div>
      </div>
    </div>
  );
}

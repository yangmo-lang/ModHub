import React from 'react';
import { gapNotice } from './lib/gachaStale.js';

/**
 * 抽卡紀錄比卡池舊的提醒，放在保底旁邊（總覽、抽卡頁、抽卡規劃共用）
 * @param hideLight 已經有「太久沒更新」的提醒時，不用再說可能不準
 * @param onUpdate 不給就只有文字
 */
export default function GachaGap({ gap, updatedAt, hideLight = false, onUpdate, updateText = '去更新', disabled = false }) {
  const n = gapNotice(gap, updatedAt);
  if (!n || (hideLight && !n.strong)) return null;
  return (
    <div className={`g-gap ${n.strong ? 'strong' : ''}`} role={n.strong ? 'alert' : undefined}>
      <span>{n.strong ? '⚠ ' : ''}{`${n.text}。`}</span>
      {onUpdate && <button type="button" className="link" disabled={disabled} onClick={onUpdate}>{updateText}</button>}
    </div>
  );
}

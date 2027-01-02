import { nameHit, searchable, t } from '../i18n/index.js';

/**
 * Ctrl+K 指令面板的搜尋：每個字（空白分開）都要出現在指令的文字裡
 * 分數：標題開頭符合 > 標題某個字開頭符合 > 標題包含 > 只有關鍵字符合；同分照原本順序
 */
export function scoreCommand(cmd, q) {
  const words = String(q || '').trim().toLowerCase().split(/\s+/).filter(Boolean);
  if (!words.length) return 1;
  const label = String(t(cmd.label || '')).toLowerCase(); // 照畫面上看到的字排名
  // 關鍵字（MOD 的標籤、備註…）只比原文：幾百個 MOD 每個都翻，第一次按會卡住
  const hay = `${searchable(cmd.label, cmd.hint)} ${String(cmd.keywords || '').toLowerCase()}`;
  let score = 0;
  for (const w of words) {
    if (!hay.includes(w) && !nameHit(w, cmd.label)) return 0;
    if (label.startsWith(w)) score += 4;
    else if (label.split(/[\s（(·・/]+/).some((p) => p.startsWith(w))) score += 3;
    else if (label.includes(w)) score += 2;
    else score += 1;
  }
  return score;
}

/** 依分數排序；沒有輸入時每組只留前 limitPerGroup 個，避免一打開就一長串 MOD */
export function searchCommands(cmds, q, { limit = 50, limitPerGroup = 8 } = {}) {
  const empty = !String(q || '').trim();
  const scored = [];
  const perGroup = {};
  cmds.forEach((c, i) => {
    if (empty && c.hideWhenEmpty) return;
    const s = scoreCommand(c, q);
    if (!s) return;
    if (empty) {
      perGroup[c.group] = (perGroup[c.group] || 0) + 1;
      if (perGroup[c.group] > limitPerGroup) return;
    }
    scored.push({ c, s, i });
  });
  if (!empty) scored.sort((a, b) => b.s - a.s || a.i - b.i);
  return scored.slice(0, limit).map((x) => x.c);
}

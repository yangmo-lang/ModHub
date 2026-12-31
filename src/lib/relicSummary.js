// 展示櫃裝備詞條彙總、雙暴評分（CV）與純文字配裝摘要

const parseNum = (v) => {
  const s = String(v ?? '').trim();
  const isPct = s.endsWith('%');
  const m = /-?\d+(?:\.\d+)?/.exec(s.replace(/,/g, ''));
  return { num: m ? Number(m[0]) : 0, isPct };
};

const CR_RE = /暴[擊击]率|crit(?:ical)?\s*rate/i;
const CD_RE = /暴[擊击][傷伤]害|crit(?:ical)?\s*(?:dmg|damage)/i;
const SPD_RE = /^速度$|\bspd\b|speed/i;
const ER_RE = /充能|能量[恢回]復|energy\s*reg|energy\s*rech/i;
const EM_RE = /元素精通|[擊击]破特攻|[異异]常精通|elemental\s*mastery|break\s*effect|anomaly\s*proficiency/i;

export function critKind(label) {
  const s = String(label || '');
  if (CR_RE.test(s)) return 'cr';
  if (CD_RE.test(s)) return 'cd';
  return '';
}

const fmt1 = (n) => (Math.round(n * 10) / 10).toFixed(1);

/**
 * 計算整套裝備的副詞條雙暴分（CV = 暴擊率 × 2 + 暴擊傷害）、雙暴總和與單件 CV。
 * 終末地裝備非隨機雙暴詞條，若總 CV 為 0 則不顯示雙暴分。
 */
export function summarizeRelics(relics, gameId) {
  const list = Array.isArray(relics) ? relics : [];
  let subCr = 0;
  let subCd = 0;
  let totalCr = 0;
  let totalCd = 0;
  let totalSpd = 0;
  let totalEr = 0;
  let totalEm = 0;
  let critUpgrades = 0;
  let highRollCount = 0;
  const perRelicCv = list.map((r) => {
    let cv = 0;
    if (r?.main) {
      const { num } = parseNum(r.main.value);
      const mk = critKind(r.main.label);
      if (mk === 'cr') totalCr += num;
      else if (mk === 'cd') totalCd += num;
      else if (SPD_RE.test(r.main.label)) totalSpd += num;
      else if (ER_RE.test(r.main.label)) totalEr += num;
      else if (EM_RE.test(r.main.label)) totalEm += num;
    }
    for (const s of r?.subs || []) {
      const { num } = parseNum(s.value);
      const k = critKind(s.label);
      if (s.rolls >= 4) highRollCount += 1;
      if (k === 'cr') {
        subCr += num;
        totalCr += num;
        cv += num * 2;
        if (s.rolls > 1) critUpgrades += s.rolls - 1;
      } else if (k === 'cd') {
        subCd += num;
        totalCd += num;
        cv += num;
        if (s.rolls > 1) critUpgrades += s.rolls - 1;
      } else if (SPD_RE.test(s.label)) totalSpd += num;
      else if (ER_RE.test(s.label)) totalEr += num;
      else if (EM_RE.test(s.label)) totalEm += num;
    }
    return Math.round(cv * 10) / 10;
  });
  const subCv = Math.round((subCr * 2 + subCd) * 10) / 10;
  const totalCv = Math.round((totalCr * 2 + totalCd) * 10) / 10;
  const showCv = gameId !== 'EFMI' && totalCv > 0;
  return {
    showCv,
    subCv,
    totalCv,
    subCr: Math.round(subCr * 10) / 10,
    subCd: Math.round(subCd * 10) / 10,
    totalCr: Math.round(totalCr * 10) / 10,
    totalCd: Math.round(totalCd * 10) / 10,
    totalSpd: Math.round(totalSpd * 10) / 10,
    totalEr: Math.round(totalEr * 10) / 10,
    totalEm: Math.round(totalEm * 10) / 10,
    critUpgrades,
    highRollCount,
    perRelicCv,
  };
}

/** 組合成方便貼到聊天室／社群的純文字配裝摘要 */
export function formatBuildSummary(c, gameId, summary = summarizeRelics(c?.relics, gameId)) {
  if (!c) return '';
  const head = [c.name, c.level ? `Lv.${c.level}` : '', c.badge && String(c.badge) !== '0' ? `(${c.badge})` : ''].filter(Boolean).join(' ');
  const lines = [head];
  if (c.weapon) {
    const w = [c.weapon.name, c.weapon.level ? `Lv.${c.weapon.level}` : '', c.weapon.refine || ''].filter(Boolean).join(' ');
    lines.push(`武器：${w}`);
  }
  if (c.sets?.length) {
    lines.push(`套裝：${c.sets.map((s) => `${s.name}×${s.n}`).join(' / ')}`);
  }
  if (summary.showCv) {
    const stats = [`副詞條雙暴分 ${fmt1(summary.subCv)} CV（含主詞條 ${fmt1(summary.totalCv)} CV）`, `裝備暴率 +${fmt1(summary.totalCr)}%`, `裝備暴傷 +${fmt1(summary.totalCd)}%`];
    if (summary.totalSpd > 0) stats.push(`速度 +${fmt1(summary.totalSpd)}`);
    if (summary.totalEm > 0) stats.push(`精通/擊破 +${fmt1(summary.totalEm)}`);
    lines.push(`彙總：${stats.join(' · ')}`);
  }
  for (let i = 0; i < (c.relics || []).length; i++) {
    const r = c.relics[i];
    const main = r.main ? `${r.main.label} ${r.main.value}` : '';
    const subs = (r.subs || []).map((s) => `${s.label} ${s.value}${s.rolls > 1 ? `(+${s.rolls - 1})` : ''}`).join(' / ');
    const cvTag = summary.showCv && summary.perRelicCv[i] > 0 ? ` [${fmt1(summary.perRelicCv[i])} CV]` : '';
    lines.push(`- ${r.slot}${r.level != null ? `+${r.level}` : ''}：${main}${cvTag}${subs ? ` ｜ ${subs}` : ''}`);
  }
  return lines.join('\n');
}

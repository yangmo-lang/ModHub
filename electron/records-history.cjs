// 戰績歷史：每次查詢把「有挑戰紀錄」的每一期存下來，下一期刷新後舊的還看得到，也能和上期比較
// 檔案 records-history.json：{ [gameId]: { [uid]: { [entryId]: snapshot } } }
const MAX_PER_KEY = 40; // 每種挑戰最多留幾期

/** 同一期的識別：挑戰種類 + 開始時間（沒有就用名稱） */
function entryId(ch) {
  const when = ch.begin || ch.name || '';
  return when ? `${ch.key}|${when}` : null;
}

/** 把這次查到的挑戰紀錄併進歷史（同一期以新的為準）；回傳新的整份歷史 */
function merge(hist, gameId, uid, challenges, savedAt = Date.now()) {
  const all = { ...(hist || {}) };
  const byUid = { ...(all[gameId] || {}) };
  const entries = { ...(byUid[uid] || {}) };
  for (const ch of challenges || []) {
    if (!ch?.hasData) continue;
    const id = entryId(ch);
    if (!id) continue;
    const { period, ...rest } = ch; // 「本期／上期」會隨時間改變，不存
    entries[id] = { ...rest, id, savedAt };
  }
  // 每種挑戰只留最近 MAX_PER_KEY 期
  const byKey = {};
  for (const e of Object.values(entries)) (byKey[e.key] = byKey[e.key] || []).push(e);
  for (const list of Object.values(byKey)) {
    list.sort(cmpNewest);
    for (const old of list.slice(MAX_PER_KEY)) delete entries[old.id];
  }
  byUid[uid] = entries;
  all[gameId] = byUid;
  return all;
}

function cmpNewest(a, b) {
  return String(b.begin || '').localeCompare(String(a.begin || '')) || (b.savedAt || 0) - (a.savedAt || 0);
}

/** 第一個數字（"36"、"12 / 12"、"S 評級 3" 都取得到）；「3 分 50 秒」換成秒 */
function num(v) {
  const time = /^(?:(\d+) 分 )?(\d+) 秒$/.exec(String(v ?? '').trim());
  if (time) return Number(time[1] || 0) * 60 + Number(time[2]);
  const m = /-?\d+(\.\d+)?/.exec(String(v ?? '').replace(/,/g, ''));
  return m ? Number(m[0]) : null;
}

/**
 * 某個 UID 的歷史，依挑戰分組、新的在前；每一期附上和前一期的差異（summary 每個數字欄位）
 * 回傳 [{ key, title, entries: [{ ...snapshot, diff: { label: +n } }] }]
 */
function list(hist, gameId, uid) {
  const entries = Object.values(hist?.[gameId]?.[uid] || {});
  const groups = new Map();
  for (const e of entries) {
    if (!groups.has(e.key)) groups.set(e.key, { key: e.key, title: e.title, entries: [] });
    groups.get(e.key).entries.push(e);
  }
  const out = [...groups.values()];
  for (const g of out) {
    g.entries.sort(cmpNewest);
    g.entries = g.entries.map((e, i) => {
      const prev = g.entries[i + 1];
      if (!prev) return { ...e, diff: null };
      const diff = {};
      for (const s of e.summary || []) {
        const a = num(s.value);
        const p = (prev.summary || []).find((x) => x.label === s.label);
        const b = p ? num(p.value) : null;
        if (a != null && b != null && a !== b) diff[s.label] = Math.round((a - b) * 100) / 100;
      }
      return { ...e, diff };
    });
  }
  return out;
}

module.exports = { merge, list, entryId, num, MAX_PER_KEY };

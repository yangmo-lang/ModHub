// 首頁總覽：一頁看所有遊戲的 MOD、可更新數、卡池剩餘時間、抽卡保底與自動每日
// 只讀各功能已存的快取（圖鑑 / 卡池、抽卡紀錄、檢查更新結果、設定），不連網，打開很快
const fs = require('node:fs');
const path = require('node:path');

const DAY = 86400000;

/**
 * 卡池快取 → 進行中與即將開始的卡池（依結束時間）
 * @param preview codex 快取的 preview（pools: [{ type, name, start, end, items }]）
 */
function currentPools(preview, now = Date.now(), limit = 4) {
  const pools = (preview?.pools || []).filter((p) => p && p.end && p.end > now && !p.unannounced);
  const live = pools.filter((p) => !p.start || p.start <= now).sort((a, b) => a.end - b.end);
  const next = pools.filter((p) => p.start && p.start > now).sort((a, b) => a.start - b.start);
  const brief = (p, upcoming) => ({
    type: p.type || '卡池',
    name: p.name || '',
    start: p.start || null,
    end: p.end,
    upcoming,
    daysLeft: upcoming ? null : Math.max(0, Math.ceil((p.end - now) / DAY)),
    ...(!upcoming && p.end - now < DAY && { hoursLeft: Math.ceil((p.end - now) / 3600000) }),
    items: (p.items || []).filter((x) => x.up !== false).slice(0, 4).map((x) => ({ name: x.name, icon: x.icon || null })),
  });
  return [...live.map((p) => brief(p, false)), ...next.map((p) => brief(p, true))].slice(0, limit);
}

/** 讀圖鑑快取（不存在就 null） */
function readCodexCache(userDataDir, gameId) {
  try {
    const d = JSON.parse(fs.readFileSync(path.join(userDataDir, 'codex', `${gameId}.json`), 'utf8'));
    // 卡池來源讀不到時留著上次的：時間以卡池真正讀到的那次為準
    return d?.preview?.poolsAt === undefined ? d : { ...d, fetchedAt: d.preview.poolsAt };
  } catch { return null; }
}

/** 抽卡統計 → 總覽要的保底資訊 */
function gachaBrief(view) {
  if (!view) return null;
  return {
    uid: view.account?.uid || view.account?.id || '',
    nickname: view.account?.nickname || view.account?.name || '',
    updatedAt: view.updatedAt || null,
    total: view.summary?.total || 0,
    pools: (view.summary?.pools || [])
      .filter((p) => p.pityMax && p.total > 0)
      .map((p) => ({ label: p.label, pity: p.pity, pityMax: p.pityMax, banner: p.banner ? { paid: p.banner.paid, max: p.banner.max } : null })),
  };
}

// 自動每日：工具名稱、設定鍵（定時開關、時間、上次定時執行的日期鍵）
const DAILY = {
  SRMI: { tool: '三月七小助手', ran: 'm7aLastRunDate', enabled: 'm7aScheduleEnabled', time: 'm7aScheduleTime', last: 'm7aLastScheduleKey', defTime: '05:30' },
  ZZMI: { tool: '一條龍', ran: 'odLastRunDate', enabled: 'odScheduleEnabled', time: 'odScheduleTime', last: 'odLastScheduleKey', defTime: '04:30' },
  EFMI: { tool: 'MaaEnd', ran: 'meLastRunDate', enabled: 'meScheduleEnabled', time: 'meScheduleTime', last: 'meLastScheduleKey', defTime: '05:00' },
};

/** @param result daily-result.cjs 的上次執行結果（三套自動每日工具各自讀紀錄）；只留總覽要顯示的數字 */
function dailyBrief(gameId, settings = {}, result = null, ready = false, takeover = null) {
  const d = DAILY[gameId];
  if (!d) return null;
  // 工具中途被關掉時紀錄會停在「執行中」：沒有在監看就是沒跑完
  const notrun = (result?.tasks || []).filter((t) => t.status === 'notrun' || (t.status === 'running' && !result.watching)).length;
  return {
    ...(result && { result: { startedAt: result.startedAt, ok: result.ok, fail: result.fail, notrun, none: Boolean(result.none), running: Boolean(result.watching || result.retrying), ...(result.fail > 0 && result.failed?.length && { failed: result.failed }), ...(result.cause?.short && { note: result.cause.short }), ...(result.lowActivity && { hint: '活躍度不滿 100' }) } }),
    tool: d.tool,
    ...(ready && { ready: true }), // 工具裝好了，可以從總覽直接執行
    scheduled: Boolean(settings[d.enabled]),
    time: settings[d.time] || d.defTime,
    lastRunDate: settings[d.ran] || '', // 最近一次由 ModHub 啟動的日期（含手動）
    ...(Number(settings[d.ran.replace('Date', 'At')]) > 0 && { lastRunAt: Number(settings[d.ran.replace('Date', 'At')]) }), // 用時間才分得出凌晨 4 點前後
    lastKey: settings[d.last] || '', // 例如「2026-12-05 04:30」：上次依定時執行的日期與時間
    // 被依序定時接手：顯示的時間和「有沒有定時」要照依序的
    ...(takeover && { scheduled: true, time: takeover.time, lastKey: settings.chainLastScheduleKey || '', chain: takeover.position }),
  };
}

/** 讀戰績快取 records.json（不存在或格式壞掉就當作沒有，不能讓總覽失敗） */
function readRecords(userDataDir) {
  try {
    const all = JSON.parse(fs.readFileSync(path.join(userDataDir, 'records.json'), 'utf8'));
    return all && typeof all === 'object' ? all : {};
  } catch { return {}; }
}

/** 和 src/Records.jsx 的 parseWhen 相同：戰績裡的時間字串 → Date；看不懂回 null */
function parseWhen(s) {
  const m = String(s || '').match(/(\d{4})[/-](\d{1,2})[/-](\d{1,2})(?:\s+(\d{1,2}):(\d{2}))?/);
  return m ? new Date(+m[1], +m[2] - 1, +m[3], +(m[4] || 0), +(m[5] || 0)) : null;
}

/**
 * 戰績快取 → 本期深淵類挑戰剩多久、打了沒
 * 只挑總覽要顯示的欄位，UID、暱稱、隊伍都不帶出去
 * @param record records.json 裡某款遊戲的物件
 */
function challengeBrief(record, now = Date.now()) {
  const items = [];
  for (const c of Array.isArray(record?.challenges) ? record.challenges : []) {
    if (c?.period !== '本期' || items.some((x) => x.key === c.key)) continue;
    const end = parseWhen(c.end)?.getTime();
    if (!end) continue;
    const left = end - now;
    const first = (Array.isArray(c.summary) ? c.summary : []).find((s) => s?.value);
    items.push({
      key: c.key,
      title: String(c.title || c.key || ''),
      end,
      daysLeft: Math.max(0, Math.ceil(left / DAY)),
      // 不到一天改用小時，「剩 1 天」會讓人以為明天還打得到
      ...(left > 0 && left < DAY && { hoursLeft: Math.ceil(left / 3600000) }),
      state: left <= 0 ? 'ended' : c.hasData ? 'done' : 'todo',
      highlight: first ? [first.label, first.value].filter(Boolean).join(' ') : '',
    });
  }
  return items.length ? { fetchedAt: record.fetchedAt || null, items } : null;
}

module.exports = { currentPools, readCodexCache, gachaBrief, dailyBrief, readRecords, challengeBrief, DAILY };

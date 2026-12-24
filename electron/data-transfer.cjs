// 設定與資料的匯出 / 匯入：換電腦或重灌時，一個 JSON 檔帶走設定、預設組合、角色手動對應、抽卡紀錄、養成計畫、
// 戰績歷史、線上收藏與追蹤作者、兌換碼紀錄、MOD 停用時間、藍圖轉換紀錄
// 不帶走：Nexus 金鑰（用 Windows 加密，只在這台電腦解得開）、背景圖、登入狀態、各種快取（見 NOT_TRANSFERRED）
// 匯入前先把會被改到的檔案複製到 <userData>/import-backups/<時間>/，匯入是「合併」不是整個取代
const fs = require('node:fs');
const path = require('node:path');
const stats = require('./gacha/stats.cjs');

const FORMAT = 1;
const SECTIONS = ['settings', 'presets', 'manualMap', 'tags', 'gacha', 'planner', 'recordsHistory', 'onlineFavs', 'hoyoCodes', 'modUsage', 'bpHistory'];
const SECTION_LABEL = {
  settings: '設定', presets: '預設組合', manualMap: '角色手動對應', tags: 'MOD 標籤與備註', gacha: '抽卡紀錄', planner: '養成計畫',
  recordsHistory: '戰績歷史', onlineFavs: '線上收藏與追蹤作者', hoyoCodes: '兌換碼紀錄', modUsage: 'MOD 停用時間（封存用）', bpHistory: '藍圖轉換紀錄',
};
// userData 裡的 JSON 檔：要嘛會被匯出（TRANSFERRED），要嘛刻意不帶走（NOT_TRANSFERRED）。
// 新增存檔時兩邊都要想一下（test/data-transfer.test.cjs 會掃描 electron/ 裡的檔名，沒歸類就失敗）
const TRANSFERRED = ['settings.json', 'presets.json', 'mod-tags.json', 'plans.json', 'records-history.json', 'online-favs.json', 'hoyo-daily.json', 'mod-usage.json', 'conversions.json'];
const NOT_TRANSFERRED = {
  'records.json': '最近一次查到的戰績，重新查詢就有',
  'window-state.json': '這台電腦的視窗大小與位置',
  'record-signatures.json': '專武對照快取',
  'mod-updates.json': 'MOD 檢查更新的結果，重新檢查就有',
  'download-jobs.json': '下載清單與暫存檔的對應，暫存檔只在這台電腦',
  'hoyo-notes-cache.json': '即時便籤快取',
  'characters.json': '角色資料快取',
  'en-names.json': '終末地英文名快取',
  'endfield.json': '藍圖庫快取',
  'pools.json': '卡池資料快取',
  'bannerhistory.json': '卡池時間表快取',
  'online-list-cache.json': '線上列表快取',
  'endfield-icons.json': '終末地圖示快取',
};
// 名字像 userData 存檔，但其實是讀別的程式的檔案
const IGNORED_NAMES = ['character-config.json', 'installs.json'];
const GAME_ID = /^[A-Z]{4}$/;
// 存資料夾路徑的設定鍵：xxmiRoot、qaqRoot、effGameDir、odRoot、meRoot、m7aRoot、screenshotDir
const PATH_KEY = /(Root|Dir)$/;

const readJson = (file, fallback) => { try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return fallback; } };
const writeJson = (file, data, space) => {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(`${file}.tmp`, JSON.stringify(data, null, space));
  fs.renameSync(`${file}.tmp`, file);
};
const isObj = (v) => v && typeof v === 'object' && !Array.isArray(v);
const accountFile = (id) => `${String(id).replace(/[^\w.-]/g, '_')}.json`;

const files = (ud) => ({
  settings: path.join(ud, 'settings.json'),
  presets: path.join(ud, 'presets.json'),
  tags: path.join(ud, 'mod-tags.json'),
  plans: path.join(ud, 'planner', 'plans.json'),
  gacha: path.join(ud, 'gacha'),
  recordsHistory: path.join(ud, 'records-history.json'),
  onlineFavs: path.join(ud, 'online-favs.json'),
  hoyo: path.join(ud, 'hoyo-daily.json'),
  modUsage: path.join(ud, 'mod-usage.json'),
  bpHistory: path.join(ud, 'blueprints', 'conversions.json'),
});
const asObj = (v) => (isObj(v) ? v : {});
const asArr = (v) => (Array.isArray(v) ? v : []);

function readGacha(dir) {
  const out = {};
  let games = [];
  try { games = fs.readdirSync(dir).filter((g) => GAME_ID.test(g)); } catch { return out; }
  for (const g of games) {
    let list = [];
    try { list = fs.readdirSync(path.join(dir, g)).filter((f) => f.endsWith('.json')); } catch {}
    const accounts = list.map((f) => readJson(path.join(dir, g, f), null)).filter((d) => d && d.account && Array.isArray(d.records));
    if (accounts.length) out[g] = accounts;
  }
  return out;
}

/**
 * 產生匯出內容
 * @param settingKeys 可以帶走的設定鍵（和介面能改的設定相同）
 */
function buildExport(userDataDir, settings, { settingKeys, version = '', now = Date.now() } = {}) {
  const f = files(userDataDir);
  const keys = new Set(settingKeys || []);
  return {
    app: 'ModHub',
    format: FORMAT,
    version,
    exportedAt: new Date(now).toISOString(),
    settings: Object.fromEntries(Object.entries(settings || {}).filter(([k]) => keys.has(k))),
    manualMap: settings?.manualMap || {},
    presets: readJson(f.presets, {}),
    tags: readJson(f.tags, {}),
    gacha: readGacha(f.gacha),
    planner: readJson(f.plans, {}),
    recordsHistory: asObj(readJson(f.recordsHistory, {})),
    onlineFavs: (() => { const j = asObj(readJson(f.onlineFavs, {})); return { mods: asArr(j.mods), authors: asArr(j.authors) }; })(),
    hoyoCodes: asObj(asObj(readJson(f.hoyo, {})).codes),
    modUsage: asObj(readJson(f.modUsage, {})),
    bpHistory: asArr(readJson(f.bpHistory, [])),
  };
}

/** 檢查格式，不對就丟錯 */
function validate(data) {
  if (!isObj(data) || data.app !== 'ModHub') throw new Error('這不是 ModHub 匯出的檔案');
  if (data.format !== FORMAT) throw new Error(`不支援的檔案格式版本（${data.format}），請更新 ModHub`);
  return data;
}

/** 巢狀物件第 depth 層有幾個鍵（例如 { game: { uid: { id: x } } } 第 3 層） */
function nested(o, depth) {
  if (!isObj(o)) return 0;
  if (depth <= 1) return Object.keys(o).length;
  return Object.values(o).reduce((s, v) => s + nested(v, depth - 1), 0);
}

/** 每一區有多少東西（給匯入前的確認畫面） */
function summarize(data) {
  const count = (o) => Object.values(o || {}).reduce((s, v) => s + (Array.isArray(v) ? v.length : isObj(v) ? Object.keys(v).length : 0), 0);
  const gacha = Object.values(data.gacha || {}).flat();
  const plans = Object.values(data.planner || {}).reduce((s, p) => s + (Array.isArray(p?.entries) ? p.entries.length : 0), 0);
  return {
    settings: { count: Object.keys(data.settings || {}).length, text: `${Object.keys(data.settings || {}).length} 項` },
    presets: { count: count(data.presets), text: `${count(data.presets)} 個組合` },
    manualMap: { count: count(data.manualMap), text: `${count(data.manualMap)} 筆` },
    tags: { count: count(data.tags), text: `${count(data.tags)} 個 MOD` },
    gacha: { count: gacha.length, text: `${gacha.length} 個帳號、${gacha.reduce((s, a) => s + (a.records?.length || 0), 0)} 筆紀錄` },
    planner: { count: plans, text: `${plans} 個養成目標` },
    recordsHistory: (() => { const n = nested(data.recordsHistory, 3); return { count: n, text: `${n} 期挑戰紀錄` }; })(),
    onlineFavs: (() => {
      const m = asArr(data.onlineFavs?.mods).length; const a = asArr(data.onlineFavs?.authors).length;
      return { count: m + a, text: `${m} 個 MOD、${a} 位作者` };
    })(),
    hoyoCodes: (() => { const n = nested(data.hoyoCodes, 2); return { count: n, text: `${n} 個兌換碼` }; })(),
    modUsage: (() => { const n = nested(data.modUsage, 2); return { count: n, text: `${n} 個 MOD` }; })(),
    bpHistory: { count: asArr(data.bpHistory).length, text: `${asArr(data.bpHistory).length} 筆` },
  };
}

function backupBeforeImport(userDataDir, now) {
  const f = files(userDataDir);
  const stamp = new Date(now).toISOString().replace(/[:.]/g, '-');
  const dir = path.join(userDataDir, 'import-backups', stamp);
  const copy = (src, rel) => {
    if (!fs.existsSync(src)) return;
    fs.cpSync(src, path.join(dir, rel), { recursive: true });
  };
  copy(f.settings, 'settings.json');
  copy(f.presets, 'presets.json');
  copy(f.tags, 'mod-tags.json');
  copy(f.plans, path.join('planner', 'plans.json'));
  copy(f.recordsHistory, 'records-history.json');
  copy(f.onlineFavs, 'online-favs.json');
  copy(f.hoyo, 'hoyo-daily.json');
  copy(f.modUsage, 'mod-usage.json');
  copy(f.bpHistory, path.join('blueprints', 'conversions.json'));
  for (const g of fs.existsSync(f.gacha) ? fs.readdirSync(f.gacha).filter((x) => GAME_ID.test(x)) : []) copy(path.join(f.gacha, g), path.join('gacha', g));
  return dir;
}

/**
 * 匯入（合併）：
 * - 設定：只收 settingKeys 裡的鍵，覆蓋目前的值
 * - 預設組合：依組合 id 合併（同 id 用匯入的）
 * - 角色手動對應、MOD 標籤：依資料夾 / MOD 合併（同一個用匯入的）
 * - 抽卡紀錄：同帳號依紀錄 id 合併，不會少紀錄
 * - 養成計畫：依遊戲取代（匯入檔有的遊戲才換）
 * - 戰績歷史、兌換碼：依遊戲 / 帳號 / 每一期（每個碼）合併
 * - 線上收藏：依 MOD（遊戲＋來源＋id）、作者 id 合併，這台電腦已有的保留
 * - MOD 停用時間：同一個 MOD 留比較早的時間
 * - 藍圖轉換紀錄：依轉換 id 合併，新的在前
 * @returns { settings: 新設定, backupDir, done: [區塊], skipped: [這台電腦上不存在、沒有匯入的路徑設定] }
 */
function applyImport(userDataDir, settings, data, sections, { settingKeys, now = Date.now(), pathExists = fs.existsSync } = {}) {
  validate(data);
  const want = new Set((sections || SECTIONS).filter((s) => SECTIONS.includes(s)));
  const f = files(userDataDir);
  const backupDir = backupBeforeImport(userDataDir, now);
  let next = { ...settings };
  const done = [];

  const skipped = [];
  if (want.has('settings') && isObj(data.settings)) {
    const keys = new Set(settingKeys || []);
    const incoming = Object.entries(data.settings).filter(([k]) => keys.has(k)).filter(([k, v]) => {
      // 資料夾路徑（xxmiRoot、odRoot、screenshotDir…）是舊電腦的：這台電腦上不存在就不帶過來，
      // 不然使用者名稱或磁碟不同時會蓋掉這台電腦正確的設定、找不到 Mods
      if (!PATH_KEY.test(k) || !v) return true;
      if (pathExists(String(v))) return true;
      skipped.push(k);
      return false;
    });
    next = { ...next, ...Object.fromEntries(incoming) };
    done.push('settings');
  }
  if (want.has('manualMap') && isObj(data.manualMap)) {
    const all = { ...(next.manualMap || {}) };
    for (const [g, map] of Object.entries(data.manualMap)) {
      if (GAME_ID.test(g) && isObj(map)) all[g] = { ...(all[g] || {}), ...map };
    }
    next.manualMap = all;
    done.push('manualMap');
  }
  if (want.has('presets') && isObj(data.presets)) {
    const all = readJson(f.presets, {}) || {};
    for (const [g, list] of Object.entries(data.presets)) {
      if (!GAME_ID.test(g) || !Array.isArray(list)) continue;
      const byId = new Map((all[g] || []).map((p) => [p.id, p]));
      for (const p of list) if (p && p.id && Array.isArray(p.enabled)) byId.set(p.id, p);
      all[g] = [...byId.values()];
    }
    writeJson(f.presets, all, 1);
    done.push('presets');
  }
  if (want.has('tags') && isObj(data.tags)) {
    const all = readJson(f.tags, {}) || {};
    for (const [g, map] of Object.entries(data.tags)) {
      if (GAME_ID.test(g) && isObj(map)) all[g] = { ...(all[g] || {}), ...map };
    }
    writeJson(f.tags, all, 1);
    done.push('tags');
  }
  if (want.has('gacha') && isObj(data.gacha)) {
    for (const [g, list] of Object.entries(data.gacha)) {
      if (!GAME_ID.test(g) || !Array.isArray(list)) continue;
      for (const acc of list) {
        if (!acc?.account?.id || !Array.isArray(acc.records)) continue;
        const file = path.join(f.gacha, g, accountFile(acc.account.id));
        const old = readJson(file, null);
        writeJson(file, {
          ...old,
          ...acc,
          account: { ...old?.account, ...acc.account },
          updatedAt: Math.max(old?.updatedAt || 0, acc.updatedAt || 0) || now,
          records: stats.mergeRecords(old?.records, acc.records),
        });
      }
    }
    done.push('gacha');
  }
  if (want.has('planner') && isObj(data.planner)) {
    const all = readJson(f.plans, {}) || {};
    // 空的計畫（清空過目標後留下的 { entries: [], inventory: {} }）不要蓋掉這台電腦的計畫
    const isEmptyPlan = (p) => !(Array.isArray(p.entries) && p.entries.length) && !(isObj(p.inventory) && Object.values(p.inventory).some((n) => Number(n) > 0));
    for (const [g, plan] of Object.entries(data.planner)) if (GAME_ID.test(g) && isObj(plan) && !isEmptyPlan(plan)) all[g] = plan;
    writeJson(f.plans, all, 1);
    done.push('planner');
  }
  if (want.has('recordsHistory') && isObj(data.recordsHistory)) {
    const all = asObj(readJson(f.recordsHistory, {}));
    for (const [g, byUid] of Object.entries(data.recordsHistory)) {
      if (!GAME_ID.test(g) || !isObj(byUid)) continue;
      const cur = { ...asObj(all[g]) };
      for (const [uid, entries] of Object.entries(byUid)) if (isObj(entries)) cur[uid] = { ...asObj(cur[uid]), ...entries };
      all[g] = cur;
    }
    writeJson(f.recordsHistory, all);
    done.push('recordsHistory');
  }
  if (want.has('onlineFavs') && isObj(data.onlineFavs)) {
    const cur = asObj(readJson(f.onlineFavs, {}));
    const modKey = (m) => `${m.gameId}:${m.source}:${m.id}`;
    const mods = asArr(cur.mods);
    const seen = new Set(mods.map(modKey));
    for (const m of asArr(data.onlineFavs.mods)) if (isObj(m) && m.id && !seen.has(modKey(m))) { mods.push(m); seen.add(modKey(m)); }
    const authors = asArr(cur.authors);
    const ids = new Set(authors.map((a) => String(a.id)));
    for (const a of asArr(data.onlineFavs.authors)) if (isObj(a) && a.id && !ids.has(String(a.id))) { authors.push(a); ids.add(String(a.id)); }
    writeJson(f.onlineFavs, { ...cur, mods, authors }, 1);
    done.push('onlineFavs');
  }
  if (want.has('hoyoCodes') && isObj(data.hoyoCodes)) {
    const st = asObj(readJson(f.hoyo, {}));
    const codes = { ...asObj(st.codes) };
    for (const [k, used] of Object.entries(data.hoyoCodes)) if (isObj(used)) codes[k] = { ...asObj(codes[k]), ...used };
    writeJson(f.hoyo, { ...st, codes });
    done.push('hoyoCodes');
  }
  if (want.has('modUsage') && isObj(data.modUsage)) {
    const all = asObj(readJson(f.modUsage, {}));
    for (const [g, map] of Object.entries(data.modUsage)) {
      if (!GAME_ID.test(g) || !isObj(map)) continue;
      const cur = { ...asObj(all[g]) };
      for (const [k, at] of Object.entries(map)) if (Number(at) > 0) cur[k] = cur[k] ? Math.min(cur[k], Number(at)) : Number(at);
      all[g] = cur;
    }
    writeJson(f.modUsage, all);
    done.push('modUsage');
  }
  if (want.has('bpHistory') && Array.isArray(data.bpHistory)) {
    const cur = asArr(readJson(f.bpHistory, []));
    const ids = new Set(cur.map((x) => x?.id));
    const merged = [...cur, ...data.bpHistory.filter((x) => isObj(x) && x.id && !ids.has(x.id))];
    merged.sort((a, b) => (Number(b?.createdAt) || 0) - (Number(a?.createdAt) || 0));
    writeJson(f.bpHistory, merged.slice(0, 50));
    done.push('bpHistory');
  }
  return { settings: next, backupDir, done, skipped };
}

module.exports = { FORMAT, SECTIONS, SECTION_LABEL, TRANSFERRED, NOT_TRANSFERRED, IGNORED_NAMES, buildExport, validate, summarize, applyImport };

// 設定與資料的匯出 / 匯入：換電腦或重灌時，一個 JSON 檔帶走設定、預設組合、角色手動對應、抽卡紀錄與養成計畫
// 不帶走：Nexus 金鑰（用 Windows 加密，只在這台電腦解得開）、背景圖、登入狀態、各種快取
// 匯入前先把會被改到的檔案複製到 <userData>/import-backups/<時間>/，匯入是「合併」不是整個取代
const fs = require('node:fs');
const path = require('node:path');
const stats = require('./gacha/stats.cjs');

const FORMAT = 1;
const SECTIONS = ['settings', 'presets', 'manualMap', 'tags', 'gacha', 'planner'];
const SECTION_LABEL = { settings: '設定', presets: '預設組合', manualMap: '角色手動對應', tags: 'MOD 標籤與備註', gacha: '抽卡紀錄', planner: '養成計畫' };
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
});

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
  };
}

/** 檢查格式，不對就丟錯 */
function validate(data) {
  if (!isObj(data) || data.app !== 'ModHub') throw new Error('這不是 ModHub 匯出的檔案');
  if (data.format !== FORMAT) throw new Error(`不支援的檔案格式版本（${data.format}），請更新 ModHub`);
  return data;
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
  return { settings: next, backupDir, done, skipped };
}

module.exports = { FORMAT, SECTIONS, SECTION_LABEL, buildExport, validate, summarize, applyImport };

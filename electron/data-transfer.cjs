// 設定與資料的匯出 / 匯入：換電腦或重灌時，一個 JSON 檔帶走設定、預設組合、角色手動對應、抽卡紀錄、養成計畫、
// 戰績歷史、線上收藏與追蹤作者、兌換碼紀錄、MOD 停用時間、藍圖轉換紀錄，以及介面存在 localStorage 的藍圖收藏、抽卡規劃與配隊
// 不帶走：Nexus 金鑰（用 Windows 加密，只在這台電腦解得開）、背景圖、自訂角色圖（char-art）、登入狀態、各種快取（見 NOT_TRANSFERRED）
// 匯入前先把會被改到的檔案複製到 <userData>/import-backups/<時間>/，匯入是「合併」不是整個取代
const fs = require('node:fs');
const path = require('node:path');
const store = require('./json-store.cjs');
const stats = require('./gacha/stats.cjs');
const lcx = require('./gacha/lcx.cjs');
const { copyTree } = require('./installer.cjs');
const { merge: mergePlayer } = require('./showcase-main.cjs');

const FORMAT = 1;
const { BACKUP_ID } = require('./presets.cjs');

const SECTIONS = ['settings', 'automation', 'presets', 'manualMap', 'tags', 'gacha', 'planner', 'recordsHistory', 'showcaseSaved', 'onlineFavs', 'hoyoCodes', 'modUsage', 'bpHistory', 'localData'];
const SECTION_LABEL = {
  settings: '設定', automation: '工具位置與定時', presets: '預設組合', manualMap: '角色手動對應', tags: 'MOD 標籤與備註', gacha: '抽卡紀錄', planner: '養成計畫',
  recordsHistory: '戰績歷史', showcaseSaved: '保存的展示櫃', onlineFavs: '線上收藏與追蹤作者', hoyoCodes: '兌換碼紀錄', modUsage: 'MOD 停用時間（封存用）', bpHistory: '藍圖轉換紀錄', localData: '藍圖收藏、抽卡規劃與配隊',
};
// 介面的 localStorage：只帶使用者自己累積或輸入的資料（白名單）。新增鍵時兩邊要選一邊，測試會掃 src/
const BP_FAVS = 'modhub.blueprint.favs';
const BP_SAVED = 'modhub.blueprint.saved';
const TEAMS = 'modhub.teams.';
const LOCAL_CARRIED = [
  BP_FAVS, // 一個個按 ☆ 收藏的藍圖
  BP_SAVED, // 跨來源個人藍圖收藏庫（含自訂名稱、標籤、備註）
  /^modhub\.gachaPlan\.[A-Z]{4}$/, // 抽卡規劃自己填的抽數、貨幣、目標數（鍵名只有遊戲代號，沒有 UID）
  /^modhub\.gachaTwd\.[A-Z]{4}$/, // 自己填的每抽台幣單價
  /^modhub\.gachaRes\.[A-Z]{4}$/, // 角色圖上自己填的抽卡資源數量
  /^modhub\.teams\.[A-Z]{4}$/, // 自己組的配隊
];
// 不帶走：都是介面狀態，重按一次就回來，有些還綁這台電腦
const LOCAL_NOT_CARRIED = {
  'modhub.view': '上次停在哪個分頁',
  'modhub.video': '攻略影片視窗上次看的網頁',
  'modhub.installLater': '這台電腦下載清單裡按過稍後的工作',
  'modhub.efmiLoader': '終末地用哪個載入器，看這台電腦裝了什麼',
  'modhub.sidebar': '側欄排序與篩選',
  'modhub.cardDensity': 'MOD 卡片大小',
  'modhub.model.original': '3D 預覽要不要下載原版部位，看這台電腦的網路與空間',
  'modhub.autoTranslate': '線上頁自動翻譯開關',
  'modhub.hideInstalled': '線上頁隱藏已安裝開關',
  'modhub.redeemGame': '兌換碼視窗上次選的遊戲',
  'modhub.overlayView': '遊戲內面板的檢視方式',
  'modhub.overlayMode': '遊戲內面板停在 MOD 或地圖',
  'modhub.blueprint.server': '藍圖庫停在哪個伺服器',
  'modhub.paletteRecent': '指令面板最近使用紀錄',
  'modhub.modSort': '本機 MOD 卡片排序方式',
  'modhub.installDisableOthers': '安裝 MOD 時預設停用同分類其他 MOD',
  'modhub.blueprint.mode': '藍圖分頁停在哪一邊',
  'modhub.blueprint.site': '藍圖分頁上次看的網站',
  'modhub.blueprint.autoClip': '藍圖網站自動偵測剪貼簿藍圖碼開關',
  'modhub.pageTranslate': '藍圖網站翻譯網頁開關',
  'modhub.blueprint.autoAdd': '藍圖網站複製後自動加入匯入清單開關',
  'modhub.siteZoom': '內嵌地圖與藍圖網站的縮放比例',
  'modhub.blueprint.importList': '藍圖「匯入遊戲」的暫時清單',
  'modhub.bpconv.route': '跨服轉換上次選的方向',
  'modhub.recordsBanner': '角色圖的顯示選項',
  'modhub.recordsSort': '戰績角色排序方式',
  'modhub.prelaunchSeen': '這台電腦上已經提醒過的啟動前問題',
  'modhub.videoRecent': '攻略影片視窗最近看過的影片紀錄',
  'modhub.videoRate': '攻略影片視窗上次選的播放倍速',
  'modhub.daily.compact.me': '終末地自動每日環境設定是否收合',
  'modhub.daily.compact.m7a': '星鐵自動每日環境設定是否收合',
  'modhub.daily.compact.od': '絕區零自動每日環境設定是否收合',
};
const carried = (key) => LOCAL_CARRIED.some((p) => (typeof p === 'string' ? p === key : p.test(key)));
const LOCAL_VALUE_MAX = 200 * 1024;
const LOCAL_TOTAL_MAX = 512 * 1024;
// userData 裡的 JSON 檔：要嘛會被匯出（TRANSFERRED），要嘛刻意不帶走（NOT_TRANSFERRED）。
// 新增存檔時兩邊都要想一下（test/data-transfer.test.cjs 會掃描 electron/ 裡的檔名，沒歸類就失敗）
const TRANSFERRED = ['settings.json', 'presets.json', 'mod-tags.json', 'plans.json', 'records-history.json', 'showcase-saved.json', 'online-favs.json', 'hoyo-daily.json', 'mod-usage.json', 'conversions.json', 'pools.json'];
const NOT_TRANSFERRED = {
  'records.json': '最近一次查到的戰績，重新查詢就有',
  'showcase.json': '展示櫃查詢的快取',
  'window-state.json': '這台電腦的視窗大小與位置',
  'video-window.json': '這台電腦上攻略影片視窗的大小、位置與快捷鍵',
  'record-signatures.json': '專武對照快取',
  'relic-sets.json': '星鐵遺器套裝名稱快取',
  'mod-updates.json': 'MOD 檢查更新的結果，重新檢查就有',
  'shader-fixes.json': '放進這台電腦 ShaderFixes 的檔案',
  'download-jobs.json': '下載清單與暫存檔的對應，暫存檔只在這台電腦',
  'hoyo-notes-cache.json': '即時便籤快取',
  'reminders.json': '這台電腦已經跳過的提醒',
  'characters.json': '角色資料快取',
  'en-names.json': '終末地英文名快取',
  'endfield.json': '藍圖庫快取',
  'bannerhistory.json': '卡池時間表快取',
  'online-list-cache.json': '線上列表快取',
  'version.json': '離線翻譯模型的版本（在新電腦重新下載）',
  'endfield-icons.json': '終末地圖示快取',
  'preview-endfield.json': '終末地預覽幹員快取',
  'essence.json': '武器基質詞條快取',
};
// 名字像 userData 存檔，但其實是讀別的程式的檔案，或放在匯入前備份裡的
const IGNORED_NAMES = ['local-data.json', 'character-config.json', 'installs.json', 'weapons_output.json', 'skill_pools.json', 'locations.json', 'matcher_config.json'];
const GAME_ID = /^[A-Z]{4}$/;
// 存資料夾路徑的設定鍵：xxmiRoot、qaqRoot、effGameDir、odRoot、meRoot、m7aRoot、screenshotDir
const PATH_KEY = /(Root|Dir)$/;
// 決定「會自動執行哪個程式」的設定：從設定裡分出來單獨勾選，並把內容列給使用者看。
// 別人給的檔案可以把資料夾指到另一個程式再打開定時，時間到就會用系統管理員權限執行
const AUTOMATION_LABEL = {
  xxmiRoot: 'XXMI Launcher 資料夾', qaqRoot: 'QAQ Manager 資料夾', effGameDir: '終末地遊戲資料夾', screenshotDir: '截圖資料夾',
  m7aRoot: '三月七小助手資料夾', odRoot: '絕區零一條龍資料夾', meRoot: 'MaaEnd 資料夾',
  m7aScheduleEnabled: '三月七小助手定時', odScheduleEnabled: '絕區零一條龍定時', meScheduleEnabled: '終末地 MaaEnd 定時', chainScheduleEnabled: '依序執行自動每日定時',
  openAtLogin: '開機自動啟動 ModHub', dailyCatchUp: '錯過定時會補跑',
};
const isAutomation = (k) => PATH_KEY.test(k) || k in AUTOMATION_LABEL;
const isNetworkPath = (p) => /^[\\/]{2}/.test(String(p).trim());

// 和各功能用同一套讀寫：壞檔會另存並用備份，暫時讀不到就丟錯（當成空的會匯出漏資料、匯入時蓋掉原本的）
const readJson = (file, fallback) => store.readJson(file, fallback);
const writeJson = (file, data, space) => store.writeJson(file, data, { space, backup: true });
const isObj = (v) => v && typeof v === 'object' && !Array.isArray(v);
const accountFile = (id) => `${String(id).replace(/[^\w.-]/g, '_')}.json`;

const files = (ud) => ({
  settings: path.join(ud, 'settings.json'),
  presets: path.join(ud, 'presets.json'),
  tags: path.join(ud, 'mod-tags.json'),
  plans: path.join(ud, 'planner', 'plans.json'),
  gacha: path.join(ud, 'gacha'),
  efPools: path.join(ud, 'gacha', 'EFMI', '_meta', 'pools.json'), // 終末地舊卡池的 UP：官方之後查不到，換電腦要一起帶走
  recordsHistory: path.join(ud, 'records-history.json'),
  showcaseSaved: path.join(ud, 'showcase-saved.json'),
  showcaseRecent: path.join(ud, 'showcase.json'),
  onlineFavs: path.join(ud, 'online-favs.json'),
  hoyo: path.join(ud, 'hoyo-daily.json'),
  modUsage: path.join(ud, 'mod-usage.json'),
  bpHistory: path.join(ud, 'blueprints', 'conversions.json'),
});
const asObj = (v) => (isObj(v) ? v : {});
/** 兩邊都有時間才比得出先後 */
const laterThan = (a, b) => Number(a) > 0 && Number(b) > 0 && Number(a) > Number(b);
const pickLater = (mine, other, key) => (!mine || laterThan(other?.[key], mine[key]) ? other : mine);
const asArr = (v) => (Array.isArray(v) ? v : []);

/** 一個鍵的內容整理成介面讀得懂的樣子；格式不對回傳 null */
function cleanLocalValue(key, value) {
  let v;
  try { v = JSON.parse(value); } catch { return null; }
  if (key === BP_FAVS) return Array.isArray(v) ? JSON.stringify([...new Set(v.filter((x) => typeof x === 'string'))]) : null;
  if (key === BP_SAVED) {
    if (!Array.isArray(v)) return null;
    const seen = new Set();
    const out = [];
    for (const x of v) {
      if (!isObj(x) || typeof x.code !== 'string' || !x.code.trim() || seen.has(x.code.trim())) continue;
      const code = x.code.trim().slice(0, 64);
      seen.add(code);
      out.push({
        code,
        label: typeof x.label === 'string' ? x.label.trim().slice(0, 80) : '',
        tag: typeof x.tag === 'string' ? x.tag.trim().slice(0, 32) : '',
        note: typeof x.note === 'string' ? x.note.trim().slice(0, 200) : '',
        region: x.region === 'cn' || x.region === 'global' ? x.region : '',
        ...((x.server === 'asia' || x.server === 'eu') && { server: x.server }),
        savedAt: Number(x.savedAt) > 0 ? Number(x.savedAt) : 0,
        ...(Number(x.editedAt) > 0 && { editedAt: Number(x.editedAt) }),
      });
      if (out.length >= 200) break;
    }
    return JSON.stringify(out);
  }
  if (key.startsWith('modhub.gachaTwd.')) return typeof v === 'number' && v >= 0 ? value : null;
  if (key.startsWith(TEAMS)) {
    if (!Array.isArray(v)) return null;
    const text = (x) => typeof x === 'string' && x !== '';
    return JSON.stringify(v.filter((x) => isObj(x) && text(x.id) && text(x.name) && Array.isArray(x.members)).map((x) => ({
      id: x.id, name: x.name, members: x.members.filter(text),
      buddy: isObj(x.buddy) && text(x.buddy.id) && text(x.buddy.name) ? { id: x.buddy.id, name: x.buddy.name, icon: text(x.buddy.icon) ? x.buddy.icon : '' } : null,
    })));
  }
  if (!isObj(v)) return null;
  // 抽卡規劃只有數字和開關：字串混進來會讓抽數被接成文字
  return JSON.stringify(Object.fromEntries(Object.entries(v).filter(([, x]) => typeof x === 'number' || typeof x === 'boolean')));
}

/** localStorage 內容的過濾：匯入檔可能被改過，只收白名單的鍵、字串值、大小有限、格式正確的 */
function cleanLocal(raw) {
  const out = {};
  let total = 0;
  for (const [k, value] of Object.entries(asObj(raw))) {
    if (!carried(k) || typeof value !== 'string' || value.length > LOCAL_VALUE_MAX) continue;
    const clean = cleanLocalValue(k, value);
    if (clean === null || total + clean.length > LOCAL_TOTAL_MAX) continue;
    total += clean.length;
    out[k] = clean;
  }
  return out;
}

const SHOWCASE_MAX = 30;
const SHOWCASE_CHARS = 120;
const objects = (v) => asArr(v).filter(isObj);
const leaf = (v) => typeof v === 'string' || typeof v === 'number';
/** 只留畫面會直接印出來的文字和數字：物件混進來整個畫面會壞掉 */
const leaves = (o) => Object.fromEntries(Object.entries(o).filter(([, v]) => leaf(v)).map(([k, v]) => [k, typeof v === 'string' ? v.slice(0, 500) : v]));

/** 展示櫃的一位玩家：匯入檔可能被改過，畫面會用到的欄位格式要對；不對回傳 null */
function cleanPlayer(gameId, p, now) {
  if (!isObj(p) || typeof p.uid !== 'string' || !/^\d{6,12}$/.test(p.uid) || !Number.isFinite(p.fetchedAt) || !Array.isArray(p.characters)) return null;
  // art / custom 是顯示時才加的（自訂角色圖），檔案裡的不收
  const fetchedAt = Math.min(p.fetchedAt, now); // 匯出那台電腦的時鐘可能比較快：時間在未來的話會一直不更新
  const characters = objects(p.characters).filter((c) => typeof c.id === 'string' && typeof c.name === 'string').slice(0, SHOWCASE_CHARS).map(({ art, custom, ...c }) => ({
    ...leaves(c),
    seenAt: Math.min(Number(c.seenAt) || fetchedAt, now),
    weapon: isObj(c.weapon) ? leaves(c.weapon) : null,
    sets: objects(c.sets).map(leaves),
    relics: objects(c.relics).map((r) => ({ ...leaves(r), main: isObj(r.main) ? leaves(r.main) : null, subs: objects(r.subs).map(leaves) })),
    ...(c.names !== undefined && { names: asArr(c.names).filter((n) => typeof n === 'string') }),
  }));
  return { ...leaves(p), gameId, name: typeof p.name === 'string' ? p.name : '', fetchedAt, nextAt: Math.min(Number(p.nextAt) || 0, fetchedAt + 86400000), characters };
}

/** { game: [玩家] } → 只留格式對的，每個遊戲最多 30 位 */
function cleanShowcase(raw, now = Date.now()) {
  return Object.fromEntries(Object.entries(asObj(raw)).filter(([g]) => GAME_ID.test(g))
    .map(([g, list]) => [g, asArr(list).map((p) => cleanPlayer(g, p, now)).filter(Boolean).slice(0, SHOWCASE_MAX)]));
}

const plain = (v) => v === null || leaf(v) || typeof v === 'boolean';
/** 只留文字、數字、開關；deep 裡的欄位另外處理 */
const flat = (o, ...deep) => Object.fromEntries(Object.entries(o).filter(([k, v]) => plain(v) || (deep.includes(k) && v)));
const texts = (o, keys) => Object.fromEntries(keys.map((k) => [k, typeof o[k] === 'string' ? o[k] : '']));
/** { 遊戲: 內容 } → 只留認得的遊戲代號 */
const byGame = (raw, fn) => Object.fromEntries(Object.entries(asObj(raw)).filter(([g]) => GAME_ID.test(g)).map(([g, v]) => [g, fn(v)]));
const eachValue = (o, fn) => Object.fromEntries(Object.entries(asObj(o)).map(([k, v]) => [k, fn(v)]).filter(([, v]) => v !== null));
const member = (m) => ({ ...flat(m), ...(isObj(m.weapon) && { weapon: flat(m.weapon) }) });

/** 戰績歷史的一期 */
function cleanChallenge(ch) {
  if (!isObj(ch)) return null;
  return {
    ...flat(ch), ...texts(ch, ['title', 'name', 'begin', 'end']),
    summary: objects(ch.summary).map((s) => flat(s)),
    floors: objects(ch.floors).map((f) => ({ ...flat(f), ...texts(f, ['time']), teams: objects(f.teams).map((t) => ({ ...flat(t), members: objects(t.members).map(member) })) })),
  };
}

/**
 * 匯入檔可能被改過：每一區先整理成各功能讀得懂的樣子，格式不對的那幾筆略過。
 * 混進一筆壞的，整個清單就會一直顯示不出來；寫到一半才出錯，則會只匯入一部分
 */
function cleanData(data) {
  const out = { ...data };
  const fix = (key, ok, fn) => { if (ok(data[key])) out[key] = fn(data[key]); else delete out[key]; };
  fix('presets', isObj, (v) => byGame(v, (list) => objects(list).filter((p) => p.id && leaf(p.id) && typeof p.name === 'string' && Array.isArray(p.enabled))
    .map((p) => ({ ...flat(p), enabled: p.enabled.filter((k) => typeof k === 'string'),
      ...(Array.isArray(p.wants) && { wants: objects(p.wants).filter((w) => typeof w.key === 'string').map((w) => ({ key: w.key, ...texts(w, ['name', 'category']), ...(isObj(w.origin) && { origin: leaves(w.origin) }) })) }) }))));
  fix('tags', isObj, (v) => byGame(v, (map) => eachValue(map, (x) => (isObj(x) && (x.tags === undefined || (Array.isArray(x.tags) && x.tags.every((t) => typeof t === 'string')))
    ? { ...flat(x, 'tags'), ...texts(x, ['note']) } : null))));
  fix('gacha', isObj, (v) => byGame(v, (list) => objects(list).filter((a) => isObj(a.account) && a.account.id && leaf(a.account.id) && Array.isArray(a.records)).map((a) => ({
    ...flat(a, 'history'), ...(isObj(a.official) && { official: a.official }),
    updatedAt: Number(a.updatedAt) || 0, account: flat(a.account), records: objects(a.records).filter((r) => r.id && leaf(r.id)).map((r) => flat(r)),
  }))));
  fix('efPools', isObj, knownPools);
  fix('planner', isObj, (v) => byGame(v, (p) => (isObj(p) ? {
    ...flat(p), ...(isObj(p.farm) && { farm: p.farm }),
    entries: objects(p.entries).filter((e) => ['key', 'id', 'kind', 'name'].every((k) => e[k] === undefined || plain(e[k]))),
    inventory: Object.fromEntries(Object.entries(asObj(p.inventory)).filter(([, n]) => Number.isFinite(Number(n)) && leaf(n))),
  } : {})));
  fix('recordsHistory', isObj, (v) => byGame(v, (byUid) => eachValue(byUid, (entries) => (isObj(entries) ? eachValue(entries, cleanChallenge) : null))));
  fix('onlineFavs', isObj, (v) => ({
    mods: objects(v.mods).filter((m) => m.id && leaf(m.id)).map((m) => flat(m)),
    authors: objects(v.authors).filter((a) => a.id && leaf(a.id)).map((a) => ({ ...flat(a), ...(isObj(a.seenAt) && { seenAt: flat(a.seenAt) }) })),
  }));
  fix('hoyoCodes', isObj, (v) => eachValue(v, (used) => (isObj(used) ? eachValue(used, (x) => (isObj(x) ? flat(x) : null)) : null)));
  fix('bpHistory', Array.isArray, (v) => objects(v).filter((x) => x.id && leaf(x.id)).map((x) => flat(x)));
  return out;
}

// localStorage 只有介面讀得到：匯出前介面先交過來放著（IPC 由 main.cjs 註冊，避免冷啟動延遲載入時還沒註冊）
let stashedLocal = {};
function stashLocal(raw) { stashedLocal = cleanLocal(raw); }

/** 終末地卡池內容：只留查得到的，查不到的那些換電腦再查一次就好 */
const knownPools = (raw) => eachValue(raw, (p) => {
  if (!isObj(p) || !(typeof p.up6 === 'string' && p.up6) && !asArr(p.all6).length) return null;
  return { ...flat(p), all6: asArr(p.all6).filter((n) => typeof n === 'string') };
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
function buildExport(userDataDir, settings, { settingKeys, version = '', now = Date.now(), localData = stashedLocal } = {}) {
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
    efPools: knownPools(readJson(f.efPools, {})),
    planner: readJson(f.plans, {}),
    recordsHistory: asObj(readJson(f.recordsHistory, {})),
    showcaseSaved: asObj(readJson(f.showcaseSaved, {})),
    onlineFavs: (() => { const j = asObj(readJson(f.onlineFavs, {})); return { mods: asArr(j.mods), authors: asArr(j.authors) }; })(),
    hoyoCodes: asObj(asObj(readJson(f.hoyo, {})).codes),
    modUsage: asObj(readJson(f.modUsage, {})),
    bpHistory: asArr(readJson(f.bpHistory, [])),
    localData: cleanLocal(localData),
  };
}

/** 檢查格式，不對就丟錯 */
function validate(data) {
  if (!isObj(data) || data.app !== 'ModHub') throw new Error('這不是 ModHub 匯出的檔案');
  if (data.format !== FORMAT) throw new Error(`不支援的檔案格式版本（${data.format}），請更新 ModHub`);
  return data;
}

/** 每款遊戲「啟動前自動隨機換裝」的設定 { SRMI: { on, tag, excludeTag?, onlyActive? } }：唯一不是單純值的設定 */
function cleanRandom(v) {
  return Object.fromEntries(Object.entries(asObj(v)).filter(([g, x]) => GAME_ID.test(g) && isObj(x))
    .map(([g, x]) => {
      const out = { on: x.on === true, tag: typeof x.tag === 'string' ? x.tag : '' };
      if (typeof x.excludeTag === 'string' && x.excludeTag) out.excludeTag = x.excludeTag;
      if (x.onlyActive === true) out.onlyActive = true;
      return [g, out];
    }));
}

/** 匯入檔裡可以用的設定：只收 settingKeys 的鍵，值要是單純的文字、數字或開關，型別也要和預設值一樣 */
function usableSettings(raw, settingKeys, defaults = {}) {
  const keys = new Set(settingKeys || []);
  const texts = (v) => Array.isArray(v) && v.length <= 100 && v.every((x) => typeof x === 'string' && x.length <= 100);
  return Object.entries(asObj(raw)).map(([k, v]) => [k, k === 'randomOnLaunch' && isObj(v) ? cleanRandom(v) : v]).filter(([k, v]) => {
    if (k === 'randomOnLaunch') return keys.has(k) && isObj(v);
    if (k === 'meEssencePlaces') return keys.has(k) && texts(v);
    if (!keys.has(k) || !['string', 'number', 'boolean'].includes(typeof v)) return false;
    if (PATH_KEY.test(k)) return typeof v === 'string';
    return defaults[k] === undefined || defaults[k] === null || typeof defaults[k] === typeof v;
  });
}

/** 巢狀物件第 depth 層有幾個鍵（例如 { game: { uid: { id: x } } } 第 3 層） */
function nested(o, depth) {
  if (!isObj(o)) return 0;
  if (depth <= 1) return Object.keys(o).length;
  return Object.values(o).reduce((s, v) => s + nested(v, depth - 1), 0);
}

/** 每一區有多少東西（給匯入前的確認畫面） */
function summarize(raw, { settingKeys = Object.keys(asObj(raw.settings)) } = {}) {
  const data = cleanData(raw);
  const count = (o) => Object.values(o || {}).reduce((s, v) => s + (Array.isArray(v) ? v.length : isObj(v) ? Object.keys(v).length : 0), 0);
  const gacha = Object.values(data.gacha || {}).flat();
  const plans = Object.values(data.planner || {}).reduce((s, p) => s + (Array.isArray(p?.entries) ? p.entries.length : 0), 0);
  const usable = usableSettings(data.settings, settingKeys);
  const plain = usable.filter(([k]) => !isAutomation(k)).length;
  // 沒設定的資料夾、沒打開的開關不用列
  const auto = usable.filter(([k, v]) => isAutomation(k) && v);
  return {
    settings: { count: plain, text: `${plain} 項` },
    automation: { count: auto.length, text: `${auto.length} 項`, items: auto.map(([k, v]) => `${AUTOMATION_LABEL[k] || k}：${v === true ? '開' : v}`) },
    presets: { count: count(data.presets), text: `${count(data.presets)} 個組合` },
    manualMap: { count: count(data.manualMap), text: `${count(data.manualMap)} 筆` },
    tags: { count: count(data.tags), text: `${count(data.tags)} 個 MOD` },
    gacha: { count: gacha.length, text: `${gacha.length} 個帳號、${gacha.reduce((s, a) => s + (a.records?.length || 0), 0)} 筆紀錄` },
    planner: { count: plans, text: `${plans} 個養成目標` },
    recordsHistory: (() => { const n = nested(data.recordsHistory, 3); return { count: n, text: `${n} 期挑戰紀錄` }; })(),
    showcaseSaved: (() => { const n = Object.values(cleanShowcase(data.showcaseSaved)).flat().length; return { count: n, text: `${n} 位玩家` }; })(),
    onlineFavs: (() => {
      const m = asArr(data.onlineFavs?.mods).length; const a = asArr(data.onlineFavs?.authors).length;
      return { count: m + a, text: `${m} 個 MOD、${a} 位作者` };
    })(),
    hoyoCodes: (() => { const n = nested(data.hoyoCodes, 2); return { count: n, text: `${n} 個兌換碼` }; })(),
    modUsage: (() => { const n = nested(data.modUsage, 2); return { count: n, text: `${n} 個 MOD` }; })(),
    bpHistory: { count: asArr(data.bpHistory).length, text: `${asArr(data.bpHistory).length} 筆` },
    // values：過濾後的內容，匯入時由介面寫回 localStorage
    localData: (() => {
      const values = cleanLocal(data.localData);
      const favSet = new Set(values[BP_FAVS] ? JSON.parse(values[BP_FAVS]) : []);
      if (values[BP_SAVED]) for (const x of JSON.parse(values[BP_SAVED])) if (x?.code) favSet.add(x.code);
      const favs = favSet.size;
      const teams = Object.keys(values).filter((k) => k.startsWith(TEAMS)).reduce((s, k) => s + JSON.parse(values[k]).length, 0);
      const others = Object.keys(values).filter((k) => k !== BP_FAVS && k !== BP_SAVED && !k.startsWith(TEAMS)).length;
      return { count: favs + others + teams, text: `${favs} 個收藏藍圖、${others} 項規劃設定、${teams} 個配隊`, values };
    })(),
  };
}

function backupBeforeImport(userDataDir, now) {
  const f = files(userDataDir);
  const stamp = new Date(now).toISOString().replace(/[:.]/g, '-');
  const dir = path.join(userDataDir, 'import-backups', stamp);
  const copy = (src, rel) => {
    if (!fs.existsSync(src)) return;
    fs.mkdirSync(path.dirname(path.join(dir, rel)), { recursive: true });
    copyTree(src, path.join(dir, rel));
  };
  copy(f.settings, 'settings.json');
  copy(f.presets, 'presets.json');
  copy(f.tags, 'mod-tags.json');
  copy(f.plans, path.join('planner', 'plans.json'));
  copy(f.recordsHistory, 'records-history.json');
  copy(f.showcaseSaved, 'showcase-saved.json');
  copy(f.showcaseRecent, 'showcase.json');
  copy(f.onlineFavs, 'online-favs.json');
  copy(f.hoyo, 'hoyo-daily.json');
  copy(f.modUsage, 'mod-usage.json');
  copy(f.bpHistory, path.join('blueprints', 'conversions.json'));
  for (const g of fs.existsSync(f.gacha) ? fs.readdirSync(f.gacha).filter((x) => GAME_ID.test(x)) : []) copy(path.join(f.gacha, g), path.join('gacha', g));
  // 只留最近 5 份匯入前備份，避免重覆匯入長期累積數百 MB
  try {
    const base = path.join(userDataDir, 'import-backups');
    const all = fs.readdirSync(base, { withFileTypes: true }).filter((e) => e.isDirectory()).map((e) => e.name).sort().reverse();
    for (const old of all.slice(5)) fs.rmSync(path.join(base, old), { recursive: true, force: true });
  } catch {}
  return dir;
}

/**
 * 匯入（合併）。先整理好、全部合併完才開始寫檔：
 * - 設定：只收 settingKeys 裡的鍵，覆蓋目前的值；資料夾與定時（automation）要另外勾才會匯入
 * - 預設組合：依組合 id 合併（同 id 用匯入的）
 * - 角色手動對應、MOD 標籤：依資料夾 / MOD 合併（同一個用匯入的）
 * - 抽卡紀錄：同帳號依紀錄 id 合併，不會少紀錄；官方統計和離愁軒摘要留比較新的
 * - 養成計畫：依遊戲取代（匯入檔有的遊戲才換）
 * - 戰績歷史、兌換碼：依遊戲 / 帳號 / 每一期（每個碼）合併；戰績同一期留比較晚查到的
 * - 保存的展示櫃：依遊戲＋UID 合併，留查詢時間較新的，每個遊戲最多 30 位（這台電腦已有的不會被擠掉）
 * - 線上收藏：依 MOD（遊戲＋來源＋id）、作者 id 合併，這台電腦已有的保留
 * - MOD 停用時間：同一個 MOD 留比較早的時間
 * - 藍圖轉換紀錄：依轉換 id 合併，新的在前
 * - 藍圖收藏、抽卡規劃與配隊：這裡只回報有匯入，實際由介面寫回 localStorage
 * @returns { settings: 新設定, backupDir, done: [區塊], skipped: [這台電腦上不存在、沒有匯入的路徑設定] }
 */
function applyImport(userDataDir, settings, raw, sections, { settingKeys, defaults, now = Date.now(), pathExists = fs.existsSync } = {}) {
  const data = cleanData(validate(raw));
  const want = new Set((sections || SECTIONS).filter((s) => SECTIONS.includes(s)));
  const f = files(userDataDir);
  const staged = new Map(); // 檔案 → [內容, 縮排]
  const read = (file, fallback) => (staged.has(file) ? staged.get(file)[0] : readJson(file, fallback));
  const stage = (file, content, space) => staged.set(file, [content, space]);
  let next = { ...settings };
  const done = [];

  const skipped = [];
  for (const section of ['settings', 'automation']) {
    if (!want.has(section) || !isObj(data.settings)) continue;
    const incoming = usableSettings(data.settings, settingKeys, defaults).filter(([k]) => isAutomation(k) === (section === 'automation')).filter(([k, v]) => {
      // 預覽只列有設定的：關著的定時、空的資料夾不能悄悄蓋掉這台電腦的
      if (section === 'automation' && !v) return false;
      // 資料夾路徑（xxmiRoot、odRoot、screenshotDir…）是舊電腦的：這台電腦上不存在就不帶過來，
      // 不然使用者名稱或磁碟不同時會蓋掉這台電腦正確的設定、找不到 Mods
      if (!PATH_KEY.test(k) || !v) return true;
      // 網路位置連檢查存不存在都不行：一碰 Windows 就會拿登入資訊去連對方的主機
      if (!isNetworkPath(v) && pathExists(v)) return true;
      skipped.push(k);
      return false;
    });
    next = { ...next, ...Object.fromEntries(incoming) };
    done.push(section);
  }
  if (want.has('manualMap') && isObj(data.manualMap)) {
    const all = { ...(next.manualMap || {}) };
    for (const [g, map] of Object.entries(data.manualMap)) {
      if (GAME_ID.test(g) && isObj(map)) all[g] = { ...(all[g] || {}), ...Object.fromEntries(Object.entries(map).filter(([, v]) => typeof v === 'string')) };
    }
    next.manualMap = all;
    done.push('manualMap');
  }
  if (want.has('presets') && isObj(data.presets)) {
    const all = read(f.presets, {}) || {};
    for (const [g, list] of Object.entries(data.presets)) {
      if (!GAME_ID.test(g) || !Array.isArray(list)) continue;
      const byId = new Map((all[g] || []).map((p) => [p.id, p]));
      for (const p of list) if (!(p.id === BACKUP_ID && byId.has(BACKUP_ID))) byId.set(p.id, p); // 「套用前的狀態」是各台電腦自己的
      all[g] = [...byId.values()];
    }
    stage(f.presets, all, 1);
    done.push('presets');
  }
  if (want.has('tags') && isObj(data.tags)) {
    const all = read(f.tags, {}) || {};
    for (const [g, map] of Object.entries(data.tags)) {
      if (GAME_ID.test(g) && isObj(map)) all[g] = { ...(all[g] || {}), ...map };
    }
    stage(f.tags, all, 1);
    done.push('tags');
  }
  if (want.has('gacha') && isObj(data.gacha)) {
    for (const [g, list] of Object.entries(data.gacha)) {
      if (!GAME_ID.test(g) || !Array.isArray(list)) continue;
      for (const acc of list) {
        if (!acc?.account?.id || !Array.isArray(acc.records)) continue;
        const file = path.join(f.gacha, g, accountFile(acc.account.id));
        const old = read(file, null);
        // 可能是以前的備份：兩邊都有的以比較新的為準，沒寫時間就留這台電腦的
        const [base, top] = !old || laterThan(acc.updatedAt, old.updatedAt) ? [old, acc] : [acc, old];
        const official = pickLater(old?.official, acc.official, 'fetchedAt');
        const history = lcx.mergeHistory(old?.history, acc.history);
        stage(file, {
          ...base,
          ...top,
          account: { ...base?.account, ...top.account },
          updatedAt: Math.max(old?.updatedAt || 0, acc.updatedAt || 0) || now,
          records: stats.mergeRecords(base?.records, top.records),
          ...(official && { official }),
          history, // 沒有就是 undefined，不會寫進檔案
        });
      }
    }
    // 這台電腦查到的優先，缺的才補
    if (isObj(data.efPools) && Object.keys(data.efPools).length) {
      const mine = asObj(read(f.efPools, {}));
      stage(f.efPools, { ...mine, ...data.efPools, ...knownPools(mine) });
    }
    done.push('gacha');
  }
  if (want.has('planner') && isObj(data.planner)) {
    const all = read(f.plans, {}) || {};
    // 空的計畫（清空過目標後留下的 { entries: [], inventory: {} }）不要蓋掉這台電腦的計畫
    const isEmptyPlan = (p) => !(Array.isArray(p.entries) && p.entries.length) && !(isObj(p.inventory) && Object.values(p.inventory).some((n) => Number(n) > 0));
    for (const [g, plan] of Object.entries(data.planner)) if (GAME_ID.test(g) && isObj(plan) && !isEmptyPlan(plan)) all[g] = plan;
    stage(f.plans, all, 1);
    done.push('planner');
  }
  if (want.has('recordsHistory') && isObj(data.recordsHistory)) {
    const all = asObj(read(f.recordsHistory, {}));
    for (const [g, byUid] of Object.entries(data.recordsHistory)) {
      if (!GAME_ID.test(g) || !isObj(byUid)) continue;
      const cur = { ...asObj(all[g]) };
      for (const [uid, entries] of Object.entries(byUid)) if (isObj(entries)) {
        const mine = { ...asObj(cur[uid]) };
        for (const [id, e] of Object.entries(entries)) mine[id] = pickLater(mine[id], e, 'savedAt');
        cur[uid] = mine;
      }
      all[g] = cur;
    }
    stage(f.recordsHistory, all);
    done.push('recordsHistory');
  }
  if (want.has('showcaseSaved') && isObj(data.showcaseSaved)) {
    const all = asObj(read(f.showcaseSaved, {}));
    const recent = asObj(read(f.showcaseRecent, {}));
    let moved = false;
    for (const [g, list] of Object.entries(cleanShowcase(data.showcaseSaved))) {
      const byUid = new Map(asArr(all[g]).filter((p) => p?.uid).map((p) => [p.uid, p]));
      for (const p of [...list].sort((a, b) => b.fetchedAt - a.fetchedAt)) {
        const mine = byUid.get(p.uid);
        if (!mine && byUid.size >= SHOWCASE_MAX) continue;
        // 這台電腦「最近查過」裡也有的：一位玩家只放一個地方，三份裡留最新的
        const looked = asArr(recent[g]).find((x) => x?.uid === p.uid);
        const [newest, ...older] = [mine, looked, p].filter(Boolean).sort((a, b) => b.fetchedAt - a.fetchedAt);
        // 較舊的那幾份裡，已經換下展示櫃的角色也要留著
        byUid.set(p.uid, older.reduce((next, old) => mergePlayer(old, next), newest));
        if (looked) { recent[g] = recent[g].filter((x) => x?.uid !== p.uid); moved = true; }
      }
      all[g] = [...byUid.values()];
    }
    stage(f.showcaseSaved, all);
    if (moved) stage(f.showcaseRecent, recent);
    done.push('showcaseSaved');
  }
  if (want.has('onlineFavs') && isObj(data.onlineFavs)) {
    const cur = asObj(read(f.onlineFavs, {}));
    const modKey = (m) => `${m.gameId}:${m.source}:${m.id}`;
    const mods = asArr(cur.mods);
    const seen = new Set(mods.map(modKey));
    for (const m of asArr(data.onlineFavs.mods)) if (isObj(m) && m.id && !seen.has(modKey(m))) { mods.push(m); seen.add(modKey(m)); }
    const authors = asArr(cur.authors);
    const ids = new Set(authors.map((a) => String(a.id)));
    for (const a of asArr(data.onlineFavs.authors)) if (isObj(a) && a.id && !ids.has(String(a.id))) { authors.push(a); ids.add(String(a.id)); }
    stage(f.onlineFavs, { ...cur, mods, authors }, 1);
    done.push('onlineFavs');
  }
  if (want.has('hoyoCodes') && isObj(data.hoyoCodes)) {
    const st = asObj(read(f.hoyo, {}));
    const codes = { ...asObj(st.codes) };
    for (const [k, used] of Object.entries(data.hoyoCodes)) if (isObj(used)) codes[k] = { ...asObj(codes[k]), ...used };
    stage(f.hoyo, { ...st, codes });
    done.push('hoyoCodes');
  }
  if (want.has('modUsage') && isObj(data.modUsage)) {
    const all = asObj(read(f.modUsage, {}));
    for (const [g, map] of Object.entries(data.modUsage)) {
      if (!GAME_ID.test(g) || !isObj(map)) continue;
      const cur = { ...asObj(all[g]) };
      for (const [k, at] of Object.entries(map)) if (Number(at) > 0) cur[k] = cur[k] ? Math.min(cur[k], Number(at)) : Number(at);
      all[g] = cur;
    }
    stage(f.modUsage, all);
    done.push('modUsage');
  }
  if (want.has('bpHistory') && Array.isArray(data.bpHistory)) {
    const cur = asArr(read(f.bpHistory, []));
    const ids = new Set(cur.map((x) => x?.id));
    const merged = [...cur, ...data.bpHistory.filter((x) => isObj(x) && x.id && !ids.has(x.id))];
    merged.sort((a, b) => (Number(b?.createdAt) || 0) - (Number(a?.createdAt) || 0));
    stage(f.bpHistory, merged.slice(0, 50));
    done.push('bpHistory');
  }
  const backupDir = backupBeforeImport(userDataDir, now);
  if (want.has('localData') && isObj(data.localData)) {
    done.push('localData');
    // 介面那邊的資料（收藏藍圖、抽卡規劃、配隊）：存成匯出檔的樣子，後悔時可以直接再匯入這個檔
    if (Object.keys(stashedLocal).length) writeJson(path.join(backupDir, 'local-data.json'), { app: 'ModHub', format: FORMAT, exportedAt: new Date(now).toISOString(), localData: stashedLocal }, 1);
  }
  for (const [file, [content, space]] of staged) writeJson(file, content, space);
  return { settings: next, backupDir, done, skipped };
}

module.exports = { FORMAT, SECTIONS, SECTION_LABEL, TRANSFERRED, NOT_TRANSFERRED, IGNORED_NAMES, LOCAL_CARRIED, LOCAL_NOT_CARRIED, cleanLocal, stashLocal, buildExport, validate, summarize, applyImport };

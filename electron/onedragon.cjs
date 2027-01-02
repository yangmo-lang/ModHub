// 絕區零一條龍（自動每日）：啟動第三方工具 ZenlessZoneZero-OneDragon
//   https://github.com/OneDragon-Anything/ZenlessZoneZero-OneDragon（GPL-3.0）
//
// ModHub 不包含 OneDragon 的任何程式碼，只用它公開的命令列參數啟動：
//   OneDragon-Launcher.exe -o [-c] [-s 秒 | --sleep | --hibernate] [-i 實例]
//     -o 一條龍運行、-c 運行後關閉遊戲、-s 運行後關機、-i 指定帳號實例（例如 1,2）
//   WithRuntime 壓縮包的「集成啟動器」OneDragon-RuntimeLauncher.exe 用同一套命令列參數（兩者都繼承 LauncherBase）
// 定時：ModHub 開著時（含縮在系統匣），每天到指定時間啟動一次。
const fs = require('node:fs');
const path = require('node:path');
const { isolated } = require('./auto-detect.cjs');

const EXE = 'OneDragon-Launcher.exe';
const RUNTIME_EXE = 'OneDragon-RuntimeLauncher.exe';
// 兩種都有時和 OneDragon 自己（app_utils.get_launcher_path）一樣優先用集成啟動器
const EXES = [RUNTIME_EXE, EXE];
const REPO = 'OneDragon-Anything/ZenlessZoneZero-OneDragon';
const PAGES = {
  github: `https://github.com/${REPO}`,
  releases: `https://github.com/${REPO}/releases`,
  home: 'https://one-dragon.com/zzz/zh/home.html',
};
const AFTER = ['none', 'close', 'shutdown', 'sleep', 'hibernate'];
// odLaunchVia：一條龍前誰開遊戲。'xxmi' = ModHub 先透過 XXMI 開（Epic 版直接執行 exe 會少啟動參數而自行結束）；'onedragon' = 交給 OneDragon
const DEFAULTS = { odRoot: '', odAfter: 'close', odInstance: '', odLaunchVia: 'xxmi', odScheduleEnabled: false, odScheduleTime: '04:30', odLastRunDate: '', odLastRunAt: 0, odLastScheduleKey: '' };
const GAME_EXE = 'ZenlessZoneZero.exe';

const options = (s) => ({ ...DEFAULTS, ...Object.fromEntries(Object.keys(DEFAULTS).filter((k) => s?.[k] !== undefined).map((k) => [k, s[k]])) });

/** 啟動參數 */
function launchArgs({ odAfter = 'close', odInstance = '' } = {}) {
  const args = ['-o'];
  if (odAfter !== 'none') args.push('-c');
  if (odAfter === 'shutdown') args.push('-s', '60');
  else if (odAfter === 'sleep') args.push('--sleep');
  else if (odAfter === 'hibernate') args.push('--hibernate');
  const inst = String(odInstance || '').replace(/\s+/g, '');
  if (inst) {
    if (!/^\d+(,\d+)*$/.test(inst)) throw new Error('帳號實例格式不對：請用數字，多個用英文逗號分隔（例如 1,2）');
    args.push('-i', inst);
  }
  return args;
}

/** 資料夾裡要啟動的 exe：集成啟動器優先，其次 OneDragon-Launcher.exe（都沒有時回傳後者的路徑） */
function launcherPath(root, { exists = fs.existsSync } = {}) {
  if (!root) return '';
  for (const name of EXES) {
    const p = path.join(root, name);
    if (exists(p)) return p;
  }
  return path.join(root, EXE);
}

const hasLauncher = (dir, exists) => EXES.some((name) => exists(path.join(dir, name)));

/** 找 OneDragon：設定的資料夾優先，其次常見位置（各磁碟根目錄、使用者資料夾底下名稱含 OneDragon 的資料夾，往下兩層） */
function detect(settingsRoot, { home = process.env.USERPROFILE || '', drives = ['C', 'D', 'E', 'F'], exists = fs.existsSync, readdir = (d) => fs.readdirSync(d, { withFileTypes: true }) } = {}) {
  if (settingsRoot) return hasLauncher(settingsRoot, exists) ? settingsRoot : '';
  if (isolated()) return '';
  const bases = [...drives.map((d) => `${d}:\\`), home, home && path.join(home, 'Desktop'), home && path.join(home, 'Documents'), home && path.join(home, 'Downloads')].filter(Boolean);
  for (const base of bases) {
    let entries;
    try { entries = readdir(base); } catch { continue; }
    for (const e of entries) {
      if (!e.isDirectory() || !/onedragon|一条龙|一條龍/i.test(e.name)) continue;
      const dir = path.join(base, e.name);
      if (hasLauncher(dir, exists)) return dir;
      let inner = [];
      try { inner = readdir(dir); } catch {}
      for (const s of inner) if (s.isDirectory() && hasLauncher(path.join(dir, s.name), exists)) return path.join(dir, s.name);
    }
  }
  return '';
}

/** 'HH:MM' → { h, m }，格式不對回傳 null */
function parseTime(t) {
  const m = /^(\d{1,2}):(\d{2})$/.exec(String(t || '').trim());
  if (!m || +m[1] > 23 || +m[2] > 59) return null;
  return { h: +m[1], m: +m[2] };
}

const dateKey = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

/** 定時的識別：日期 + 時間（今天把時間改到稍晚，新時間仍會執行） */
const scheduleKey = (now, time) => `${dateKey(now)} ${String(time || '').trim()}`;

const ON_TIME_MIN = 30;
const timeOn = (now, back, t) => new Date(now.getFullYear(), now.getMonth(), now.getDate() - back, t.h, t.m, 0);

/**
 * 現在算在哪一次定時裡 → { at, key }，不在容許時間內回傳 null。
 * 剛過午夜時，昨天深夜那一次還在 30 分鐘內也算；key 用那一次的日期，才不會隔一會兒又觸發
 */
function occurrence(now, time, windowMin = ON_TIME_MIN) {
  const t = parseTime(time);
  if (!t) return null;
  for (const back of [0, 1]) {
    const at = timeOn(now, back, t);
    const late = now.getTime() - at.getTime();
    if (late >= 0 && late <= (back ? Math.min(windowMin, ON_TIME_MIN) : windowMin) * 60000) return { at: at.getTime(), key: scheduleKey(at, time) };
  }
  return null;
}

/** 最近一次已經過了容許時間、卻沒有觸發的定時 → { at, key, yesterday }；沒有（或在 since 之前）回傳 null */
function missedRun(now, { odScheduleTime, odLastScheduleKey }, since = 0) {
  const t = parseTime(odScheduleTime);
  if (!t || occurrence(now, odScheduleTime)) return null;
  const yesterday = timeOn(now, 0, t) > now;
  const at = timeOn(now, yesterday ? 1 : 0, t);
  const key = scheduleKey(at, odScheduleTime);
  return key !== odLastScheduleKey && at.getTime() > since ? { at: at.getTime(), key, yesterday } : null;
}

/**
 * 該不該定時執行：時間到了、這個「日期 + 時間」還沒定時執行過、而且還在 windowMin 分鐘內
 * （晚上才打開 ModHub 時不會突然啟動遊戲）。手動執行不算在內（odLastScheduleKey 只由定時寫入）
 */
function dueNow(now, { odScheduleEnabled, odScheduleTime, odLastScheduleKey }, windowMin = ON_TIME_MIN) {
  if (!odScheduleEnabled) return false;
  const o = occurrence(now, odScheduleTime, windowMin);
  return Boolean(o) && o.key !== odLastScheduleKey;
}

/**
 * 定時的容許時間（分鐘）：預設 30 分鐘內；設定 dailyCatchUp（錯過時間後補跑）時放寬到當天結束，
 * 例如 04:30 的定時，電腦 9 點才開機，開機後仍會跑一次（每天最多一次）
 */
const CATCH_UP_MIN = 24 * 60;
function windowFor(settings) {
  return settings?.dailyCatchUp ? CATCH_UP_MIN : ON_TIME_MIN;
}

/** 下一次定時執行：{ day: 'today' | 'tomorrow', time } 或 null（沒開定時 / 時間格式不對） */
function nextRun(now, opts, windowMin = 30) {
  const { odScheduleEnabled, odScheduleTime, odLastScheduleKey } = opts;
  const t = parseTime(odScheduleTime);
  if (!odScheduleEnabled || !t) return null;
  const at = new Date(now.getFullYear(), now.getMonth(), now.getDate(), t.h, t.m, 0).getTime();
  const doneToday = odLastScheduleKey === scheduleKey(now, odScheduleTime);
  if (!doneToday && now.getTime() <= at + windowMin * 60000) return { day: 'today', time: odScheduleTime };
  return { day: 'tomorrow', time: odScheduleTime };
}

/** GitHub 最新版的官方安裝程式 { version, name, url, size, sha256, page } */
function pickInstaller(release) {
  const asset = (release?.assets || []).find((a) => /-Installer\.exe$/i.test(a.name));
  if (!asset) return null;
  const digest = /^sha256:([0-9a-f]{64})$/i.exec(asset.digest || '');
  return {
    version: String(release.tag_name || '').replace(/^v/, ''),
    name: asset.name,
    url: asset.browser_download_url,
    size: asset.size,
    sha256: digest ? digest[1].toLowerCase() : '',
    page: release.html_url || PAGES.releases,
  };
}

module.exports = { GAME_EXE, EXE, RUNTIME_EXE, EXES, REPO, PAGES, AFTER, DEFAULTS, options, launchArgs, launcherPath, detect, parseTime, dateKey, scheduleKey, occurrence, missedRun, dueNow, nextRun, windowFor, CATCH_UP_MIN, pickInstaller };

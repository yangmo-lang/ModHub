// 絕區零一條龍（OneDragon）的主程序：狀態、啟動、定時、下載官方安裝程式
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { spawn, execFile } = require('node:child_process');
const od = require('./onedragon.cjs');
const tasks = require('./onedragon-tasks.cjs');
const apps = require('./onedragon-apps.cjs');
const zhtw = require('./onedragon-zhtw.cjs');
const odGame = require('./onedragon-game.cjs');
const odSettings = require('./onedragon-settings.cjs');
const { toTw } = require('./characters.cjs');
const { parseTasklist } = require('./overlay.cjs');
const net = require('./net.cjs');
const queue = require('./daily-queue.cjs');

/** 透過 Windows Shell 啟動（和雙擊一樣，需要系統管理員權限時會跳 UAC） */
function shellStart(exe, args, spawnImpl = spawn) {
  if (/["%^&|<>]/.test(exe) || args.some((a) => /["%^&|<>]/.test(a))) throw new Error(`路徑含有不支援的字元：${exe}`);
  const cmd = `start "" /D "${path.win32.dirname(exe)}" "${exe}" ${args.join(' ')}`;
  return new Promise((resolve, reject) => {
    const child = spawnImpl(process.env.ComSpec || 'cmd.exe', ['/d', '/s', '/c', `"${cmd}"`], { windowsVerbatimArguments: true, windowsHide: true, stdio: 'ignore' });
    child.on('error', (e) => reject(new Error(`無法啟動 OneDragon：${e.message}`)));
    child.on('exit', (code) => (code === 0 ? resolve() : reject(new Error('OneDragon 沒有啟動（可能是在系統管理員權限詢問視窗按了「否」）'))));
  });
}

const GAME_SETTLE_MS = 20000;
const TASK_NAME = 'OneDragon';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** 每 intervalMs 檢查一次，timeoutMs 內成立就回傳 true */
async function waitFor(check, timeoutMs, intervalMs) {
  const end = Date.now() + timeoutMs;
  while (Date.now() < end) {
    if (await check()) return true;
    await sleep(intervalMs);
  }
  return false;
}

/** 某個程序是否在執行（tasklist） */
function processRunning(exe) {
  return new Promise((resolve) => {
    execFile('tasklist', ['/fo', 'csv', '/nh'], { windowsHide: true, timeout: 5000 }, (err, out) => resolve(err ? false : parseTasklist(out).has(exe.toLowerCase())));
  });
}

/** tasklist /v 的 CSV 一行 → 欄位 */
function csvFields(line) {
  return [...String(line).matchAll(/"((?:[^"]|"")*)"/g)].map((m) => m[1].replace(/""/g, '"'));
}

/**
 * 遊戲視窗是否已經出現：用 tasklist 的視窗標題篩選（和 OneDragon / MaaEnd 一樣看標題；系統管理員權限的程序也查得到、不受系統語言影響）
 * titles：可能的視窗標題，結尾可用 * 萬用字元
 */
async function gameWindowShown(exe, titles) {
  for (const title of titles) {
    const found = await new Promise((resolve) => {
      execFile('tasklist', ['/fo', 'csv', '/nh', '/fi', `IMAGENAME eq ${exe}`, '/fi', `WINDOWTITLE eq ${title}`], { windowsHide: true, timeout: 8000 }, (err, out) => {
        if (err) return resolve(false);
        resolve(String(out).split(/\r?\n/).some((line) => (csvFields(line)[0] || '').toLowerCase() === exe.toLowerCase()));
      });
    });
    if (found) return true;
  }
  return false;
}

/** OneDragon 是否在執行（啟動器與它帶起來的程序名稱都以 OneDragon 開頭） */
function oneDragonRunning() {
  return new Promise((resolve) => {
    execFile('tasklist', ['/fo', 'csv', '/nh'], { windowsHide: true, timeout: 5000 }, (err, out) => {
      if (err) return resolve(false);
      resolve([...parseTasklist(out)].some((n) => n.startsWith('onedragon')));
    });
  });
}

function sha256File(file) {
  return new Promise((resolve, reject) => {
    const h = crypto.createHash('sha256');
    fs.createReadStream(file).on('data', (d) => h.update(d)).on('end', () => resolve(h.digest('hex'))).on('error', reject);
  });
}

/**
 * @param ctx { getSettings(), saveSettings(patch), dialog, shell, BrowserWindow, downloadsDir(), launchGame() → Promise（透過 XXMI 開絕區零）, emit(channel, payload) }
 */
function register(ipcMain, ctx) {
  const root = () => od.detect(od.options(ctx.getSettings()).odRoot);

  /** 要檢查遊戲路徑的實例：OneDragon 的實例清單，沒有就用第一個（01） */
  const instanceIndices = (dir) => {
    const list = tasks.readInstances(dir).map((i) => i.idx);
    return list.length ? list : [1];
  };
  function gamePathStatus(dir) {
    if (!dir) return null;
    const exe = odGame.findGameExe(ctx.xxmiRoot?.() || '');
    const guess = odGame.guessRegion(exe, ctx.zzzUids?.() || []);
    return { exe, guess, labels: odGame.REGION_LABEL, instances: odGame.status(dir, instanceIndices(dir)) };
  }

  function status() {
    const o = od.options(ctx.getSettings());
    const found = root();
    return { ...o, found, exe: found ? od.launcherPath(found) : '', pages: od.PAGES, configuredButMissing: Boolean(o.odRoot && !found), zhtw: found ? zhtw.status(found) : { installed: false }, gamePath: gamePathStatus(found), nextRun: od.nextRun(new Date(), o) };
  }

  let busy = false;
  async function run(reason = 'manual') {
    const dir = root();
    if (!dir) throw new Error('找不到 OneDragon（OneDragon-Launcher.exe 或 OneDragon-RuntimeLauncher.exe）。請到「自動每日」指定資料夾，或先下載安裝。');
    if (busy) throw new Error('一條龍正在準備中');
    const o = od.options(ctx.getSettings());
    const args = od.launchArgs(o);
    // 沒打開過 OneDragon 設定的人沒有遊戲路徑與區服（預設國服 → 找「绝区零」視窗，國際服的遊戲找不到）：沒設定過的才補上（OneDragon 開著時不寫，它會蓋掉）
    if (!(await oneDragonRunning())) {
      try {
        const exe = odGame.findGameExe(ctx.xxmiRoot?.() || '');
        const filled = odGame.fill(dir, instanceIndices(dir), exe, odGame.guessRegion(exe, ctx.zzzUids?.() || []).region);
        if (filled.length) ctx.emit('od:gamePathFilled', { instances: filled.map((f) => f.idx), path: filled.some((f) => f.path), region: filled.find((f) => f.region)?.region || '' });
      } catch { /* 寫不進去就交給 OneDragon 自己提示 */ }
    }
    busy = true;
    try {
      // 先由 ModHub 透過 XXMI 開遊戲（和「▶ 啟動」相同，Epic 版需要這樣才有啟動參數），遊戲畫面出來後再交給 OneDragon
      if (o.odLaunchVia === 'xxmi' && !(await processRunning(od.GAME_EXE))) {
        ctx.emit('od:stage', { stage: 'launching' });
        await ctx.launchGame();
        ctx.emit('od:stage', { stage: 'waiting' });
        // 等遊戲「視窗」出現（不只是程序）：太早交給 OneDragon 時它看不到視窗，會自己再開一個沒有 Epic 登入參數的遊戲而失敗
        const ok = await waitFor(() => gameWindowShown(od.GAME_EXE, ['ZenlessZoneZero', '绝区零']), 240000, 3000);
        if (!ok) throw new Error('4 分鐘內沒看到絕區零的遊戲視窗（XXMI 沒開成功、被取消，或遊戲自己關掉了），沒有啟動 OneDragon');
        await sleep(GAME_SETTLE_MS); // 讓遊戲開始載入
      }
      ctx.emit('od:stage', { stage: 'onedragon' });
      // 有設定免確認啟動（工作排程）就不跳 UAC；沒有就和雙擊一樣透過 Shell 啟動
      const exe = od.launcherPath(dir);
      if (ctx.startElevated) await ctx.startElevated(TASK_NAME, exe, args, dir, () => shellStart(exe, args));
      else await shellStart(exe, args);
    } finally {
      busy = false;
      ctx.emit('od:stage', null);
    }
    ctx.saveSettings({ odLastRunDate: od.dateKey(new Date()) });
    ctx.emit('od:started', { reason, args });
    return { args };
  }

  ipcMain.handle('od:status', () => status());

  // 繁體中文遊戲畫面支援（ModHub 自己的 OneDragon 外掛）
  ipcMain.handle('od:zhtwInstall', () => {
    const dir = root();
    if (!dir) throw new Error('找不到 OneDragon');
    zhtw.install(dir);
    return status();
  });
  ipcMain.handle('od:zhtwRemove', async () => {
    const dir = root();
    const st = dir ? zhtw.status(dir) : null;
    if (st?.installed) await ctx.shell.trashItem(st.dir); // 移到資源回收筒
    return status();
  });
  ipcMain.handle('od:run', async () => {
    try { return await run('manual'); } catch (err) { ctx.emit('od:error', { message: err.message, reason: 'manual' }); throw err; }
  });

  // ---- 一條龍任務清單（讀寫 OneDragon 自己的 one_dragon\_group.yml） ----
  ipcMain.handle('od:tasks', (_e, idx) => {
    const dir = root();
    if (!dir) return { found: false, instances: [], idx: null, tasks: [] };
    const instances = tasks.readInstances(dir);
    const pick = idx != null && instances.some((i) => i.idx === Number(idx)) ? Number(idx) : tasks.pickInstance(instances, od.options(ctx.getSettings()).odInstance);
    if (pick == null) return { found: true, instances, idx: null, tasks: [], note: '還沒有帳號實例：請先打開 OneDragon 設定一次' };
    return { found: true, instances, idx: pick, ...tasks.readTasks(dir, pick) };
  });
  // 個別任務的設定（錄像店 / 咖啡店地點、體力刷本計畫）
  /** 計畫細項用的預備編隊與自動戰鬥設定（名稱轉繁體顯示，值維持 OneDragon 的原文） */
  function withBattleChoices(dir, idx, cfg) {
    const src = odSettings.readSources(dir, idx);
    return {
      ...cfg,
      teams: src.teams.map((t) => ({ value: t.value, label: toTw(t.label) })),
      autoBattle: src.autoBattle,
      labels: { ...(cfg.labels || {}), ...Object.fromEntries(src.autoBattle.map((a) => [a, toTw(a)])) },
    };
  }

  ipcMain.handle('od:appConfig', (_e, idx, appId) => {
    const dir = root();
    if (!dir) throw new Error('找不到 OneDragon');
    if (!apps.CONFIGURABLE.has(appId)) throw new Error('這個任務的設定請在 OneDragon 裡調整');
    return withBattleChoices(dir, Number(idx), apps.readAppConfig(dir, Number(idx), appId));
  });
  ipcMain.handle('od:setAppConfig', async (_e, idx, appId, patch) => {
    const dir = root();
    if (!dir) throw new Error('找不到 OneDragon');
    if (!apps.CONFIGURABLE.has(appId)) throw new Error('這個任務的設定請在 OneDragon 裡調整');
    if (await oneDragonRunning()) throw new Error('OneDragon 正在執行，請先關閉 OneDragon 再修改設定（否則它會蓋掉這裡的設定）');
    const src = odSettings.readSources(dir, Number(idx));
    return withBattleChoices(dir, Number(idx), apps.writeAppConfig(dir, Number(idx), appId, patch, { autoBattle: src.autoBattle }));
  });

  // 各任務的細項設定（依 onedragon-settings 的定義表；兌換碼是全域設定）
  ipcMain.handle('od:settings', (_e, idx, appId) => {
    const dir = root();
    if (!dir) throw new Error('找不到 OneDragon');
    return odSettings.readSettings(dir, Number(idx), String(appId));
  });
  ipcMain.handle('od:setSettings', async (_e, idx, appId, patch) => {
    const dir = root();
    if (!dir) throw new Error('找不到 OneDragon');
    if (await oneDragonRunning()) throw new Error('OneDragon 正在執行，請先關閉 OneDragon 再修改設定（否則它會蓋掉這裡的設定）');
    return odSettings.writeSettings(dir, Number(idx), String(appId), patch);
  });

  ipcMain.handle('od:setTasks', async (_e, idx, list) => {
    const dir = root();
    if (!dir) throw new Error('找不到 OneDragon');
    if (await oneDragonRunning()) throw new Error('OneDragon 正在執行，請先關閉 OneDragon 再修改任務（否則它會蓋掉這裡的設定）');
    return tasks.writeTasks(dir, Number(idx), Array.isArray(list) ? list.slice(0, 100) : []);
  });

  // 從 GitHub 下載官方安裝程式到「下載」資料夾，由使用者自己雙擊安裝（需要系統管理員權限）
  ipcMain.handle('od:downloadInstaller', async (e) => {
    const rel = od.pickInstaller(await net.fetchJson(`https://api.github.com/repos/${od.REPO}/releases/latest`, { headers: { Accept: 'application/vnd.github+json' } }));
    if (!rel) throw new Error('GitHub 最新版裡找不到 OneDragon 安裝程式');
    const dest = path.join(ctx.downloadsDir(), net.safeFileName(rel.name));
    const r = await ctx.dialog.showMessageBox(ctx.BrowserWindow.fromWebContents(e.sender), {
      type: 'question',
      title: '下載 OneDragon 安裝程式',
      message: `下載 ${rel.name}（v${rel.version}，${(rel.size / 1048576).toFixed(1)} MB）？`,
      detail: [
        `來源：${rel.page}`,
        `存到：${dest}`,
        rel.sha256 ? '下載後會比對 GitHub 提供的 SHA-256。' : '',
        '',
        'ModHub 只下載，不會執行；請自己雙擊安裝（需要系統管理員權限）。',
        'OneDragon 是第三方工具（GPL-3.0），會模擬操作遊戲，可能違反遊戲條款，風險自負。',
      ].filter((x) => x !== null).join('\n'),
      buttons: ['下載', '取消'],
      defaultId: 0,
      cancelId: 1,
      noLink: true,
    });
    if (r.response !== 0) return { cancelled: true };
    await net.download(rel.url, dest, { onProgress: (p) => ctx.emit('od:progress', p) });
    ctx.emit('od:progress', null);
    if (rel.sha256 && (await sha256File(dest)) !== rel.sha256) {
      fs.rmSync(dest, { force: true });
      throw new Error('下載的檔案 SHA-256 與 GitHub 不符，已刪除');
    }
    ctx.shell.showItemInFolder(dest);
    return { path: dest, version: rel.version };
  });

  // 定時：ModHub 開著時每 30 秒檢查一次；到時間（30 分鐘內）且今天還沒跑過就啟動。
  // 定時有自己的紀錄（日期 + 時間），手動執行不影響；觸發時先記下，失敗也不重試（避免一直跳 UAC）。
  // 其他自動每日工具還在跑時先排隊（daily-queue.cjs）
  queue.createScheduler({
    id: 'od',
    due: () => od.dueNow(new Date(), od.options(ctx.getSettings())),
    claim: () => ctx.saveSettings({ odLastScheduleKey: od.scheduleKey(new Date(), od.options(ctx.getSettings()).odScheduleTime) }),
    run: () => run('schedule'),
    onError: (err) => ctx.emit('od:error', { message: err.message, reason: 'schedule' }),
    onWaiting: (p) => ctx.emit('daily:waiting', p),
    onResume: (p) => ctx.emit('daily:resume', p),
  });

  /** 工作排程用的命令列（找不到 OneDragon 時不建立） */
  function taskEntry() {
    const dir = root();
    if (!dir) return null;
    return { name: TASK_NAME, label: 'OneDragon 一條龍', exe: od.launcherPath(dir), args: od.launchArgs(od.options(ctx.getSettings())), dir };
  }

  return { status, run, taskEntry };
}

module.exports = { register, TASK_NAME, shellStart, waitFor, processRunning, gameWindowShown, csvFields, sha256File, sleep };

// Epic 版遊戲：開遊戲前先確保 Epic Games 啟動器在執行
//
// Epic 版的遊戲（例如 config.ini 的 cps=pcseaepic、遊戲資料夾在 Epic Games 底下）透過 XXMI 直接執行 exe 時，
// 要向執行中的 Epic 啟動器取得登入；啟動器沒開時遊戲拿不到憑證（EpicChannelSDK Launcher login failed: EOS_InvalidParameters），
// 驗證失敗後自己結束，XXMI 也常等不到遊戲程序而顯示「加载失败」。
// 所以 ModHub 透過 XXMI 開 Epic 版遊戲前，若啟動器沒在執行，先在背景（-silent，縮在系統匣）開啟並等它就緒。
// 注意：XXMI 的「Epic Games」啟動方式只會開遊戲自己的啟動器（launcher_epic.exe / HYP.exe），不會直接進遊戲，所以維持「直接」。
const fs = require('node:fs');
const path = require('node:path');
const { execFile, spawn } = require('node:child_process');

const PROCESS = 'EpicGamesLauncher.exe';
const DEFAULT_EXES = [
  'C:\\Program Files (x86)\\Epic Games\\Launcher\\Portal\\Binaries\\Win64\\EpicGamesLauncher.exe',
  'C:\\Program Files\\Epic Games\\Launcher\\Portal\\Binaries\\Win64\\EpicGamesLauncher.exe',
];

/** 遊戲資料夾是不是 Epic 版：路徑在 Epic Games 底下，或 config.ini 的 cps 含 epic */
function isEpicGameDir(dir, { read = (f) => fs.readFileSync(f, 'utf8') } = {}) {
  if (!dir) return false;
  if (/[\\/]epic games[\\/]/i.test(`${dir}/`)) return true;
  try { return /^cps=.*epic/im.test(read(path.join(dir, 'config.ini'))); } catch { return false; }
}

/** XXMI 設定裡某個遊戲的資料夾 */
function xxmiGameFolder(xxmiRoot, importerId, { read = (f) => fs.readFileSync(f, 'utf8') } = {}) {
  try { return JSON.parse(read(path.join(xxmiRoot, 'XXMI Launcher Config.json')))?.Importers?.[importerId]?.Importer?.game_folder || ''; } catch { return ''; }
}

/** 從 com.epicgames.launcher 協定的開啟指令取得啟動器路徑："C:\...\EpicGamesLauncher.exe" %1 */
function parseProtocolCommand(text) {
  const m = /"([^"]*EpicGamesLauncher\.exe)"/i.exec(String(text || ''));
  return m ? m[1] : '';
}

async function findLauncherExe({ exists = fs.existsSync, execFileImpl = execFile, powershell = require('./elevated.cjs').powershell } = {}) {
  let fromReg = await new Promise((resolve) => {
    execFileImpl('reg', ['query', 'HKCR\\com.epicgames.launcher\\shell\\open\\command', '/ve'], { windowsHide: true, timeout: 5000 }, (err, out) => resolve(err ? '' : parseProtocolCommand(out)));
  });
  // reg 用系統的編碼輸出，裝在中文資料夾時路徑會變亂碼：改用 PowerShell 以 UTF-8 再讀一次（比較慢，平常不用）
  if (fromReg.includes('\ufffd')) {
    fromReg = parseProtocolCommand(await powershell("[Console]::OutputEncoding = [Text.Encoding]::UTF8; (Get-Item -LiteralPath 'Registry::HKEY_CLASSES_ROOT\\com.epicgames.launcher\\shell\\open\\command').GetValue('')", { timeout: 10000 }).catch(() => ''));
  }
  return [fromReg, ...DEFAULT_EXES].find((p) => p && exists(p)) || '';
}

/**
 * 確保 Epic 啟動器在執行
 * @param deps { processRunning(exe) → Promise<bool>, waitFor(check, timeoutMs, intervalMs), sleep(ms), findLauncherExe?, spawnImpl?, settleMs? }
 * @returns 'already' | 'started' | 'missing'（找不到啟動器，照常開遊戲）| 'timeout'
 */
async function ensureLauncher(deps) {
  const { processRunning, waitFor, sleep } = deps;
  if (await processRunning(PROCESS)) return 'already';
  const exe = await (deps.findLauncherExe || findLauncherExe)();
  if (!exe) return 'missing';
  const child = (deps.spawnImpl || spawn)(exe, ['-silent'], { detached: true, stdio: 'ignore', windowsHide: true, cwd: path.dirname(exe) });
  child.on?.('error', () => {});
  child.unref?.();
  const ok = await waitFor(() => processRunning(PROCESS), 90000, 2000);
  if (!ok) return 'timeout';
  await sleep(deps.settleMs ?? 15000); // 讓啟動器完成登入（實測約 6 秒），遊戲才拿得到 Epic 的憑證
  return 'started';
}

module.exports = { PROCESS, DEFAULT_EXES, isEpicGameDir, xxmiGameFolder, parseProtocolCommand, findLauncherExe, ensureLauncher };

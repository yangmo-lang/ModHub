// 實機冒煙測試：用真的 Electron 打開 ModHub（假的 userData 與 XXMI 資料夾），把每個遊戲的每個分頁、
// 設定、指令面板都點一遍，確認畫面沒有崩潰、沒有未處理的 JavaScript 錯誤。
//
//   npm run smoke      先 vite build，再用 node_modules 裡的 Electron 開 electron/main.cjs
//
// 不測打包後的 ModHub.exe：fuses 關掉了 --inspect 等參數（scripts/fuses.cjs），Playwright 接不上；
// 打包內容由 npm run pack:check 檢查。
//
// 網路請求（線上下載、圖鑑…）失敗不算錯：CI 不一定連得到，那些分頁本來就會顯示錯誤訊息。
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const ROOT = path.join(__dirname, '..');
const WAIT_MS = Number(process.env.SMOKE_WAIT_MS) || 1500;

function fixture(language) {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'modhub-smoke-'));
  const userData = path.join(base, 'userData');
  const xxmi = path.join(base, 'XXMI');
  for (const g of ['SRMI', 'WWMI', 'ZZMI', 'EFMI', 'GIMI']) {
    const mod = path.join(xxmi, g, 'Mods', 'Smoke', 'SmokeMod');
    fs.mkdirSync(mod, { recursive: true });
    fs.writeFileSync(path.join(mod, 'mod.ini'), '[TextureOverrideSmoke]\nhash = 12345678\n');
  }
  fs.mkdirSync(userData, { recursive: true });
  fs.writeFileSync(path.join(userData, 'settings.json'), JSON.stringify({ xxmiRoot: xxmi, onboarded: true, prelaunchCheck: false, language }));
  return { base, userData };
}

/** 走一遍；語言要指定：沒設定會跟 Windows 走，CI 的機器是英文 */
async function walk(language) {
  const { _electron: electron } = require('playwright-core');
  const { base, userData } = fixture(language);
  const env = { ...process.env, MODHUB_USER_DATA: userData };
  delete env.ELECTRON_RUN_AS_NODE;
  // 視窗開在螢幕外，使用者同時在用電腦也不會互相干擾（原因見 smoke-window.cjs）
  const app = await electron.launch({ executablePath: require('electron'), args: ['-r', path.join(__dirname, 'smoke-window.cjs'), ROOT], env });

  const problems = [];
  const visited = [];
  try {
    const page = await app.firstWindow();
    page.on('pageerror', (e) => problems.push(`未處理的錯誤：${e.message}`));
    page.on('console', (m) => { if (m.type() === 'error') console.log(`  [console] ${m.text().slice(0, 200)}`); });
    await page.waitForSelector('nav button', { timeout: 30000 });
    const shown = await page.evaluate('window.modhub.lang');
    if (shown !== language) problems.push(`介面語言是 ${shown}`);

    const crashed = async (where) => {
      const n = await page.locator('.crash').count();
      if (n) problems.push(`${where}：${(await page.locator('.crash').first().innerText()).replace(/\s+/g, ' ').slice(0, 200)}`);
    };
    const settle = () => page.waitForTimeout(WAIT_MS);

    await page.locator('nav .home-btn').click();
    await settle();
    await crashed('總覽');
    visited.push('總覽');

    const games = page.locator('nav button.game:not(.home-btn):not(.settings-btn)');
    const gameCount = await games.count();
    for (let i = 0; i < gameCount; i++) {
      const game = (await games.nth(i).locator('.game-id').innerText()).trim();
      await games.nth(i).click();
      await settle();
      const tabs = page.locator('.viewtabs > button:not(.btn)'); // .btn 是「從壓縮檔安裝」等動作按鈕，會開檔案對話框
      const names = (await tabs.allInnerTexts()).map((t) => t.trim());
      for (let k = 0; k < names.length; k++) {
        await tabs.nth(k).click();
        await settle();
        await crashed(`${game} / ${names[k]}`);
        visited.push(`${game}/${names[k].replace(/\d+$/, '')}`);
      }
    }

    // 設定與指令面板
    await page.locator('nav .settings-btn').last().click();
    await settle();
    await crashed('設定');
    await page.keyboard.press('Escape');
    await page.keyboard.press('Control+k');
    await settle();
    await crashed('指令面板');
    await page.keyboard.press('Escape');
    visited.push('設定', '指令面板');
    if (gameCount < 5) problems.push(`遊戲按鈕只有 ${gameCount} 個`);
  } finally {
    await app.close().catch(() => {});
    // Electron 剛關掉時檔案可能還鎖著；刪不掉就留在暫存資料夾，不要蓋掉上面真正的結果
    try { fs.rmSync(base, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }); } catch (e) { console.log(`  暫存資料夾沒刪掉：${e.code}`); }
  }

  console.log(`[${language}] 走過 ${visited.length} 個畫面：${visited.join('、')}`);
  return problems.map((p) => `[${language}] ${p}`);
}

async function main() {
  // 兩種語言同時走：文字長短與翻譯的寫法不同，壞的地方可能不一樣
  const problems = (await Promise.all(['zh-TW', 'en'].map(walk))).flat();
  if (problems.length) {
    console.error(`\n冒煙測試失敗（${problems.length}）：\n- ${problems.join('\n- ')}`);
    process.exit(1);
  }
  console.log('冒煙測試通過');
}

main().catch((e) => { console.error(e); process.exit(1); });

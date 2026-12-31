#!/usr/bin/env node
// 打包冒煙檢查（CI 用）：electron-builder --dir 產生的 app.asar 裡要有主程序、前端與 7-Zip，
// 而且 electron/ 底下每個 require('./x.cjs') 都找得到（避免漏打包新檔案，裝起來才當掉）
const fs = require('node:fs');
const path = require('node:path');
const asar = require('@electron/asar');

const ROOT = path.resolve(__dirname, '..');
const unpacked = path.join(ROOT, 'release', 'win-unpacked');
const archive = path.join(unpacked, 'resources', 'app.asar');
function die(msg) { console.error(`✖ ${msg}`); process.exit(1); }

if (!fs.existsSync(archive)) die(`找不到 ${path.relative(ROOT, archive)}（electron-builder --dir 沒有成功？）`);
const files = new Set(asar.listPackage(archive).map((f) => f.replace(/\\/g, '/')));
const must = ['/package.json', '/electron/main.cjs', '/electron/preload.cjs', '/dist/index.html'];
for (const f of must) if (!files.has(f)) die(`app.asar 裡少了 ${f}`);

// electron/ 與 electron-updater 裡所有相對 require 都要在包裡
const missing = [];
const checkRequires = (f) => {
  const src = fs.readFileSync(path.join(ROOT, f), 'utf8');
  for (const m of src.matchAll(/require\(['"](\.{1,2}\/[^'"]+)['"]\)/g)) {
    let target = path.posix.normalize(path.posix.join(path.posix.dirname(f), m[1]));
    if (!path.posix.extname(target)) target += '.js';
    if (!files.has(target)) missing.push(`${f} → ${m[1]}`);
  }
};
for (const f of files) {
  if (f.startsWith('/electron/') && f.endsWith('.cjs')) checkRequires(f);
  else if (f.startsWith('/node_modules/electron-updater/out/') && f.endsWith('.js')) checkRequires(f);
}
if (missing.length) die(`app.asar 裡找不到這些 require：\n  ${missing.join('\n  ')}`);

const sevenZip = path.join(unpacked, 'resources', 'app.asar.unpacked', 'vendor', '7zip', '7za.exe');
if (!fs.existsSync(sevenZip)) die('app.asar.unpacked 裡找不到 7za.exe（解壓縮會失敗）');
const exe = path.join(unpacked, 'ModHub.exe');
if (!fs.existsSync(exe)) die('找不到 ModHub.exe');
for (const f of require('./fuses.cjs').UNUSED_DLLS) if (fs.existsSync(path.join(unpacked, f))) die(`${f} 應該在打包時拿掉`);

// Electron fuses（scripts/fuses.cjs）要真的翻轉成功
(async () => {
  const { getCurrentFuseWire, FuseV1Options } = require('@electron/fuses');
  const { FUSES } = require('./fuses.cjs');
  const wire = await getCurrentFuseWire(exe);
  const wrong = [];
  for (const [k, want] of Object.entries(FUSES)) {
    if (k === 'version') continue;
    const got = wire[k];
    // FuseState：48 = '0' 關、49 = '1' 開
    if ((got === 49) !== want) wrong.push(`${FuseV1Options[k]} 應為 ${want ? '開' : '關'}`);
  }
  if (wrong.length) die(`Electron fuses 不對：\n  ${wrong.join('\n  ')}`);
  console.log(`✓ 打包內容檢查通過（app.asar ${files.size} 個項目，fuses ${Object.keys(FUSES).length - 1} 項）`);
})().catch((e) => die(e.stack || e.message));

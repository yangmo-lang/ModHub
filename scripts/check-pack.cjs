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

// electron/ 裡所有相對 require 都要在包裡
const missing = [];
for (const f of files) {
  if (!f.startsWith('/electron/') || !f.endsWith('.cjs')) continue;
  const src = fs.readFileSync(path.join(ROOT, f), 'utf8');
  for (const m of src.matchAll(/require\('(\.{1,2}\/[^']+)'\)/g)) {
    let target = path.posix.normalize(path.posix.join(path.posix.dirname(f), m[1]));
    if (!path.posix.extname(target)) target += '.js';
    if (!files.has(target)) missing.push(`${f} → ${m[1]}`);
  }
}
if (missing.length) die(`app.asar 裡找不到這些 require：\n  ${missing.join('\n  ')}`);

const sevenZip = path.join(unpacked, 'resources', 'app.asar.unpacked', 'node_modules', '7zip-bin', 'win', 'x64', '7za.exe');
if (!fs.existsSync(sevenZip)) die('app.asar.unpacked 裡找不到 7za.exe（解壓縮會失敗）');
const exe = path.join(unpacked, 'ModHub.exe');
if (!fs.existsSync(exe)) die('找不到 ModHub.exe');
console.log(`✓ 打包內容檢查通過（app.asar ${files.size} 個項目）`);

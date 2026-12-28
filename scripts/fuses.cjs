// electron-builder afterPack：打包後翻轉 Electron fuses（只影響打包好的 ModHub.exe，開發模式不受影響）
//   - 關掉 RunAsNode / NODE_OPTIONS / --inspect：別的程式不能把 ModHub.exe 當成 Node 來執行任意程式碼
//   - 開啟 Cookie 加密：HoYoLAB / 鷹角登入分區的 cookie 改用系統金鑰（Windows DPAPI）加密存檔；
//     舊的未加密 cookie 照樣讀得到，下次寫入時就會加密（單向，之後不要再關掉，否則要重新登入）
//   - 只從 app.asar 載入程式
// 沒有開 asar 完整性檢查：Windows 需要額外嵌入雜湊資源，electron-builder 25 還不支援，開了會無法啟動
const fs = require('node:fs');
const path = require('node:path');
const { flipFuses, FuseVersion, FuseV1Options } = require('@electron/fuses');

const FUSES = {
  version: FuseVersion.V1,
  [FuseV1Options.RunAsNode]: false,
  [FuseV1Options.EnableNodeOptionsEnvironmentVariable]: false,
  [FuseV1Options.EnableNodeCliInspectArguments]: false,
  [FuseV1Options.EnableCookieEncryption]: true,
  [FuseV1Options.OnlyLoadAppFromAsar]: true,
};

function exePath(context) {
  const name = context.packager.appInfo.productFilename;
  const p = context.electronPlatformName;
  if (p === 'darwin') return path.join(context.appOutDir, `${name}.app`);
  if (p === 'win32') return path.join(context.appOutDir, `${name}.exe`);
  return path.join(context.appOutDir, name.toLowerCase());
}

// WebGPU 編譯著色器用的 DirectX 編譯器（約 27 MB）：ModHub 沒用 WebGPU，畫面與 WebGL 走系統的 d3dcompiler_47.dll
const UNUSED_DLLS = ['dxcompiler.dll', 'dxil.dll'];

async function afterPack(context) {
  if (context.electronPlatformName === 'win32') {
    for (const f of UNUSED_DLLS) fs.rmSync(path.join(context.appOutDir, f), { force: true });
  }
  await flipFuses(exePath(context), FUSES);
}

module.exports = afterPack;
module.exports.FUSES = FUSES;
module.exports.UNUSED_DLLS = UNUSED_DLLS;
module.exports.default = afterPack;

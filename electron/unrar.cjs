// rar 解壓（同步的 wasm，平常在 unrar-worker.cjs 裡跑）
const { sanitizeEntryPath } = require('./entry-path.cjs');

async function unrar({ archive, dest, password }) {
  const { createExtractorFromFile } = require('node-unrar-js');
  const extractor = await createExtractorFromFile({ filepath: archive, targetPath: dest, filenameTransform: sanitizeEntryPath, password: password || undefined });
  // extract() 是惰性的，要把 files 迭代完才會真的寫檔
  const { files } = extractor.extract();
  for (const _f of files) { /* consume */ }
}

module.exports = { unrar };

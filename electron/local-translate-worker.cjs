// 離線翻譯的背景執行緒（由 local-translate.cjs 開，內容用 eval 載入，不受打包後 asar 影響）。
// 呼叫方式照 Mozilla 的 bergamot 說明：一種方向一個模型，翻譯是同步的，所以要放在背景執行緒，不然整個視窗會停住
const { parentPort, workerData } = require('node:worker_threads');
const fs = require('node:fs');

const ALIGN = { model: 256, lex: 64, vocab: 64, srcvocab: 64, trgvocab: 64 };
const CONFIG = [
  'beam-size: 1', 'normalize: 1.0', 'word-penalty: 0', 'max-length-break: 128', 'mini-batch-words: 512', 'workspace: 64',
  'max-length-factor: 2.0', 'skip-cost: true', 'cpu-threads: 0', 'quiet: true', 'quiet-translation: true', 'gemm-precision: int8shiftAlphaAll', 'alignment: soft', '',
].join('\n');

const ready = new Promise((resolve, reject) => {
  const load = new Function('process', `${workerData.glue}\n;return loadBergamot;`)(undefined); // 不讓它當成 Node：wasm 由這裡給
  const lib = load({
    INITIAL_MEMORY: 41943040,
    print() {},
    printErr() {},
    onAbort: () => reject(new Error('翻譯引擎載入失敗')),
    onRuntimeInitialized: () => Promise.resolve().then(() => resolve(lib)),
    wasmBinary: workerData.wasm,
  });
}).then((lib) => ({ lib, service: new lib.BlockingService({ cacheSize: 0 }), models: new Map() }));

/** files：{ model, lex, vocab | srcvocab + trgvocab }（已解壓的檔案路徑） */
function modelOf({ lib, models }, key, files) {
  if (models.has(key)) return models.get(key);
  const mem = {};
  for (const [k, file] of Object.entries(files)) {
    const data = fs.readFileSync(file);
    mem[k] = new lib.AlignedMemory(data.byteLength, ALIGN[k]);
    mem[k].getByteArrayView().set(data);
  }
  const vocabs = new lib.AlignedMemoryList();
  if (mem.vocab) vocabs.push_back(mem.vocab); else { vocabs.push_back(mem.srcvocab); vocabs.push_back(mem.trgvocab); }
  const m = new lib.TranslationModel(key.split('>')[0], key.split('>')[1], CONFIG, mem.model, mem.lex, vocabs, null);
  models.set(key, m);
  return m;
}

parentPort.on('message', async ({ id, key, files, texts }) => {
  try {
    const engine = await ready;
    const model = modelOf(engine, key, files);
    const input = new engine.lib.VectorString();
    const options = new engine.lib.VectorResponseOptions();
    let out;
    try {
      for (const t of texts) { input.push_back(t); options.push_back({ qualityScores: false, alignment: false, html: false }); }
      const r = engine.service.translate(model, input, options);
      out = texts.map((_, i) => r.get(i).getTranslatedText());
      r.delete?.();
    } finally { input.delete(); options.delete(); }
    parentPort.postMessage({ id, out });
  } catch (e) {
    parentPort.postMessage({ id, error: typeof e === 'number' ? `翻譯引擎錯誤（${e}）` : e.message });
  }
});

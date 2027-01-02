// 離線翻譯：Mozilla 的 Bergamot（Firefox 內建翻譯的引擎，MPL-2.0，見 vendor/bergamot）
//
// - 引擎跟著 ModHub；模型使用者按了才下載，放 <userData>\translate\<語言>\，逐檔核對 SHA-256
// - 有英文→繁中、日文→英文兩個模型；日文是先翻成英文再翻成繁中
// - 全部在這台電腦上翻，文字不會送到網路
// - 跑在背景執行緒，閒置 IDLE_MS 就關掉（模型載入後要占 200～400 MB 記憶體）
const fs = require('node:fs');
const path = require('node:path');
const zlib = require('node:zlib');
const crypto = require('node:crypto');
const { Worker } = require('node:worker_threads');
const net = require('./net.cjs');

const CDN = 'https://firefox-settings-attachments.cdn.mozilla.net/main-workspace/translations-models-v2/';
const IDLE_MS = 60 * 1000;
const JOB_MS = 60 * 1000; // 一批最多等這麼久：卡住就重開執行緒
const BATCH = 24;
const BATCH_CHARS = 6000; // 長文少放幾段，慢的電腦才不會逾時
const VENDOR = path.join(__dirname, '..', 'vendor', 'bergamot');

// 版本固定（來自 Mozilla Remote Settings 的 translations-models-v2）。[種類, 網址後半, 壓縮後大小, 壓縮檔 SHA-256, 解壓後 SHA-256]
const PACKS = require('./data/translate-models.json');
const LANGS = Object.keys(PACKS); // en（英→繁中）、ja（日→英）
const sizeOf = (lang) => PACKS[lang].files.reduce((s, f) => s + f.size, 0);
const sha = (buf) => crypto.createHash('sha256').update(buf).digest('hex');

/**
 * @param ctx { userData() → 資料夾, emit?(channel, payload), download?, WorkerImpl?, idleMs? }（後三個測試用）
 */
function createLocalTranslate({ userData, emit = () => {}, download = net.download, WorkerImpl = Worker, idleMs = IDLE_MS, packs = PACKS }) {
  const dirOf = (lang) => path.join(userData(), 'translate', lang);
  const fileOf = (lang, kind) => path.join(dirOf(lang), `${kind}.bin`);
  const mark = (lang) => path.join(dirOf(lang), 'version.json');
  /** 裝好的版本；檔案少了、大小不對（被清掉、寫到一半）就當沒裝 */
  function installed(lang) {
    try {
      const v = JSON.parse(fs.readFileSync(mark(lang), 'utf8'));
      return v.version === packs[lang].version && packs[lang].files.every((f) => fs.statSync(fileOf(lang, f.kind)).size === f.rawSize);
    } catch { return false; }
  }

  const jobs = new Map(); // lang → { received, total, ac }
  const status = () => Object.fromEntries(Object.keys(packs).map((lang) => {
    const j = jobs.get(lang);
    return [lang, { installed: !j && installed(lang), size: packs[lang].files.reduce((s, f) => s + f.size, 0), ...(j && { downloading: true, received: j.received }) }];
  }));
  const changed = () => emit('translate:status', status());

  /** 下載並安裝一種語言；同一種同時只跑一次 */
  function install(lang) {
    if (!packs[lang]) throw new Error('沒有這個語言的翻譯');
    if (jobs.has(lang)) return jobs.get(lang).done;
    const job = { received: 0, ac: new AbortController() };
    jobs.set(lang, job);
    job.done = (async () => {
      const dir = dirOf(lang);
      fs.mkdirSync(dir, { recursive: true });
      fs.rmSync(mark(lang), { force: true });
      let before = 0;
      for (const f of packs[lang].files) {
        const zst = path.join(dir, `${f.kind}.zst`);
        await download(`${CDN}${f.path}`, zst, { signal: job.ac.signal, onProgress: (p) => { job.received = before + (p.received || 0); changed(); } });
        const packed = await fs.promises.readFile(zst);
        if (sha(packed) !== f.sha256) { fs.rmSync(zst, { force: true }); throw new Error('下載的翻譯檔內容不對，請再試一次'); }
        const raw = await new Promise((res, rej) => { zlib.zstdDecompress(packed, (e, b) => (e ? rej(e) : res(b))); });
        if (sha(raw) !== f.rawSha256) throw new Error('下載的翻譯檔內容不對，請再試一次');
        await fs.promises.writeFile(fileOf(lang, f.kind), raw);
        fs.rmSync(zst, { force: true });
        before += f.size;
        job.received = before;
      }
      job.ac.signal.throwIfAborted(); // 最後一步才按取消的也算
      fs.writeFileSync(mark(lang), JSON.stringify({ version: packs[lang].version }));
    })().catch((e) => {
      fs.rmSync(dirOf(lang), { recursive: true, force: true }); // 不留半份
      if (job.ac.signal.aborted) return;
      throw e;
    }).finally(() => { jobs.delete(lang); changed(); });
    changed();
    return job.done;
  }
  const cancel = (lang) => jobs.get(lang)?.ac.abort();
  async function remove(lang) {
    cancel(lang);
    await jobs.get(lang)?.done.catch(() => {});
    await stop();
    fs.rmSync(dirOf(lang), { recursive: true, force: true });
    changed();
  }

  // ---- 背景執行緒 ----
  let worker = null;
  let idle = null;
  let seq = 0;
  const waiting = new Map(); // id → { resolve, reject }
  function drop(error) {
    const w = worker;
    worker = null;
    clearTimeout(idle);
    for (const x of waiting.values()) x.reject(error);
    waiting.clear();
    return w?.terminate?.();
  }
  let era = 0; // stop() 之後，還在排隊的不要再開一個新的執行緒
  const stop = async () => { era++; await drop(new Error('翻譯已停止')); };
  function open() {
    if (worker) return worker;
    const w = new WorkerImpl(fs.readFileSync(path.join(__dirname, 'local-translate-worker.cjs'), 'utf8'), {
      eval: true,
      workerData: {
        glue: fs.readFileSync(path.join(VENDOR, 'bergamot-translator.js'), 'utf8'),
        wasm: new Uint8Array(zlib.zstdDecompressSync(fs.readFileSync(path.join(VENDOR, 'bergamot-translator.wasm.zst')))),
      },
    });
    w.on('message', ({ id, out, error }) => {
      const x = waiting.get(id);
      waiting.delete(id);
      if (error) x?.reject(new Error(error)); else x?.resolve(out);
    });
    const dead = (e) => { if (worker === w) drop(e instanceof Error ? e : new Error('翻譯引擎意外結束，請再試一次')); };
    w.on('error', dead);
    w.on('exit', dead);
    w.unref?.();
    worker = w;
    return w;
  }
  function send(key, lang, texts) {
    clearTimeout(idle);
    return new Promise((resolve, reject) => {
      const id = ++seq;
      const limit = setTimeout(() => drop(new Error('翻譯太久沒有完成，請再試一次')), JOB_MS);
      const end = (fn) => (v) => {
        clearTimeout(limit);
        if (!waiting.size) { clearTimeout(idle); idle = setTimeout(() => { stop(); }, idleMs); idle.unref?.(); }
        fn(v);
      };
      waiting.set(id, { resolve: end(resolve), reject: end(reject) });
      let w;
      try { w = open(); } catch (e) { waiting.get(id).reject(e); waiting.delete(id); return; }
      w.postMessage({ id, key, files: Object.fromEntries(packs[lang].files.map((f) => [f.kind, fileOf(lang, f.kind)])), texts });
    });
  }
  let chain = Promise.resolve(); // 一批一批來，逾時才不會把排隊的時間也算進去
  /** @param lang 'en'（英→繁中）或 'ja'（日→英） */
  async function run(lang, texts) {
    const out = [];
    const mine = era;
    for (let i = 0; i < texts.length;) {
      let n = 1;
      for (let len = texts[i].length; n < BATCH && i + n < texts.length && (len += texts[i + n].length) <= BATCH_CHARS;) n++;
      const part = texts.slice(i, i + n);
      i += n;
      const job = chain.then(() => (mine === era ? null : Promise.reject(new Error('翻譯已停止')))).then(() => send(lang === 'ja' ? 'ja>en' : 'en>zh', lang, part));
      chain = job.catch(() => {});
      out.push(...await job);
    }
    return out;
  }

  return { status, installed, install, cancel, remove, run, stop, running: () => Boolean(worker) };
}

module.exports = { createLocalTranslate, LANGS, PACKS, sizeOf, IDLE_MS };

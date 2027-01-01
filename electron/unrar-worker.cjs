// 解 rar 是同步的 wasm，大檔會讓整個視窗停住、也沒辦法中途取消：放到另一個執行緒（installer.cjs 呼叫）
const { parentPort, workerData } = require('node:worker_threads');
const { unrar } = require('./unrar.cjs');

unrar(workerData).then(() => parentPort.postMessage({ ok: true }), (e) => parentPort.postMessage({ error: { message: String(e?.message || e), reason: e?.reason, code: e?.code } }));

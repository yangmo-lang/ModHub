const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const logger = require('../electron/logger.cjs');

test('init 前的紀錄會補寫、tail 讀得到、超過上限會換檔', () => {
  logger.write('INFO', 'before init');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'log-'));
  logger.init(dir);
  logger.write('ERROR', new Error('boom'));
  const t = logger.tail(10).join('\n');
  assert.match(t, /before init/);
  assert.match(t, /\[ERROR\] Error: boom/);
  fs.appendFileSync(path.join(dir, 'modhub.log'), 'x'.repeat(logger.MAX_BYTES + 10));
  logger.write('INFO', 'after rotate');
  assert.ok(fs.existsSync(path.join(dir, 'modhub.1.log')));
  assert.match(fs.readFileSync(path.join(dir, 'modhub.log'), 'utf8'), /after rotate/);
});

test('wrapIpc：錯誤記下頻道後照常丟出', async () => {
  const handlers = {};
  const ipc = { handle: (ch, fn) => { handlers[ch] = fn; } };
  logger.wrapIpc(ipc);
  ipc.handle('x:fail', () => { throw new Error('nope'); });
  ipc.handle('x:ok', (_e, a) => a + 1);
  assert.strictEqual(await handlers['x:ok']({}, 1), 2);
  await assert.rejects(handlers['x:fail']({}), /nope/);
  assert.match(logger.tail(200).join('\n'), /ipc x:fail: Error: nope/);
});

test('redact 遮掉使用者資料夾與名稱；diagnostics 不含金鑰', () => {
  assert.strictEqual(logger.redact('C:\\Users\\alice\\AppData x alice', 'C:\\Users\\alice', 'alice'), '%USERPROFILE%\\AppData x %USERNAME%');
  const d = logger.diagnostics({ version: '1.0', settings: { xxmiRoot: 'D:\\X', nexusKeyEnc: 'SECRETVALUE', manualMap: { SRMI: { a: 1, b: 2 } } }, games: [{ id: 'SRMI', available: true, modsDir: 'D:\\X\\SRMI\\Mods' }] });
  assert.ok(!d.includes('SECRETVALUE'));
  assert.match(d, /"manualMap": "2 筆"/);
  assert.match(d, /SRMI  Mods 資料夾存在/);
});

test('scrubSecrets 遮蔽網址參數、Cookie、JSON 與標頭裡的帳號憑證', () => {
  const s = logger.scrubSecrets;
  assert.strictEqual(s('GET https://x.com/api?authkey=abc%2Bdef&lang=zh-tw&size=20'), 'GET https://x.com/api?authkey=***&lang=zh-tw&size=20');
  assert.strictEqual(s('Cookie: ltoken_v2=v2_xyz; ltuid_v2=123; mi18nLang=zh-tw'), 'Cookie: ***');
  assert.strictEqual(s('ltoken_v2=v2_xyz; ltuid_v2=123; mi18nLang=zh-tw'), 'ltoken_v2=***; ltuid_v2=***; mi18nLang=zh-tw');
  assert.strictEqual(s('{"cred":"abc","code":0,"token":"t1"}'), '{"cred":"***","code":0,"token":"***"}');
  assert.strictEqual(s('Authorization: Bearer abc.def'), 'Authorization: ***');
  assert.strictEqual(s('failed with Bearer abc.def-1'), 'failed with Bearer ***');
  assert.strictEqual(s('retcode=-100 message=authkey error'), 'retcode=-100 message=authkey error');
});

test('write 與 diagnostics 都不會留下憑證', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'log-'));
  logger.init(dir);
  logger.write('WARN', new Error('request failed: https://api/x?authkey=SECRET123&game=hk4e'));
  fs.appendFileSync(path.join(dir, 'modhub.log'), 'old line account_token=OLDSECRET\n');
  assert.doesNotMatch(fs.readFileSync(path.join(dir, 'modhub.log'), 'utf8'), /SECRET123/);
  const d = logger.diagnostics({ version: '1', settings: {} });
  assert.doesNotMatch(d, /SECRET123|OLDSECRET/);
  assert.match(d, /authkey=\*\*\*/);
});

test('IPC 錯誤只記一次：Electron 自己印的那行不再寫進紀錄', async () => {
  const fs = require('node:fs');
  const os = require('node:os');
  const path = require('node:path');
  const lg = require('../electron/logger.cjs');
  lg.init(fs.mkdtempSync(path.join(os.tmpdir(), 'mh-dup-')));
  const printed = [];
  const c = { warn: () => {}, error: (...a) => printed.push(a) };
  lg.captureConsole(c);
  let handler;
  const ipc = lg.wrapIpc({ handle: (_ch, fn) => { handler = fn; } });
  ipc.handle('dup:test', () => { throw new Error('壞了喔'); });
  await assert.rejects(handler());
  c.error("Error occurred in handler for 'dup:test':", new Error('壞了喔'));
  c.error("Error occurred in handler for 'other:channel':", new Error('沒包過'));
  const lines = lg.tail(50).filter((l) => /\[(WARN|ERROR)\]/.test(l));
  assert.equal(lines.filter((l) => l.includes('dup:test')).length, 1);
  assert.equal(lines.filter((l) => l.includes('other:channel')).length, 1);
  assert.equal(printed.length, 2); // 主控台照樣看得到
});

test('抽卡紀錄的檔名是 UID：寫進紀錄與診斷時遮掉，丟給畫面的訊息照舊', async () => {
  const fs = require('node:fs');
  const os = require('node:os');
  const path = require('node:path');
  const log = require('../electron/logger.cjs');
  const { writeJson } = require('../electron/json-store.cjs');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'modhub-uid-'));
  try {
    log.init(path.join(dir, 'logs'));
    const file = path.join(dir, '800123456.json');
    fs.mkdirSync(file); // 同名資料夾：寫不進去
    const h = {};
    log.wrapIpc({ handle: (c, f) => { h[c] = f; } }).handle('gacha:test', () => writeJson(file, {}));
    await assert.rejects(h['gacha:test'](), /800123456\.json/);
    const text = log.diagnostics({ settings: {}, games: [] });
    assert.match(text, /ipc gacha:test/);
    assert.ok(!text.includes('800123456'), text);
    const t0 = Date.now();
    log.scrubSecrets('1'.repeat(4000));
    assert.ok(Date.now() - t0 < 500, '一長串數字不會卡住主程序');
    assert.equal(log.scrubSecrets('gryphline-1234567890.json.bak、settings.json、build-20261230'), 'gryphline-#.json.bak、settings.json、build-20261230');
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

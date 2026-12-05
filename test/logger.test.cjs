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

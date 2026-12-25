// 底層的英文訊息要換成看得懂的話，而且原文還在；本來就看得懂的不能被改掉
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const yaml = require('js-yaml');
const { humanize, readableError, badConfig } = require('../electron/err-text.cjs');
const logger = require('../electron/logger.cjs');

const HAN = /\p{Script=Han}/u;
const jsonError = (s) => { try { JSON.parse(s); } catch (e) { return e; } return null; };
const RAW = [
  [Object.assign(new TypeError('fetch failed'), { cause: { code: 'ENOTFOUND' } }), /連不上.*fetch failed：ENOTFOUND/],
  [new DOMException('The operation was aborted due to timeout', 'TimeoutError'), /逾時.*aborted due to timeout/],
  [new Error('net::ERR_INTERNET_DISCONNECTED'), /連不上.*ERR_INTERNET_DISCONNECTED/],
  [new Error("ERR_NAME_NOT_RESOLVED (-105) loading 'https://a.b/'"), /連不上.*a\.b/],
  [jsonError('<!DOCTYPE html>'), /不是正確的資料格式.*DOCTYPE/],
  [jsonError('{"a":1,'), /不是正確的資料格式/],
  [new Error('HTTP 500'), /暫時出錯.*HTTP 500/],
  [new Error('HTTP 403（api.nexusmods.com）'), /拒絕.*HTTP 403，api\.nexusmods\.com/],
  [Object.assign(new Error("EPERM: operation not permitted, copyFile 'C:\\M\\mod.ini' -> 'C:\\M\\mod.ini.modhub-orig'"), { code: 'EPERM' }), /「mod\.ini\.modhub-orig」無法讀寫.*EPERM，C:\\M/],
  [new Error("ENOSPC: no space left on device, open 'C:\\M\\_cover.png'"), /磁碟空間不足，「_cover\.png」/],
  [new Error("Cannot read properties of undefined (reading 'x')"), /內部出錯.*reading 'x'/],
];

for (const [e, want] of RAW) {
  test(`翻譯：${e.message.slice(0, 50)}`, () => {
    const t = humanize(e);
    assert.match(t, HAN);
    assert.match(t, want);
    assert.equal(humanize(t), t, '翻過的再翻一次不能變');
  });
}

test('前面已有中文說明時，只換掉後面的原文', () => {
  assert.match(humanize('讀不到最新版：fetch failed'), /^讀不到最新版：連不上伺服器/);
});

test('本來就看得懂的訊息、使用者取消，照原樣', () => {
  for (const s of ['連不上 GitHub，請檢查網路後再試（fetch failed）', '壓縮檔需要密碼', 'HTTP 503：維護中（x.com）', '「presets.json」寫不進去（EPERM）']) assert.equal(humanize(new Error(s)), s);
  const e = new Error('壓縮檔需要密碼');
  assert.equal(readableError(e), e);
});

test('IPC 丟出的錯誤會翻譯，原本的錯誤與代碼還拿得到', async () => {
  let run;
  logger.wrapIpc({ handle: (_c, fn) => { run = fn; } }).handle('x', () => { throw Object.assign(new TypeError('fetch failed'), { code: 'X' }); });
  await assert.rejects(run(), (e) => /^連不上伺服器/.test(e.message) && e.cause.message === 'fetch failed' && e.code === 'X');
});

test('工具設定檔壞掉：說檔名、第幾行、怎麼處理', () => {
  let y; try { yaml.load('a: [1,\n b: {'); } catch (e) { y = e; }
  assert.match(badConfig(y, 'config.yaml', '三月七小助手'), /^讀不懂 config\.yaml：第 \d+ 行附近的格式有錯。請打開 三月七小助手/);
  assert.match(badConfig(jsonError('{"version": 1, '), 'mxu-MaaEnd.json', 'MaaEnd'), /讀不懂 mxu-MaaEnd\.json.*MaaEnd/);
  assert.match(badConfig(Object.assign(new Error("EBUSY: resource busy or locked, open 'C:\\x\\config.yaml'"), { code: 'EBUSY' }), 'config.yaml', 'x'), /^讀不到 config\.yaml.*正被其他程式使用/);
});

test('介面只有一份 errText（各檔自己寫的會漏掉 TypeError:）', () => {
  const src = path.join(__dirname, '..', 'src');
  const all = (d) => fs.readdirSync(d, { withFileTypes: true }).flatMap((x) => (x.name === '__tests__' ? [] : x.isDirectory() ? all(path.join(d, x.name)) : [path.join(d, x.name)]));
  const own = all(src).filter((f) => /\.jsx?$/.test(f) && fs.readFileSync(f, 'utf8').includes('Error invoking remote method')).map((f) => path.basename(f));
  assert.deepEqual(own, ['errText.js']);
});

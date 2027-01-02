const test = require('node:test');
const assert = require('node:assert');
const epic = require('../electron/epic.cjs');
const { csvFields } = require('../electron/onedragon-main.cjs');

test('判斷 Epic 版：路徑在 Epic Games 底下，或 config.ini 的 cps 含 epic', () => {
  assert.equal(epic.isEpicGameDir('C:\\Program Files\\Epic Games\\ArknightsEndfieldgowoU\\games\\EndField Game', { read: () => { throw new Error('x'); } }), true);
  assert.equal(epic.isEpicGameDir('C:\\ZenlessZoneZero Game', { read: () => '[General]\r\ngame_version=3.3.0\r\ncps=pcseaepic\r\n' }), true);
  assert.equal(epic.isEpicGameDir('C:\\ZenlessZoneZero Game', { read: () => '[General]\r\ncps=hyp_hoyoverse\r\n' }), false);
  assert.equal(epic.isEpicGameDir('D:\\Games\\ZZZ', { read: () => { throw new Error('ENOENT'); } }), false);
  assert.equal(epic.isEpicGameDir(''), false);
});

test('XXMI 設定裡的遊戲資料夾、Epic 協定指令裡的啟動器路徑', () => {
  const read = () => JSON.stringify({ Importers: { ZZMI: { Importer: { game_folder: 'C:/ZenlessZoneZero Game' } } } });
  assert.equal(epic.xxmiGameFolder('X', 'ZZMI', { read }), 'C:/ZenlessZoneZero Game');
  assert.equal(epic.xxmiGameFolder('X', 'SRMI', { read }), '');
  assert.equal(epic.parseProtocolCommand('    (Default)    REG_SZ    "C:\\Program Files (x86)\\Epic Games\\Launcher\\Portal\\Binaries\\Win64\\EpicGamesLauncher.exe" %1'),
    'C:\\Program Files (x86)\\Epic Games\\Launcher\\Portal\\Binaries\\Win64\\EpicGamesLauncher.exe');
  assert.equal(epic.parseProtocolCommand('nothing'), '');
});

test('確保啟動器：已在執行就不動；沒有就背景開啟（-silent）並等它就緒；找不到啟動器照常繼續', async () => {
  const waitFor = async (check) => { for (let i = 0; i < 5; i++) if (await check()) return true; return false; };
  const sleep = async () => {};
  let running = true;
  const spawned = [];
  const spawnImpl = (exe, args) => { spawned.push([exe, args]); running = true; return { on() {}, unref() {} }; };
  assert.equal(await epic.ensureLauncher({ processRunning: async () => running, waitFor, sleep, spawnImpl, findLauncherExe: async () => 'E.exe' }), 'already');
  assert.equal(spawned.length, 0);
  running = false;
  assert.equal(await epic.ensureLauncher({ processRunning: async () => running, waitFor, sleep, spawnImpl, findLauncherExe: async () => 'E.exe' }), 'started');
  assert.deepEqual(spawned, [['E.exe', ['-silent']]]);
  running = false;
  assert.equal(await epic.ensureLauncher({ processRunning: async () => running, waitFor, sleep, spawnImpl, findLauncherExe: async () => '' }), 'missing');
  assert.equal(await epic.ensureLauncher({ processRunning: async () => false, waitFor, sleep, spawnImpl: () => ({}), findLauncherExe: async () => 'E.exe' }), 'timeout');
});

test('tasklist CSV：欄位含逗號、引號', () => {
  assert.deepEqual(csvFields('"ZenlessZoneZero.exe","123","Console","1","3,226,712 K"'), ['ZenlessZoneZero.exe', '123', 'Console', '1', '3,226,712 K']);
  assert.deepEqual(csvFields('"a ""b"" c","2"'), ['a "b" c', '2']);
  assert.deepEqual(csvFields('資訊: 沒有執行中的工作符合指定的準則。'), []);
});

test('啟動器裝在中文資料夾：reg 的輸出變亂碼時改用 UTF-8 再讀一次；正常的不用', async () => {
  const exe = 'D:\\遊戲\\EpicGamesLauncher.exe';
  let asked = 0;
  const powershell = async () => { asked++; return `"${exe}" %1`; };
  const reg = (p) => (_c, _a, _o, cb) => cb(null, `    (預設值)    REG_SZ    "${p}" %1`);
  assert.equal(await epic.findLauncherExe({ exists: (p) => p === exe, execFileImpl: reg('D:\\\ufffd\ufffd\\EpicGamesLauncher.exe'), powershell }), exe);
  assert.equal(await epic.findLauncherExe({ exists: (p) => p === exe, execFileImpl: reg(exe), powershell }), exe);
  assert.equal(asked, 1);
});

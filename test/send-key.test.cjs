const test = require('node:test');
const assert = require('node:assert');
const { EventEmitter } = require('node:events');
const { PassThrough } = require('node:stream');
const sk = require('../electron/send-key.cjs');

test('parseKeyCombo：解析 3DMigoto 按鍵、略過 no_*、擋掉手把滑鼠與危險組合鍵', () => {
  assert.deepStrictEqual(sk.parseKeyCombo('no_alt ctrl 7'), { mods: [0x11], keys: [0x37] });
  assert.deepStrictEqual(sk.parseKeyCombo('no_modifiers \\'), { mods: [], keys: [0xdc] });
  assert.deepStrictEqual(sk.parseKeyCombo('shift vk_numpad5'), { mods: [0x10], keys: [0x65] });
  assert.deepStrictEqual(sk.parseKeyCombo('F10'), { mods: [], keys: [0x79] });
  assert.deepStrictEqual(sk.parseKeyCombo('ctrl up'), { mods: [0x11], keys: [0x26] });
  assert.deepStrictEqual(sk.parseKeyCombo('0x41'), { mods: [], keys: [0x41] });

  // 無法以鍵盤送出或危險系統鍵：回傳 null
  assert.strictEqual(sk.parseKeyCombo('XB_DPAD_UP XB_A'), null);
  assert.strictEqual(sk.parseKeyCombo('vk_lbutton'), null);
  assert.strictEqual(sk.parseKeyCombo('0x01'), null);
  assert.strictEqual(sk.parseKeyCombo('ctrl'), null);
  assert.strictEqual(sk.parseKeyCombo('alt f4'), null);
  assert.strictEqual(sk.parseKeyCombo('alt tab'), null);
  assert.strictEqual(sk.parseKeyCombo('ctrl alt delete'), null);
  assert.strictEqual(sk.parseKeyCombo('win l'), null);
  assert.strictEqual(sk.parseKeyCombo(''), null);
});

test('processNamesFor：各遊戲與 EFF 對應正確執行檔名', () => {
  assert.deepStrictEqual(sk.processNamesFor('SRMI'), ['starrail']);
  assert.deepStrictEqual(sk.processNamesFor('EFF'), ['endfield']);
  assert.deepStrictEqual(sk.processNamesFor('GIMI'), ['genshinimpact', 'yuanshen']);
  assert.deepStrictEqual(sk.processNamesFor('UNKNOWN'), []);
});

test('createKeySender：依序排隊送出並翻譯回覆狀態碼', async () => {
  const sent = [];
  let spawned = 0;
  const fakeSpawn = () => {
    spawned++;
    const child = new EventEmitter();
    child.stdout = new PassThrough();
    child.stderr = new PassThrough();
    child.stdin = new PassThrough();
    child.kill = () => {};
    child.stdin.on('data', (chunk) => {
      for (const line of String(chunk).split('\n').map((s) => s.trim()).filter(Boolean)) {
        const req = JSON.parse(line);
        sent.push(req);
        const code = req.keys[0] === 0x79 ? 'OK' : req.keys[0] === 0x37 ? 'UIPI' : 'NOT_RUNNING';
        child.stdout.write(`${JSON.stringify({ id: req.id, code })}\n`);
      }
    });
    setImmediate(() => child.stdout.write('READY\n'));
    return child;
  };
  const sender = sk.createKeySender({ spawnImpl: fakeSpawn, idleMs: 0 });
  const [r1, r2, r3, r4] = await Promise.all([
    sender.send('SRMI', 'F10'),
    sender.send('SRMI', 'ctrl 7'),
    sender.send('EFF', 'no_modifiers \\'),
    sender.send('SRMI', 'XB_A'),
  ]);
  assert.strictEqual(spawned, 1, '同一個常駐幫手重複使用');
  assert.strictEqual(r1.ok, true);
  assert.strictEqual(r2.ok, false);
  assert.strictEqual(r2.reason, 'uipi');
  assert.strictEqual(r3.ok, false);
  assert.strictEqual(r3.reason, 'not_running');
  assert.strictEqual(r4.ok, false);
  assert.strictEqual(r4.reason, 'unsupported');
  assert.strictEqual(sent.length, 3);
  assert.deepStrictEqual(sent[2].procs, ['endfield']);
  sender.destroy();
});

test('Windows PowerShell 幫手可成功編譯 C# 並正確回覆 NOT_RUNNING', { skip: process.platform !== 'win32' }, async () => {
  const { spawn } = require('node:child_process');
  const encoded = Buffer.from(sk.HELPER_SCRIPT, 'utf16le').toString('base64');
  const child = spawn('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-EncodedCommand', encoded], {
    windowsHide: true,
    stdio: ['pipe', 'pipe', 'pipe'],
  });
  try {
    const out = await new Promise((resolve, reject) => {
      let buf = '';
      let sent = false;
      let errOut = '';
      const timer = setTimeout(() => reject(new Error(`timeout stderr=${errOut}`)), 15000);
      child.stderr.on('data', (d) => { errOut += String(d); });
      child.stdout.setEncoding('utf8');
      child.stdout.on('data', (chunk) => {
        buf += chunk;
        let idx;
        while ((idx = buf.indexOf('\n')) >= 0) {
          const line = buf.slice(0, idx).trim();
          buf = buf.slice(idx + 1);
          if (!sent && line === 'READY') {
            sent = true;
            child.stdin.write(`${JSON.stringify({ id: 7, procs: ['__modhub_never_exists__'], mods: [0x11], keys: [0x37] })}\n`);
          } else if (sent && line.startsWith('{')) {
            clearTimeout(timer);
            resolve(JSON.parse(line));
          }
        }
      });
      child.on('error', (e) => { clearTimeout(timer); reject(e); });
    });
    assert.deepStrictEqual(out, { id: 7, code: 'NOT_RUNNING' });
  } finally {
    try { child.stdin.end(); } catch {}
    try { child.kill(); } catch {}
  }
});

test('切不回遊戲視窗時不送按鍵：先確認最前面的視窗是遊戲的', { skip: process.platform !== 'win32' }, () => {
  // 只問最前面的視窗是誰的，不切換視窗也不送鍵；不存在的程序一定不是
  const code = sk.HELPER_SCRIPT.slice(0, sk.HELPER_SCRIPT.indexOf("[Console]::Out.WriteLine('READY')"));
  const script = `${code}\n[ModHubKeySender]::WaitForeground(2147483646, 40)`;
  const out = require('node:child_process').execFileSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-EncodedCommand', Buffer.from(script, 'utf16le').toString('base64')], { windowsHide: true, encoding: 'utf8', timeout: 20000, stdio: ['ignore', 'pipe', 'ignore'] });
  assert.equal(out.trim(), 'False');
  const send = sk.HELPER_SCRIPT.slice(sk.HELPER_SCRIPT.indexOf('string SendToGame'));
  assert.ok(send.indexOf('return "NOT_FOREGROUND"') > 0 && send.indexOf('return "NOT_FOREGROUND"') < send.indexOf('SendMany('));
});

test('createKeySender：送出失敗後閒置也會關掉幫手程序', { skip: process.platform !== 'win32' }, async () => {
  let killed = 0;
  const fakeSpawn = () => {
    const child = new EventEmitter();
    child.stdout = new PassThrough();
    child.stderr = new PassThrough();
    child.stdin = { write() { throw new Error('寫不進去'); }, end() {} };
    child.kill = () => { killed++; };
    setImmediate(() => child.stdout.write('READY\n'));
    return child;
  };
  const sender = sk.createKeySender({ spawnImpl: fakeSpawn, idleMs: 20 });
  await assert.rejects(sender.send('SRMI', 'F10'), /寫不進去/);
  await new Promise((r) => setTimeout(r, 80));
  assert.equal(killed, 1);
});

// 簡中 zip 檔名、rar 在另一個執行緒解壓
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const zlib = require('node:zlib');
const { zipCodepage, looksGbk } = require('../electron/zip-names.cjs');
const { extractArchive } = require('../electron/installer.cjs');

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'modhub-names-'));
const crc = (b) => zlib.crc32(b) >>> 0;
function zip(files, flag = 0) {
  const body = []; const dir = []; let off = 0;
  for (const [n, d] of files) {
    const h = Buffer.alloc(30); h.writeUInt32LE(0x04034b50, 0); h.writeUInt16LE(20, 4); h.writeUInt16LE(flag, 6); h.writeUInt32LE(crc(d), 14); h.writeUInt32LE(d.length, 18); h.writeUInt32LE(d.length, 22); h.writeUInt16LE(n.length, 26);
    const c = Buffer.alloc(46); c.writeUInt32LE(0x02014b50, 0); c.writeUInt16LE(20, 4); c.writeUInt16LE(20, 6); c.writeUInt16LE(flag, 8); c.writeUInt32LE(crc(d), 16); c.writeUInt32LE(d.length, 20); c.writeUInt32LE(d.length, 24); c.writeUInt16LE(n.length, 28); c.writeUInt32LE(off, 42);
    body.push(h, n, d); dir.push(c, n); off += 30 + n.length + d.length;
  }
  const cd = Buffer.concat(dir); const e = Buffer.alloc(22);
  e.writeUInt32LE(0x06054b50, 0); e.writeUInt16LE(files.length, 8); e.writeUInt16LE(files.length, 10); e.writeUInt32LE(cd.length, 12); e.writeUInt32LE(off, 16);
  return Buffer.concat([...body, cd, e]);
}
const hex = (s) => Buffer.from(s, 'hex');
const LIUYING = hex('c1f7d3a9'); // 流萤
const TIETU = hex('ccf9cdbc'); // 贴图

test('簡中 zip：檔名解成正確的中文，不是亂碼', async () => {
  const dir = tmp();
  const file = path.join(dir, 'a.zip');
  fs.writeFileSync(file, zip([[Buffer.concat([LIUYING, Buffer.from('/'), TIETU, Buffer.from('.dds')]), Buffer.from('x')]]));
  assert.equal(zipCodepage(file), '936');
  await extractArchive(file, path.join(dir, 'out'));
  assert.deepEqual(fs.readdirSync(path.join(dir, 'out', '流萤')), ['贴图.dds']);
});

test('繁中（Big5）、UTF-8、純英文的檔名不指定字碼頁', () => {
  const dir = tmp();
  const at = (n, b) => { const f = path.join(dir, n); fs.writeFileSync(f, b); return f; };
  const d = Buffer.from('x');
  assert.equal(looksGbk([hex('acb5c3e5')]), false); // 流螢（第二個字是常用區）
  assert.equal(looksGbk([hex('b6cfb9cf')]), false); // 圖片之類的常用字
  assert.equal(zipCodepage(at('b.zip', zip([[hex('b44ab74e'), d]]))), ''); // 第二個位元組小於 A1
  assert.equal(zipCodepage(at('u.zip', zip([[Buffer.from('流萤.ini'), d]], 0x800))), '');
  assert.equal(zipCodepage(at('v.zip', zip([[Buffer.from('流萤.ini'), d]]))), ''); // 沒標記但其實是 UTF-8
  assert.equal(zipCodepage(at('e.zip', zip([[Buffer.from('a.ini'), d]]))), '');
  assert.equal(zipCodepage(at('x.zip', Buffer.from('not a zip'))), '');
});

test('簡中檔名：夾一個 GB2312 沒有的字也認得；夠多字都符合時，沒有罕用字也認得', () => {
  assert.equal(looksGbk([hex('dcbdc4fec4c8'), hex('d1b2')]), true); // 有罕用區的字
  assert.equal(looksGbk([hex('dcbdc4fec4c8'), hex('d1b2'), hex('d1595c')]), true); // 裏
  const plain = ['b0a1', 'b0a2', 'b1a3', 'b1a4', 'b2a5', 'b2a6', 'b3a7', 'b3a8', 'b4a9'];
  assert.equal(looksGbk(plain.map(hex)), false); // 太少字，不能確定
  assert.equal(looksGbk([...plain, 'b4aa'].map(hex)), true);
  assert.equal(looksGbk([...plain, 'b4aa', 'b440'].map(hex)), false); // 有繁中才會出現的位元組
});

function rar(files) {
  const seal = (b) => { b.writeUInt16LE(crc(b.subarray(2)) & 0xffff, 0); return b; };
  const main = Buffer.alloc(13); main[2] = 0x73; main.writeUInt16LE(13, 5);
  const end = Buffer.alloc(7); end[2] = 0x7b; end.writeUInt16LE(0x4000, 3); end.writeUInt16LE(7, 5);
  const parts = files.map(([name, d]) => {
    const n = Buffer.from(name); const b = Buffer.alloc(32 + n.length);
    b[2] = 0x74; b.writeUInt16LE(0x8000, 3); b.writeUInt16LE(b.length, 5); b.writeUInt32LE(d.length, 7); b.writeUInt32LE(d.length, 11); b[15] = 2;
    b.writeUInt32LE(crc(d), 16); b.writeUInt32LE(0x58000000, 20); b[24] = 20; b[25] = 0x30; b.writeUInt16LE(n.length, 26); b.writeUInt32LE(0x20, 28); n.copy(b, 32);
    return Buffer.concat([seal(b), d]);
  });
  return Buffer.concat([hex('526172211a0700'), seal(main), ...parts, seal(end)]);
}

test('rar：在背景解壓；可以中途取消；壞檔有看得懂的訊息', async () => {
  const dir = tmp();
  const file = path.join(dir, 'a.rar');
  fs.writeFileSync(file, rar([['Skin\\mod.ini', Buffer.from('[A]')]]));
  await extractArchive(file, path.join(dir, 'out'));
  assert.equal(fs.readFileSync(path.join(dir, 'out', 'Skin', 'mod.ini'), 'utf8'), '[A]');
  const ac = new AbortController();
  const p = extractArchive(file, path.join(dir, 'out2'), '', { signal: ac.signal });
  ac.abort();
  await assert.rejects(p, { name: 'AbortError' });
  fs.writeFileSync(file, 'nope');
  await assert.rejects(extractArchive(file, path.join(dir, 'out3')));
});

test('副檔名和內容不符照樣解得開：看檔頭決定用哪個解壓程式', async () => {
  const dir = tmp();
  const { run7z } = require('../electron/installer.cjs');
  const at = (n, b) => { const f = path.join(dir, n); fs.writeFileSync(f, b); return f; };
  const names = async (f) => { const out = `${f}-out`; await extractArchive(f, out); return fs.readdirSync(out); };
  assert.deepEqual(await names(at('其實是zip.rar', zip([[Buffer.concat([LIUYING, TIETU, Buffer.from('.dds')]), Buffer.from('x')]]))), ['流萤贴图.dds']); // 簡中檔名也要對
  assert.deepEqual(await names(at('其實是rar.zip', rar([['mod.ini', Buffer.from('[A]')]]))), ['mod.ini']);
  await run7z(['a', path.join(dir, 'b.7z'), at('mod.ini', '[B]'), '-bd', '-bso0', '-bsp0']);
  fs.renameSync(path.join(dir, 'b.7z'), path.join(dir, 'b.rar'));
  assert.deepEqual(await names(path.join(dir, 'b.rar')), ['mod.ini']);
});

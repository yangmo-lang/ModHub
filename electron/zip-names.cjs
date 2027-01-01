// zip 裡沒標 UTF-8 的檔名是用打包者電腦的字碼頁存的；簡中電腦打包的在繁中 Windows 會解成亂碼，
// ini 找不到貼圖。7z 預設用這台電腦的字碼頁，這裡看檔名的位元組判斷是不是簡中（GBK）
const fs = require('node:fs');

const TAIL = 65557; // 結尾紀錄 22 位元組 + 註解上限
const MAX_DIR = 32 * 1024 * 1024;

/** 中央目錄裡沒標 UTF-8、又有非 ASCII 字元的檔名（原始位元組） */
function rawNames(file) {
  const fd = fs.openSync(file, 'r');
  try {
    const size = fs.fstatSync(fd).size;
    const tail = Buffer.alloc(Math.min(size, TAIL));
    fs.readSync(fd, tail, 0, tail.length, size - tail.length);
    const end = tail.lastIndexOf(Buffer.from([0x50, 0x4b, 5, 6]));
    if (end < 0) return [];
    const len = tail.readUInt32LE(end + 12);
    const at = tail.readUInt32LE(end + 16);
    if (len > MAX_DIR || at + len > size) return []; // zip64 或壞掉的：照 7z 預設
    const dir = Buffer.alloc(len);
    fs.readSync(fd, dir, 0, len, at);
    const out = [];
    for (let i = 0; i + 46 <= len && dir.readUInt32LE(i) === 0x02014b50;) {
      const n = dir.readUInt16LE(i + 28);
      const name = dir.subarray(i + 46, i + 46 + n);
      if (!(dir.readUInt16LE(i + 8) & 0x800) && name.some((b) => b >= 0x80)) out.push(name);
      i += 46 + n + dir.readUInt16LE(i + 30) + dir.readUInt16LE(i + 32);
    }
    return out;
  } finally { fs.closeSync(fd); }
}

/**
 * 是不是簡中（GBK）檔名。看不重複的中文字：
 * - 繁中（Big5）約四成的字第二個位元組小於 0xA1，簡中常用字（GB2312）都不會
 * - 照 Big5 解會落在罕用字區的，也是簡中的證據；沒有這種字時，要夠多字都符合才算
 * 簡中檔名裡偶爾夾一兩個 GB2312 沒有的字（裏、喆）：證據夠就容許
 */
function looksGbk(names) {
  const pairs = new Set();
  for (const b of names) {
    for (let i = 0; i < b.length; i++) {
      if (b[i] < 0x80) continue;
      if (i + 1 >= b.length || b[i] === 0x80 || b[i + 1] < 0x40 || b[i + 1] === 0x7f || b[i + 1] === 0xff) return false;
      pairs.add((b[i] << 8) | b[i + 1]);
      i++;
    }
  }
  let rare = 0;
  let outside = 0;
  for (const p of pairs) {
    const [hi, lo] = [p >> 8, p & 0xff];
    if (lo < 0xa1 || hi < 0xa1 || hi > 0xf7 || (hi >= 0xaa && hi <= 0xaf)) outside++;
    else if (hi >= 0xc7) rare++; // Big5 次常用字與空白區
  }
  if (outside) return rare >= 2 && outside <= pairs.size / 4;
  return rare > 0 || pairs.size >= 10;
}

/** 要另外指定給 7z 的字碼頁；不用指定就是空字串 */
function zipCodepage(file) {
  try {
    const names = rawNames(file);
    if (!names.length || names.every((b) => isUtf8(b))) return '';
    return looksGbk(names) ? '936' : '';
  } catch { return ''; }
}
const isUtf8 = (b) => { try { new TextDecoder('utf-8', { fatal: true }).decode(b); return true; } catch { return false; } };

module.exports = { zipCodepage, looksGbk };

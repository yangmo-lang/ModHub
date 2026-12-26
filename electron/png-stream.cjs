// 分段寫 PNG：截圖一段一段進來，壓縮交給 zlib 的背景執行緒。
// nativeImage.toPNG() 會同步壓縮，很長的圖會讓主程序停住好幾秒，這段時間 ModHub 其他功能都沒反應。
const zlib = require('node:zlib');

const SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

function chunk(type, data) {
  const head = Buffer.alloc(8);
  head.writeUInt32BE(data.length, 0);
  head.write(type, 4, 'latin1');
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(zlib.crc32(data, zlib.crc32(head.subarray(4))), 0);
  return Buffer.concat([head, data, crc]);
}

/** BGRA 點陣 → PNG 的資料列（RGB，每列用「和上一列的差」編碼）；prev 是上一段的最後一列 */
function encodeRows(bgra, width, height, prev) {
  const stride = width * 3 + 1;
  const out = Buffer.allocUnsafe(stride * height);
  let above = prev;
  for (let y = 0, src = 0, dst = 0; y < height; y++) {
    out[dst++] = 2; // 濾波方式：Up
    const row = Buffer.allocUnsafe(width * 3);
    for (let x = 0; x < row.length; x += 3, src += 4) {
      row[x] = bgra[src + 2];
      row[x + 1] = bgra[src + 1];
      row[x + 2] = bgra[src];
      out[dst++] = row[x] - above[x];
      out[dst++] = row[x + 1] - above[x + 1];
      out[dst++] = row[x + 2] - above[x + 2];
    }
    above = row;
  }
  return { out, last: above };
}

/** 用法：const png = createPng(寬); await png.add(bgra, 高); … const buffer = await png.end(); */
function createPng(width) {
  const deflate = zlib.createDeflate({ level: 6 });
  const packed = [];
  let failed = null;
  deflate.on('data', (d) => packed.push(d));
  const finished = new Promise((resolve, reject) => { deflate.on('end', resolve); deflate.on('error', (e) => { failed = e; reject(e); }); });
  finished.catch(() => { /* add 或 end 會丟出來 */ });
  let prev = Buffer.alloc(width * 3);
  let height = 0;
  return {
    async add(bgra, rows) {
      if (failed) throw failed;
      if (bgra.length !== width * rows * 4) throw new Error('截圖大小不對，請再試一次');
      const { out, last } = encodeRows(bgra, width, rows, prev);
      prev = last;
      height += rows;
      await new Promise((resolve, reject) => { deflate.write(out, (e) => (e ? reject(e) : resolve())); });
    },
    async end() {
      deflate.end();
      await finished;
      const ihdr = Buffer.alloc(13);
      ihdr.writeUInt32BE(width, 0);
      ihdr.writeUInt32BE(height, 4);
      ihdr[8] = 8; // 每色 8 位元
      ihdr[9] = 2; // RGB
      return Buffer.concat([SIGNATURE, chunk('IHDR', ihdr), chunk('IDAT', Buffer.concat(packed)), chunk('IEND', Buffer.alloc(0))]);
    },
  };
}

/** PNG 檔頭裡的寬高（不用整張解碼） */
const pngSize = (png) => ({ width: png.readUInt32BE(16), height: png.readUInt32BE(20) });

module.exports = { createPng, pngSize };

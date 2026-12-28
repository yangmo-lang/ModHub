// 自訂角色圖：一位角色一張，放在 userData/char-art/<遊戲>/<鍵>.<副檔名>。畫面用 modimg:// 讀；匯出的圖把內容嵌進頁面
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { toCn, normalizeName } = require('./characters.cjs');

const GAMES = new Set(['GIMI', 'SRMI', 'ZZMI', 'EFMI']);
const MAX_BYTES = 8 * 1024 * 1024;
const TYPES = {
  png: { ext: 'png', magic: (b) => b.subarray(0, 8).toString('hex') === '89504e470d0a1a0a' },
  jpeg: { ext: 'jpg', magic: (b) => b.subarray(0, 3).toString('hex') === 'ffd8ff' },
  webp: { ext: 'webp', magic: (b) => b.toString('latin1', 0, 4) === 'RIFF' && b.toString('latin1', 8, 12) === 'WEBP' },
};
const MIME = { png: 'png', jpg: 'jpeg', webp: 'webp' };
const FILE = /^(.+)\.(png|jpg|webp)$/;

// 兩服譯名用字不同，簡轉繁對不起來的
const EF_SAME = { 洛西: '洛茜' };

const artDir = (userData) => path.join(userData, 'char-art');

/** 檔名用的鍵。終末地戰績和展示櫃的 id 不同，用簡體名字；其他遊戲用 id。輸入的內容不會直接組進路徑 */
function keyOf(gameId, c) {
  const name = () => { const n = toCn(normalizeName(String(c?.names?.[1] || c?.name || ''))); return EF_SAME[n] || n; };
  const raw = gameId === 'EFMI' ? name() : String(c?.id ?? '').split('-')[0];
  if (!raw) return '';
  // 中文名、符號、Windows 保留的裝置名稱改用雜湊
  const safe = /^[A-Za-z0-9_-]{1,64}$/.test(raw) && !/^(con|prn|aux|nul|com\d|lpt\d)$/i.test(raw);
  return safe ? raw : `h-${crypto.createHash('sha1').update(raw).digest('hex')}`;
}

/** 這個遊戲有自訂圖的角色：鍵 → 檔案路徑 */
function filesOf(userData, gameId) {
  const out = new Map();
  if (!GAMES.has(gameId)) return out;
  const dir = path.join(artDir(userData), gameId);
  let names = [];
  try { names = fs.readdirSync(dir); } catch { return out; }
  for (const n of names) {
    const m = FILE.exec(n);
    if (m) out.set(m[1], path.join(dir, n));
  }
  return out;
}

const find = (userData, gameId, c) => filesOf(userData, gameId).get(keyOf(gameId, c)) || '';

function target(gameId, c) {
  const key = GAMES.has(gameId) ? keyOf(gameId, c) : '';
  if (!key) throw new Error('這個角色不能換圖');
  return key;
}

function removeFiles(dir, key, keep) {
  for (const ext of Object.keys(MIME)) if (ext !== keep) fs.rmSync(path.join(dir, `${key}.${ext}`), { force: true });
}

function set(userData, gameId, c, dataUrl) {
  const key = target(gameId, c);
  const head = typeof dataUrl === 'string' && /^data:image\/(webp|png|jpeg);base64,/.exec(dataUrl);
  if (!head) throw new Error('只支援 PNG、JPG、WebP 圖片');
  const body = dataUrl.slice(head[0].length);
  if (body.length > Math.ceil(MAX_BYTES / 3) * 4) throw new Error('圖片太大（上限 8 MB）');
  const data = Buffer.from(body, 'base64');
  if (data.length > MAX_BYTES) throw new Error('圖片太大（上限 8 MB）');
  const type = TYPES[head[1]];
  if (!type.magic(data)) throw new Error('圖片內容不對，請換一張');
  const dir = path.join(artDir(userData), gameId);
  fs.mkdirSync(dir, { recursive: true });
  const dest = path.join(dir, `${key}.${type.ext}`);
  try { fs.writeFileSync(`${dest}.tmp`, data); fs.renameSync(`${dest}.tmp`, dest); } catch (e) { fs.rmSync(`${dest}.tmp`, { force: true }); throw e; }
  removeFiles(dir, key, type.ext);
}

function clear(userData, gameId, c) {
  const key = target(gameId, c);
  removeFiles(path.join(artDir(userData), gameId), key);
}

/** 對有自訂圖的角色做 fn(角色, 檔案路徑)；讀不到檔案的維持原樣。只列一次資料夾 */
function each(userData, gameId, characters, fn) {
  const files = filesOf(userData, gameId);
  if (!files.size) return characters;
  return characters.map((c) => {
    const file = files.get(keyOf(gameId, c));
    if (!file) return c;
    try { return { ...c, ...fn(file) }; } catch { return c; }
  });
}

/** 給畫面：加上 art（modimg 網址，v 讓換過的圖不吃快取） */
const apply = (userData, gameId, characters) => each(userData, gameId, characters,
  (file) => ({ art: `modimg://img/?p=${encodeURIComponent(file)}&v=${Math.round(fs.statSync(file).mtimeMs)}` }));

/** 給匯出的圖：加上 custom（圖片內容）。產圖的頁面讀不了 modimg */
const embed = (userData, gameId, characters) => each(userData, gameId, characters,
  (file) => ({ custom: `data:image/${MIME[FILE.exec(path.basename(file))[2]]};base64,${fs.readFileSync(file).toString('base64')}` }));

function register(ipcMain, ctx) {
  ipcMain.handle('charart:set', (_e, gameId, c, dataUrl) => set(ctx.userData(), gameId, c, dataUrl));
  ipcMain.handle('charart:clear', (_e, gameId, c) => clear(ctx.userData(), gameId, c));
}

module.exports = { register, artDir, keyOf, find, set, clear, apply, embed, MAX_BYTES };

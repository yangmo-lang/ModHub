// 自訂角色圖：存檔、讀回、加到戰績 / 展示櫃 / 匯出的圖；圖片內容是編的
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const electronPath = require.resolve('electron');
require.cache[electronPath] = { id: electronPath, filename: electronPath, loaded: true, exports: { BrowserWindow: class {} } };

const charArt = require('../electron/char-art.cjs');
const banner = require('../electron/records-banner.cjs');
const recordsMain = require('../electron/records-main.cjs');
const { createShowcase } = require('../electron/showcase-main.cjs');
const { createPng } = require('../electron/png-stream.cjs');

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'art-'));
const PNG = Buffer.from('89504e470d0a1a0a00000000', 'hex');
const url = (type, buf) => `data:image/${type};base64,${buf.toString('base64')}`;
const png = url('png', PNG);
const jpg = url('jpeg', Buffer.from('ffd8ffe000', 'hex'));
const webp = url('webp', Buffer.from('RIFF0000WEBPVP8 '));
const list = (ud, game) => fs.readdirSync(path.join(ud, 'char-art', game));

test('存、換格式、清掉：一位角色一個檔案', () => {
  const ud = tmp();
  const c = { id: '1001-2', name: 'a' };
  charArt.set(ud, 'SRMI', c, png);
  assert.deepStrictEqual(list(ud, 'SRMI'), ['1001.png']);
  charArt.set(ud, 'SRMI', { id: 1001 }, webp);
  assert.deepStrictEqual(list(ud, 'SRMI'), ['1001.webp']);
  charArt.set(ud, 'SRMI', c, jpg);
  assert.strictEqual(charArt.find(ud, 'SRMI', c), path.join(ud, 'char-art', 'SRMI', '1001.jpg'));
  charArt.clear(ud, 'SRMI', c);
  assert.deepStrictEqual([list(ud, 'SRMI'), charArt.find(ud, 'SRMI', c)], [[], '']);
});

test('格式、大小、檔頭、路徑', () => {
  const ud = tmp();
  const c = { id: '1' };
  for (const bad of [undefined, 'x', 'data:image/gif;base64,AAAA', 'data:image/png,AAAA']) assert.throws(() => charArt.set(ud, 'SRMI', c, bad), /只支援/);
  assert.throws(() => charArt.set(ud, 'SRMI', c, url('jpeg', PNG)), /內容不對/);
  assert.throws(() => charArt.set(ud, 'SRMI', c, url('png', Buffer.concat([PNG, Buffer.alloc(charArt.MAX_BYTES)]))), /8 MB/);
  assert.throws(() => charArt.set(ud, '..', c, png), /不能換圖/);
  assert.throws(() => charArt.set(ud, 'SRMI', {}, png), /不能換圖/);
  assert.ok(!fs.existsSync(path.join(ud, 'char-art')));
  for (const id of ['../../x', 'a\\b', 'CON', '中']) assert.match(charArt.keyOf('SRMI', { id }), /^h-[0-9a-f]{40}$/, id);
});

test('終末地洛西：戰績是洛西、展示櫃簡體是洛茜，還是同一張', () => {
  assert.strictEqual(charArt.keyOf('EFMI', { name: '洛西' }), charArt.keyOf('EFMI', { name: 'Rossi', names: ['洛西', '洛茜', 'Rossi'] }));
});

test('終末地用簡體名字對：戰績和展示櫃是同一個檔案', () => {
  const ud = tmp();
  charArt.set(ud, 'EFMI', { id: 'sk', name: '莊方宜' }, png);
  const [a] = charArt.apply(ud, 'EFMI', [{ id: '9', name: 'Zhuang', names: ['莊方宜', '庄方宜', 'Zhuang'] }]);
  assert.match(a.art, /^modimg:\/\/img\/\?p=[^&]+char-art[^&]+\.png&v=\d+$/);
  const chars = [{ id: '2', name: '別人' }];
  assert.strictEqual(charArt.apply(ud, 'EFMI', chars)[0], chars[0]);
  assert.strictEqual(charArt.embed(ud, 'EFMI', [{ name: '庄方宜' }])[0].custom, png);
});

test('戰績、展示櫃讀出來才加 art；匯出的圖嵌內容、不裁切，沒有自訂圖的 HTML 不變', async (t) => {
  const ud = tmp();
  const chr = (id) => ({ id, name: `角${id}`, level: 80, rarity: 5, badge: '0', icon: 'https://x/i.png', image: 'https://x/a.png', sets: [], relics: [] });
  const records = JSON.stringify({ SRMI: { gameId: 'SRMI', role: { uid: '100000001', name: '玩家' }, characters: [chr('1001'), chr('1002')] } });
  fs.writeFileSync(path.join(ud, 'records.json'), records);
  const saved = JSON.stringify({ SRMI: [{ gameId: 'SRMI', uid: '100000001', name: '玩家', fetchedAt: 1, characters: [chr('1001')] }] });
  fs.writeFileSync(path.join(ud, 'showcase-saved.json'), saved);
  const showcase = createShowcase({ userData: () => ud });
  const handlers = {};
  const ipc = { handle: (ch, fn) => { handlers[ch] = fn; } };
  recordsMain.register(ipc, { userData: () => ud, emit: () => {}, getShowcase: showcase.saved });
  charArt.register(ipc, { userData: () => ud });
  const out = createPng(2);
  await out.add(Buffer.alloc(16), 2);
  const shot = await out.end();
  let html = '';
  t.mock.method(banner, 'renderBanner', async (h) => { html = h; return { png: shot, missing: 0 }; });
  const render = (opts) => handlers['records:renderBanner']({}, 'SRMI', null, opts);

  handlers['charart:set']({}, 'SRMI', { id: '1001' }, png);
  const [a, b] = handlers['records:get']({}, 'SRMI').characters;
  assert.ok(a.art.startsWith('modimg://') && !('art' in b));
  assert.ok(showcase.saved('SRMI', '100000001').characters[0].art);
  assert.strictEqual(fs.readFileSync(path.join(ud, 'records.json'), 'utf8'), records);
  assert.strictEqual(fs.readFileSync(path.join(ud, 'showcase-saved.json'), 'utf8'), saved);

  const own = `<img src="${png}" style="object-view-box:none;object-position:center top" data-fb="https://x/a.png"`;
  await render({ build: { uid: '100000001', id: '1001' } });
  assert.ok(html.includes(`<img class="art" src="${png}" data-fb="https://x/a.png`) && html.includes(`<img class="bk amb" src="${png}"`) && !html.includes('modimg'));
  for (const opts of [{}, { teams: [{ name: 'x', members: ['1001', '1002'] }] }]) {
    await render(opts);
    assert.ok(html.includes(own) && html.includes(`<img class="bk" src="${png}" style=`), JSON.stringify(opts));
    assert.ok(!html.includes('modimg'));
  }
  await render({ group: true }); // 只有兩位就沒有封面
  assert.ok(!html.includes('class="cover"'));
  assert.ok(banner.bannerHtml({ gameId: 'SRMI', role: {} }, [{ ...chr('1'), image: '', custom: png }]).includes('width:555px;right:60px'));

  await render({ title: `  ${'長'.repeat(30)}<` });
  assert.ok(html.includes(`<h1>${'長'.repeat(20)}</h1>`) && html.includes('<p>玩家 · UID 100000001</p>'));
  await render({ title: '<我的>', build: { uid: '100000001', id: '1001' } });
  assert.ok(html.includes('<h1>&lt;我的&gt;</h1>'));
  handlers['charart:clear']({}, 'SRMI', { id: '1001' });
  await render({});
  assert.ok(!html.includes('data:image') && html.includes('<h1>玩家</h1>'));
});

test('產圖：嵌的圖片不放進網址，載入後放回去', async () => {
  const scripts = [];
  let loaded = '';
  class Win {
    constructor() {
      this.webContents = {
        setZoomFactor() {},
        executeJavaScript: async (s) => { scripts.push(s); return s.includes('offsetHeight') ? { height: 100, missing: 0 } : null; },
        capturePage: async () => ({ getSize: () => ({ width: 2, height: 2 }), toBitmap: () => Buffer.alloc(16) }),
      };
    }
    async loadURL(u) { loaded = decodeURIComponent(u); }
    setContentSize() {}
    isDestroyed() { return true; }
  }
  await banner.renderBanner(`<img src="${png}"><img class="bk" src="${png}"><img src="${jpg}">`, { BrowserWindow: Win });
  assert.ok(!loaded.includes('base64,i') && loaded.includes('data-src="art:0"') && loaded.includes('data-src="art:1"'));
  const images = ['art:0', 'art:0', 'art:1', 'https://x'].map((src) => ({ dataset: { src } }));
  new Function('document', scripts[0])({ images });
  assert.deepStrictEqual(images.map((i) => i.dataset.src), [png, png, jpg, 'https://x']);
});

test('長圖分段截：還沒畫好、截到上一段時再等，不會重複一段', async () => {
  const page = { height: 2500, y: 0 };
  let shown = 0; // 畫面真正畫到的位置，慢兩次才跟上
  let lag = 0;
  let broke = false;
  const shots = [];
  class Win {
    constructor() {
      this.webContents = {
        setZoomFactor() {},
        invalidate() {},
        executeJavaScript: async (s) => {
          if (s.includes('offsetHeight')) return { height: page.height, missing: 0 };
          const m = /scrollTo\(0, (\d+)\)/.exec(s);
          if (m) { page.y = Number(m[1]); lag = page.y ? 2 : 0; }
          return null;
        },
        capturePage: async () => {
          if (!broke) { broke = true; throw new Error('UnknownVizError'); } // 還沒有畫面
          if (lag) lag--; else shown = page.y;
          shots.push(shown);
          return { getSize: () => ({ width: 2, height: 2 }), toBitmap: () => Buffer.alloc(16, shown / 1000 + 1) };
        },
      };
    }
    async loadURL() {}
    setContentSize() {}
    isDestroyed() { return false; }
    destroy() {}
  }
  await banner.renderBanner('<p>x</p>', { BrowserWindow: Win });
  assert.deepStrictEqual(shots, [0, 0, 0, 1000, 1000, 1000, 2000]);
});

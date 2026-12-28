// 產出的圖走 modimg://banner：只回目前這一張，預覽關掉就放掉
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const banner = require('../electron/records-banner.cjs');
const { createPng } = require('../electron/png-stream.cjs');
const recordsMain = require('../electron/records-main.cjs');

test('角色圖：回網址不回 base64，舊序號與關掉預覽後拿不到', async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'banner-url-'));
  fs.writeFileSync(path.join(dir, 'records.json'), JSON.stringify({ SRMI: { gameId: 'SRMI', role: { name: 'A' }, characters: [{ id: '1', name: '角', rarity: 5 }] } }));
  const handlers = {};
  const { bannerPng } = recordsMain.register({ handle: (ch, fn) => { handlers[ch] = fn; } }, { userData: () => dir, emit: () => {} });
  const png = createPng(2);
  await png.add(Buffer.alloc(16), 2);
  const out = await png.end();
  let release;
  const mock = t.mock.method(banner, 'renderBanner', async () => ({ png: out, missing: 0 }));
  const render = () => handlers['records:renderBanner']({}, 'SRMI', null, {});

  const a = await render();
  assert.equal(a.url, 'modimg://banner/?v=1');
  assert.equal(a.dataUrl, undefined);
  assert.equal(bannerPng('1'), out);
  const b = await render();
  assert.equal(b.url, 'modimg://banner/?v=2');
  assert.equal(bannerPng('1'), null);
  assert.equal(bannerPng('2'), out);
  assert.equal(bannerPng(null), null);

  handlers['records:releaseBanner']();
  assert.equal(bannerPng('2'), null);
  await assert.rejects(handlers['records:saveBanner']({}), /請先產生角色圖/);
  await assert.rejects(handlers['records:copyBanner']({}), /請先產生角色圖/);

  // 產到一半就關掉預覽：做完也不留
  mock.mock.mockImplementation(() => new Promise((r) => { release = () => r({ png: out, missing: 0 }); }));
  const pending = render();
  while (!release) await new Promise((r) => setImmediate(r));
  handlers['records:releaseBanner']();
  release();
  const c = await pending;
  assert.equal(bannerPng(c.url.split('v=')[1]), null);
});

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const zlib = require('node:zlib');
const crypto = require('node:crypto');
const { EventEmitter } = require('node:events');
const { createLocalTranslate, PACKS } = require('../electron/local-translate.cjs');
const { translateLocal, translateTitles, langOf, nameToText } = require('../electron/translate.cjs');
const { register } = require('../electron/translate-main.cjs');

const sha = (b) => crypto.createHash('sha256').update(b).digest('hex');
const RAW = Buffer.from('模型內容'.repeat(50));
const ZST = zlib.zstdCompressSync(RAW);
const file = (kind) => ({ kind, path: `${kind}.zst`, size: ZST.length, sha256: sha(ZST), rawSize: RAW.length, rawSha256: sha(RAW) });
const packs = { en: { version: '1', files: [file('model'), file('lex')] }, ja: { version: '1', files: [file('model')] } };
const tmp = (t) => { const d = fs.mkdtempSync(path.join(os.tmpdir(), 'mh-tr-')); t.after(() => fs.rmSync(d, { recursive: true, force: true })); return d; };
const put = (buf) => async (_url, dest, { onProgress }) => { fs.writeFileSync(dest, buf); onProgress({ received: buf.length }); };

class FakeWorker extends EventEmitter {
  constructor(mode) { super(); this.mode = mode; FakeWorker.made++; }
  postMessage({ id, key, texts }) {
    if (this.mode.die) { this.mode.die = false; setImmediate(() => this.emit('exit', 1)); return; }
    setImmediate(() => this.emit('message', { id, out: texts.map((t) => `${key}:${t}`) }));
  }
  terminate() { this.ended = true; return Promise.resolve(); }
}
FakeWorker.made = 0;
const fake = (mode = {}) => class extends FakeWorker { constructor() { super(mode); } };

test('下載：核對內容、解壓、標記版本；移除後不留檔案', async (t) => {
  const dir = tmp(t);
  const seen = [];
  const l = createLocalTranslate({ userData: () => dir, packs, download: put(ZST), WorkerImpl: fake(), emit: (_c, s) => seen.push(s) });
  assert.equal(l.installed('en'), false);
  const p = l.install('en');
  assert.equal(l.install('en'), p, '同時按兩次只下載一次');
  await p;
  assert.equal(l.installed('en'), true);
  assert.equal(seen.at(-1).en.installed, true);
  assert.ok(seen.some((s) => s.en.downloading));
  assert.deepEqual(fs.readdirSync(path.join(dir, 'translate', 'en')).sort(), ['lex.bin', 'model.bin', 'version.json']);
  fs.writeFileSync(path.join(dir, 'translate', 'en', 'lex.bin'), 'x');
  assert.equal(l.installed('en'), false, '檔案壞了就當沒裝');
  await l.remove('en');
  assert.equal(fs.existsSync(path.join(dir, 'translate', 'en')), false);
});

test('下載的內容不對：報錯、不留半份', async (t) => {
  const dir = tmp(t);
  const l = createLocalTranslate({ userData: () => dir, packs, download: put(Buffer.from('壞的')), WorkerImpl: fake() });
  await assert.rejects(l.install('en'), /內容不對/);
  assert.equal(fs.existsSync(path.join(dir, 'translate', 'en')), false);
  assert.equal(l.status().en.downloading, undefined);
});

test('取消下載：不報錯、不留檔案', async (t) => {
  const dir = tmp(t);
  const download = (_u, _d, { signal }) => new Promise((_r, rej) => { signal.addEventListener('abort', () => rej(new Error('aborted'))); });
  const l = createLocalTranslate({ userData: () => dir, packs, download, WorkerImpl: fake() });
  const p = l.install('ja');
  await new Promise(setImmediate);
  l.cancel('ja');
  await p;
  assert.deepEqual(l.status().ja, { installed: false, size: ZST.length });
});

test('背景執行緒：閒置就關；意外結束時報錯，下一次重新開', async (t) => {
  const mode = { die: true };
  const l = createLocalTranslate({ userData: () => tmp(t), packs, WorkerImpl: fake(mode), idleMs: 20 });
  await assert.rejects(l.run('en', ['a']), /意外結束/);
  assert.deepEqual(await l.run('en', ['a', 'b']), ['en>zh:a', 'en>zh:b']);
  assert.equal(l.running(), true);
  await new Promise((r) => { setTimeout(r, 80); });
  assert.equal(l.running(), false);
  assert.equal((await l.run('ja', Array.from({ length: 60 }, (_, i) => String(i)))).length, 60);
  await l.stop();
});

test('模型清單：網址與雜湊值格式正確', () => {
  for (const p of Object.values(PACKS)) for (const f of p.files) {
    assert.match(f.path, /^[\w-]+\.zst$/);
    assert.match(f.sha256, /^[0-9a-f]{64}$/);
    assert.match(f.rawSha256, /^[0-9a-f]{64}$/);
    assert.ok(f.size > 0 && f.rawSize > 0);
  }
});

test('vendor 的翻譯引擎和記下的雜湊值一致', () => {
  const dir = path.join(__dirname, '..', 'vendor', 'bergamot');
  const readme = fs.readFileSync(path.join(dir, 'README.md'), 'utf8');
  assert.ok(readme.includes(sha(fs.readFileSync(path.join(dir, 'bergamot-translator.wasm.zst')))));
});

test('語言判斷：日文、英文可以翻，其他用英文字母的語言不行', () => {
  assert.equal(langOf('設計図の一覧', 'ja'), 'ja');
  assert.equal(langOf('流螢の泳裝'), 'zh');
  assert.equal(langOf('おすすめ設計図'), 'ja');
  for (const s of ['Nova roupa preta', 'Este mod altera a roupa da personagem', 'Instale na pasta Mods', 'Firefly Vestido Rojo']) assert.equal(langOf(s), '', s);
  for (const s of ['Support me here: https://www.patreon.com/abc', 'Press DEL or E to cycle, O to close', 'Press Ctrl+E / Ctrl+O', 'Hello 世界 players, this is fast.', 'Dan Heng outfit']) assert.equal(langOf(s), 'en', s);
  assert.equal(langOf('設計図一覧'), 'zh');
  assert.equal(langOf('設計図一覧', 'ja'), 'ja');
  assert.equal(langOf('Press H to toggle the hat'), 'en');
  assert.equal(langOf('Este mod cambia la ropa de los personajes para que se vea mejor'), '');
  assert.equal(langOf('한국어'), '');
  assert.equal(langOf('123 / 45'), '');
});

const engine = (over = {}) => ({ installed: () => true, run: async (_l, t) => t.map((x) => `譯,${x}`), ...over });
test('名詞用代號保護，翻完換回官方名稱', async () => {
  const sent = [];
  const e = engine({ run: async (l, t) => { sent.push([l, ...t]); return t; } });
  const terms = { en: [{ src: 'Firefly', zh: '流螢' }], ja: [{ src: '精錬炉', zh: '精煉爐' }] };
  assert.deepEqual(await translateLocal(['Firefly Bikini\n- by firefly', '精錬炉を置く'], { engine: e, terms }), ['流螢Bikini\n- by流螢', '精煉爐を置く']);
  assert.deepEqual(sent[0], ['ja', 'X1を置く']);
  assert.deepEqual(await translateLocal(['X1 Firefly'], { engine: e, terms }), ['X1流螢']);
});

test('代號被翻丟了：那一句改照原文翻；整句是名詞時不用翻', async () => {
  let n = 0;
  const e = engine({ run: async (_l, t) => { n++; return t.map((x) => x.replace(/X\d+/g, '')); } });
  const terms = { en: [{ src: 'Firefly', zh: '流螢' }] };
  assert.deepEqual(await translateLocal(['Hi Firefly'], { engine: e, terms }), ['Hi Firefly']);
  assert.equal(n, 2);
  assert.deepEqual(await translateLocal(['firefly'], { engine: e, terms }), ['流螢']);
  assert.equal(n, 2);
});

test('沒裝的語言回 null，中文只轉繁體', async () => {
  const e = engine({ installed: (l) => l === 'en' });
  assert.deepEqual(await translateLocal(['これは', '这个角色', '', 'hat'], { engine: e }), [null, '這個角色', '', '譯，hat']);
});

test('MOD 名稱整理成句子', () => {
  assert.equal(nameToText('FireflyBikini_v2.1'), 'Firefly Bikini');
  assert.equal(nameToText('DISABLED_Ayaka-Summer-Outfit.zip'), 'Ayaka Summer Outfit');
  assert.equal(nameToText('KeyToggleHat'), 'Toggle Hat');
  assert.equal(nameToText('流螢泳裝'), '');
  assert.equal(nameToText('v2'), '');
});

test('IPC：標題認得所屬角色的部分名字；沒裝時回空字串；網頁翻不了的回 null', async () => {
  const h = {};
  let on = false;
  let calls = 0;
  const local = { status: () => ({ en: {}, ja: {} }), installed: () => on, run: async (_l, t) => { calls++; return t; }, install: async () => {}, remove: async () => {}, cancel() {} };
  const chars = [{ id: 7, en: 'Kamisato Ayaka', nameTw: '神里綾華' }, { id: 8, en: 'Robin', nameTw: '知更鳥' }];
  register({ handle: (k, f) => { h[k] = f; } }, { userData: () => '', emit() {}, characters: () => chars, local });
  assert.deepEqual(await h['translate:names'](null, 'GIMI', [{ name: 'Ayaka Maid' }]), ['']);
  await assert.rejects(async () => h['translate:page'](null, ['a']), /還沒有下載/);
  on = true;
  const list = [{ name: 'AyakaMaid', charId: 7 }, { name: 'Robin Maid', charId: 8 }, { name: 'Robin Maid' }];
  assert.deepEqual(await h['translate:names'](null, 'GIMI', list), ['神里綾華女僕', '知更鳥女僕', 'Robin女僕']);
  const before = calls;
  await h['translate:names'](null, 'GIMI', list);
  assert.equal(calls, before, '翻過的不重翻');
  assert.deepEqual(await h['translate:page'](null, ['한국어', 'Valley IV', 'x'.repeat(10001)], 'en'), [null, '四號谷地', null]);
  await assert.rejects(async () => h['translate:install'](null, '../x'), /沒有這個語言/);
});

test('網址、路徑、檔名原封不動', async () => {
  const sent = [];
  const e = engine({ run: async (_l, t) => { sent.push(...t); return t.map((x) => x.replace('See', '看')); } });
  const url = 'https://gamebanana.com/mods/512345?a=Mods';
  assert.deepEqual(await translateLocal([`See ${url}.`, url, 'See C:\\XXMI\\GIMI\\Mods\\Skin and d3dx_user.ini'], { engine: e }), [`看 ${url} .`, url, '看 C:\\XXMI\\GIMI\\Mods\\Skin and d3dx_user.ini']);
  assert.ok(!sent.some((x) => /banana|XXMI/.test(x)));
  const lost = engine({ run: async (_l, t) => t.map(() => '沒了') });
  assert.deepEqual(await translateLocal([`See ${url}`], { engine: lost }), [`See ${url}`]);
});

test('所屬角色很多時不會每段重建整份名詞表', async () => {
  const terms = { en: require('../electron/data/endfield-terms.json').filter((r) => r[2]).map(([zh, , src]) => ({ src, zh })) };
  const extra = Array.from({ length: 200 }, (_, i) => [{ src: `Name${i}x`, zh: '某人' }]);
  const t0 = process.cpuUsage();
  await translateLocal(extra.map((_, i) => `Name${i}x Valley IV dress`), { engine: engine(), terms, extra });
  assert.ok(process.cpuUsage(t0).user / 1000 < 1500);
});

test('停掉之後排隊的不會再開執行緒', async (t) => {
  const l = createLocalTranslate({ userData: () => tmp(t), packs, WorkerImpl: fake() });
  const before = FakeWorker.made;
  const a = l.run('en', ['a']);
  const b = l.run('en', ['b']);
  await new Promise((r) => { queueMicrotask(r); });
  const bad = Promise.all([assert.rejects(a), assert.rejects(b, /已停止/)]);
  await l.stop();
  await bad;
  assert.equal(l.running(), false);
  assert.ok(FakeWorker.made - before <= 1);
});

test('標題：用語表、分段、括號裡的 | 不拆；按鍵代號不翻', async () => {
  const e = engine({ run: async (_l, t) => t });
  const go = async (s) => (await translateTitles([nameToText(s)], { engine: e, terms: { en: [{ src: 'Firefly', zh: '流螢' }] } }))[0];
  assert.equal(await go('Firefly Maid Outfit | Censor Remover'), '流螢女僕裝｜解除遮蔽');
  assert.equal(await go('Firefly - Menu (Nude | Vanilla)'), '流螢 - 選單(全裸|原版)');
  assert.equal(await go('Outlines (12.03 v3.4.0)'), '描邊(12.03)');
  assert.equal(await go('RabbitFX'), 'RabbitFX');
  assert.equal(nameToText('VK_UP'), '');
});

test('按鍵表一格一格翻，不會對錯位', async () => {
  const e = engine({ run: async (_l, t) => t.slice().reverse().reverse() });
  assert.deepEqual(await translateLocal(['↑:Hat         ←:Cloak             →:Fur'], { engine: e }), ['↑:帽子         ←:斗篷             →:毛皮']);
});

test('代號不會撞到原文的 Xbox 1、GTX 1；變數與組合鍵不動；中英並列一行一行翻', async () => {
  const e = engine({ run: async (_l, t) => t });
  const terms = { en: [{ src: 'Firefly', zh: '流螢' }] };
  const go = async (s) => (await translateLocal([s], { engine: e, terms }))[0];
  assert.equal(await go('Xbox 1 toggle for Firefly'), 'Xbox 1 toggle for流螢');
  assert.equal(await go('press X 1 time Firefly'), 'press X 1 time流螢');
  assert.equal(await go('Use $hair or Ctrl+H now'), 'Use $hair or Ctrl+H now');
  assert.equal(await go('感谢 小明 支持我的作品\nHi Firefly'), '感謝 小明 支持我的作品\nHi流螢');
  const dots = engine({ run: async (_l, t) => t.map(() => '艾·斯·特· ·') });
  assert.deepEqual(await translateLocal(['Zxcv qwer'], { engine: dots }), ['Zxcv qwer']);
});

test('下載到最後一步才取消：不會裝上去', async (t) => {
  const dir = tmp(t);
  let l;
  const download = async (_u, dest) => { fs.writeFileSync(dest, ZST); l.cancel('ja'); };
  l = createLocalTranslate({ userData: () => dir, packs, download, WorkerImpl: fake() });
  await l.install('ja');
  assert.equal(l.installed('ja'), false);
});

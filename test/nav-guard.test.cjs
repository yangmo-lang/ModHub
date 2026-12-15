const test = require('node:test');
const assert = require('node:assert');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const navGuard = require('../electron/nav-guard.cjs');

function fakeWc() {
  const on = {};
  let openHandler = null;
  return {
    on: (ev, fn) => { on[ev] = fn; },
    setWindowOpenHandler: (fn) => { openHandler = fn; },
    emit: (ev, url) => { let prevented = false; on[ev]({ preventDefault: () => { prevented = true; } }, url); return prevented; },
    open: (url) => openHandler({ url }),
  };
}

test('appUrlMatcher：只認 dist/index.html 與開發模式的 vite', () => {
  const index = path.resolve('dist', 'index.html');
  const prod = navGuard.appUrlMatcher({ isDev: false, indexFile: index });
  const href = pathToFileURL(index).href;
  assert.ok(prod(href));
  assert.ok(prod(`${href}#settings`));
  assert.ok(!prod(pathToFileURL(path.resolve('Mods', 'a.png')).href));
  assert.ok(!prod('http://localhost:5173/'));
  assert.ok(!prod('https://evil.example/'));
  assert.ok(!prod('not a url'));
  const dev = navGuard.appUrlMatcher({ isDev: true, indexFile: index });
  assert.ok(dev('http://localhost:5173/#online'));
  assert.ok(!dev('http://localhost:5174/'));
});

test('guard：擋下導覽與新視窗，白名單網址交給系統瀏覽器', () => {
  const wc = fakeWc();
  const opened = [];
  const logs = [];
  navGuard.guard(wc, {
    isAppUrl: (u) => u.startsWith('app://'),
    allowExternal: (u) => u.startsWith('https://gamebanana.com/'),
    openExternal: (u) => opened.push(u),
    log: (m) => logs.push(m),
  });
  assert.strictEqual(wc.emit('will-navigate', 'app://index'), false);
  assert.strictEqual(wc.emit('will-navigate', 'file:///C:/Users/x/Downloads/mod.zip'), true);
  assert.strictEqual(wc.emit('will-navigate', 'https://gamebanana.com/mods/1'), true);
  assert.strictEqual(wc.emit('will-redirect', 'https://evil.example/'), true);
  assert.deepStrictEqual(wc.open('https://gamebanana.com/mods/2'), { action: 'deny' });
  assert.deepStrictEqual(wc.open('https://evil.example/'), { action: 'deny' });
  assert.deepStrictEqual(opened, ['https://gamebanana.com/mods/1', 'https://gamebanana.com/mods/2']);
  assert.strictEqual(logs.length, 3);
});

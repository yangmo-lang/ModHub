const test = require('node:test');
const assert = require('node:assert');
const { isMapUrl, isWebUrl, MAPS, MAP_PARTITION, BLUEPRINT_PARTITION, blueprintSites, isBlueprintUrl, codeIn, setupMapWebviews, isVideoUrl, VIDEO_PARTITION } = require('../electron/maps.cjs');

test('isMapUrl 只接受 https 的 zmdmap.com 與子網域', () => {
  assert.ok(isMapUrl('https://www.zmdmap.com/'));
  assert.ok(isMapUrl('https://zmdmap.com/map?id=1'));
  assert.ok(isMapUrl('https://cdn.zmdmap.com/a.png'));
  assert.ok(!isMapUrl('http://www.zmdmap.com/'));
  assert.ok(!isMapUrl('https://www.zmdmap.com.evil.example/'));
  assert.ok(!isMapUrl('https://evilzmdmap.com/'));
  assert.ok(!isMapUrl('https://example.com/?u=https://www.zmdmap.com/'));
  assert.ok(!isMapUrl('file:///C:/x.html'));
  assert.ok(!isMapUrl('not a url'));
  assert.ok(!isMapUrl(undefined));
});

test('isWebUrl 只接受 http / https', () => {
  assert.ok(isWebUrl('https://example.com/'));
  assert.ok(isWebUrl('http://example.com/'));
  assert.ok(!isWebUrl('file:///C:/Windows/notepad.exe'));
  assert.ok(!isWebUrl('javascript:alert(1)'));
  assert.ok(!isWebUrl(''));
});

test('終末地地圖網址本身通過檢查', () => {
  assert.ok(isMapUrl(MAPS.EFMI.url));
});

test('藍圖網站：網址都通過檢查，語言跟著介面；像的網域不行', () => {
  for (const lang of ['zh-TW', 'zh-CN', 'en']) for (const s of blueprintSites(lang)) assert.ok(isBlueprintUrl(s.url), s.url);
  assert.equal(blueprintSites('zh-CN')[0].url, 'https://talospioneers.com/zh-CN/blueprints');
  const hongshan = (lang) => blueprintSites(lang).find((s) => s.id === 'hongshan');
  assert.deepEqual(['zh-TW', 'zh-CN', 'en'].map((l) => new URL(hongshan(l).url).searchParams.get('lang')), ['zh', 'zh', 'en'], '這個網站的語言代碼不同');
  assert.ok(!('langs' in hongshan('en')), '只給介面要用的欄位');
  for (const u of ['http://talospioneers.com/', 'https://eviltalospioneers.com/', 'https://talospioneers.com.evil.example/', 'https://www.zmdmap.com/']) assert.ok(!isBlueprintUrl(u), u);
});

test('剪貼簿只認藍圖碼，其他內容不回傳', () => {
  assert.equal(codeIn('Battery EFO018Ie7EuuEI159UI73 (Asia)'), 'EFO018Ie7EuuEI159UI73');
  assert.equal(codeIn('EF01abcdefghij'), 'EF01abcdefghij');
  assert.equal(codeIn('我的密碼 hunter2'), '');
  assert.equal(codeIn('xEF01abcdefghij'), '');
  assert.equal(codeIn(null), '');
});

test('內嵌網頁：地圖和藍圖各待在自己的分區與網域，藍圖只多給寫入剪貼簿', () => {
  const sessions = {};
  const session = { fromPartition: (p) => (sessions[p] ||= { setPermissionRequestHandler(f) { this.ask = f; }, setPermissionCheckHandler(f) { this.check = f; } }) };
  const appOn = {};
  const outside = [];
  setupMapWebviews({ app: { on: (e, f) => { appOn[e] = f; } }, session, shell: { openExternal: (u) => outside.push(u) } });
  const on = {};
  appOn['web-contents-created'](null, { on: (e, f) => { on[e] = f; } });
  const attach = (src) => { const p = { src, partition: '亂填' }; let blocked = false; on['will-attach-webview']({ preventDefault: () => { blocked = true; } }, {}, p); return blocked ? null : p.partition; };
  assert.equal(attach('https://www.zmdmap.com/'), MAP_PARTITION);
  assert.equal(attach('https://gamerch.com/endfield/959290'), BLUEPRINT_PARTITION);
  assert.equal(attach('https://example.com/'), null);
  const nav = (partition, url) => {
    const g = { session: sessions[partition], on: (_e, f) => { g.nav = f; }, setWindowOpenHandler: (f) => { g.open = f; }, loadURL: (u) => { g.loaded = u; } };
    on['did-attach-webview'](null, g);
    let blocked = false;
    g.nav({ preventDefault: () => { blocked = true; } }, url);
    return blocked;
  };
  assert.equal(nav(BLUEPRINT_PARTITION, 'https://talospioneers.com/x'), false);
  assert.equal(nav(BLUEPRINT_PARTITION, 'https://www.zmdmap.com/'), true);
  assert.equal(nav(MAP_PARTITION, 'https://talospioneers.com/x'), true);
  assert.deepEqual(outside, ['https://talospioneers.com/x'], '藍圖網站跳到不認得的網域（廣告）不開瀏覽器');
  nav(BLUEPRINT_PARTITION, 'https://www.youtube.com/watch?v=1');
  assert.equal(outside.length, 2);
  const bp = sessions[BLUEPRINT_PARTITION];
  assert.deepEqual(['clipboard-sanitized-write', 'clipboard-read', 'media'].map((p) => bp.check(null, p)), [true, false, false]);
  assert.equal(sessions[MAP_PARTITION].check(null, 'clipboard-sanitized-write'), false);
});

test('攻略影片：只認 https 的影片網域', () => {
  for (const u of ['https://www.youtube.com/watch?v=1', 'https://youtu.be/1', 'https://www.youtube-nocookie.com/embed/1', 'https://search.bilibili.com/all?keyword=x', 'https://b23.tv/abc']) assert.ok(isVideoUrl(u), u);
  for (const u of ['http://www.youtube.com/', 'https://evilyoutube.com/', 'https://youtube.com.evil.example/', 'https://accounts.google.com/', 'file:///C:/x', undefined]) assert.ok(!isVideoUrl(u), String(u));
});

test('攻略影片：分區只給影片視窗用，權限只有全螢幕與寫入剪貼簿', () => {
  const sessions = {};
  const session = { fromPartition: (p) => (sessions[p] ||= {
    setPermissionRequestHandler(f) { this.ask = f; }, setPermissionCheckHandler(f) { this.check = f; },
    on(e, f) { this[e] = f; }, webRequest: { onBeforeRequest: (_f, f) => { sessions[p].before = f; } },
  }) };
  const appOn = {};
  const outside = [];
  const host = {};
  setupMapWebviews({ app: { on: (e, f) => { appOn[e] = f; } }, session, shell: { openExternal: (u) => outside.push(u) }, isVideoHost: (wc) => wc === host });
  const attach = (contents, src) => {
    const on = {};
    contents.on = (e, f) => { on[e] = f; };
    appOn['web-contents-created'](null, contents);
    const p = { src };
    const prefs = {};
    let blocked = false;
    on['will-attach-webview']({ preventDefault: () => { blocked = true; } }, prefs, p);
    return { blocked, partition: p.partition, prefs, on };
  };
  const ok = attach(host, 'https://www.youtube.com/');
  assert.equal(ok.partition, VIDEO_PARTITION);
  assert.equal(ok.prefs.disableHtmlFullscreenWindowResize, true);
  assert.equal(ok.prefs.disablePopups, false, '開新分頁的連結要送得到 setWindowOpenHandler');
  assert.equal(ok.prefs.sandbox, true);
  assert.equal(attach(host, 'https://www.zmdmap.com/').blocked, true, '影片視窗不能放地圖');
  assert.equal(attach({}, 'https://www.youtube.com/').blocked, true, '其他視窗不能放影片');

  const ses = sessions[VIDEO_PARTITION];
  assert.deepEqual(['fullscreen', 'clipboard-sanitized-write', 'media', 'geolocation'].map((p) => ses.check(null, p)), [true, true, false, false]);
  let cancelled = false;
  ses['will-download']({ preventDefault: () => { cancelled = true; } });
  assert.ok(cancelled);
  const cancel = (resourceType, url) => { let r; ses.before({ resourceType, url }, (x) => { r = x.cancel; }); return r; };
  assert.equal(cancel('mainFrame', 'https://example.com/'), true);
  assert.equal(cancel('mainFrame', 'https://www.bilibili.com/'), false);
  assert.equal(cancel('script', 'https://ads.example.com/a.js'), false);

  const g = { session: ses, on: (_e, f) => { g.nav = f; }, setWindowOpenHandler: (f) => { g.open = f; }, loadURL: (u) => { g.loaded = u; } };
  ok.on['did-attach-webview'](null, g);
  g.open({ url: 'https://www.bilibili.com/video/BV1' });
  assert.equal(g.loaded, 'https://www.bilibili.com/video/BV1');
  g.open({ url: 'https://ads.example.com/' });
  g.open({ url: 'https://github.com/x' });
  g.open({ url: 'https://github.com/y' });
  assert.deepEqual(outside, ['https://github.com/x'], '連續開視窗只放一個');
  let stopped = false;
  g.nav({ preventDefault: () => { stopped = true; } }, 'https://example.com/');
  assert.ok(stopped);
});

test('setupMapWebviews 延遲建立分區：沒有掛載 webview 前不呼叫 session.fromPartition', () => {
  const created = [];
  const session = { fromPartition: (p) => { created.push(p); return { setPermissionRequestHandler() {}, setPermissionCheckHandler() {} }; } };
  setupMapWebviews({ app: { on: () => {} }, session, shell: { openExternal: () => {} } });
  assert.deepEqual(created, []);
});

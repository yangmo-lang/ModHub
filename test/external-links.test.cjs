// 介面上的每個外部連結都要在 shell:openExternal 的白名單裡，不然按了沒反應
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { ALLOWED_EXTERNAL } = require('../electron/online.cjs');
const maps = require('../electron/maps.cjs');
const schedule = require('../electron/schedule.cjs');

const ROOT = path.join(__dirname, '..');
const read = (f) => fs.readFileSync(path.join(ROOT, f), 'utf8');
/** 原始碼裡的網址（樣板裡的 ${…} 換成 x；網域不是寫死的不算） */
const urlsIn = (text) => [...text.matchAll(/https:\/\/[^\s'"`<>)）]+/g)].map((m) => m[0]).filter((u) => /^https:\/\/[\w.-]+(\/|$)/.test(u)).map((u) => u.replace(/\$\{[^}]*\}?/g, 'x'));
const srcFiles = (dir) => fs.readdirSync(path.join(ROOT, dir), { withFileTypes: true }).flatMap((e) => {
  if (e.isDirectory()) return e.name === '__tests__' || e.name === 'i18n' ? [] : srcFiles(`${dir}/${e.name}`);
  return /\.jsx?$/.test(e.name) ? [`${dir}/${e.name}`] : [];
});
// 主程序給介面的網頁常數；圖鑑每一項的 url 寫在樣板裡
const PAGE_LINES = /^\s*(?:const )?(?:home|github|gamebanana|url|siteUrl|PAGE_URL|REPO_URL|BH_BASE|BWIKI_BASE|DETAIL|LICENSE)\b.*$/gm;
const PAGE_FILES = ['codex', 'skland', 'schedule', 'onedragon', 'maaend', 'm7a', 'eff', 'blueprint'];

test('介面用到的每個外部連結都打得開', () => {
  const links = [
    ...srcFiles('src').flatMap((f) => urlsIn(read(f)).map((u) => [f, u])),
    ...PAGE_FILES.flatMap((n) => (read(`electron/${n}.cjs`).match(PAGE_LINES) || []).flatMap(urlsIn).map((u) => [n, u])),
    ...Object.values(maps.MAPS).map((m) => ['maps', m.url]),
    ...['zh-TW', 'zh-CN', 'en'].flatMap((l) => maps.blueprintSites(l).map((s) => ['maps', s.url])),
    ...['SRMI', 'WWMI', 'ZZMI', 'GIMI'].map((g) => ['schedule', schedule.bhUrl(g)]),
  ];
  const hosts = new Set(links.map(([, u]) => new URL(u).hostname));
  // 有抓到（避免正規表示式失效時測試空跑）
  for (const h of ['gi.nanoka.cc', 'hsr.nanoka.cc', 'm7a.top', 'maaend.com', 'one-dragon.com', 'blueprint.akedata.wiki', 'gamewith.net', 'wiki.skland.com', 'wiki.skport.com', 'enka.network']) assert.ok(hosts.has(h), `沒抓到 ${h}`);
  const api = /^https:\/\/(static\.nanoka\.cc|raw\.githubusercontent\.com|api\.github\.com|act-webstatic\.hoyoverse\.com)\//; // 只拿資料，不會打開
  const blocked = links.filter(([, u]) => !api.test(u) && !ALLOWED_EXTERNAL.test(u.endsWith('/') || new URL(u).pathname !== '/' ? u : `${u}/`));
  assert.deepEqual(blocked, []);
});

test('像的網域不行', () => {
  for (const u of ['https://evil.m7a.top/', 'https://m7a.top.evil.com/', 'http://m7a.top/', 'https://xgamewith.net/', 'https://gi.nanoka.cc.evil.com/', 'file:///c:/x']) assert.ok(!ALLOWED_EXTERNAL.test(u), u);
});

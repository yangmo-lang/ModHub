const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const storage = require('../electron/storage.cjs');

function setup(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mh-storage-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const put = (rel, size) => {
    const f = path.join(dir, rel);
    fs.mkdirSync(path.dirname(f), { recursive: true });
    fs.writeFileSync(f, Buffer.alloc(size));
    return f;
  };
  put('backups/SRMI/a/mod.ini', 1000);
  put('Cache/Cache_Data/x', 200);
  put('Code Cache/js/x', 30);
  put('GPUCache/x', 4);
  put('thumbs/a.jpg', 500);
  put('Partitions/modhub-hoyolab/Cache/x', 60);
  put('Partitions/modhub-hoyolab/Network/Cookies', 7);
  put('Partitions/zmdmap/Service Worker/x', 9);
  put('settings.json', 11);
  const calls = [];
  const all = new Map();
  const ses = (n) => {
    if (!all.has(n)) {
      const base = n === 'default' ? '' : `Partitions/${n}`;
      const rm = (c) => fs.rmSync(path.join(dir, base, c), { recursive: true, force: true });
      all.set(n, {
        name: n,
        clearCache: async () => { calls.push(`${n} cache`); rm('Cache'); },
        clearCodeCaches: async () => { calls.push(`${n} code`); rm('Code Cache'); },
        clearStorageData: async (o) => { assert.deepEqual(o, { storages: ['shadercache'] }); rm('GPUCache'); },
      });
    }
    return all.get(n);
  };
  const session = { get defaultSession() { return ses('default'); }, fromPartition: (p) => ses(p.replace('persist:', '')) };
  return { dir, session, calls };
}

test('用量分成備份、封存、快取、資料快取、暫存與其他', async (t) => {
  const s = setup(t);
  assert.deepEqual(await storage.usage(s.dir), { backups: 1000, archives: 0, cache: 200 + 30 + 4 + 500 + 60, dataCache: 0, temp: 0, other: 7 + 9 + 11 });
});

test('清除快取：只清快取，登入、設定、備份不動', async (t) => {
  const s = setup(t);
  assert.deepEqual(await storage.clearCache({ session: s.session, userDataDir: s.dir }), { freed: 794, skipped: 0 });
  assert.deepEqual(await storage.usage(s.dir), { backups: 1000, archives: 0, cache: 0, dataCache: 0, temp: 0, other: 27 });
});

test('清除資料快取：清掉圖鑑與養成資料表快取，但保留使用者的 plans.json', async (t) => {
  const s = setup(t);
  const put = (rel, size) => { const f = path.join(s.dir, rel); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, Buffer.alloc(size)); };
  put('codex/hsr.json', 300);
  put('planner/model-cache/SRMI.json', 400);
  put('planner/endfield-1.0.json', 500);
  put('planner/plans.json', 55);
  put('planner/preview-endfield.json', 66); // 要登入才抓得到，養成裡的預覽角色靠它：不是快取
  put('online-list-cache.json', 100);
  put('showcase/hsr.json', 250);
  put('game-parts/SRMI/aaaaaaaa-A.part', 120);
  put('gacha/SRMI/_meta/bannerhistory.json', 150);
  put('gacha/SRMI/uid1.json', 88);
  put('archive/SRMI/a.7z', 222);
  put('downloads/j1/a.zip', 333);
  const before = await storage.usage(s.dir);
  assert.equal(before.dataCache, 1820);
  assert.equal(before.archives, 222);
  assert.equal(before.temp, 333);
  const r = await storage.clearDataCache({ userDataDir: s.dir });
  assert.equal(r.freed, 1820);
  assert.equal(fs.existsSync(path.join(s.dir, 'planner/plans.json')), true);
  assert.equal(fs.existsSync(path.join(s.dir, 'planner/preview-endfield.json')), true);
  assert.equal(fs.existsSync(path.join(s.dir, 'gacha/SRMI/uid1.json')), true);
  assert.equal((await storage.usage(s.dir)).dataCache, 0);
  await assert.rejects(storage.clearDataCache({ userDataDir: s.dir, isOnline: () => false }), /沒有網路/);
});

test('有視窗開著的分區跳過', async (t) => {
  const s = setup(t);
  const r = await storage.clearCache({ session: s.session, userDataDir: s.dir, isBusy: (x) => x.name === 'modhub-hoyolab' });
  assert.equal(r.skipped, 1);
  assert.equal(s.calls.some((c) => c.startsWith('modhub-hoyolab')), false);
  assert.equal((await storage.usage(s.dir)).cache, 60);
});

test('離線時不清', async (t) => {
  const s = setup(t);
  await assert.rejects(storage.clearCache({ session: s.session, userDataDir: s.dir, isOnline: () => false }), /沒有網路/);
  assert.deepEqual(s.calls, []);
});

test('清除下載暫存：沒有活躍下載時清掉 downloads 與 staging；有活躍工作時拒絕', async (t) => {
  const s = setup(t);
  const put = (rel, size) => { const f = path.join(s.dir, rel); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, Buffer.alloc(size)); };
  put('downloads/j1/a.zip', 400);
  put('staging/s1/mod.ini', 600);
  assert.equal((await storage.usage(s.dir)).temp, 1000);
  const none = () => ({ downloads: new Set(), staging: new Set() });
  await assert.rejects(storage.clearTemp({ userDataDir: s.dir, hasActiveJobs: () => true, tempInUse: none }), /正在進行/);
  await assert.rejects(storage.clearTemp({ userDataDir: s.dir, tempInUse: () => null }), /還沒讀好/); // 剛開程式，清單還沒讀回來
  assert.equal((await storage.usage(s.dir)).temp, 1000);
  // 待安裝、暫停的還在清單上：檔案要留著
  put('downloads/ready/b.zip', 30);
  put('downloads/paused/c.zip.part', 20);
  put('staging/s2/mod.ini', 10);
  const used = () => ({ downloads: new Set(['ready', 'paused']), staging: new Set(['s2']) });
  assert.deepEqual(await storage.clearTemp({ userDataDir: s.dir, tempInUse: used }), { freed: 1000, kept: true });
  assert.equal((await storage.usage(s.dir)).temp, 60);
  let asked = 0; // 檢查完才開始安裝：不能刪
  assert.deepEqual(await storage.clearTemp({ userDataDir: s.dir, hasActiveJobs: () => asked++ > 0, tempInUse: none }), { freed: 0, kept: false });
  const r = await storage.clearTemp({ userDataDir: s.dir, hasActiveJobs: () => false, tempInUse: none });
  assert.deepEqual(r, { freed: 60, kept: false });
  assert.equal((await storage.usage(s.dir)).temp, 0);
  assert.equal((await storage.usage(s.dir)).backups, 1000);
});

test('清除資料快取：終末地舊卡池的 UP 官方查不到了，不能清也不算快取', async (t) => {
  const s = setup(t);
  const put = (rel, size) => { const f = path.join(s.dir, rel); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, Buffer.alloc(size)); };
  put('gacha/EFMI/_meta/pools.json', 70);
  put('gacha/EFMI/_meta/icons/a.png', 30);
  const before = await storage.usage(s.dir);
  assert.equal(before.dataCache, 30);
  assert.equal((await storage.clearDataCache({ userDataDir: s.dir })).freed, 30);
  assert.ok(fs.existsSync(path.join(s.dir, 'gacha/EFMI/_meta/pools.json')));
  assert.equal((await storage.usage(s.dir)).dataCache, 0);
});

// 養成計算機：IPC 與資料快取
const fs = require('node:fs');
const path = require('node:path');
const { readJson, writeJson, writeJsonQuiet, isObject } = require('../json-store.cjs');
const calc = require('./calc.cjs');
const nanoka = require('./nanoka.cjs');
const endfield = require('./endfield.cjs');
const { createCache } = require('./cache.cjs');
const efcalc = require('./efcalc.cjs');
const { normalizeName, toCn, toTw } = require('../characters.cjs');

// 官方繁中用字 → 森空島 wiki 由簡體轉出的用字（終末地圖示是用名稱對的，用字不同就沒有圖）
const EF_WIKI_WORDS = [['洛西', '洛茜'], ['作戰紀錄', '作戰記錄'], ['螢光', '熒光'], ['岩天使', '巖天使'], ['奈米', '納米'], ['迅子', '快子']];
// 男女管理員在遊戲資料裡同名，用 id 分
const EF_WIKI_ID = { chr_0002_endminm: '管理員男', chr_0003_endminf: '管理員女' };

/** 終末地圖示：先用官方名稱找，找不到再換成 wiki 的用字 */
function efIconFor(icons, name, id) {
  const hit = icons[normalizeName(EF_WIKI_ID[id] || name)];
  if (hit) return hit;
  const wiki = EF_WIKI_WORDS.reduce((s, [tw, w]) => s.replace(tw, w), String(name || ''));
  return icons[normalizeName(wiki)] || null;
}

function register(ipcMain, ctx) {
  // ctx: { userData(), getCodex(gameId), loadWiki() }
  const plansFile = () => path.join(ctx.userData(), 'planner', 'plans.json');
  const iconsFile = () => path.join(ctx.userData(), 'planner', 'endfield-icons.json');
  const models = new Map(); // `${game}:${kind}:${id}` → { until, value }
  const catalogs = new Map(); // game → { until, value, note }
  // 星鐵 / 鳴潮 / 絕區零 / 原神的角色資料與材料目錄存一份在磁碟：離線也算得出來
  const disk = createCache(() => path.join(ctx.userData(), 'planner', 'model-cache'));
  const MEMO_MS = 6 * 3600 * 1000;
  const STALE_MEMO_MS = 10 * 60 * 1000; // 離線時每次重算都重試網路會卡很久
  const day = (at) => new Date(at).toLocaleDateString('zh-TW');
  /** 取目前的資料版本；讀不到圖鑑時仍可能有磁碟快取可用 */
  async function codexOrNull(gameId) {
    try { return await ctx.getCodex(gameId); } catch { return null; }
  }
  let efData = null;
  let efLoading = null;
  const EF_WAIT_MS = 4000;

  const readPlans = () => readJson(plansFile(), () => ({}), { validate: isObject });
  const writePlans = (all) => writeJson(plansFile(), all, { space: 1, backup: true });

  // ---------- 終末地：官方養成計算機的預覽幹員與武器（還沒實裝，資料表沒有） ----------
  const previewFile = () => path.join(ctx.userData(), 'planner', 'preview-endfield.json');
  const PREVIEW_MS = 12 * 3600 * 1000;
  let efPreviewData = null; // { at, characters, weapons, items, owned }；owned：帳號有的幹員、武器和等級
  let efPreviewJob = null;
  let efPreviewWait = 0;
  const readPreview = () => {
    if (!efPreviewData) {
      const p = readJson(previewFile(), null, { validate: (v) => Array.isArray(v?.characters) && Array.isArray(v?.weapons) && isObject(v?.items), soft: true });
      efPreviewData = p || { at: 0, characters: [], weapons: [], items: {} };
    }
    return efPreviewData;
  };
  const KEEP_MS = 180 * 24 * 3600 * 1000;
  const savePreview = (p, owned) => {
    // 官方拿掉預覽（實裝了，或先下架）之後還要留著：已經加進養成的目標靠它用名字接到正式資料
    const now = Date.now();
    const old = readPreview();
    const merge = (next, prev) => [...next.map((m) => ({ ...m, seen: now })), ...prev.filter((m) => now - (m.seen || 0) < KEEP_MS && !next.some((n) => n.id === m.id))];
    efPreviewData = { at: now, characters: merge(p.characters, old.characters), weapons: merge(p.weapons, old.weapons), items: { ...old.items, ...p.items }, owned: owned || old.owned || null };
    writeJsonQuiet(previewFile(), efPreviewData);
    catalogs.delete('EFMI');
    for (const k of models.keys()) if (k.startsWith('EFMI:')) models.delete(k);
  };
  /** 登入過鷹角通行證才問得到；讀不到就用上次的，不影響原本的清單 */
  function refreshPreview() {
    // 已經在抓的要一起等：清單和模型是同時要的
    if (!efPreviewJob && (Date.now() - readPreview().at < PREVIEW_MS || Date.now() < efPreviewWait)) return Promise.resolve();
    if (!efPreviewJob) {
      efPreviewWait = Date.now() + 10 * 60 * 1000; // 沒登入或讀不到：十分鐘內不再試，不要每次打開都等
      efPreviewJob = (async () => {
        const session = await efSession().catch(() => null);
        if (!session) return;
        const [api, data] = [efcalc.client(session.session, session.uid), await ef()];
        const [p, owned] = await Promise.all([efcalc.fetchPreview(api, data), efcalc.fetchUser(api, data).then((u) => efcalc.ownedOf(u, data)).catch(() => null)]);
        savePreview(p, owned);
      })().catch(() => {}).finally(() => { efPreviewJob = null; });
    }
    // 官方慢的時候不要卡住清單：這次先用舊的，下次打開就有
    return Promise.race([efPreviewJob, new Promise((r) => { setTimeout(r, 6000).unref?.(); })]);
  }
  const efSession = (onProgress) => (ctx.openEndfield || (({ onProgress: p }) => require('../records-main.cjs')
    .openEndfield({ login: require('../gacha/login.cjs'), prev: require('../overview.cjs').readRecords(ctx.userData())?.EFMI, onProgress: p })))({ onProgress });

  // ---------- 終末地資料 ----------
  /** 用到舊資料的合成一行：離線時十幾個目標各講一次會洗版 */
  const staleNote = (models) => {
    const old = [...new Map(models.filter((m) => m.staleAt).map((m) => [m.name, m])).values()];
    if (!old.length) return [];
    const at = day(Math.min(...old.map((m) => m.staleAt)));
    return [old.length === 1 ? `讀不到最新資料，${old[0].name}用的是 ${at} 下載的養成資料` : `讀不到最新資料，${old[0].name}等 ${old.length} 個目標用的是 ${at} 下載的養成資料`];
  };
  async function ef(force = false) {
    if (efData && !force) return efData;
    if (!efLoading) {
      const job = endfield.loadEndfield(ctx.userData(), { force, onProgress: (p) => ctx.emit('planner:progress', { gameId: 'EFMI', ...p }) })
        .then((d) => { efData = d; return d; })
        .finally(() => { if (efLoading === job) efLoading = null; });
      efLoading = job;
      if (!force && endfield.cachedDataFiles(path.join(ctx.userData(), 'planner')).length) {
        // 本機有上次的資料：官方沒回應時最多等 4 秒就先用，背景抓到新的再換
        let timer;
        const old = new Promise((r) => { timer = setTimeout(r, EF_WAIT_MS); })
          .then(() => endfield.loadEndfield(ctx.userData(), { fetchManifest: async () => null }))
          .then((d) => {
            if (efData) return efData; // 剛好抓完
            job.then(() => { catalogs.delete('EFMI'); for (const k of models.keys()) if (k.startsWith('EFMI:')) models.delete(k); }, () => {});
            return d;
          });
        efLoading = Promise.race([job, old]).finally(() => clearTimeout(timer));
        job.finally(() => { efLoading = null; }).catch(() => {});
      }
    }
    return efLoading;
  }

  /** 終末地圖示：森空島 wiki 的干員 / 武器 / 物品目錄，用名稱對應（有快取與併發去重） */
  function readEfIcons() { try { return JSON.parse(fs.readFileSync(iconsFile(), 'utf8')); } catch { return null; } }
  let inFlightIcons = null;
  let iconsTriedAt = 0;
  async function efIcons({ refresh = false } = {}) {
    const cached = readEfIcons();
    if (cached && !refresh) {
      // 改版後新幹員、新材料的圖示：超過一天就在背景更新，這次先用舊的
      let age = 0;
      try { age = Date.now() - fs.statSync(iconsFile()).mtimeMs; } catch { /* 剛好被清掉 */ }
      if (age > 86400000 && Date.now() - iconsTriedAt > 3600000) {
        iconsTriedAt = Date.now();
        efIcons({ refresh: true }).then(() => { catalogs.delete('EFMI'); for (const k of models.keys()) if (k.startsWith('EFMI:')) models.delete(k); }).catch(() => {});
      }
      return cached;
    }
    if (inFlightIcons) return inFlightIcons;
    inFlightIcons = (async () => {
      try {
        const w = await ctx.loadWiki();
        const map = {};
        // 干員、武器、物品、貴重品庫…都可能有材料圖示；排除影音與情報類
        const skip = new Set(['游戏视频', '游戏壁纸', '情报资讯']);
        const prefer = ['干员', '武器', '物品'];
        const cats = [...w.catalogs, ...(w.skport?.catalogs || [])].filter((c) => !skip.has(c.sub)).sort((a, b) => (prefer.includes(b.sub) ? 1 : 0) - (prefer.includes(a.sub) ? 1 : 0));
        for (const cat of cats) {
          for (const it of cat.items) {
            const k = normalizeName(toTw(it.name));
            if (it.cover && !map[k]) map[k] = it.cover;
          }
        }
        const all = { ...cached, ...map }; // 兩個站只讀到一個時，另一站才有的圖示留著
        writeJsonQuiet(iconsFile(), all);
        return all;
      } catch {
        return cached || {};
      }
    })().finally(() => { inFlightIcons = null; });
    return inFlightIcons;
  }

  // ---------- 清單 / 模型 / 材料目錄 ----------
  async function entities(gameId) {
    if (gameId === 'EFMI') {
      const [d, icons] = await Promise.all([ef(), efIcons()]);
      await refreshPreview();
      const known = new Set([...d.characters, ...d.weapons].flatMap((m) => [m.id, m.name]));
      const preview = [...readPreview().characters, ...readPreview().weapons].filter((m) => !known.has(m.id) && !known.has(m.name)); // 實裝後就用資料表的
      const { owned } = readPreview();
      const have = (m) => {
        const all = !m.preview && owned?.[m.kind === 'character' ? 'characters' : 'weapons'];
        return all ? { owned: Boolean(all[m.id]), ...(all[m.id] && { now: all[m.id] }) } : {};
      };
      // cn：國服戰績的名字是簡體，要對得到
      const pick = (m) => ({ kind: m.kind, id: m.id, name: m.name, cn: toCn(m.name), en: m.en, rarity: m.rarity, icon: m.icon || efIconFor(icons, m.name, m.id), ...(m.preview && { preview: true }), ...have(m) });
      // 換外觀的武器在資料表另有一筆（同名，id 是本體加後綴），養成材料一樣：只列本體
      const weapons = d.weapons.filter((w) => !d.weapons.some((x) => x !== w && x.name === w.name && w.id.startsWith(x.id)));
      return [...preview.map(pick), ...d.characters.map(pick), ...weapons.map(pick)];
    }
    const c = await ctx.getCodex(gameId);
    const out = [];
    for (const s of c.sections) {
      const kind = s.kind === 'character' ? 'character' : ['lightcone', 'weapon'].includes(s.kind) ? 'weapon' : null;
      if (!kind) continue;
      for (const it of s.items) out.push({ kind, id: it.id, name: it.name, en: it.en, rarity: it.rarity, rarityLabel: it.rarityLabel, element: it.element, role: it.role, icon: it.icon, preview: it.preview });
    }
    return out;
  }

  const inFlightModel = new Map();
  async function model(gameId, kind, id) {
    const key = `${gameId}:${kind}:${id}`;
    const memo = models.get(key);
    if (memo && Date.now() < memo.until) return memo.value;
    if (inFlightModel.has(key)) return inFlightModel.get(key);
    const job = (async () => {
      let m;
      let ttl = MEMO_MS;
      if (gameId === 'EFMI') {
        const [d, icons] = await Promise.all([ef(), efIcons()]);
        const part = (x) => (kind === 'character' ? x.characters : x.weapons);
        // 預覽時加的目標，實裝後改用資料表的（官方和資料表的 id 可能不同，用名字接）
        const find = () => {
          const early = part(readPreview()).find((x) => x.id === id);
          return part(d).find((x) => x.id === id) || (early && part(d).find((x) => x.name === early.name)) || early;
        };
        m = find();
        if (!m) { await refreshPreview(); m = find(); } // 換電腦或資料不見了：預覽的先抓再說找不到
        if (!m) throw new Error('找不到這個養成目標');
        m = { ...m, icon: m.icon || efIconFor(icons, m.name, m.id) };
      } else {
        const c = await codexOrNull(gameId);
        const section = c?.sections.find((s) => (kind === 'character' ? s.kind === 'character' : ['lightcone', 'weapon'].includes(s.kind)));
        const meta = section?.items.find((x) => x.id === String(id)) || {};
        const version = c?.versions?.latest;
        const hit = await disk.get(gameId, `${kind}:${id}`, version, () => {
          if (!version) throw new Error('讀不到遊戲資料版本（沒有連上網路？）');
          return nanoka.buildModel(gameId, kind, id, version, { name: meta.name, icon: meta.icon, rarity: meta.rarity });
        }, { onFresh: () => models.delete(key) });
        m = hit.data;
        if (hit.staleAt) {
          ttl = STALE_MEMO_MS;
          m = { ...m, staleAt: hit.staleAt };
        }
      }
      models.set(key, { until: Date.now() + ttl, value: m });
      return m;
    })().finally(() => inFlightModel.delete(key));
    inFlightModel.set(key, job);
    return job;
  }

  const inFlightCatalog = new Map();
  async function catalog(gameId) {
    const memo = catalogs.get(gameId);
    if (memo && Date.now() < memo.until) return memo;
    if (inFlightCatalog.has(gameId)) return inFlightCatalog.get(gameId);
    const job = (async () => {
      let items;
      let note = null;
      let ttl = MEMO_MS;
      if (gameId === 'EFMI') {
        const [d, icons] = await Promise.all([ef(), efIcons()]);
        items = Object.fromEntries(Object.entries({ ...readPreview().items, ...d.items }).map(([id, it]) => [id, { name: it.name, rarity: it.rarity, icon: it.icon || efIconFor(icons, it.name, id) }]));
      } else {
        const version = (await codexOrNull(gameId))?.versions?.latest;
        try {
          const hit = await disk.get(gameId, 'items', version, () => {
            if (!version) throw new Error('讀不到遊戲資料版本');
            return nanoka.itemCatalog(gameId, version);
          }, { onFresh: () => catalogs.delete(gameId) });
          items = hit.data;
          if (hit.staleAt) ttl = STALE_MEMO_MS;
        } catch {
          // 名稱清單抓不到不該讓整個計算失敗：數量照算，名稱先顯示代號
          items = {};
          ttl = 0;
          note = '讀不到材料名稱清單，材料先用代號顯示；連上網路後改一下任何設定就會重讀';
        }
      }
      const entry = { until: Date.now() + ttl, value: items, note };
      catalogs.set(gameId, entry);
      return entry;
    })().finally(() => inFlightCatalog.delete(gameId));
    inFlightCatalog.set(gameId, job);
    return job;
  }

  async function pools(gameId) {
    if (gameId === 'EFMI') return (await ef()).pools;
    return nanoka.expPools(gameId);
  }

  // ---------- IPC ----------
  ipcMain.handle('planner:entities', (_e, gameId) => entities(gameId));
  ipcMain.handle('planner:model', (_e, gameId, kind, id) => model(gameId, kind, id));
  ipcMain.handle('planner:get', (_e, gameId) => readPlans()[gameId] || { entries: [], inventory: {} });
  ipcMain.handle('planner:save', (_e, gameId, plan) => {
    const all = readPlans();
    all[gameId] = {
      entries: Array.isArray(plan?.entries) ? plan.entries : [],
      inventory: plan?.inventory && typeof plan.inventory === 'object' ? plan.inventory : {},
      ...(plan?.syncUid && { syncUid: String(plan.syncUid) }), // 背包是哪個帳號的：換帳號同步時不能混在一起
      ...(plan?.farm && typeof plan.farm === 'object' ? { farm: plan.farm } : {}), // 「要刷幾天」：每天體力與各材料的來源
    };
    writePlans(all);
    return true;
  });
  ipcMain.handle('planner:default', async (_e, gameId, kind, id) => calc.defaultConfig(await model(gameId, kind, id), `${kind}:${id}:${Date.now().toString(36)}`));
  ipcMain.handle('planner:calc', async (_e, gameId, plan) => {
    const entries = plan.entries || [];
    const results = new Array(entries.length);
    let nextIdx = 0;
    const CONCURRENCY = Math.min(4, Math.max(1, entries.length));
    const poolsP = pools(gameId);
    const catalogP = catalog(gameId);
    const worker = async () => {
      while (nextIdx < entries.length) {
        const i = nextIdx++;
        const cfg = entries[i];
        try { results[i] = { ok: true, model: await model(gameId, cfg.kind, cfg.id), cfg }; } catch (e) { results[i] = { ok: false, cfg, error: e.message }; }
      }
    };
    const [p, { value: items, note }] = await Promise.all([poolsP, catalogP, ...Array.from({ length: CONCURRENCY }, worker)]);
    const list = [];
    const failed = []; // 讀不到的目標要告訴介面，否則總量少算了也看不出來
    for (const r of results) {
      if (r.ok) list.push({ model: r.model, cfg: r.cfg });
      else if (!r.cfg.off) failed.push({ key: r.cfg.key, kind: r.cfg.kind, id: r.cfg.id, error: r.error });
    }
    const result = calc.summarize(list, p, plan.inventory || {});
    const expItemIds = new Set(Object.values(p).flatMap((x) => x.items.map((i) => i.id)));
    const info = (id) => items[id] || { name: id, icon: null, rarity: 1 };
    return {
      materials: result.materials
        .map((m) => ({ ...m, ...info(m.id) }))
        .sort((a, b) => (b.short > 0) - (a.short > 0) || (b.rarity || 0) - (a.rarity || 0) || b.need - a.need),
      exp: result.exp.map((x) => ({
        ...x,
        items: x.items.map((i) => ({ ...i, ...info(i.id), have: Number(plan.inventory?.[i.id]) || 0 })),
        buy: x.buy.map((b) => ({ ...b, ...info(b.id) })),
      })),
      perEntry: result.perEntry.map((e) => ({
        key: e.key, cfg: e.cfg, exp: e.exp, off: e.off, short: e.short, shortExp: e.shortExp,
        materials: Object.entries(e.materials).map(([id, count]) => ({ id, count, ...info(id) })),
      })),
      expItemIds: [...expItemIds],
      failed,
      notes: [...new Set([...list.flatMap((x) => x.model.notes || []), ...staleNote(list.map((x) => x.model)), ...(note ? [note] : [])])],
    };
  });
  async function cnSync({ gameId, role, login, hoyosync, plan, onProgress }) {
    const miyoushe = require('../gacha/miyoushe.cjs');
    const fetchJson = (url, init) => login.hoyoFetchJson(url, init, role);
    const args = { roles: [role], fetchJson, entries: plan.entries || [], modelOf: (e) => model(gameId, e.kind, e.id), onProgress };
    const run = {
      SRMI: async () => {
        await hoyosync.badgeLogin(role, 'hkrpg_global', fetchJson).catch(() => {}); // 換養成計算器的票；失敗時後面的查詢會講原因
        return hoyosync.hsrSync(args);
      },
      ZZMI: () => hoyosync.zzzSync({ ...args, cultFetchJson: fetchJson }),
      GIMI: () => hoyosync.giSync(args),
    }[gameId];
    const r = await miyoushe.asCn(role, run);
    return JSON.parse(miyoushe.text(JSON.stringify(r)));
  }
  // 從 HoYoLAB 同步目前進度與背包（星鐵、絕區零、原神）；不修改存檔，回傳結果讓介面套用
  ipcMain.handle('planner:hoyoSync', async (_e, gameId, plan) => {
    const login = require('../gacha/login.cjs');
    const hoyosync = require('./hoyosync.cjs');
    // 離線時帳號讀不到，但那不是沒登入：不要叫使用者重新登入
    const offline = async (providers, label) => {
      for (const provider of providers) {
        const s = provider ? await login.status?.(provider, { fresh: true }) : null; // 剛讀失敗，不能拿快取的結果
        if (s?.error) throw new Error(s.rejected ? s.error : `連不上${label}，請檢查網路後再試（${s.error}）`);
      }
    };
    // 終末地：用鷹角通行證登入 SKPORT（國服森空島），讀官方養成計算機的進度與倉庫；讀不到就用名片（只有進度）
    if (gameId === 'EFMI') {
      const records = require('../records.cjs');
      const onProgress = (stage) => ctx.emit('planner:progress', { gameId, stage, done: 0, total: 1 });
      // 國際服、國服都登入時，用戰績目前看的那個角色
      const acc = await efSession(onProgress);
      if (!acc) throw new Error('還沒登入鷹角通行證：請到終末地的「抽卡紀錄」或「戰績」登入');
      const api = efcalc.client(acc.session, acc.uid);
      const data = await ef();
      onProgress('讀取官方養成計算機');
      const official = await efcalc.fetchUser(api, data).catch((e) => { console.warn('[planner] 官方養成計算機讀取失敗：', e.message); return null; });
      const owned = official && efcalc.ownedOf(official, data);
      await efcalc.fetchPreview(api, data).catch(() => ({ characters: [], weapons: [], items: {} })).then((p) => savePreview(p, owned));
      const chars = official?.chars.length ? official.chars : (await records.fetchEndfield({ session: acc.session, onProgress, roleId: acc.uid, keepRaw: true })).rawChars;
      return require('./efsync.cjs').efSync({ uid: acc.uid, chars, official, entries: plan.entries || [], modelOf: (e) => model(gameId, e.kind, e.id) });
    }
    const biz = { SRMI: 'hkrpg_global', ZZMI: 'nap_global', GIMI: 'hk4e_global' }[gameId];
    if (!biz) throw new Error('這個遊戲沒有 HoYoLAB 同步');
    const gameName = { SRMI: '星鐵', ZZMI: '絕區零', GIMI: '原神' }[gameId];
    let roles = await login.hoyoRoles(biz);
    if (!roles) {
      await offline(login.hoyoProvidersFor?.(biz) || [login.hoyoProviderFor?.(biz)], '官方伺服器');
      throw new Error(gameId === 'GIMI'
        ? '官方帳號尚未登入：請按養成計算左上的「登入」'
        : '官方帳號尚未登入：請到這個遊戲的「抽卡紀錄」→「官方帳號」登入（星鐵、絕區零、原神分開登入）');
    }
    if (!roles.length) throw new Error(`這個官方帳號沒有綁定${gameName}角色`);
    // 有好幾個角色（或國際服、國服都登入）時，用戰績目前看的那個
    const last = String(require('../overview.cjs').readRecords(ctx.userData())?.[gameId]?.role?.uid || '');
    if (last && !roles.some((r) => r.uid === last) && roles.offline?.length) throw new Error('連不上官方伺服器，請檢查網路後再試');
    roles = [...roles].sort((a, b) => (b.uid === last) - (a.uid === last));
    // 國服（米游社）：同一套查詢換成國服網址，不用開 HoYoLAB 的頁面
    if (roles[0].cn) return cnSync({ gameId, role: roles[0], login, hoyosync, plan, onProgress: (stage) => ctx.emit('planner:progress', { gameId, stage, done: 0, total: 1 }) });
    const args = {
      roles,
      fetchJson: (url, init) => login.hoyoFetchJson(url, init, biz), // 星鐵、絕區零各用自己的 HoYoLAB 登入
      entries: plan.entries || [],
      modelOf: (e) => model(gameId, e.kind, e.id),
      onProgress: (stage) => ctx.emit('planner:progress', { gameId, stage, done: 0, total: 1 }),
    };
    if (gameId === 'SRMI') {
      return login.withHoyoPage('hkrpg_global', 'https://act.hoyolab.com/sr/event/cultivation-tool/index.html', (pageFetchJson) =>
        hoyosync.hsrSync({
          ...args,
          fetchJson: (url, init) => (init?.method === 'POST' ? pageFetchJson(url, init) : args.fetchJson(url, init)),
        }),
      );
    }
    // 原神：都在養成計算器頁面裡呼叫（頁面開不了時改用登入分區直接呼叫）
    if (gameId === 'GIMI') {
      let started = false;
      try {
        return await login.withHoyoPage('hk4e_global', hoyosync.GI_CALC_PAGE, (pageFetchJson) => {
          started = true;
          return hoyosync.giSync({ ...args, fetchJson: pageFetchJson });
        });
      } catch (e) {
        if (started) throw e;
        return hoyosync.giSync(args);
      }
    }
    // 絕區零：進度從戰績讀；背包要在養成計算器頁面裡算（頁面開不了時只略過背包）
    let started = false;
    try {
      return await login.withHoyoPage('nap_global', hoyosync.ZZZ_CULT_PAGE, (pageFetchJson) => {
        started = true;
        return hoyosync.zzzSync({ ...args, cultFetchJson: pageFetchJson });
      });
    } catch (e) {
      if (started) throw e;
      return hoyosync.zzzSync({ ...args, pageError: `養成計算器頁面開不了：${e.message}` });
    }
  });

  ipcMain.handle('planner:refresh', async (_e, gameId) => {
    for (const k of models.keys()) if (k.startsWith(`${gameId}:`)) models.delete(k);
    catalogs.delete(gameId);
    disk.expire(gameId);
    if (gameId === 'EFMI') await Promise.all([ef(true), efIcons({ refresh: true })]);
    return true;
  });
  const trimMemory = () => {
    models.clear();
    catalogs.clear();
    disk.clear();
    efData = null;
    efPreviewData = null;
  };
  return { pools, trimMemory };
}

module.exports = { register, efIconFor };

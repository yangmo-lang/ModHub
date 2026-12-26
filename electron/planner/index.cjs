// 養成計算機：IPC 與資料快取
const fs = require('node:fs');
const path = require('node:path');
const { readJson, writeJson, isObject } = require('../json-store.cjs');
const calc = require('./calc.cjs');
const nanoka = require('./nanoka.cjs');
const endfield = require('./endfield.cjs');
const { createCache } = require('./cache.cjs');
const { normalizeName, toTw } = require('../characters.cjs');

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

  const readPlans = () => readJson(plansFile(), () => ({}), { validate: isObject });
  const writePlans = (all) => writeJson(plansFile(), all, { space: 1, backup: true });

  // ---------- 終末地資料 ----------
  async function ef(force = false) {
    if (efData && !force) return efData;
    if (!efLoading) {
      efLoading = endfield.loadEndfield(ctx.userData(), { force, onProgress: (p) => ctx.emit('planner:progress', { gameId: 'EFMI', ...p }) })
        .then((d) => { efData = d; return d; })
        .finally(() => { efLoading = null; });
    }
    return efLoading;
  }

  /** 終末地圖示：森空島 wiki 的干員 / 武器 / 物品目錄，用名稱對應（有快取） */
  function readEfIcons() { try { return JSON.parse(fs.readFileSync(iconsFile(), 'utf8')); } catch { return null; } }
  async function efIcons({ refresh = false } = {}) {
    const cached = readEfIcons();
    if (cached && !refresh) return cached;
    try {
      const w = await ctx.loadWiki();
      const map = {};
      // 干員、武器、物品、貴重品庫…都可能有材料圖示；排除影音與情報類
      const skip = new Set(['游戏视频', '游戏壁纸', '情报资讯']);
      const prefer = ['干员', '武器', '物品'];
      const cats = [...w.catalogs].filter((c) => !skip.has(c.sub)).sort((a, b) => (prefer.includes(b.sub) ? 1 : 0) - (prefer.includes(a.sub) ? 1 : 0));
      for (const cat of cats) {
        for (const it of cat.items) {
          const k = normalizeName(toTw(it.name));
          if (it.cover && !map[k]) map[k] = it.cover;
        }
      }
      fs.mkdirSync(path.dirname(iconsFile()), { recursive: true });
      fs.writeFileSync(iconsFile(), JSON.stringify(map));
      return map;
    } catch {
      return cached || {};
    }
  }

  // ---------- 清單 / 模型 / 材料目錄 ----------
  async function entities(gameId) {
    if (gameId === 'EFMI') {
      const d = await ef();
      const icons = await efIcons();
      const pick = (m) => ({ kind: m.kind, id: m.id, name: m.name, en: m.en, rarity: m.rarity, icon: efIconFor(icons, m.name, m.id) });
      return [...d.characters.map(pick), ...d.weapons.map(pick)];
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

  async function model(gameId, kind, id) {
    const key = `${gameId}:${kind}:${id}`;
    const memo = models.get(key);
    if (memo && Date.now() < memo.until) return memo.value;
    let m;
    let ttl = MEMO_MS;
    if (gameId === 'EFMI') {
      const d = await ef();
      const icons = await efIcons();
      m = (kind === 'character' ? d.characters : d.weapons).find((x) => x.id === id);
      if (!m) throw new Error('找不到這個養成目標');
      m = { ...m, icon: efIconFor(icons, m.name, m.id) };
    } else {
      const c = await codexOrNull(gameId);
      const section = c?.sections.find((s) => (kind === 'character' ? s.kind === 'character' : ['lightcone', 'weapon'].includes(s.kind)));
      const meta = section?.items.find((x) => x.id === String(id)) || {};
      const version = c?.versions?.latest;
      const hit = await disk.get(gameId, `${kind}:${id}`, version, () => {
        if (!version) throw new Error('讀不到遊戲資料版本（沒有連上網路？）');
        return nanoka.buildModel(gameId, kind, id, version, { name: meta.name, icon: meta.icon, rarity: meta.rarity });
      });
      m = hit.data;
      if (hit.staleAt) {
        ttl = STALE_MEMO_MS;
        m = { ...m, notes: [...(m.notes || []), `讀不到最新資料，${m.name}用的是 ${day(hit.staleAt)} 下載的養成資料`] };
      }
    }
    models.set(key, { until: Date.now() + ttl, value: m });
    return m;
  }

  async function catalog(gameId) {
    const memo = catalogs.get(gameId);
    if (memo && Date.now() < memo.until) return memo;
    let items;
    let note = null;
    let ttl = MEMO_MS;
    if (gameId === 'EFMI') {
      const d = await ef();
      const icons = await efIcons();
      items = Object.fromEntries(Object.entries(d.items).map(([id, it]) => [id, { name: it.name, rarity: it.rarity, icon: efIconFor(icons, it.name, id) }]));
    } else {
      const version = (await codexOrNull(gameId))?.versions?.latest;
      try {
        const hit = await disk.get(gameId, 'items', version, () => {
          if (!version) throw new Error('讀不到遊戲資料版本');
          return nanoka.itemCatalog(gameId, version);
        });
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
      ...(plan?.farm && typeof plan.farm === 'object' ? { farm: plan.farm } : {}), // 「要刷幾天」：每天體力與各材料的來源
    };
    writePlans(all);
    return true;
  });
  ipcMain.handle('planner:default', async (_e, gameId, kind, id) => calc.defaultConfig(await model(gameId, kind, id), `${kind}:${id}:${Date.now().toString(36)}`));
  ipcMain.handle('planner:calc', async (_e, gameId, plan) => {
    const list = [];
    const failed = []; // 讀不到的目標要告訴介面，否則總量少算了也看不出來
    for (const cfg of plan.entries || []) {
      try { list.push({ model: await model(gameId, cfg.kind, cfg.id), cfg }); } catch (e) { if (!cfg.off) failed.push({ key: cfg.key, kind: cfg.kind, id: cfg.id, error: e.message }); }
    }
    const p = await pools(gameId);
    const result = calc.summarize(list, p, plan.inventory || {});
    const { value: items, note } = await catalog(gameId);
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
      notes: [...new Set([...list.flatMap((x) => x.model.notes || []), ...(note ? [note] : [])])],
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
        const s = provider ? await login.status?.(provider) : null;
        if (s?.error) throw new Error(`連不上${label}，請檢查網路後再試（${s.error}）`);
      }
    };
    // 終末地：用鷹角通行證登入 SKPORT（國服森空島），讀名片的幹員與武器進度
    if (gameId === 'EFMI') {
      const records = require('../records.cjs');
      const { httpJson } = require('../records-main.cjs');
      const onProgress = (stage) => ctx.emit('planner:progress', { gameId, stage, done: 0, total: 1 });
      let card = null;
      let lastErr = null;
      for (const provider of ['gryphline', 'hypergryph']) {
        const accountToken = await login.hgAccountToken(provider);
        if (!accountToken) continue;
        try { card = await records.fetchEndfield({ provider, accountToken, http: httpJson, onProgress, keepRaw: true }); break; } catch (e) { lastErr = e; }
      }
      if (!card && !lastErr) await offline(['gryphline', 'hypergryph'], '鷹角通行證');
      if (!card) throw lastErr || new Error('還沒登入鷹角通行證：請到終末地的「抽卡紀錄」或「戰績」登入');
      return require('./efsync.cjs').efSync({ chars: card.rawChars, entries: plan.entries || [], modelOf: (e) => model(gameId, e.kind, e.id) });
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
    models.clear();
    catalogs.delete(gameId);
    disk.expire(gameId);
    if (gameId === 'EFMI') { await ef(true); await efIcons({ refresh: true }); }
    return true;
  });
}

module.exports = { register, efIconFor };

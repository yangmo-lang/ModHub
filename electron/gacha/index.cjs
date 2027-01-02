// 抽卡紀錄：IPC、帳號與紀錄存檔（不保存任何 token / authkey）
const fs = require('node:fs');
const { humanize } = require('../err-text.cjs');
const path = require('node:path');
const { readJson, writeJson, isObject } = require('../json-store.cjs');
const { dialog, shell } = require('electron');
const stats = require('./stats.cjs');
const ef = require('./endfield.cjs');
const zzz = require('./zzz.cjs');
const hsr = require('./hsr.cjs');
const gi = require('./gi.cjs');
const login = require('./login.cjs');
const visual = require('./visual.cjs');
const lcx = require('./lcx.cjs');
const { createLcxWindow } = require('./lcx-window.cjs');
const schedule = require('../schedule.cjs');
const uigf = require('./uigf.cjs');
const { normalizeName, toTw, loadCache: loadCharCache } = require('../characters.cjs');
const { readCodexCache, readRecords } = require('../overview.cjs');
const { poolGap } = require('./gap.cjs');

const SUPPORTED = { SRMI: 'hsr', EFMI: 'endfield', ZZMI: 'zzz', GIMI: 'gi' };

// HoYoverse 遊戲（同一套 authkey / getGachaLog / HoYoLAB 登入）
const HOYO = {
  ZZMI: { mod: zzz, game: '絕區零', biz: 'nap_global', host: 'public-operation-nap-sg.hoyoverse.com', official: (r) => login.hoyoOfficial(r), account: true, open: '遊戲內開啟「調頻紀錄」頁面', label: '調頻紀錄' },
  // 原神：HoYoLAB 產生的 authkey 不保證被祈願紀錄接受，被拒時錯誤訊息會請使用者改用遊戲內連結
  GIMI: { mod: gi, game: '原神', biz: 'hk4e_global', host: 'public-operation-hk4e-sg.hoyoverse.com', official: null, account: true, open: '遊戲內開啟「祈願 → 歷史紀錄」頁面', label: '祈願紀錄' },
  SRMI: { mod: hsr, game: '星穹鐵道', biz: 'hkrpg_global', host: 'public-operation-hkrpg-sg.hoyoverse.com', official: null, account: false, open: '遊戲內開啟「躍遷 → 查看詳情 → 紀錄」頁面', label: '躍遷紀錄' },
};

/** 目前卡池這次沒讀到的頻段沿用上次的：少了它，大保底和 UP 平均會算錯 */
function keepCurrent(official, old) {
  let failed = false;
  for (const [k, t] of Object.entries(official?.types || {})) {
    if (!t.curFailed) continue;
    delete t.curFailed;
    if (/_(UP|RETURN)$/.test(k)) failed = true; // 常駐、邦布沒有大保底，讀不到不影響
    const done = new Set(t.hist.map((p) => `${p.version}|${p.start_ts}`));
    t.cur = (old?.types?.[k]?.cur || []).filter((p) => !done.has(`${p.version}|${p.start_ts}`));
  }
  return failed ? '官方統計的目前卡池沒有讀到，先沿用上次的；大保底可能不準，過一下再更新' : '';
}

const joinWarn = (a, b) => [...new Set([a, b].filter(Boolean))].join('；');

function register(ipcMain, ctx) {
  // ctx: { userData(), xxmiRoot(), emit(channel, payload) }
  const dir = (gameId) => path.join(ctx.userData(), 'gacha', gameId);
  const file = (gameId, accountId) => path.join(dir(gameId), `${String(accountId).replace(/[^\w.-]/g, '_')}.json`);
  // 官方只保留約 6 個月（終末地約 90 天），這份蓋掉就救不回來：壞檔先用 .bak 還原，讀不到就丟錯，不能當成沒有紀錄
  const readAccount = (f, opts) => readJson(f, null, { validate: (d) => isObject(d) && isObject(d.account) && Array.isArray(d.records), ...opts });
  // 匯入的檔案、以前從外文版遊戲更新的紀錄，名稱可能是英文、日文或空白：依物品 id 換成繁中，UP 與常駐才對得到
  const HAN = /[\u3400-\u9fff]/;
  const FOREIGN = /[\u3041-\u3096\u30a1-\u30fa\uac00-\ud7af]/;
  const needsName = (n) => !n || !HAN.test(n) || FOREIGN.test(n);
  const nameCache = new Map(); // gameId → { sig, names }
  function codexNames(gameId) {
    let sig = '';
    try { const st = fs.statSync(path.join(ctx.userData(), 'codex', `${gameId}.json`)); sig = `${st.mtimeMs}:${st.size}`; } catch { return null; }
    const hit = nameCache.get(gameId);
    if (hit?.sig === sig) return hit.names;
    const names = new Map();
    for (const s of readCodexCache(ctx.userData(), gameId)?.sections || []) for (const it of s.items || []) {
      const n = toTw(it.name || it.zh || '');
      if (it.id && !needsName(n)) names.set(String(it.id), n);
    }
    nameCache.set(gameId, { sig, names });
    return names;
  }
  /** @returns 都是中文名稱了（不用再試） */
  function fixNames(gameId, records) {
    if (!HOYO[gameId]) return true; // 終末地的圖鑑編號和抽卡紀錄不同
    const bad = records.filter((r) => r.itemId && needsName(r.name));
    if (!bad.length) return true;
    const names = codexNames(gameId);
    for (const r of bad) r.name = names?.get(String(r.itemId)) || r.name;
    return bad.every((r) => !needsName(r.name));
  }
  /** 原神官方紀錄沒有物品 id，UIGF 規定要有：匯出時依名稱從圖鑑補（查不到的照舊空白） */
  function withIds(gameId, records) {
    if (!records.some((r) => !r.itemId)) return records;
    const ids = new Map([...(codexNames(gameId) || [])].map(([id, name]) => [name, id]));
    return records.map((r) => (r.itemId || !ids.has(toTw(r.name || '')) ? r : { ...r, itemId: ids.get(toTw(r.name)) }));
  }
  // 帳號檔案快取（依 mtimeMs:size 失效，避免 gacha:overview 重複同步讀檔與排序）
  const accountCache = new Map();
  const readCached = (gameId, f, opts) => {
    try {
      const st = fs.statSync(f);
      const sig = `${st.mtimeMs}:${st.size}`;
      const hit = accountCache.get(f);
      if (hit && hit.sig === sig) {
        if (!hit.named) hit.named = fixNames(gameId, hit.data.records); // 上次還沒有圖鑑
        return hit.data;
      }
      const d = readAccount(f, opts);
      if (!d) return null;
      const named = fixNames(gameId, d.records);
      if (gameId === 'EFMI') d.records.sort(stats.compareRecord); // 舊版存的同一次十連，順序可能是錯的
      if (accountCache.size >= 64) accountCache.clear();
      accountCache.set(f, { sig, data: d, named });
      return d;
    } catch {
      accountCache.delete(f);
      return readAccount(f, opts);
    }
  };
  const load = (gameId, accountId) => readCached(gameId, file(gameId, accountId));
  const save = (gameId, data) => {
    const f = file(gameId, data.account.id);
    accountCache.delete(f);
    writeJson(f, data, { backup: true });
  };
  const rulesOf = (gameId, records) => (gameId === 'EFMI' ? ef.rulesFor(records) : HOYO[gameId].mod.rulesFor());

  function accounts(gameId) {
    if (!fs.existsSync(dir(gameId))) return [];
    return fs.readdirSync(dir(gameId)).filter((f) => f.endsWith('.json')).map((f) => {
      try {
        const d = readCached(gameId, path.join(dir(gameId), f), { soft: true });
        if (!d) return null;
        return { ...d.account, updatedAt: d.updatedAt, count: d.records.length };
      } catch { return null; }
    // 同一次更新的角色時間相同：抽得多的在前，預設才不會看到沒在玩的小號
    }).filter(Boolean).sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0) || b.count - a.count);
  }

  /** 逐抽統計；絕區零有官方統計或終末地有離愁軒摘要時一併反映，讓總覽與抽卡頁的已墊和卡池一致 */
  function summaryOf(gameId, data) {
    const s = stats.summary(data.records, rulesOf(gameId, data.records));
    if (gameId === 'ZZMI' && data.official) {
      const vis = visual.buildZzz(data.records, data.official);
      if (vis) {
        const byPool = new Map(s.pools.map((p) => [p.pool, p]));
        const pools = vis.groups.map((g) => {
          const key = g.pool || g.key;
          const base = byPool.get(key);
          return {
            ...(base || { tops: [], counts: { top: g.sCount || 0, mid: 0, low: 0 } }),
            pool: key, label: g.label, total: g.pulls, pity: g.pityNow, pityMax: g.pityMax, order: g.order,
          };
        });
        return { ...s, total: vis.totals.pulls, pools };
      }
    }
    if (gameId === 'EFMI' && data.history?.groups) {
      const carry = visual.historyCarry(data.history, data.records);
      for (const p of s.pools) if (carry[p.pool] && !p.tops.some((t) => !t.free)) p.pity += carry[p.pool];
      const have = new Set(s.pools.map((p) => (p.pool.startsWith('weapon:') ? 'weapon' : p.pool)));
      const vis = visual.mergeHistory(visual.buildEndfield(data.records, {}, {}), data.history, data.records);
      for (const g of vis.groups) {
        if (have.has(g.key)) continue;
        s.pools.push({ pool: g.key, label: g.label, total: g.pulls, pity: g.pityNow, pityMax: g.pityMax, order: g.order, tops: [], last: Math.max(0, ...g.banners.map((b) => b.end || 0)) });
      }
      s.pools.sort((a, b) => (a.order ?? 99) - (b.order ?? 99));
      if (vis.totals?.pulls > s.total) s.total = vis.totals.pulls;
    }
    return s;
  }

  function view(gameId, data) {
    return { account: data.account, updatedAt: data.updatedAt, records: data.records, summary: summaryOf(gameId, data) };
  }

  const readBanners = (gameId) => { try { return JSON.parse(fs.readFileSync(path.join(dir(gameId), '_meta', 'bannerhistory.json'), 'utf8')).pools || []; } catch { return []; } };
  /** 紀錄更新之後有沒有開新卡池（只讀快取）；算不出來就不提醒，不能讓整頁讀不到 */
  function gapOf(gameId, data, allRecords = null) {
    try {
      return poolGap({
        updatedAt: data.updatedAt,
        uid: data.account.uid,
        codex: readCodexCache(ctx.userData(), gameId),
        banners: readBanners(gameId),
        record: (allRecords || readRecords(ctx.userData()))[gameId],
      });
    } catch { return null; }
  }

  ipcMain.handle('gacha:supported', () => Object.keys(SUPPORTED));
  // 首頁總覽：每個遊戲最近更新的那個帳號的統計（不含紀錄本身）
  ipcMain.handle('gacha:overview', () => {
    const allRecords = readRecords(ctx.userData());
    return Object.fromEntries(Object.keys(SUPPORTED).map((gameId) => {
      const acc = accounts(gameId)[0];
      const d = acc ? load(gameId, acc.id) : null;
      return [gameId, d ? { account: d.account, updatedAt: d.updatedAt, summary: summaryOf(gameId, d), gap: gapOf(gameId, d, allRecords) } : null];
    }));
  });
  ipcMain.handle('gacha:accounts', (_e, gameId) => accounts(gameId));
  ipcMain.handle('gacha:get', (_e, gameId, accountId) => {
    const d = load(gameId, accountId);
    return d ? view(gameId, d) : null;
  });

  // ---- 終末地卡池內容快取（UP 角色、立繪）：存在 _meta 資料夾，不會被當成帳號 ----
  const poolsFile = () => path.join(dir('EFMI'), '_meta', 'pools.json');
  const loadPools = () => readJson(poolsFile(), () => ({}), { validate: isObject, soft: true });
  /**
   * @param force 使用者按了更新：剛才連不上也再查一次
   * @returns 查到了新的內容（畫面要重讀）
   */
  async function refreshPoolInfo(provider, serverId, records, force = false) {
    if (!force && coolingDown('EFMI')) return false;
    // 舊卡池過期後官方就查不到了，這份蓋掉救不回來：檔案暫時讀不到就不查，不能當成空的
    const readPools = () => readJson(poolsFile(), () => ({}), { validate: isObject });
    const cache = readPools();
    const found = {};
    const ids = ['standard', ...new Set(records.map((r) => r.bannerId).filter(Boolean))]; // 常駐名單每個卡池判斷歪都要用，先查
    let wrote = false;
    let failed = 0; // 連續幾個失敗
    let changed = false;
    for (const id of ids) {
      const c = cache[id];
      // 查到的不再查；查不到的（舊卡池）一天最多重試一次
      if (c && (c.up6 || c.all6?.length || Date.now() - (c.fetchedAt || 0) < 86400000)) continue;
      let info;
      try { info = await ef.fetchPoolContent(provider, serverId, id); } catch (e) {
        // 連不上：不能記成查無（一整天不會再查），剩下的也不用一個一個等逾時。
        // 官方有回應、只是這一個出錯就先跳過，不要擋住後面的；連續三個都這樣才當成整個壞了
        failedAt.set('EFMI', Date.now());
        if (++failed >= 3 || !(/^HTTP \d/.test(e.message) || e.name === 'SyntaxError')) break;
        continue;
      }
      failed = 0;
      found[id] = info || { missing: true, fetchedAt: Date.now() };
      wrote = true;
      if (info) changed = true;
    }
    if (wrote) {
      // 查的途中可能匯入了備份：重讀再合併，已經有內容的不能換成「查不到」
      const now = readPools();
      for (const [id, x] of Object.entries(found)) if (!x.missing || !(now[id]?.up6 || now[id]?.all6?.length)) now[id] = x;
      writeJson(poolsFile(), now, { backup: true });
    }
    return changed;
  }

  // ---- 畫面先用本機有的資料，這些在背景補；真的有新內容才通知畫面重讀 ----
  const failedAt = new Map(); // 遊戲 → 上次連不上的時間：離線時不要每切一次帳號都再等一輪逾時
  const coolingDown = (gameId) => Date.now() - (failedAt.get(gameId) || 0) < 10 * 60 * 1000;
  const refreshing = new Map(); // 遊戲 → { done, next }：同一個遊戲同時只跑一個
  /** @param run 回傳有沒有新內容。正在跑時先記著，跑完再接著跑最後一次要求的（可能是另一個帳號，卡池不同） */
  function refreshLater(gameId, run) {
    const cur = refreshing.get(gameId);
    if (cur) { cur.next = run; return cur.done; }
    const me = { next: run };
    me.done = (async () => {
      while (me.next) {
        const job = me.next;
        me.next = null;
        if (await job().catch(() => false)) ctx.emit('gacha:refreshed', { gameId });
      }
      refreshing.delete(gameId);
    })();
    refreshing.set(gameId, me);
    return me.done;
  }

  /** 上次更新已經超過官方保留期限：中間抽的可能查不到了，更新完要講，不然看起來像是完整的 */
  const lostNote = (gameId, old) => (old?.records?.length && old.updatedAt && Date.now() - old.updatedAt > (gameId === 'EFMI' ? 90 : 180) * 86400000
    ? '距離上次更新超過官方保留的期限，中間可能有紀錄查不到，已墊可能不準' : '');

  /**
   * 用一組臨時憑證下載某個帳號的新紀錄並合併存檔（保留官方統計等其他欄位）
   * @param at 同一次更新的所有角色共用的時間；官方和本機都沒有紀錄時不存檔，只回 empty
   */
  async function pullEndfield(auth, account, progress, at = Date.now()) {
    const old = load('EFMI', account.id);
    const known = new Set((old?.records || []).map((r) => r.id));
    const { records, warning } = await ef.fetchRecords(auth, known, progress);
    // 下載要很久，期間可能匯入了別的紀錄：合併前重讀，不要用開始時的舊內容蓋回去
    const now = load('EFMI', account.id);
    const data = { ...now, account: { ...now?.account, ...account, serverId: auth.serverId }, updatedAt: at, records: stats.mergeRecords(now?.records, records) };
    if (!data.records.length && !data.history) return { data, added: 0, warning, empty: true };
    save('EFMI', data);
    progress({ stage: '讀取卡池資訊' });
    await refreshLater('EFMI', () => refreshPoolInfo(auth.provider, auth.serverId, data.records, true));
    return { data, added: records.length, warning: joinWarn(warning, lostNote('EFMI', old)) };
  }

  async function pullHoyo(gameId, auth, account, progress, at = Date.now()) {
    const old = load(gameId, account.id);
    const known = new Set((old?.records || []).map((r) => r.id));
    // 哪些池本機已經有紀錄：沒有的池（例如後來才支援的復刻頻段）要抓到底，不能碰到別池已有的紀錄就停
    const knownPools = new Set((old?.records || []).map((r) => r.pool));
    const { records, warning } = await HOYO[gameId].mod.fetchRecords(auth, known, progress, { knownPools });
    const now = load(gameId, account.id); // 同上：重讀才不會蓋掉下載期間匯入的紀錄
    const data = { ...now, account: { ...now?.account, ...account }, updatedAt: at, records: stats.mergeRecords(now?.records, records) };
    if (!data.records.length && !data.official) return { data, added: 0, warning, empty: true };
    save(gameId, data);
    return { data, added: records.length, warning: joinWarn(warning, lostNote(gameId, old)) };
  }

  /** 讀不到角色時分清楚「沒登入」和「連不上」：斷線時不要叫人重新登入 */
  const offlineText = async (providers, label) => {
    for (const p of providers) {
      const s = await login.status?.(p, { fresh: true });
      if (s?.error) return s.rejected ? s.error : `連不上${label}，請檢查網路後再試（${s.error}）`;
      if (s?.loggedIn) return `剛才連不上${label}，請再試一次`; // 現在又讀得到：網路剛好恢復
    }
    return ''; // 真的沒登入
  };

  /** 用已登入的官方帳號更新：帳號底下每個角色都更新；accountId = 畫面上正在看的，更新完留在那一個 */
  async function updateByAccount(gameId, progress, accountId) {
    const results = [];
    const failed = [];
    const at = Date.now();
    let warning = '';
    // 一個角色失敗不要拖累其他角色：前面的已經存好了，後面的也該照樣更新
    const each = async (name, run) => {
      try {
        const res = await run();
        if (res.warning) warning = joinWarn(warning, res.warning);
        results.push(res);
      } catch (e) { failed.push({ name, e }); }
    };
    if (gameId === 'EFMI') {
      let down = '';
      for (const provider of ['gryphline', 'hypergryph']) {
        let s = null;
        try { s = await login.hgRoles(provider); } catch (e) {
          const why = await offlineText([provider], '鷹角通行證');
          if (!why) continue; // 沒登入過這一服，只是它的網站剛好連不上
          down ||= why;
          warning = joinWarn(warning, `${provider === 'gryphline' ? '國際服' : '國服'}這次讀不到，沒有更新：${humanize(e)}`);
        }
        if (!s) continue;
        for (const role of s.roles) {
          await each(role.name || role.roleId, async () => {
          progress({ stage: `${role.name || role.roleId}：換取憑證` });
          const token = await login.hgU8Token(provider, role.uid, s.oauth);
          const auth = { provider, token, serverId: role.serverId, lang: 'zh-tw' };
          const account = { id: `${provider}-${role.roleId}`, name: role.name, server: role.server || (provider === 'gryphline' ? '國際服' : '官服'), provider, via: 'account' };
          return pullEndfield(auth, account, (p) => progress({ ...p, stage: `${role.name}｜${p.stage}` }), at);
          });
        }
      }
      if (!results.length && !failed.length && down) throw new Error(down);
      if (!results.length && !failed.length) throw new Error('沒有已登入的鷹角帳號，或帳號底下沒有終末地角色');
    } else if (HOYO[gameId]) {
      const H = HOYO[gameId];
      // 星鐵：HoYoLAB 產生的 authkey 會被 getGachaLog 拒絕（-100 authkey error），官方工具也只能從遊戲內開啟
      if (!H.account) throw new Error(`${H.game}的${H.label}只能從遊戲讀取：官方不接受 HoYoLAB 登入產生的憑證。請在${H.open}後按「從遊戲更新」，或「貼上網址」`);
      const roles = await login.hoyoRoles(H.biz);
      if (!roles) throw new Error(await offlineText(login.hoyoProvidersFor?.(H.biz) || [], '官方帳號') || '官方帳號尚未登入或登入已過期，請重新登入');
      // 其中一服連不上：不能把只讀到國服說成「要從遊戲讀取」
      if (roles.offline?.length && !roles.some((r) => !r.cn)) {
        const down = await offlineText(roles.offline, '官方帳號');
        if (down) throw new Error(down);
      }
      if (!roles.length) throw new Error(`這個官方帳號沒有${H.game}角色`);
      // 米游社網頁登入換不到抽卡憑證（官方只給手機 App）：國服從遊戲快取讀
      const usable = roles.filter((r) => !r.cn);
      if (!usable.length) throw new Error(`國服的${H.label}要從遊戲讀取：米游社不提供網頁登入的抽卡憑證。請在${H.open}後按「從遊戲更新」，或「貼上網址」`);
      for (const role of usable) {
        await each(role.name || role.uid, async () => {
        progress({ stage: `${role.name || role.uid}：產生${H.label}憑證` });
        const key = await login.hoyoAuthKey(role);
        const auth = { ...key, game_biz: H.biz, region: role.region, lang: 'zh-tw', host: H.host, via: 'account' };
        const account = { id: role.uid, uid: role.uid, name: role.name, server: role.server, region: role.region, via: 'account' };
        const res = await pullHoyo(gameId, auth, account, (p) => progress({ ...p, stage: `${role.name}｜${p.stage}` }), at);
        // HoYoLAB 官方統計：全部版本的出貨紀錄、UP 判定、目前卡池
        if (!H.official) return res; // 原神沒有官方統計
        progress({ stage: `${role.name}｜讀取官方統計` });
        try {
          const official = await H.official(role);
          res.warning = joinWarn(res.warning, keepCurrent(official, load(gameId, account.id)?.official));
          if (!res.empty || visual.buildZzz([], official)?.totals.pulls) {
            res.data = { ...(load(gameId, account.id) || res.data), official };
            save(gameId, res.data);
            res.empty = false;
          }
        } catch (e) {
          res.warning = joinWarn(res.warning, `官方統計讀取失敗（逐抽紀錄已存好）：${humanize(e)}`);
        }
        return res;
        });
      }
    } else {
      throw new Error('這個遊戲還不支援抽卡紀錄');
    }
    for (const f of failed) warning = joinWarn(warning, `${f.name}更新失敗：${humanize(f.e)}`);
    const kept = results.filter((r) => !r.empty);
    if (!kept.length) {
      if (failed.length) throw failed[0].e;
      if (warning) throw new Error(`沒有讀到任何紀錄：${warning}`); // 讀取失敗不能說成沒有紀錄
      throw new Error(`官方目前沒有任何${HOYO[gameId]?.label || '尋訪紀錄'}可下載`);
    }
    const shown = kept.find((r) => r.data.account.id === accountId) || kept.reduce((a, b) => (b.data.records.length > a.data.records.length ? b : a));
    return { ...view(gameId, shown.data), added: kept.reduce((s, r) => s + r.added, 0), accounts: kept.length, ...(warning ? { warning } : {}) };
  }

  /** 更新：mode = 'account'（官方帳號）、或從遊戲讀取連結 / 使用者貼上的網址 */
  const updating = new Map();
  ipcMain.handle('gacha:update', (_e, gameId, opts = {}) => {
    // 切到別的遊戲再切回來按一次更新時，接上正在跑的那一次（同時抓會被官方限速）
    if (!updating.has(gameId)) updating.set(gameId, update(gameId, opts).finally(() => updating.delete(gameId)));
    return updating.get(gameId);
  });
  async function update(gameId, opts) {
    const progress = (p) => ctx.emit('gacha:progress', { gameId, ...p });
    if (opts.mode === 'account') return updateByAccount(gameId, progress, opts.accountId);
    if (gameId === 'EFMI') {
      const auth = opts.url ? ef.parseGachaUrl(opts.url) : ef.findFromLog();
      if (!auth && opts.url) throw new Error('這不是終末地的尋訪紀錄網址');
      // 新版遊戲不再把含 u8_token 的網址寫進 HGWebview.log：日誌裡只剩舊連結（已過期）或沒有。
      // 有登入鷹角帳號時直接改用帳號更新。
      const viaAccount = async (why) => {
        const logged = await Promise.all(['gryphline', 'hypergryph'].map((p) => login.hgRoles(p).catch(() => null)));
        if (logged.some((x) => x?.roles?.length)) {
          progress({ stage: `${why}，改用已登入的鷹角帳號` });
          return updateByAccount(gameId, progress, opts.accountId);
        }
        const down = await offlineText(['gryphline', 'hypergryph'], '鷹角通行證');
        if (down) throw new Error(down);
        throw new Error(`${why}。新版終末地不再把抽卡連結寫進遊戲日誌，請在上方「官方帳號」登入鷹角通行證後按「用帳號更新」（或貼上網址）`);
      };
      if (!auth) return viaAccount('遊戲日誌裡找不到抽卡連結');
      progress({ stage: '確認帳號' });
      try {
        const role = await ef.queryRole(auth);
        const account = role
          ? { id: `${auth.provider}-${role.id}`, name: role.name, server: role.server || (auth.provider === 'gryphline' ? '國際服' : '官服'), provider: auth.provider }
          : { id: `${auth.provider}-server${auth.serverId}`, name: '', server: auth.provider === 'gryphline' ? '國際服' : '官服', provider: auth.provider };
        // 查不到角色 = 連結多半已過期；不要另外建一個「server2」帳號，先試帳號登入
        if (!role && !opts.url) return viaAccount('遊戲日誌裡的抽卡連結已過期');
        const { data, added, warning, empty } = await pullEndfield(auth, account, progress);
        if (empty) throw new Error(warning ? `沒有讀到任何紀錄：${warning}` : '官方目前沒有任何尋訪紀錄可下載');
        return { ...view(gameId, data), added, ...(warning ? { warning } : {}) };
      } catch (e) {
        if (e.expired && !opts.url) return viaAccount('遊戲日誌裡的抽卡連結已過期');
        throw e;
      }
    }
    if (HOYO[gameId]) {
      const H = HOYO[gameId];
      let auth;
      if (opts.url) {
        auth = H.mod.parseAuthUrl(opts.url);
        if (!auth) throw new Error(`這不是${H.game}的${H.label}網址（需要含 authkey）`);
      } else {
        const cands = H.mod.findFromCache(H.mod.findGameDataDirs(ctx.xxmiRoot()));
        if (!cands.length) {
          const dirs = H.mod.findGameDataDirs(ctx.xxmiRoot());
          throw new Error(dirs.length
            ? `找不到${H.label}連結：請先在${H.open}，等頁面載入後再按「從遊戲更新」${H.account ? '，或改用「登入 HoYoLAB」' : ''}`
            : `找不到${H.game}的遊戲資料夾：請確認遊戲已安裝並至少開過一次（XXMI 設定或遊戲日誌會記錄位置），或用「貼上網址」`);
        }
        progress({ stage: '確認連結' });
        auth = await H.mod.pickValid(cands);
      }
      // 先查 uid，才知道要合併到哪個帳號、哪些紀錄已經有了
      progress({ stage: '確認帳號' });
      const uid = await H.mod.probeUid(auth);
      // 近 6 個月沒抽過就查不到任何一筆，也不知道是哪個帳號：不要另存一個空帳號把原本的紀錄蓋到後面
      if (!uid) throw new Error(`官方目前沒有任何${H.label}可下載（只保留約 6 個月）。已經存下來的紀錄不受影響`);
      const old = load(gameId, uid);
      let { data, added, warning = '' } = await pullHoyo(gameId, auth, { id: uid, uid, server: old?.account?.server || auth.region || auth.game_biz }, progress);
      // 有登入 HoYoLAB 且是同一個 uid：順便更新官方統計（每期卡池、UP 判定、全部版本）
      const role = H.official ? (await login.hoyoRoles(H.biz).catch(() => null))?.find((r) => r.uid === uid && !r.cn) : null;
      if (role) {
        progress({ stage: '讀取 HoYoLAB 官方統計' });
        try {
          const official = await H.official(role);
          warning = joinWarn(warning, keepCurrent(official, load(gameId, uid)?.official));
          data = { ...load(gameId, uid), official };
          data.account = { ...data.account, name: data.account.name || role.name };
          save(gameId, data);
        } catch (e) {
          warning = joinWarn(warning, `官方統計讀取失敗（逐抽紀錄已存好）：${humanize(e)}`);
        }
      }
      return { ...view(gameId, data), added, ...(warning ? { warning } : {}) };
    }
    throw new Error('這個遊戲還不支援抽卡紀錄');
  }

  // ---- 圖像化總覽 ----
  const iconMapCache = new Map(); // gameId → { sig, map }
  const HAS_CJK = /[\u3400-\u9fff\uf900-\ufaff]/;
  const codexWait = new Set(); // 正在等第一份圖鑑的遊戲
  async function iconMap(gameId) {
    try {
      const codexFile = path.join(ctx.userData(), 'codex', `${gameId}.json`);
      let sig = '';
      try { const st = fs.statSync(codexFile); sig = `${st.mtimeMs}:${st.size}`; } catch {}
      const hit = sig ? iconMapCache.get(gameId) : null;
      if (hit && hit.sig === sig) {
        Promise.resolve(ctx.getCodex(gameId)).catch(() => {});
        return { ...hit.map };
      }
      // 有舊的圖鑑快取就先用：離線或網路很慢時，看舊紀錄不必等圖鑑下載（新的在背景更新，下次打開生效）
      const c = readCodexCache(ctx.userData(), gameId);
      const fresh = Promise.resolve(ctx.getCodex(gameId));
      if (!c) {
        // 還沒有圖鑑：先不顯示頭像，抓到再通知畫面補上
        if (!codexWait.has(gameId)) {
          codexWait.add(gameId);
          fresh.then(() => { if (readCodexCache(ctx.userData(), gameId)) ctx.emit('gacha:refreshed', { gameId }); }).catch(() => {}).finally(() => codexWait.delete(gameId));
        } else fresh.catch(() => {});
        return {};
      }
      fresh.catch(() => {});
      const map = {};
      for (const s of c.sections) for (const it of s.items) {
        if (!it.icon) continue;
        for (const n of [it.name, it.zh, it.en]) if (n) map[normalizeName(HAS_CJK.test(n) ? toTw(n) : n)] = it.icon;
      }
      try { const st = fs.statSync(codexFile); sig = `${st.mtimeMs}:${st.size}`; } catch {}
      if (sig) iconMapCache.set(gameId, { sig, map });
      return { ...map };
    } catch { return {}; }
  }

  // ---- bannerhistory 的卡池歷史（星鐵 / 絕區零）：用來對照每一抽當時的 UP，快取 12 小時，失敗就用舊的 ----
  // 舊版快取沒有 kind（分不出贈送、自選名單）：不管多新都重抓；抓不到才沿用，由 visual.markUpGuess 標成不確定
  /** @returns 卡池有沒有變（畫面要重讀） */
  async function refreshBanners(gameId) {
    const f = path.join(dir(gameId), '_meta', 'bannerhistory.json');
    let cache = null;
    try { cache = JSON.parse(fs.readFileSync(f, 'utf8')); } catch {}
    if (cache && visual.hasPoolKinds(cache.pools) && Date.now() - cache.fetchedAt < 12 * 3600 * 1000) return false;
    if (coolingDown(gameId)) return false;
    try {
      const html = await require('../net.cjs').getText(schedule.bhUrl(gameId), { headers: { Accept: 'text/html' }, timeoutMs: 8000 });
      const pools = schedule.parseBannerHistory(html)
        .filter((p) => p.start)
        .map((p) => ({ start: p.start, end: p.end, version: p.version, phase: p.phase, kind: p.kind || '', characters: p.characters.map((c) => ({ name: c.name })) }));
      if (!pools.length) throw new Error('沒有卡池資料');
      fs.mkdirSync(path.dirname(f), { recursive: true });
      fs.writeFileSync(f, JSON.stringify({ fetchedAt: Date.now(), pools }));
      return JSON.stringify(pools) !== JSON.stringify(cache?.pools);
    } catch {
      failedAt.set(gameId, Date.now());
      return false;
    }
  }

  /** 終末地角色的實裝順序（圖鑑快取的 meta.order），名稱用簡繁兩種寫法都對得到 */
  function endfieldOrder() {
    const order = new Map();
    const data = loadCharCache(ctx.userData(), 'EFMI');
    for (const c of data?.characters || []) {
      const o = c.meta?.order;
      if (o == null) continue;
      for (const n of [c.name, c.nameTw, toTw(c.name || '')]) if (n) order.set(normalizeName(n), o);
    }
    return order;
  }

  ipcMain.handle('gacha:visual', async (_e, gameId, accountId) => {
    const d = load(gameId, accountId);
    if (!d) return null;
    if (gameId === 'EFMI') {
      const provider = d.account.provider || 'gryphline';
      const serverId = d.account.serverId || (provider === 'gryphline' ? '2' : '1');
      refreshLater(gameId, () => refreshPoolInfo(provider, serverId, d.records));
    } else refreshLater(gameId, () => refreshBanners(gameId));
    const icons = await iconMap(gameId);
    // 官方統計裡的圖示也加進去（逐抽格子用）
    if (d.official?.types) {
      for (const t of Object.values(d.official.types)) for (const p of [...(t.hist || []), ...(t.cur || [])]) {
        for (const x of [...(p.cur_records || []), ...(p.cur_item_list || [])]) if (x.icon && x.name) icons[normalizeName(x.name)] = icons[normalizeName(x.name)] || x.icon;
      }
    }
    let v;
    if (gameId === 'EFMI') {
      const pools = loadPools();
      v = visual.mergeHistory(visual.buildEndfield(d.records, pools, icons), d.history, d.records, icons);
      // 沒有官方 UP 資料的卡池：依常駐名單與角色實裝順序推斷 UP / 歪（包含歪出以前的限定角色）；武器池共用常駐武器名單
      v = visual.refineEndfieldUps(v, { standard: pools.standard?.all6 || [], order: endfieldOrder(), poolInfo: pools });
    } else {
      const bhPools = readBanners(gameId);
      v = gameId === 'SRMI' ? visual.buildHsr(d.records, icons, { bhPools })
        : gameId === 'GIMI' ? visual.buildGi(d.records, icons, { bhPools })
          : visual.buildZzz(d.records, d.official, icons, { bhPools });
      visual.markUpGuess(v, bhPools);
    }
    v = visual.addUpAverages(v);
    return {
      account: d.account,
      updatedAt: d.updatedAt,
      gap: gapOf(gameId, d),
      officialAt: d.official?.fetchedAt || null,
      recordCount: d.records.length,
      recordRange: d.records.length ? [d.records[0].time, d.records[d.records.length - 1].time] : null,
      ...v,
    };
  });

  ipcMain.handle('gacha:grid', async (_e, gameId, accountId, opts) => {
    const d = load(gameId, accountId);
    if (!d) return [];
    const icons = await iconMap(gameId);
    // 終末地：離愁軒摘要最後的墊抽接到第一隻 6★，逐抽格子和卡池欄位的抽數才會一樣
    const carry = gameId === 'EFMI' && d.history?.groups && !opts?.isWeaponGroup ? visual.historyCarry(d.history, d.records)[opts?.pool] : 0;
    return visual.pullGrid(d.records, icons, { ...opts, carry });
  });


  // ---- 官方帳號登入 ----
  // 原神沒有抽卡紀錄，登入只給養成計算同步用
  const providersOf = (gameId) => (gameId === 'EFMI' ? ['gryphline', 'hypergryph'] : HOYO[gameId] ? login.hoyoProvidersFor(HOYO[gameId].biz) : []);
  ipcMain.handle('gacha:loginStatus', async (_e, gameId) => Promise.all(providersOf(gameId).map(async (p) => ({ provider: p, label: login.PROVIDERS[p].label, ...(await login.status(p)) }))));
  ipcMain.handle('gacha:login', async (e, gameId, provider) => {
    if (!providersOf(gameId).includes(provider)) throw new Error('不支援的帳號類型');
    const { BrowserWindow } = require('electron');
    await login.openLogin(provider, BrowserWindow.fromWebContents(e.sender));
    return { provider, label: login.PROVIDERS[provider].label, ...(await login.status(provider, { fresh: true })) };
  });
  ipcMain.handle('gacha:logout', async (_e, gameId, provider) => {
    if (!providersOf(gameId).includes(provider)) throw new Error('不支援的帳號類型');
    return login.logout(provider);
  });

  // ---- 離愁軒摘要：在 ModHub 開的視窗裡登入離愁軒，讀取頁面上的卡池卡片 ----
  let lcxWin = null;
  let lcxParent = null; // 按下按鈕的那個視窗（不能隨便挑一個：掛在攻略影片視窗下，關影片會連登入一起關掉）
  const lcxWindow = () => {
    if (!lcxWin) {
      const { BrowserWindow } = require('electron');
      lcxWin = createLcxWindow({ BrowserWindow, parent: () => lcxParent });
    }
    return lcxWin;
  };
  ipcMain.handle('gacha:lcxOpen', (e) => { lcxParent = require('electron').BrowserWindow.fromWebContents(e.sender); lcxWindow().open(); return true; });
  ipcMain.handle('gacha:lcxClose', () => { lcxWindow().close(); return true; });
  ipcMain.handle('gacha:lcxRead', async (_e, accountId) => {
    const data = await lcxWindow().read();
    const r = applyLcx(data.kinds, data.uid, accountId);
    lcxWindow().close();
    return { ...r, uid: data.uid, cards: data.cards };
  });

  /** 離愁軒摘要補到終末地帳號：頁面上有 UID 就找同 UID 的帳號，否則用畫面上選的帳號；同名卡池以新讀到的為準 */
  function applyLcx(kinds, uid, accountId) {
    const list = accounts('EFMI');
    const same = uid ? list.find((a) => String(a.uid || '') === uid || String(a.id).endsWith(`-${uid}`) || String(a.id) === uid) : null;
    const acc = same || list.find((a) => a.id === accountId) || list[0];
    if (!acc) throw new Error('請先用帳號更新一次終末地紀錄，再匯入離愁軒摘要');
    const d = load('EFMI', acc.id);
    d.history = lcx.mergeInto(d.history, lcx.parse(kinds));
    save('EFMI', d);
    return { ...view('EFMI', d), lcxAccount: acc.id, uidMatched: Boolean(same) };
  }

  // format: 'modhub'（預設，ModHub 自己的 JSON）| 'uigf'（UIGF v4.0，星鐵 / 絕區零 / 原神）
  ipcMain.handle('gacha:export', async (_e, gameId, accountId, format = 'modhub') => {
    const d = load(gameId, accountId);
    if (!d) throw new Error('沒有紀錄');
    const asUigf = format === 'uigf';
    if (asUigf && !uigf.GAMES[gameId]) throw new Error('UIGF 只支援星鐵、絕區零與原神');
    const r = await dialog.showSaveDialog({
      defaultPath: asUigf ? `UIGF_${uigf.GAMES[gameId].key}_${accountId}.json` : `${gameId}-gacha-${accountId}.json`,
      filters: [{ name: asUigf ? 'UIGF v4 JSON' : 'JSON', extensions: ['json'] }],
    });
    if (r.canceled || !r.filePath) return null;
    const body = asUigf
      ? uigf.toUIGF(gameId, [{ account: d.account, records: withIds(gameId, d.records) }], ctx.appVersion?.() || '')
      : { app: 'ModHub', game: gameId, exportedAt: new Date().toISOString(), account: d.account, records: d.records, ...(d.history ? { history: d.history } : {}) };
    fs.writeFileSync(r.filePath, JSON.stringify(body, null, 1));
    return r.filePath;
  });

  // 匯入不是向官方更新：「上次更新」只能推進到匯入紀錄裡最新的時間，否則 6 個月保留期限的提醒會被洗掉
  const importedAt = (old, records) => (records || []).reduce((t, r) => Math.max(t, Number(r.time) || 0), old?.updatedAt || 0);

  ipcMain.handle('gacha:import', async (_e, gameId, accountId) => {
    const r = await dialog.showOpenDialog({ properties: ['openFile'], filters: [{ name: uigf.GAMES[gameId] ? 'ModHub / UIGF / SRGF 抽卡紀錄 JSON' : 'ModHub 抽卡紀錄 JSON', extensions: ['json'] }] });
    if (r.canceled || !r.filePaths[0]) return null;
    let j;
    try { j = JSON.parse(fs.readFileSync(r.filePaths[0], 'utf8')); } catch { throw new Error('檔案不是有效的 JSON'); }
    // UIGF v4 / SRGF：可能含多個 uid，各自合併到對應帳號
    if (uigf.isUIGF(j)) {
      const blocks = uigf.fromUIGF(gameId, j);
      let last = null;
      let added = 0;
      let skipped = 0;
      let accountsDone = 0;
      for (const b of blocks) {
        skipped += b.skipped;
        if (!b.records.length) continue; // 整批都讀不出來：不要建一個空帳號
        const old = load(gameId, b.uid);
        const before = old?.records?.length || 0;
        fixNames(gameId, b.records);
        // 同一筆以本機的為準：別的工具匯出的檔案常缺名稱等欄位
        const records = stats.mergeRecords(b.records, old?.records);
        const data = { ...old, account: { id: b.uid, uid: b.uid, timezone: b.timezone, ...old?.account }, updatedAt: importedAt(old, b.records), records };
        save(gameId, data);
        added += data.records.length - before;
        accountsDone++;
        last = data;
      }
      if (!last) throw new Error(`沒有匯入任何紀錄：${skipped} 筆缺少稀有度（rank_type）等必要欄位。請改用會輸出完整欄位的工具匯出`);
      return { ...view(gameId, last), imported: { format: 'UIGF', accounts: accountsDone, added, skipped } };
    }
    // 離愁軒摘要（各池卡片：{ limited, weapon, standard, newbie, joint }）→ 補到畫面上選的終末地帳號
    if (gameId === 'EFMI' && !j.app && (Array.isArray(j.limited) || Array.isArray(j.weapon))) {
      return applyLcx(j, '', accountId);
    }
    if (j.app !== 'ModHub' || j.game !== gameId || !Array.isArray(j.records) || !j.account?.id) throw new Error('不是這個遊戲的 ModHub 抽卡紀錄檔');
    const old = load(gameId, j.account.id);
    const data = { ...old, account: { ...j.account, ...old?.account }, updatedAt: importedAt(old, j.records), records: stats.mergeRecords(j.records, old?.records) };
    if (j.history?.groups) data.history = lcx.mergeHistory(old?.history, j.history);
    save(gameId, data);
    return view(gameId, data);
  });

  ipcMain.handle('gacha:official', (_e, gameId) => {
    if (HOYO[gameId]?.mod.OFFICIAL_PAGE) return shell.openExternal(HOYO[gameId].mod.OFFICIAL_PAGE);
    return null;
  });

  const trimMemory = () => {
    accountCache.clear();
    iconMapCache.clear();
    nameCache.clear();
  };
  return { trimMemory };
}

module.exports = { keepCurrent, register, SUPPORTED };

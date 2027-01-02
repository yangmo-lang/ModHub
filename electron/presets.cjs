// 預設組合：記下「哪些 MOD 是啟用的」，之後一鍵切回（純 Node，可單獨測試）
//
// MOD 以「相對 Mods 的路徑、去掉 DISABLED_ 前綴」當作識別，例如 `流萤/SkinA`、`LooseMod`，
// 所以 MOD 被停用 / 啟用改名後仍認得出來。套用 = 組合裡的 MOD 啟用，其他 MOD 停用（只改資料夾名稱，可還原）。

const path = require('node:path');
const { readJson, writeJson, isObject } = require('./json-store.cjs');
const crypto = require('node:crypto');
const { scanMods, setModEnabled, cleanName } = require('./scanner.cjs');

const BACKUP_ID = 'before-apply';
const BACKUP_NAME = '套用前的狀態';

/** MOD 的識別鍵：相對路徑（/ 分隔），最後一層去掉 DISABLED_ */
function modKey(modsRoot, modPath) {
  const rel = path.relative(path.resolve(modsRoot), path.resolve(modPath)).split(path.sep);
  rel[rel.length - 1] = cleanName(rel[rel.length - 1]);
  return rel.join('/');
}

// scanOpts 要和介面掃描用的一樣（已知分類、角色比對），否則分類資料夾可能被當成 MOD 整個停用
function currentMods(modsRoot, scanOpts) {
  return scanMods(modsRoot, { ...scanOpts, light: true }).mods.map((m) => ({ key: modKey(modsRoot, m.path), path: m.path, name: m.name, category: m.category, enabled: m.enabled }));
}

/** 把目前的啟用狀態做成組合內容 */
function snapshot(modsRoot, scanOpts) {
  return currentMods(modsRoot, scanOpts).filter((m) => m.enabled).map((m) => m.key).sort();
}

/** 計算套用組合會改動什麼（不動檔案） */
function planApply(modsRoot, enabledKeys, scanOpts) {
  const want = new Set(enabledKeys);
  const mods = currentMods(modsRoot, scanOpts);
  const present = new Set(mods.map((m) => m.key));
  // 存組合時整個資料夾算一個 MOD，現在認出是分類了（新增的角色簡稱、換過資料夾圖示）：
  // 裡面的照現在的樣子留著，不能把原本要開的關掉
  const parent = (m) => m.key.split('/').slice(0, -1).map(cleanName).join('/');
  const whole = new Set([...want].filter((k) => !present.has(k) && mods.some((m) => parent(m) === k)));
  const open = new Set(mods.filter((m) => whole.has(parent(m)) && m.key.startsWith(`${parent(m)}/`)).map(parent)); // 分類本身沒有停用
  const toEnable = mods.filter((m) => !m.enabled && want.has(m.key));
  const toDisable = mods.filter((m) => m.enabled && !want.has(m.key) && !whole.has(parent(m)));
  const missing = [...want].filter((k) => !present.has(k) && !open.has(k)).sort();
  return { toEnable, toDisable, missing, unchanged: mods.length - toEnable.length - toDisable.length };
}

/**
 * 套用：逐一改名，遇到同名衝突等錯誤就記下來繼續
 * @param setEnabled (path, enabled) → 新路徑；主程序傳自己的版本，順便記停用時間
 * @returns steps [{ from, to }]，給復原用
 */
function applyPlan(modsRoot, plan, setEnabled = (p, on) => setModEnabled(modsRoot, p, on)) {
  const errors = [];
  const steps = [];
  let enabled = 0;
  let disabled = 0;
  // 先停用再啟用，避免同時有多個同角色 MOD 啟用的中間狀態
  for (const m of plan.toDisable) {
    try { steps.push({ from: m.path, to: setEnabled(m.path, false) }); disabled++; } catch (e) { errors.push(`${m.key}：${e.message}`); }
  }
  for (const m of plan.toEnable) {
    try { steps.push({ from: m.path, to: setEnabled(m.path, true) }); enabled++; } catch (e) { errors.push(`${m.key}：${e.message}`); }
  }
  return { enabled, disabled, missing: plan.missing, errors, steps };
}

// ---------- 儲存 ----------
// 檔案：<userData>/presets.json → { [gameId]: [{ id, name, enabled: [key], createdAt, updatedAt, auto?, wants?: 匯入時還沒裝的 }] }

function createStore(file) {
  const readAll = () => {
    return readJson(file, () => ({}), { validate: isObject });
  };
  const writeAll = (all) => {
    writeJson(file, all, { space: 1, backup: true });
  };
  const pick = (all, gameId) => (all[gameId] || []).filter((p) => p && p.id && Array.isArray(p.enabled));
  const list = (gameId) => pick(readAll(), gameId); // 要改動時用：讀不到就丟錯，不能拿空的蓋掉
  const save = (gameId, items) => { const all = readAll(); all[gameId] = items; writeAll(all); };
  const cleanTitle = (name) => {
    const n = String(name || '').trim().slice(0, 60);
    if (!n) throw new Error('請輸入組合名稱');
    return n;
  };

  return {
    /** 顯示用（組合清單、系統匣選單）：暫時讀不到就先不列 */
    list: (gameId) => pick(readJson(file, () => ({}), { validate: isObject, soft: true }), gameId),
    listAll: () => {
      const all = readJson(file, () => ({}), { validate: isObject, soft: true });
      return (gameId) => pick(all, gameId);
    },
    create(gameId, name, enabled, wants = []) {
      const items = list(gameId);
      const title = cleanTitle(name);
      if (items.some((p) => !p.auto && p.name === title)) throw new Error(`已有同名組合：${title}`);
      const now = Date.now();
      const p = { id: crypto.randomUUID(), name: title, enabled: [...enabled], createdAt: now, updatedAt: now, ...(wants.length && { wants }) };
      save(gameId, [...items, p]);
      return p;
    },
    update(gameId, id, patch) {
      const items = list(gameId);
      const i = items.findIndex((p) => p.id === id);
      if (i < 0) throw new Error('找不到這個組合');
      const next = { ...items[i], updatedAt: Date.now() };
      if (patch.name !== undefined) {
        next.name = cleanTitle(patch.name);
        if (items.some((p, j) => j !== i && !p.auto && p.name === next.name)) throw new Error(`已有同名組合：${next.name}`);
      }
      if (patch.enabled) next.enabled = [...patch.enabled];
      if (patch.wants) { if (patch.wants.length) next.wants = patch.wants; else delete next.wants; } else if (patch.enabled) delete next.wants; // 用目前狀態覆蓋過就不用再找
      items[i] = next;
      save(gameId, items);
      return next;
    },
    remove(gameId, id) {
      save(gameId, list(gameId).filter((p) => p.id !== id));
      return true;
    },
    get(gameId, id) {
      return list(gameId).find((p) => p.id === id) || null;
    },
    /** MOD 改名或搬移後，把各組合裡的舊識別鍵換成新的；回傳改到的組合數 */
    renameKey(gameId, oldKey, newKey) {
      return this.renameKeys(gameId, [{ from: oldKey, to: newKey }]);
    },
    renameKeys(gameId, pairs) {
      const todo = (pairs || []).filter((p) => p.from && p.to && p.from !== p.to);
      if (!todo.length) return 0;
      const map = new Map(todo.map((p) => [p.from, p.to]));
      let n = 0;
      const items = list(gameId).map((p) => {
        if (!p.enabled.some((k) => map.has(k))) return p;
        n++;
        return { ...p, enabled: [...new Set(p.enabled.map((k) => map.get(k) || k))].sort() };
      });
      if (n) save(gameId, items);
      return n;
    },
    /** 套用前自動備份（每個遊戲只留一份，會被下一次覆蓋） */
    backup(gameId, enabled) {
      const now = Date.now();
      const items = list(gameId).filter((p) => p.id !== BACKUP_ID);
      const p = { id: BACKUP_ID, name: BACKUP_NAME, enabled: [...enabled], createdAt: now, updatedAt: now, auto: true };
      save(gameId, [...items, p]);
      return p;
    },
  };
}

module.exports = { modKey, snapshot, planApply, applyPlan, createStore, BACKUP_ID };

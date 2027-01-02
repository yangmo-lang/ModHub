// 離線翻譯的 IPC：下載與移除模型、翻譯標題與按鍵說明、翻譯藍圖網站的網頁文字
const { createLocalTranslate } = require('./local-translate.cjs');
const { translateLocal, translateTitles, nameToText, isAmbiguous } = require('./translate.cjs');
const i18n = require('./i18n/main.cjs');

const MAX_TEXTS = 200;
const MAX_LEN = 10000;
const CACHE_MAX = 3000;

/**
 * @param ctx { userData(), emit(channel, payload), characters(gameId) → 圖鑑角色 [{ id, en, name, nameTw }], local?（測試用） }
 * @returns { local, canUse(), translate(gameId, texts, { hint, char }) }
 */
function register(ipcMain, { userData, emit, characters = () => [], local = createLocalTranslate({ userData, emit }) }) {
  const cache = new Map(); // 標題與網頁文字；重複出現的很多
  let endfield = null;
  const termsOf = (gameId) => {
    // 別名：Fuxuan、YaeMiko、Ayaka 這些寫法
    const names = characters(gameId).flatMap((c) => [c.en, ...(c.aliases || []).filter((a) => /^[a-z0-9]{4,}$/.test(a))].filter((s) => s?.length >= 2).map((src) => ({ src, zh: c.nameTw || c.name, cased: src.length < 3 })));
    const out = { en: names.filter((n) => !isAmbiguous(n.src)), ja: [] };
    if (gameId === 'EFMI') {
      endfield = endfield || require('./data/endfield-terms.json');
      for (const [zh, ja, en] of endfield) { if (ja) out.ja.push({ src: ja, zh }); if (en) out.en.push({ src: en, zh }); }
    }
    return out;
  };
  /** 這個 MOD 所屬的角色：只寫名字的一部分（Ayaka）、和一般單字同名的（Robin）也要認得 */
  const ownName = (gameId, charId) => {
    const c = charId == null ? null : characters(gameId).find((x) => String(x.id) === String(charId));
    if (!c?.en) return [];
    const zh = c.nameTw || c.name;
    return [c.en, ...c.en.split(/\s+/).filter((w) => w.length >= 4)].map((src) => ({ src, zh }));
  };
  const canUse = () => i18n.lang() !== 'en' && local.installed('en'); // 只能翻成中文
  const remember = (k, v) => { if (cache.size >= CACHE_MAX) cache.delete(cache.keys().next().value); cache.set(k, v); };

  /** 翻不了的（語言不支援、沒裝模型）回 null */
  async function translate(gameId, texts, { hint = '', chars = [], title = false } = {}) {
    const keys = texts.map((t, i) => `${title ? 'T' : ''}${gameId}|${chars[i] ?? ''}|${hint}|${t}`);
    const todo = [...new Map(keys.map((k, i) => [k, i])).entries()].filter(([k]) => !cache.has(k));
    const found = new Map();
    if (todo.length) {
      const r = await (title ? translateTitles : translateLocal)(todo.map(([, i]) => texts[i]), { engine: local, terms: termsOf(gameId), hint, extra: todo.map(([, i]) => ownName(gameId, chars[i])) });
      todo.forEach(([k], i) => { found.set(k, r[i]); if (r[i] !== null) remember(k, r[i]); });
    }
    return keys.map((k) => found.get(k) ?? cache.get(k) ?? null);
  }

  const lang = (x) => { if (!Object.hasOwn(local.status(), String(x))) throw new Error('沒有這個語言的翻譯'); return String(x); };
  ipcMain.handle('translate:status', () => local.status());
  ipcMain.handle('translate:install', async (_e, l) => { await local.install(lang(l)); return local.status(); });
  ipcMain.handle('translate:cancel', (_e, l) => local.cancel(lang(l)));
  ipcMain.handle('translate:remove', async (_e, l) => { await local.remove(lang(l)); cache.clear(); return local.status(); });

  // 標題、按鍵說明：[{ name, charId? }] → 中文（沒有需要翻的是 ''）
  ipcMain.handle('translate:names', async (_e, gameId, list) => {
    const items = (Array.isArray(list) ? list : []).slice(0, MAX_TEXTS).map((x) => ({ text: nameToText(String(x?.name || '').slice(0, 300)), charId: x?.charId }));
    if (!canUse()) return items.map(() => '');
    const use = items.filter((x) => x.text);
    const r = await translate(String(gameId), use.map((x) => x.text), { chars: use.map((x) => x.charId), title: true });
    const map = new Map(use.map((x, i) => [x, r[i] && r[i] !== x.text ? r[i] : '']));
    return items.map((x) => map.get(x) || '');
  });

  // 藍圖網站的網頁文字；hint = 網頁標的語言
  ipcMain.handle('translate:page', async (_e, texts, hint) => {
    if (!canUse()) throw new Error('還沒有下載離線翻譯');
    const list = (Array.isArray(texts) ? texts : []).slice(0, MAX_TEXTS).map((t) => String(t ?? ''));
    const ok = list.map((t, i) => (t.length <= MAX_LEN ? i : -1)).filter((i) => i >= 0);
    const r = await translate('EFMI', ok.map((i) => list[i]), { hint: String(hint || '').slice(0, 12) });
    const out = new Array(list.length).fill(null);
    // 網頁不經過介面的簡繁轉換，簡中介面在這裡轉
    ok.forEach((i, n) => { out[i] = r[n] !== null && i18n.lang() === 'zh-CN' ? require('./characters.cjs').toCn(r[n]) : r[n]; });
    return out;
  });

  return { local, canUse, translate };
}

module.exports = { register };

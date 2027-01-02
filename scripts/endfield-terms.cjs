// 產生 electron/data/endfield-terms.json：終末地名詞的官方繁中、日文、英文名稱（翻譯前先換掉，不然會被直譯）
//   node scripts/endfield-terms.cjs      → 從 akedata 下載最新的文字表重新產生（約 50 MB，只在改版後需要時跑）
// 只留名稱（物品、設施、地區…），不含任何說明文字
const fs = require('node:fs');
const path = require('node:path');

const CDN = 'https://data.akedata.wiki';
const OUT = path.join(__dirname, '..', 'electron', 'data', 'endfield-terms.json');
// 不在物品、設施表裡，但藍圖網站常用的
const EXTRA = ['四號谷地', '武陵', '集成工業', '協議核心', '次級核心', '源石', '傳送帶', '中繼器', '供電樁', '帝江號', '塔衛二', '地區建設', '分流器', '匯流器'];
// 官方文字以外的慣用寫法 [繁中, 日文, 英文]
const USUAL = [
  ['終末地', 'エンドフィールド', 'Endfield'], ['藍圖', '設計図', ''], ['藍圖', '図面', ''], ['藍圖', 'ブループリント', 'Blueprint'], ['藍圖', '', 'Blueprints'], ['藍圖碼', '設計図コード', 'Blueprint code'], ['藍圖碼', '', 'Blueprint codes'],
  ['電池', 'バッテリー', ''], ['高容量谷地電池', '高容量谷地電池', ''], ['中容量谷地電池', '中容量谷地電池', ''], ['低容量谷地電池', '低容量谷地電池', ''], ['高容量武陵電池', '高容量武陵電池', ''], ['中容量武陵電池', '中容量武陵電池', ''], ['低容量武陵電池', '低容量武陵電池', ''],
  ['谷地電池', '谷地電池', 'Valley Battery'], ['武陵電池', '武陵電池', 'Wuling Battery'], ['協議核心', '協約核心', 'PAC'], ['傳送帶', 'ベルコン', ''], ['分流器', '分岐器', ''], ['理智', '理性', 'Sanity'], ['幹員', 'オペレーター', 'Operators'], ['幹員', '', 'Operator'], ['亞服', 'アジアサーバー', 'Asia server'],
  ['集成工業', '集成工業システム', 'AIC'], ['產線', '生産ライン', 'production line'], ['產線', '', 'production lines'],
];

const safeId = (text) => JSON.parse(text.replace(/("id"\s*:\s*)(-?\d{16,})/g, '$1"$2"')); // 編號超過 JS 整數範圍

async function main() {
  const json = async (p) => { const r = await fetch(`${CDN}/${p}`); if (!r.ok) throw new Error(`${p} HTTP ${r.status}`); return safeId(await r.text()); };
  const man = await json('manifest.json');
  const dir = man.versions.find((v) => v.id === man.latest).tableCfgPath;
  const [tc, jp, en, items, buildings] = await Promise.all(['I18nTextTable_TC', 'I18nTextTable_JP', 'I18nTextTable_EN', 'ItemTable', 'FactoryBuildingTable'].map((n) => json(`${dir}/${n}.json`)));
  const rows = new Map();
  const kanji = (s) => (s.match(/\p{Script=Han}/gu) || []).length;
  const add = (id, single) => {
    const [t, j, e] = [tc[id], jp[id], en[id]].map((s) => String(s || '').trim());
    if (!t || /[<{\n]/.test(t + j + e) || t.length > 16 || /測試|test/i.test(t + e)) return;
    // 太短的日文、單一個英文字多半也是一般用字（電力、Power）：不換
    const ja = j.length <= 24 && (j.length >= 4 || kanji(j) >= 3 || EXTRA.includes(t)) ? j : '';
    const eng = e.length <= 40 && (/\s/.test(e) || single) && e.length >= 4 ? e : '';
    if (ja || eng) rows.set(`${ja}|${eng}`, [t, ja, eng]);
  };
  for (const x of Object.values(items)) if (x.name?.id) add(String(x.name.id), false);
  for (const x of Object.values(buildings)) if (x.name?.id) add(String(x.name.id), true);
  for (const [id, t] of Object.entries(tc)) if (EXTRA.includes(t)) add(id, true);
  for (const r of USUAL) rows.set(`${r[1]}|${r[2]}`, r);
  const list = [...rows.values()].sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0) || (a.join() < b.join() ? -1 : 1));
  fs.writeFileSync(OUT, `[\n${list.map((r) => JSON.stringify(r)).join(',\n')}\n]\n`);
  console.log(`${man.latest}：${list.length} 個名詞`);
}
main().catch((e) => { console.error(e); process.exit(1); });

const test = require('node:test');
const assert = require('node:assert/strict');
const { createTranslator } = require('../electron/i18n/core.cjs');
const main = require('../electron/i18n/main.cjs');

const EN = {
  設定: 'Settings', '今天完成 {0} 項': '{0} done today', '{0}失敗：{1}': '{0} failed: {1}', 簽到: 'Check-in', '連不上{0}，請檢查網路': "Can't reach {0}. Check your network",
  '{1} 之前有 {0} 個': '{0} before {1}', 官方伺服器: 'the official server', 已停用: 'Disabled', '{0}（{1}）': '{0} ({1})', 套用: 'Apply',
};

test('英文：整句、帶變數、變數本身也翻、前後空白保留', () => {
  const { t } = createTranslator('en', EN);
  assert.equal(t('設定'), 'Settings');
  assert.equal(t(' 設定 '), ' Settings ');
  assert.equal(t('今天完成 12 項'), '12 done today');
  assert.equal(t('簽到失敗：連不上官方伺服器，請檢查網路'), "Check-in failed: Can't reach the official server. Check your network");
  assert.equal(t('昨天 之前有 3 個'), '3 before 昨天', '順序可以對調；翻不到的變數保留原文');
  assert.equal(t('No CJK'), 'No CJK');
  assert.equal(t(5), 5);
});

test('英文：編譯時的整句保留前後空白，沒翻的回 null', () => {
  const tr = createTranslator('en', EN);
  assert.equal(tr.phrase(' 今天完成 {0} 項 '), ' {0} done today ');
  assert.equal(tr.phrase('沒有這句'), null);
});

test('英文：接在一起的片段逐段翻；完全翻不到就原樣', () => {
  const tr = createTranslator('en', EN);
  assert.equal(tr.t('設定，套用'), 'Settings, Apply');
  assert.equal(tr.t('黑色禮服'), '黑色禮服');
  assert.equal(tr.t('夏日（泳裝）'), '夏日（泳裝）', '幾乎沒有中文的句型不能拿來亂比對');
  tr.addNames([['流螢', 'Firefly'], ['A', 'B'], ['忌炎', '忌炎']]);
  assert.equal(tr.t('流螢'), 'Firefly');
  assert.equal(tr.t('忌炎'), '忌炎');
});

test('英文：拼起來的長句，含逗號的整句不拆開', () => {
  const { t } = createTranslator('en', require('../electron/i18n/en.json'));
  const s = t('自動簽到：星鐵：簽到成功，原神：失敗，米游社要求人機驗證，請到官方簽到頁手動簽到');
  assert.doesNotMatch(s, /[\u3400-\u9fff]/, s);
  assert.doesNotMatch(t('國際服：連不上 HoYoLAB，請檢查網路（timeout）；國服：簽到成功'), /[\u3400-\u9fff]/);
});

test('英文：不能把失敗、沒執行翻成成功', () => {
  const { t } = createTranslator('en', require('../electron/i18n/en.json'));
  const has = (s, ...parts) => { const v = t(s); for (const p of parts) assert.ok(v.includes(p), `${s} → ${v}（要有 ${p}）`); assert.doesNotMatch(v, /[\u3400-\u9fff]/, v); };
  has('絕區零成功 3 項、失敗 1 項', '3 succeeded', '1 failed');
  has('終末地成功 4 項、沒執行 2 項', '4 succeeded', '2 not run');
  has('已套用「A」：啟用 3 個、停用 2 個（遊戲內按 F10 重新載入）', '3 enabled, 2 disabled');
  has('今天成功 3、沒執行 2、失敗 1', '3 succeeded', '2 not run', '1 failed');
  has('星鐵成功 5 項；絕區零的項目先前都已完成', 'Star Rail: 5 succeeded', 'ZZZ');
});

test('使用者取的名字與路徑在確認視窗裡不能被改', () => {
  const en = createTranslator('en', require('../electron/i18n/en.json'));
  const cn = createTranslator('zh-CN', require('../electron/i18n/t2s.json'));
  for (const n of ['全部停用', '預設', '全部透明', '舊衣服']) {
    for (const s of [`刪除組合「${n}」？（只刪除組合紀錄，不會動到 MOD 檔案）`, `要刪除「${n}」嗎？`]) assert.ok(en.t(s).includes(`“${n}”`), en.t(s));
    if (n !== '預設') assert.ok(cn.t(`要刪除「${n}」嗎？`).includes(`「${n}」`), cn.t(`要刪除「${n}」嗎？`));
  }
  const p = 'C:\\遊戲 資料\\禮服（預設）';
  const s = `資料夾會移到資源回收筒，需要時可以從資源回收筒還原。\n\n${p}`;
  assert.ok(en.t(s).endsWith(p), en.t(s));
  assert.ok(cn.t(s).endsWith(p), cn.t(s));
  assert.equal(cn.t('到「設定」打開'), '到「设置」打开', '介面自己的引號照樣要轉');
});

test('英文：前面加了 MOD 名稱的長錯誤訊息整句翻', () => {
  const { t } = createTranslator('en', require('../electron/i18n/en.json'));
  const v = t('夏日：無法變更「夏日」：資料夾或裡面的檔案正被其他程式使用（遊戲、檔案總管、看圖或壓縮軟體等），關掉後再試一次');
  assert.match(v, /^夏日: /);
  assert.equal(v.replace(/夏日/g, '').match(/[\u3400-\u9fff]/), null, v);
});

test('簡中：台灣用語換成大陸用語，路徑與網址不動', () => {
  const { t } = createTranslator('zh-CN', require('../electron/i18n/t2s.json'));
  assert.equal(t('開啟資料夾，匯入設定檔'), '打开文件夹，导入配置文件');
  assert.equal(t('已啟用 3 個 MOD'), '已启用 3 个 MOD');
  assert.equal(t('找不到「C:\\遊戲\\資料夾\\a.ini」的檔案'), '找不到「C:\\遊戲\\資料夾\\a.ini」的文件');
});

test('繁中：完全不處理', () => {
  const s = '開啟資料夾';
  assert.equal(createTranslator('zh-TW', EN).t(s), s);
});

test('沒設定過語言時跟 Windows 走；設定過就照設定', () => {
  assert.deepEqual(['zh-TW', 'zh-HK', 'zh-CN', 'zh-Hans-SG', 'en-US', 'ja', ''].map((l) => main.resolve('', l)), ['zh-TW', 'zh-TW', 'zh-CN', 'zh-CN', 'en', 'en', 'en']);
  assert.equal(main.resolve('zh-CN', 'en-US'), 'zh-CN');
  assert.equal(main.resolve('亂填', 'zh-TW'), 'zh-TW');
});

test('系統對話框與選單：送出前翻譯，按鈕順序與功能不變', async (t) => {
  t.after(() => main.setLang('zh-TW'));
  const seen = [];
  const dialog = { showMessageBox: async (...a) => { seen.push(a); return { response: 1 }; }, showErrorBox: (...a) => seen.push(a) };
  const Menu = { buildFromTemplate: (x) => x };
  main.install({ dialog, Menu });
  const click = () => {};
  const tpl = [{ label: '設定', click, submenu: [{ label: '套用' }] }, { type: 'separator' }];
  assert.equal(Menu.buildFromTemplate(tpl), tpl, '繁中直接用原本的');
  main.setLang('zh-CN');
  const win = { id: 1 };
  assert.deepEqual(await dialog.showMessageBox(win, { message: '刪除檔案？', buttons: ['刪除', '取消'], defaultId: 1 }), { response: 1 });
  assert.deepEqual(seen[0], [win, { message: '删除文件？', buttons: ['删除', '取消'], defaultId: 1 }]);
  const m = Menu.buildFromTemplate(tpl);
  assert.equal(m[0].label, '设置');
  assert.equal(m[0].click, click);
  assert.equal(m[0].submenu[0].label, '应用');
  dialog.showErrorBox('ModHub', '找不到檔案');
  assert.deepEqual(seen[1], ['ModHub', '找不到文件']);
});

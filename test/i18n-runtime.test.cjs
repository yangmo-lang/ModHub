// 執行時才組起來的句子：英文不能半中半英（2027-01 檢查時實際遇過的）
const test = require('node:test');
const assert = require('node:assert/strict');
const { createTranslator } = require('../electron/i18n/core.cjs');

const en = createTranslator('en', require('../electron/i18n/en.json'));
const cn = createTranslator('zh-CN', require('../electron/i18n/t2s.json'));
en.addNames([['流螢', 'Firefly']]);

test('英文：更新、兌換、通知與便籤的句子都翻完', () => {
  for (const s of [
    '已更新 2 個角色，新增 15 筆紀錄', '已更新 2 個角色，已是最新，沒有新紀錄', '卡池更新失敗：星鐵：連線逾時；原神：連線逾時',
    '成功兌換：星鐵 +2、原神 +1；絕區零：3 組沒有兌換成功', '自動巡檢完成，兌換了新碼：星鐵 +2、原神 +1', '星鐵 +4（AAA、BBB、CCC…）、原神 +1（DDD）；獎勵已寄至遊戲內信箱',
    '已幫 OneDragon 填入遊戲路徑與遊戲區服（實例 01）', '2 天 3 小時後', '2 天後', '3 小時後', '45 分後', '4/4（已領獎）', '下半 · 3000 分 · 已擊破', '旅行者・岩（空）',
    '已檢查 5 個 MOD：2 個查不到（可能已下架），其他都是最新版', '週二、週五', '同步圖鑑中… ', '絕區零：讀不到帳號：登入可能已過期（或網路連不上），請到抽卡紀錄或戰績分頁重新登入',
    '昨天 04:30 的定時錯過了（電腦在睡眠、關機，或 ModHub 沒有開著）；要跑的話請按一次執行', '終末地沿用上次查到的資料', '自動簽到：星鐵：簽到成功，原神：已簽過',
  ]) assert.doesNotMatch(en.t(s), /[\u3400-\u9fff]/, s);
  assert.equal(en.t('下半 · 3000 分 · 已擊破'), 'Second Half · 3000 pts · Defeated');
});

test('英文：使用者取的 MOD 名稱留著，其他翻完', () => {
  assert.equal(en.t('已啟用「裙子」，回遊戲按 F10 重新載入才會生效。「流螢」還有 2 個啟用中（Swim、Maid）').replace('裙子', ''), 'Enabled “”, press F10 in-game to reload. “Firefly” still has 2 enabled (Swim、Maid)');
});

test('簡中：絕區零的支援技、支援角色照官方用語；「不支援」還是「不支持」', () => {
  assert.deepEqual(['支援技', '使用支援角色', '不支援的格式'].map(cn.t), ['支援技', '使用支援角色', '不支持的格式']);
});

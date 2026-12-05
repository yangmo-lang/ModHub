const test = require('node:test');
const assert = require('node:assert');
const { parseOperatorNames, chunkUrls } = require('../electron/endfield-en.cjs');
const { buildEndfieldList, endfieldEnFor } = require('../electron/characters.cjs');

// 官網 js 的兩種寫法（2026-12 依 endfield.gryphline.com 實際內容）
const LIST = 'let n=JSON.parse(\'[{"key":"sweetpie","codename":"Kay","camp":5},{"key":"newbie","codename":"New Hero","camp":1},{"key":"endministrator1","codename":"Endministrator"}]\')';
const I18N_TW = '{"operator.content.sweetpie.name":"小刻","operator.content.newbie.name":"新幹員","operator.content.endministrator1.name":"管理員"}';
const I18N_CN = '{"operator.content.newbie.name":"新干员","operator.content.newbie.intro":"說明"}';
const I18N_EN = '{"operator.content.newbie.name":"New Hero"}';

test('parseOperatorNames：中文名（繁簡）→ 英文代號，略過管理員', () => {
  const m = parseOperatorNames([LIST, I18N_TW, I18N_CN, I18N_EN]);
  assert.deepEqual(m, { 小刻: 'Kay', 新幹員: 'New Hero', 新干员: 'New Hero' });
});

test('chunkUrls：只取官網 CDN 的 js', () => {
  const html = '<script src="https://web-static.hg-cdn.com/endfield/official-v4/_next/static/chunks/app/%5Blang%5D/(main)/layout-1.js"></script>'
    + '<link href="https://web-static.hg-cdn.com/endfield/official-v4/_next/static/chunks/6077-a.js"/><script src="https://evil.example/x.js"></script>';
  assert.equal(chunkUrls(html).length, 2);
});

test('終末地英文名：手動表優先，沒有的用官網自動取得的', () => {
  assert.equal(endfieldEnFor('佩丽卡', { 佩丽卡: 'Wrong' }), 'Perlica');
  assert.equal(endfieldEnFor('新干员', { 新干员: 'New Hero' }), 'New Hero');
  assert.equal(endfieldEnFor('不存在', {}), '');
  const list = buildEndfieldList([{ itemId: '9', name: '新干员', tagIds: [], brief: {} }], [], { 新干员: 'New Hero' });
  assert.equal(list[0].en, 'New Hero');
  assert.ok(list[0].aliases.includes('newhero'));
});

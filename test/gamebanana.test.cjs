// GameBanana 來源：查詢網址、資料整理與錯誤訊息（假的 fetch）
const test = require('node:test');
const assert = require('node:assert/strict');
const gb = require('../electron/sources/gamebanana.cjs');

function fake(t, body, status = 200) {
  const urls = [];
  t.mock.method(globalThis, 'setTimeout', (fn) => { setImmediate(fn); return { unref() {} }; }); // 重試的等待改成立刻
  t.mock.method(globalThis, 'fetch', async (u) => {
    urls.push(new URL(u));
    return new Response(JSON.stringify(typeof body === 'function' ? body(urls.at(-1)) : body), { status });
  });
  return urls;
}

const record = {
  _idRow: 7, _sModelName: 'Mod', _sName: '泳裝', _sProfileUrl: 'https://gamebanana.com/mods/7',
  _aSubmitter: { _sName: '甲', _idRow: 3 }, _tsDateAdded: 100, _nLikeCount: 2, _sInitialVisibility: 'hide',
  _aRootCategory: { _sName: 'Skins' },
  _aPreviewMedia: { _aImages: [{ _sBaseUrl: 'https://i', _sFile: 'full.jpg', _sFile220: 's.jpg' }] },
};

test('列表：排序與頁碼進網址，只留 MOD，缺欄位有預設值', async (t) => {
  const urls = fake(t, { _aRecords: [{ ...record, _tsDateModified: 120, _tsDateUpdated: 150 }, { _idRow: 8, _sModelName: 'Tool' }], _aMetadata: { _bIsComplete: false, _nRecordCount: 40 } });
  const r = await gb.list('WWMI', { sort: 'popular', page: 2 });
  assert.equal(urls[0].pathname, '/apiv11/Mod/Index');
  assert.deepEqual([urls[0].searchParams.get('_sSort'), urls[0].searchParams.get('_nPage'), urls[0].searchParams.get('_aFilters[Generic_Game]')], ['Generic_MostLiked', '2', '20357']);
  assert.deepEqual([r.hasMore, r.total, r.items.length], [true, 40, 1]);
  const [m] = r.items;
  assert.deepEqual([m.id, m.author, m.authorId, m.thumb, m.updatedAt, m.adult, m.category], ['7', '甲', '3', 'https://i/full.jpg', 150000, true, 'Skins']);
  await gb.list('SRMI', { sort: 'downloads' });
  assert.equal(urls[1].searchParams.get('_sSort'), 'Generic_MostDownloaded');
  await gb.list('SRMI', { sort: '亂填' });
  assert.equal(urls[2].searchParams.get('_sSort'), 'Generic_Newest');
});

test('搜尋：關鍵字會編碼並帶入排序；沒有 _aMetadata 時有結果就當還有下一頁', async (t) => {
  const urls = fake(t, { _aRecords: [record] });
  const r = await gb.list('ZZMI', { search: ' a&b #1 ', page: 3, sort: 'popular' });
  assert.equal(urls[0].pathname, '/apiv11/Util/Search/Results');
  assert.equal(urls[0].searchParams.get('_sSearchString'), 'a&b #1');
  assert.equal(urls[0].searchParams.get('_idGameRow'), '19567');
  assert.equal(urls[0].searchParams.get('_sOrder'), 'popularity');
  assert.deepEqual([r.hasMore, r.total], [true, null]);
  await gb.list('ZZMI', { search: 'test', sort: 'new' });
  assert.equal(urls[1].searchParams.get('_sOrder'), 'date');
  await gb.list('ZZMI', { search: 'test', sort: 'match' });
  assert.equal(urls[2].searchParams.get('_sOrder'), 'best_match');
});

test('不支援的遊戲不連網', async (t) => {
  const urls = fake(t, {});
  await assert.rejects(gb.list('NOPE'), /沒有這個遊戲/);
  await assert.rejects(gb.byAuthor('NOPE', 1), /沒有這個遊戲/);
  assert.equal(urls.length, 0);
});

test('詳細頁：檔案、圖片、說明與所屬遊戲', async (t) => {
  fake(t, {
    ...record,
    _sInitialVisibility: 'show', _aGame: { _idRow: 8552, _sName: 'Genshin' }, _aContentRatings: { a: 'Skimpy' },
    _aCategory: { _sName: 'Lisa' }, _aSuperCategory: { _sName: 'Skins' }, _sText: '<p>一&amp;二</p><br>三', _nDownloadCount: 9,
    _aFiles: [{ _idRow: 11, _sFile: 'a.zip', _nFilesize: 5, _sDownloadUrl: 'https://gamebanana.com/dl/11', _sMd5Checksum: 'm' }],
  });
  const d = await gb.details('7');
  assert.deepEqual(d.game, { id: 'GIMI', name: 'Genshin' });
  assert.deepEqual([d.adult, d.contentRatings, d.category, d.rootCategory, d.downloads], [true, ['Skimpy'], 'Lisa', 'Skins', 9]);
  assert.equal(d.description, '一&二\n\n三');
  assert.deepEqual(d.images, ['https://i/full.jpg']);
  assert.deepEqual(d.files.map((f) => [f.id, f.name, f.size, f.md5, f.downloadUrl]), [['11', 'a.zip', 5, 'm', 'https://gamebanana.com/dl/11']]);
});

test('作者的 MOD、作者資料與更新資訊', async (t) => {
  const urls = fake(t, (u) => {
    if (u.pathname.endsWith('/Mod/Index')) return { _aRecords: [record], _aMetadata: { _bIsComplete: true, _nRecordCount: 1 } };
    if (u.pathname.includes('/Member/')) return { _sName: '甲' };
    return { _sName: '泳裝', _tsDateAdded: 5 };
  });
  assert.deepEqual(await gb.byAuthor('EFMI', 3, { page: 2, perPage: 5 }).then((r) => [r.items.length, r.hasMore, r.total]), [1, false, 1]);
  assert.equal(urls[0].searchParams.get('_aFilters[Generic_Game]'), '21842');
  assert.equal(urls[0].searchParams.get('_aFilters[Generic_Submitter]'), '3');
  assert.deepEqual(await gb.member('3').then((m) => [m.id, m.name]), ['3', '甲']);
  assert.deepEqual(await gb.info('7/../x'), { name: '泳裝', updatedAt: 5000, version: '' });
  assert.equal(urls[2].pathname, '/apiv11/Mod/7%2F..%2Fx', '代號不能改到別的路徑');
});

for (const [status, message] of [[404, /找不到這個項目/], [503, /伺服器暫時出錯（HTTP 503）/], [403, /HTTP 403/]]) {
  test(`HTTP ${status}：訊息看得懂，保留狀態碼`, async (t) => {
    fake(t, {}, status);
    await assert.rejects(gb.details('1'), (e) => message.test(e.message) && e.status === status);
  });
}

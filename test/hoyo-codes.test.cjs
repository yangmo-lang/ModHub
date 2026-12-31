const test = require('node:test');
const assert = require('node:assert');
const hc = require('../electron/hoyo-codes.cjs');

test('parseSeria：只取 status=OK、格式正確的碼並整理獎勵文字', () => {
  const r = hc.parseSeria({
    codes: [
      { code: 'starrail123', status: 'OK', rewards: 'Stellar Jade*60;Credit*10000' },
      { code: 'EXPIRED99', status: 'NOT_OK', rewards: 'x' },
      { code: 'NO', status: 'OK', rewards: 'too short' },
      { code: 'BAD-CODE!', status: 'OK', rewards: 'invalid char' },
    ],
  });
  assert.deepStrictEqual(r, [{ code: 'STARRAIL123', rewards: 'Stellar Jade*60、Credit*10000', source: 'seria.moe' }]);
});

test('parseHashblen：依遊戲對應 hsr / zzz / genshin 鍵並整理獎勵', () => {
  const raw = {
    hsr: [{ code: 'hsrcode99', description: 'Jade*50; Credit*5000' }],
    zzz: [{ code: 'ZZZCODE88', description: 'Polychrome*60' }],
    genshin: [{ code: 'GENCODE77', description: 'Primogem*60' }],
  };
  assert.deepStrictEqual(hc.parseHashblen(raw, 'SRMI'), [{ code: 'HSRCODE99', rewards: 'Jade*50、Credit*5000', source: 'hashblen.com' }]);
  assert.deepStrictEqual(hc.parseHashblen(raw, 'ZZMI'), [{ code: 'ZZZCODE88', rewards: 'Polychrome*60', source: 'hashblen.com' }]);
  assert.deepStrictEqual(hc.parseHashblen(raw, 'GIMI'), [{ code: 'GENCODE77', rewards: 'Primogem*60', source: 'hashblen.com' }]);
});

test('mergeCodes：跨來源去重並優先保留有獎勵說明的那筆', () => {
  const merged = hc.mergeCodes(
    [{ code: 'AAA111', rewards: '', source: 'seria.moe' }, { code: 'BBB222', rewards: 'Jade*60', source: 'seria.moe' }],
    [{ code: 'AAA111', rewards: 'Jade*30', source: 'hashblen.com' }, { code: 'CCC333', rewards: 'Credit*10000', source: 'hashblen.com' }],
  );
  assert.deepStrictEqual(merged, [
    { code: 'AAA111', rewards: 'Jade*30', sources: ['seria.moe', 'hashblen.com'] },
    { code: 'BBB222', rewards: 'Jade*60', sources: ['seria.moe'] },
    { code: 'CCC333', rewards: 'Credit*10000', sources: ['hashblen.com'] },
  ]);
});

test('fetchActiveCodes：雙來源合併、單來源備援、15 分鐘快取與強制重抓', async () => {
  hc.clearCache();
  let calls = 0;
  const fetchJson = async (url) => {
    calls++;
    if (url.includes('seria.moe')) return { codes: [{ code: 'CODE001', status: 'OK', rewards: '' }] };
    if (url.includes('hashblen.com')) return { hsr: [{ code: 'CODE001', description: 'Jade*60' }, { code: 'CODE002', description: 'Jade*30' }] };
    throw new Error('unexpected');
  };
  const r1 = await hc.fetchActiveCodes('SRMI', { fetchJson, now: 1000 });
  assert.strictEqual(r1.codes.length, 2);
  assert.strictEqual(r1.codes[0].rewards, 'Jade*60');
  assert.deepStrictEqual(r1.sources, ['seria.moe', 'hashblen.com']);
  assert.strictEqual(calls, 2);

  // 快取命中不再請求
  const r2 = await hc.fetchActiveCodes('SRMI', { fetchJson, now: 2000 });
  assert.strictEqual(r2, r1);
  assert.strictEqual(calls, 2);

  // 單一來源掛掉仍由備援來源補齊
  const fallbackFetch = async (url) => {
    if (url.includes('seria.moe')) throw new Error('timeout');
    return { zzz: [{ code: 'ZZZOK1', description: 'Poly*60' }] };
  };
  const r3 = await hc.fetchActiveCodes('ZZMI', { force: true, fetchJson: fallbackFetch, now: 3000 });
  assert.deepStrictEqual(r3.codes.map((c) => c.code), ['ZZZOK1']);
  assert.ok(r3.partialError);

  // 兩個來源都掛掉才丟錯
  await assert.rejects(
    () => hc.fetchActiveCodes('GIMI', { force: true, fetchJson: async () => { throw new Error('offline'); }, now: 4000 }),
    /無法取得最新兌換碼/,
  );
  hc.clearCache();
});

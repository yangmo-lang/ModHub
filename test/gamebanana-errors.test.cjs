// GameBanana 出錯時的訊息與離線快取判斷
const test = require('node:test');
const assert = require('node:assert/strict');
const gb = require('../electron/sources/gamebanana.cjs');
const { isTransient } = require('../electron/net.cjs');

async function failing(t, fetchImpl, call = () => gb.list('SRMI', {})) {
  t.mock.method(globalThis, 'fetch', fetchImpl);
  return call().then(() => assert.fail('應該要丟錯'), (e) => e);
}
const reply = (body, status = 200) => async () => new Response(typeof body === 'string' ? body : JSON.stringify(body), { status });

test('回應格式改變時講清楚，不當成「沒有結果」', async (t) => {
  const e = await failing(t, reply({ _aData: [] }));
  assert.match(e.message, /格式和預期不同/);
  assert.equal(isTransient(e), false);
  t.mock.restoreAll();
  assert.match((await failing(t, reply({}), () => gb.details('1'))).message, /格式和預期不同/);
});

test('真的沒有結果（總數 0）照樣回空列表', async (t) => {
  t.mock.method(globalThis, 'fetch', reply({ _aMetadata: { _nRecordCount: 0, _bIsComplete: true } }));
  assert.deepEqual((await gb.list('SRMI', {})).items, []);
});

test('回來的是網頁（維護、人機驗證）：中文訊息，且可用離線快取', async (t) => {
  const e = await failing(t, reply('<!DOCTYPE html>'));
  assert.match(e.message, /回傳的不是資料/);
  assert.equal(isTransient(e), true);
});

test('429 與斷線：中文訊息，仍算暫時性錯誤', async (t) => {
  const e = await failing(t, reply({}, 429));
  assert.match(e.message, /限制請求/);
  assert.equal(isTransient(e), true);
  t.mock.restoreAll();
  const off = await failing(t, async () => { throw new TypeError('fetch failed'); });
  assert.match(off.message, /連不上 GameBanana/);
  assert.equal(isTransient(off), true);
});

test('403：列表可以用離線快取；單一 MOD 可能是作者設為私人，不算暫時性', async (t) => {
  assert.equal((await failing(t, reply({}, 403))).temporary, true);
  t.mock.restoreAll();
  for (const call of [() => gb.details('1'), () => gb.info('1')]) {
    const e = await failing(t, reply({}, 403), call);
    assert.equal(Boolean(e.temporary || isTransient(e)), false);
    t.mock.restoreAll();
  }
});

const test = require('node:test');
const assert = require('node:assert');
const { makeClient, validate, guessSource, mergeHistory, toJob, API_BASE } = require('../electron/bp-convert.cjs');

// 自己寫的假回應，只模擬 AKEBluePrint API 的格式
function fakeFetch(routes) {
  const calls = [];
  const fn = async (url, opts = {}) => {
    calls.push({ url, ...opts, body: opts.body && JSON.parse(opts.body) });
    const key = `${opts.method || 'GET'} ${url.replace(API_BASE, '')}`;
    const [status, body] = routes[key] || [404, { error: '接口或任务不存在', error_code: 'HTTP_404' }];
    return { ok: status < 400, status, json: async () => body };
  };
  fn.calls = calls;
  return fn;
}

test('跨服轉換：送出前檢查藍圖碼與伺服器', () => {
  assert.equal(validate({ source: 'cn', target: 'asia', code: 'EF01abc123' }), '');
  assert.equal(validate({ source: 'asia', target: 'eu', code: 'EFO01abc123' }), '');
  assert.match(validate({ source: 'cn', target: 'cn', code: 'EF01abc' }), /不同/);
  assert.match(validate({ source: 'tw', target: 'cn', code: 'EF01abc' }), /選擇/);
  assert.match(validate({ source: 'cn', target: 'eu', code: 'EF01 abc' }), /格式/);
  assert.match(validate({ source: 'cn', target: 'eu', code: 'EF01' }), /格式/);
  assert.match(validate({ source: 'cn', target: 'eu', code: 'EFO01abc' }), /EF01 開頭.*亞服或歐美服/);
  assert.match(validate({ source: 'eu', target: 'cn', code: 'EF01abc' }), /EFO01 開頭.*國服/);
  assert.equal(guessSource('EF01xyz'), 'cn');
  assert.equal(guessSource('EFO01xyz'), null);
});

test('跨服轉換：送出、查詢任務，訊息轉繁體、時間換成毫秒', async () => {
  const job = { id: 'abc123', source: 'cn', target: 'asia', input_code: 'EF01x', status: 'running', progress: '蓝图正在审核，等待服务器结果…', output_code: null, error: null, error_code: null, created_at: 1796462954, updated_at: 1796462960, blueprint_name: '谷地电池', has_preview: true };
  const f = fakeFetch({
    'POST /v1/conversions': [200, job],
    'GET /v1/conversions/abc123': [200, { ...job, status: 'succeeded', progress: '已取得分享码', output_code: 'EFO01zzz' }],
  });
  const c = makeClient(f);
  const j = await c.submit({ source: 'cn', target: 'asia', code: 'EF01x' });
  assert.deepEqual(f.calls[0].body, { source: 'cn', target: 'asia', code: 'EF01x' });
  assert.equal(f.calls[0].headers['Content-Type'], 'application/json');
  assert.equal(j.status, 'running');
  assert.equal(j.progress, '藍圖正在審核，等待伺服器結果…');
  assert.equal(j.name, '谷地電池');
  assert.equal(j.createdAt, 1796462954000);
  const done = await c.job('abc123');
  assert.equal(done.progress, '已取得藍圖碼');
  assert.equal(done.outputCode, 'EFO01zzz');
  await assert.rejects(c.job('../admin'), /ID/);
});

test('跨服轉換：錯誤訊息、帳號狀態、預覽、最近紀錄', async () => {
  const f = fakeFetch({
    'POST /v1/conversions': [400, { error: '请选择不同的来源和目标区服', error_code: 'HTTP_400' }],
    'GET /v1/accounts/status': [200, { accounts: { cn: { total: 1, available: 1, frozen: 0 }, eu: { total: 9, available: 8, frozen: 1 } } }],
    'POST /v1/previews': [200, { id: 'p1' }],
    'GET /v1/previews/p1': [200, { status: 'preview_ready', blueprint: { name: '电池', desc: '', bp_size: { x_len: 20, z_len: 12 }, nodes: [{}, {}, {}] } }],
    'GET /v1/previews/p2': [200, { status: 'preview_failed', error: '无效的蓝图码，请检查是否输入正确', error_code: '2724' }],
    'GET /v1/conversions/recent': [200, { codes: [{ target: 'eu', code: 'EFO01aaa', generated_at: 1796462781, blueprint_name: '高容谷地电池左' }] }],
  });
  const c = makeClient(f);
  await assert.rejects(c.submit({}), /請選擇不同的來源和目標伺服器/);
  assert.equal((await c.status()).eu.frozen, 1);
  assert.equal(await c.startPreview({ source: 'cn', target: 'eu', code: 'EF01a' }), 'p1');
  assert.deepEqual(await c.preview('p1'), { status: 'ready', blueprint: { name: '電池', desc: '', width: 20, depth: 12, nodes: 3 } });
  const failed = await c.preview('p2');
  assert.equal(failed.status, 'failed');
  assert.match(failed.error, /無效的藍圖碼.*2724/);
  const [r] = await c.recent();
  assert.equal(r.name, '高容谷地電池左');
  assert.equal(r.at, 1796462781000);

  const tooMany = makeClient(async () => ({ ok: false, status: 429, json: async () => ({}) }));
  await assert.rejects(tooMany.status(), /太頻繁/);
  const offline = makeClient(async () => { throw new Error('ECONNREFUSED'); });
  await assert.rejects(offline.status(), /連不上/);
});

test('跨服轉換：本機紀錄新的在前、同 id 覆蓋', () => {
  let list = [];
  list = mergeHistory(list, toJob({ id: 'a', status: 'running' }));
  list = mergeHistory(list, toJob({ id: 'b', status: 'queued' }));
  list = mergeHistory(list, toJob({ id: 'a', status: 'succeeded', output_code: 'EF01x' }));
  assert.deepEqual(list.map((x) => [x.id, x.status]), [['a', 'succeeded'], ['b', 'queued']]);
  assert.equal(mergeHistory(list, null), list);
  for (let i = 0; i < 60; i++) list = mergeHistory(list, toJob({ id: `x${i}` }));
  assert.equal(list.length, 50);
});

test('移除紀錄後，晚回來的查進度不會把它寫回去', async () => {
  const fs = require('node:fs'), os = require('node:os'), path = require('node:path');
  const { register } = require('../electron/bp-convert.cjs');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bpc-'));
  const handlers = {};
  const realFetch = global.fetch;
  global.fetch = async () => new Response(JSON.stringify({ id: 'j9', status: 'running' }), { status: 200 });
  try {
    register({ handle: (ch, fn) => { handlers[ch] = fn; } }, { userData: () => dir });
    await handlers['bpconv:job']({}, 'j9');
    assert.strictEqual(handlers['bpconv:history']().length, 1);
    handlers['bpconv:forget']({}, 'j9');
    await handlers['bpconv:job']({}, 'j9');
    assert.strictEqual(handlers['bpconv:history']().length, 0);
  } finally { global.fetch = realFetch; }
});

test('排隊轉換被限流（429）回傳 tooFast；單一轉換照舊丟錯', async () => {
  const fs = require('node:fs'), os = require('node:os'), path = require('node:path');
  const { register } = require('../electron/bp-convert.cjs');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bpc-'));
  const handlers = {};
  const realFetch = global.fetch;
  global.fetch = async () => new Response('{}', { status: 429 });
  try {
    register({ handle: (ch, fn) => { handlers[ch] = fn; } }, { userData: () => dir });
    const req = { source: 'cn', target: 'asia', code: 'EF01abc' };
    assert.deepStrictEqual(await handlers['bpconv:submit']({}, { ...req, queued: true }), { tooFast: true });
    await assert.rejects(handlers['bpconv:submit']({}, req), /太頻繁/);
    assert.strictEqual(handlers['bpconv:history']().length, 0);
  } finally { global.fetch = realFetch; }
});

test('查進度時服務端已經沒有這個任務（404）：刪掉紀錄；排隊轉換回傳 gone，單一轉換照舊丟錯', async () => {
  const fs = require('node:fs'), os = require('node:os'), path = require('node:path');
  const { register } = require('../electron/bp-convert.cjs');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bpc-'));
  const handlers = {};
  const realFetch = global.fetch;
  let status = 200;
  global.fetch = async () => new Response(JSON.stringify({ id: 'j1', status: 'running' }), { status });
  try {
    register({ handle: (ch, fn) => { handlers[ch] = fn; } }, { userData: () => dir });
    assert.strictEqual((await handlers['bpconv:job']({}, { id: 'j1', queued: true })).status, 'running');
    assert.strictEqual(handlers['bpconv:history']().length, 1);
    status = 404;
    assert.deepStrictEqual(await handlers['bpconv:job']({}, { id: 'j1', queued: true }), { gone: true });
    assert.strictEqual(handlers['bpconv:history']().length, 0);
    await assert.rejects(handlers['bpconv:job']({}, 'j1'), /HTTP 404/);
    status = 503; // 服務忙不是任務不見
    await assert.rejects(handlers['bpconv:job']({}, { id: 'j1', queued: true }), /HTTP 503/);
  } finally { global.fetch = realFetch; }
});

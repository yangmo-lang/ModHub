// 自動每日失敗的線索（daily-evidence.cjs）與用到它的判讀（daily-result.cjs）：依真實紀錄的格式做的假資料
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const ev = require('../electron/daily-evidence.cjs');
const d = require('../electron/daily-result.cjs');

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'modhub-ev-'));
const write = (file, text, at) => { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, text); if (at) fs.utimesSync(file, at / 1000, at / 1000); };
const at = (day, h, m = 0, s = 0) => new Date(2026, 11, day, h, m, s).getTime();
const two = (n) => String(n).padStart(2, '0');
const line = (ms, text, level = 'INFO') => { const t = new Date(ms); return `[${two(t.getHours())}:${two(t.getMinutes())}:${two(t.getSeconds())}.000] [operation.py 451] [${level}]: ${text}`; };

const APPS = { random_play: '录像店营业', coffee: '咖啡店', charge_plan: '体力刷本', email: '邮件' };
/** 一條龍資料夾：records { id: [狀態, 時間] }，log = 紀錄檔內容 */
function odRoot(records, log, file = 'log.txt', mtime = at(24, 5, 30)) {
  const root = tmp();
  write(path.join(root, 'config/one_dragon.yml'), 'instance_list:\n- idx: 1\n  name: a\n  active: true\n');
  write(path.join(root, 'config/01/one_dragon/_group.yml'), `app_list:\n${Object.keys(records).map((id) => `- app_id: ${id}\n  enabled: true\n`).join('')}`);
  for (const [id, [st, t]] of Object.entries(records)) write(path.join(root, `config/01/app_run_record/${id}.yml`), `run_status: ${st}\nrun_time_float: ${t / 1000}\n`);
  if (log) write(path.join(root, '.log', file), log.join('\n'), mtime);
  return root;
}
/** 卡在返回大世界：每一項重試好幾次後失敗 */
const stuck = (ids, start) => {
  const log = [line(start, '指令[ 传送 ] 执行成功 返回状态 完成')];
  const records = {};
  ids.forEach((id, i) => {
    const t = start + (i + 1) * 200000;
    for (let k = 1; k <= 3; k++) log.push(line(t - k * 1000, '指令[ 返回大世界 ] 节点 检测游戏窗口 -> 画面识别 返回状态 返回'));
    log.push(line(t, '指令[ 返回大世界 ] 执行失败 返回状态 返回', 'ERROR'), line(t, `指令[ ${APPS[id]} ] 执行失败 返回状态 返回`, 'ERROR'));
    log.push(line(t, '指令[ 传送 下一个地方 ] 节点 检测游戏窗口 返回状态 成功')); // 下一個任務馬上開始，不能算到這一項
    records[id] = [2, t + 5];
  });
  return { log, records };
};

test('一條龍：全部卡在同一步、遊戲剛更新 → 說得出原因；紀錄併成最後幾句', () => {
  const since = at(24, 5);
  const { log, records } = stuck(['random_play', 'coffee', 'charge_plan'], since);
  const root = odRoot(records, log);
  const game = tmp();
  const rev = path.join(game, 'ZenlessZoneZero_Data/Persistent/data_revision');
  write(rev, '1', since + 60000);
  const r = d.summarizeOd(root, { since, gameDir: () => game });
  assert.deepEqual([r.step, r.stepCount, r.cause.id], ['返回大世界', 3, 'gameUpdated']);
  assert.match(r.tasks[0].lines.at(-2), /^返回大世界 節點 .*（重複 3 次）$/);
  assert.match(r.tasks[0].lines.at(-1), /^返回大世界 執行失敗/, '停在真正卡住的那一步');
  const n = d.noticeOf(r);
  assert.equal(n.title, '絕區零一條龍：3 項失敗');
  assert.match(n.body, /^錄像店營業、咖啡店、體力刷本；遊戲啟動時下載了更新.*；關掉遊戲重開/);

  for (const t of [since - 60000, since + 11 * 60000]) {
    write(rev, '1', t);
    assert.equal(d.summarizeOd(root, { since, gameDir: () => game }).cause, undefined, '不是這次啟動時更新的');
  }
  assert.match(d.noticeOf(d.summarizeOd(root, { since })).body, /有 3 項都卡在「返回大世界」/);
});

test('一條龍：有任何一項成功就不說是遊戲更新；昨天的紀錄讀換日後的檔名', () => {
  const since = at(24, 5);
  const { log, records } = stuck(['random_play', 'coffee', 'charge_plan'], since);
  const game = tmp();
  write(path.join(game, 'ZenlessZoneZero_Data/Persistent/res_revision'), '1', since + 60000);
  const r = d.summarizeOd(odRoot({ ...records, email: [1, since + 900000] }, log, 'log.txt.2026-12-24', at(25, 5)), { since, gameDir: () => game });
  assert.equal(r.cause, undefined);
  assert.equal(r.step, '返回大世界');
  assert.equal(d.summarizeOd(odRoot(records, log, 'log.txt', at(25, 5)), { since }).step, undefined, '今天的檔案不能拿來說昨天');
});

test('一條龍：成功的任務途中失敗過的小步驟不算；失敗的項目各卡各的也不說「都卡在」', () => {
  const t = at(24, 5);
  const log = [
    line(t + 1000, '指令[ 等待大世界画面 ] 执行失败 返回状态 未到达大世界', 'ERROR'),
    line(t + 2000, '指令[ 等待大世界画面 ] 执行成功 返回状态 大世界-普通'),
    line(t + 3000, '指令[ 咖啡店 ] 执行失败 返回状态 找不到', 'ERROR'),
  ];
  const r = ev.odEvidence(odRoot({}, log), t, [{ id: 'coffee', at: t + 3000 }]);
  assert.deepEqual([r.step, r.count], ['', 0]);
  const two2 = stuck(['random_play', 'coffee'], t);
  assert.equal(ev.odEvidence(odRoot({}, two2.log), t, Object.entries(two2.records).map(([id, [, a]]) => ({ id, at: a }))).step, '', '只有兩項不說');
});

test('紀錄裡的長數字（UID）遮掉', () => {
  assert.deepEqual(ev.lastLines(['UID:1234567890', 'a', 'a']), ['UID:…', 'a（重複 2 次）']);
});

test('MaaEnd 失敗畫面：只拿那一項執行期間的，不拿辨識診斷圖；沒有就空字串', () => {
  const root = tmp();
  const shot = (n) => write(path.join(root, 'debug/on_error', n), 'x');
  shot('2026.12.24-05.35.48.374_GiftOperatorSkipDialog.png');
  shot('2026.12.24-05.51.20.1_ProtocolSpaceTab.png');
  shot('2026.12.24-05.51.35.620_ProtocolSpaceOpen.png');
  shot('2026.12.24-05.51.36.0_IconRecognitionDiagnosticScreencap.png');
  assert.equal(path.basename(ev.meShot(root, at(24, 5, 51, 9), at(24, 5, 51, 35))), '2026.12.24-05.51.35.620_ProtocolSpaceOpen.png');
  assert.equal(ev.meShot(root, at(24, 5, 40), at(24, 5, 41)), '');
  assert.equal(ev.meShot(root, NaN, at(24, 5, 41)), '');
  assert.equal(ev.meShot(tmp(), at(24, 5), at(24, 6)), '');
});

// ---- MaaEnd 的判讀 ----
const iso = (ms) => new Date(ms).toISOString();
/** tasks: { 名稱: 'ok' | 'fail' }；says: { 名稱: [訊息] } */
function run(start, tasks, says = {}) {
  const logs = [];
  Object.entries(tasks).forEach(([name, st], i) => {
    const taskId = 200000001 + i;
    const t = start + i * 60000;
    logs.push({ taskId, type: 'info', message: `任務開始: ⚔️${name}`, timestamp: iso(t) });
    for (const m of says[name] || []) logs.push({ taskId, type: 'focus', message: m, timestamp: iso(t + 1000) });
    logs.push({ taskId, type: st === 'ok' ? 'success' : 'error', message: `任務${st === 'ok' ? '完成' : '失敗'}: ⚔️${name}`, timestamp: iso(t + 30000) });
  });
  return { startedAt: iso(start), endedAt: iso(start + 3600000), logs, tasks: [] };
}
const meRoot = (runs) => { const root = tmp(); write(path.join(root, 'history/a.json'), JSON.stringify(runs)); return root; };
const LANG = '當前遊戲語言不是簡體中文，相容性較差，任務可能會失敗';
const LOW = '<b>今日活躍度不滿100</b>，請留意日常獎勵領取情況，或調整任務設置與順序！';

test('MaaEnd：活躍度不滿 100 是提醒不是失敗；語言警告不提醒；理智任務排在後面時說怎麼排', () => {
  const sum = (tasks, says) => d.summarizeMe(meRoot([run(at(24, 5, 30), tasks, says)]));
  const r = sum({ 拜訪好友: 'ok', 日常獎勵領取: 'ok', 協議空間: 'ok' }, { 拜訪好友: [LANG], 日常獎勵領取: [LOW] });
  assert.equal(r.fail, 0);
  assert.match(r.warnings[0], /活躍度不滿 100.*把「協議空間」排到「日常獎勵領取」前面/);
  assert.deepEqual([d.noticeOf(r).title, d.noticeOf(r).level], ['終末地 MaaEnd：跑完了，有事要留意', 'info']);
  assert.doesNotMatch(sum({ 協議空間: 'ok', 日常獎勵領取: 'ok' }, { 日常獎勵領取: [LOW] }).warnings[0], /前面/);
  const plain = sum({ 拜訪好友: 'ok' }, { 拜訪好友: [LANG] });
  assert.equal(plain.warnings, undefined);
  assert.equal(d.noticeOf(plain), null);
});

test('MaaEnd：失敗前遊戲卡頓要說是哪一項；語言警告不當成失敗的線索', () => {
  const r0 = run(at(25, 19, 21), { 拜訪好友: 'ok', 協議空間: 'fail' }, { 協議空間: [LANG] });
  const failed = r0.logs.find((l) => l.type === 'error');
  r0.logs.push({ taskId: 999, type: 'agent', message: '<span>⚠️ 任務失敗前遊戲視窗回應緩慢</span> <br/>任務失敗前 30 秒內…', timestamp: new Date(Date.parse(failed.timestamp) - 300).toISOString() });
  const r = d.summarizeMe(meRoot([r0]));
  assert.match(r.warnings.join(), /「協議空間」失敗前遊戲反應很慢/);
  assert.equal(r.lowActivity, undefined);
  assert.equal((r.tasks.find((t) => t.name === '協議空間').lines || []).length, 0);
  r0.logs.at(-1).timestamp = new Date(Date.parse(failed.timestamp) - 60000).toISOString();
  assert.equal(d.summarizeMe(meRoot([r0])).warnings, undefined, '離失敗太遠的不算');
});

test('領獎勵移到用理智的任務後面：只看有勾選的，其他順序不變；已經排好就不動', () => {
  const L = (...a) => a.map((x) => ({ label: x.replace('-', ''), enabled: !x.startsWith('-') }));
  const names = (l) => l && l.map((x) => x.label).join();
  assert.equal(names(d.rewardAfterStamina(L('🤝拜訪好友', '🏅日常獎勵領取', '🏪購買穩定物資', '⚔️協議空間', '❌關閉遊戲'))), '🤝拜訪好友,🏪購買穩定物資,⚔️協議空間,🏅日常獎勵領取,❌關閉遊戲');
  assert.equal(d.rewardAfterStamina(L('⚔️協議空間', '🏅日常獎勵領取')), null);
  assert.equal(d.rewardAfterStamina(L('🏅日常獎勵領取', '-⚔️協議空間')), null);
  assert.equal(d.rewardAfterStamina(L('⚔️協議空間')), null);
});

test('MaaEnd：連續失敗要遊戲日相鄰；同一天有成功就重算；整輪失敗的那次不算', () => {
  const X = { 拜訪好友: 'ok', 協議空間: 'fail', 基建任務: 'ok' };
  const OK = { ...X, 協議空間: 'ok' };
  const ALL = { 拜訪好友: 'fail', 協議空間: 'fail', 基建任務: 'fail', '關閉遊戲（PC）': 'ok' };
  const last = (...runs) => d.summarizeMe(meRoot(runs));
  assert.deepEqual(last(run(at(12, 5), X), run(at(22, 5), X), run(at(23, 5), X), run(at(24, 5), X)).streaks, { 協議空間: 3 }, '中間停用過的不接');
  assert.equal(last(run(at(23, 5), X), run(at(23, 12), OK), run(at(24, 5), X)).streaks, undefined);
  assert.deepEqual(last(run(at(23, 5), X), run(at(24, 3), X), run(at(24, 5), X)).streaks, { 協議空間: 2 }, '凌晨 4 點前算前一天');
  assert.equal(last(run(at(23, 5), ALL), run(at(24, 5), X)).streaks, undefined);
  const all = last(run(at(23, 5), X), run(at(24, 5), ALL));
  assert.deepEqual([all.streaks, all.cause.id], [undefined, 'covered']);
  assert.match(d.noticeOf(last(run(at(23, 5), X), run(at(24, 5), X))).body, /協議空間（連續 2 天）/);
});

test('MaaEnd 剛更新：任務開始前才換版本的才算；跑完才更新、或全部成功都不說', () => {
  const start = at(24, 5, 30);
  const mk = (tasks, mtime) => { const root = meRoot([run(start, tasks)]); write(path.join(root, 'interface.json'), '{ "version": "v3.7.0" }', mtime); return root; };
  const F = { 拜訪好友: 'ok', 協議空間: 'fail' };
  const cause = (root, v) => d.summarizeMe(root, { since: start - 20000, startVersion: v }).cause?.id;
  assert.equal(cause(mk(F, start - 15000), '3.6.0'), 'toolUpdated');
  assert.equal(cause(mk(F, start - 15000), '3.7.0'), undefined);
  assert.equal(cause(mk(F, start - 15000), ''), undefined);
  assert.equal(cause(mk(F, start + 1800000), '3.6.0'), undefined);
  assert.equal(cause(mk({ 拜訪好友: 'ok' }, start - 15000), '3.6.0'), undefined);
});

test('只重跑沒完成的之後，和第一次合起來看', () => {
  const root = meRoot([
    run(at(24, 5), { 拜訪好友: 'ok', 資源回收站: 'fail', 日常獎勵領取: 'ok', 協議空間: 'fail', '關閉遊戲（PC）': 'ok' }, { 日常獎勵領取: [LOW] }),
    run(at(24, 6), { 資源回收站: 'ok', 協議空間: 'fail', '關閉遊戲（PC）': 'ok' }),
  ]);
  const first = d.summarizeMe(root, { since: at(24, 5), until: at(24, 6) });
  const r = d.mergeMe(first, d.summarizeMe(root, { since: at(24, 6) }));
  assert.deepEqual(r.tasks.map((t) => `${t.name}:${t.status}`), ['拜訪好友:ok', '資源回收站:ok', '日常獎勵領取:ok', '協議空間:fail', '關閉遊戲（PC）:ok']);
  assert.deepEqual([r.ok, r.fail, r.failed, r.warnings.length], [4, 1, ['協議空間'], 1]);
  assert.match(d.noticeOf({ ...r, retried: 'MaaEnd 剛更新' }).body, /已經自動重跑過一次/);
});

test('一條龍跨過午夜：午夜後失敗的那項不拿前一天別項的紀錄充當', () => {
  const since = at(24, 23, 50);
  const { log } = stuck(['email'], since);
  const root = odRoot({}, log, 'log.txt.2026-12-24');
  const r = ev.odEvidence(root, since, [{ id: 'email', at: since + 200005 }, { id: 'coffee', at: at(25, 0, 10) }]);
  assert.deepEqual(Object.keys(r.lines), ['email']);
});

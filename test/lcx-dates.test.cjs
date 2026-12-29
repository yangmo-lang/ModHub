const test = require('node:test');
const assert = require('node:assert/strict');
const lcx = require('../electron/gacha/lcx.cjs');
const visual = require('../electron/gacha/visual.cjs');

// 離愁軒的日期沒有年份：跨年、隔年再讀都要推得對，也不能弄壞以前存好的
const LIMITED = lcx.GROUP_KEY.limited;
const STANDARD = lcx.GROUP_KEY.standard;
const noon = (s) => new Date(`${s}T12:00:00`).getTime();
const ymd = (t) => { const d = new Date(t); return [d.getFullYear(), d.getMonth() + 1, d.getDate()].map((n) => String(n).padStart(2, '0')).join('-'); };
const md = (s) => s.slice(5);
/** 真正的日期 → 頁面上的卡片（只剩月日） */
const card = ([name, start, end, tops = []]) => {
  const zh = (s) => `${s.slice(5, 7)}月${s.slice(8, 10)}日`;
  return { head: `${name} ${zh(start)} ~ ${zh(end)} 合計 50 抽 墊0`, items: tops.map((t, i) => ({ six: `${name}${i}`, pull: 10, date: md(t), stamps: [] })) };
};
// 新→舊，每張卡片的 6★ 也是新→舊
const BANNERS = [
  ['壬', '2027-11-20', '2027-12-01', ['2027-11-21']],
  ['辛', '2027-09-05', '2027-09-20', ['2027-09-06']],
  ['庚', '2027-06-10', '2027-06-25', ['2027-06-12']],
  ['己', '2027-03-29', '2027-04-10', ['2027-03-30']],
  ['戊', '2027-01-22', '2027-02-05', ['2027-01-25']],
  ['丁', '2026-12-20', '2027-01-10', ['2027-01-03', '2026-12-25']],
  ['丙', '2026-09-02', '2026-09-04', ['2026-09-02']],
  ['乙', '2026-05-29', '2026-06-08', ['2026-05-30']],
  ['甲', '2026-01-23', '2026-02-05', ['2026-01-25']],
];
const STD_TOPS = ['2027-10-02', '2027-05-06', '2027-02-10', '2026-09-21', '2026-03-12'];
/** 在 now 那天打開頁面會看到的內容 */
const pageAt = (now) => {
  const seen = BANNERS.filter((b) => noon(b[2]) <= now);
  const std = STD_TOPS.filter((t) => noon(t) <= now);
  const last = std[0] || '2026-01-22';
  return { limited: seen.map(card), standard: [card(['基礎尋訪', '2026-01-22', last, std])] };
};
const shape = (h) => Object.fromEntries((h.groups[LIMITED] || []).map((b) => [b.name, [ymd(b.start), ymd(b.end), b.entries.map((e) => ymd(e.time)).reverse()]]));
const truth = (now) => Object.fromEntries(BANNERS.filter((b) => noon(b[2]) <= now).map(([n, s, e, t]) => [n, [s, e, t]]));
const stdShape = (h) => { const b = h.groups[STANDARD][0]; return [ymd(b.start), ymd(b.end), b.entries.map((e) => ymd(e.time)).reverse()]; };

test('離愁軒：2026 年底到 2028 年初每個月讀，年份都對，跨年的卡池也對', () => {
  const months = ['2026-12-29', '2027-01-05', '2027-01-15', ...Array.from({ length: 12 }, (_, i) => `2027-${String(i + 1).padStart(2, '0')}-28`), '2028-01-10'];
  for (const m of months) {
    const now = noon(m);
    const h = lcx.parse(pageAt(now), { now });
    assert.deepEqual(shape(h), truth(now), m);
    const std = STD_TOPS.filter((t) => noon(t) <= now);
    assert.deepEqual(stdShape(h), ['2026-01-22', std[0], std], `常駐 ${m}`);
  }
});

test('離愁軒：卡片反過來排（舊→新）也看得出來；時差讓日期早一天不會變去年', () => {
  const now = noon('2027-03-15');
  assert.deepEqual(shape(lcx.parse({ limited: pageAt(now).limited.reverse() }, { now })), truth(now));
  const eve = lcx.parse({ limited: [card(['夜', '2026-12-28', '2027-01-01', ['2027-01-01']])] }, { now: noon('2026-12-31') });
  assert.deepEqual(shape(eve), { 夜: ['2026-12-28', '2027-01-01', ['2027-01-01']] });
});

test('離愁軒：同一種池隔半年以上才再抽，順序不會被當成反過來；重讀也不會弄壞存好的', () => {
  const now = noon('2026-12-29');
  const page = { weapon: [card(['新', '2026-10-10', '2026-10-12']), card(['舊', '2026-03-29', '2026-03-31'])] };
  const dates = (h) => h.groups.weapon.map((b) => [b.name, ymd(b.start), ymd(b.end)]);
  const want = [['舊', '2026-03-29', '2026-03-31'], ['新', '2026-10-10', '2026-10-12']];
  const first = lcx.parse(page, { now });
  assert.deepEqual(dates(first), want);
  const later = noon('2027-01-05');
  assert.deepEqual(dates(lcx.mergeInto(first, lcx.parse(page, { now: later }))), want);
});

test('離愁軒：整年沒抽、頁面上分不出年份時，沿用以前存好的年份', () => {
  const only = { limited: [card(BANNERS.at(-1))], standard: [card(['基礎尋訪', '2026-01-22', '2026-01-30', ['2026-01-28']])] };
  const saved = lcx.mergeInto(undefined, lcx.parse(only, { now: noon('2026-06-01') }));
  const again = lcx.mergeInto(saved, lcx.parse(only, { now: noon('2027-06-01') }));
  assert.deepEqual(shape(again), { 甲: ['2026-01-23', '2026-02-05', ['2026-01-25']] });
  assert.deepEqual([again.groups[STANDARD][0].start, again.groups[STANDARD][0].end].map(ymd), ['2026-01-22', '2026-01-30']);
  assert.deepEqual(again.groups[STANDARD][0].entries.map((e) => ymd(e.time)), ['2026-01-28']);
  assert.equal(again.fetchedAt, noon('2027-06-01'));
});

test('離愁軒：已經被舊版挪到未來的，重讀一次就修好', () => {
  const now = noon('2027-01-15');
  const wrong = { source: 'lcx', groups: { [LIMITED]: [{ name: '甲', start: noon('2027-01-23'), end: noon('2026-02-05'), entries: [{ type: 'top', name: '甲0', pity: 10, time: noon('2027-01-25') }] }] } };
  assert.deepEqual(shape(lcx.mergeInto(wrong, lcx.parse(pageAt(now), { now }))), truth(now));
});

test('離愁軒：隔年重讀，總覽的早期卡池和抽數不會變少', () => {
  const recs = [{ id: 'c:1', pool: LIMITED, bannerId: 'x', bannerName: '丁', poolName: '特許尋訪', name: 'a', tier: 'low', rarity: 4, time: noon('2026-12-21') }];
  const pulls = (day) => { const now = noon(day); return visual.mergeHistory(visual.buildEndfield(recs, {}, {}), lcx.parse({ limited: pageAt(noon('2026-12-29')).limited }, { now }), recs, {}).totals.pulls; };
  assert.equal(pulls('2026-12-29'), 151);
  assert.equal(pulls('2027-02-10'), 151);
});

test('合併兩份摘要：比較晚讀的為準；沒記時間就留這台電腦的，只補沒有的', () => {
  const h = (fetchedAt, ...list) => ({ source: 'lcx', ...(fetchedAt && { fetchedAt }), groups: { weapon: list.map(([name, total]) => ({ name, total, start: 1, end: 2, entries: [] })) } });
  const got = (x) => Object.fromEntries(x.groups.weapon.map((b) => [b.name, b.total]));
  const mine = h(200, ['甲', 20], ['乙', 5]);
  assert.deepEqual(got(lcx.mergeHistory(mine, h(100, ['甲', 10], ['丙', 7]))), { 甲: 20, 乙: 5, 丙: 7 });
  assert.equal(lcx.mergeHistory(mine, h(100, ['甲', 10])).fetchedAt, 200);
  assert.deepEqual(got(lcx.mergeHistory(mine, h(300, ['甲', 30]))), { 甲: 30, 乙: 5 });
  const noTime = lcx.mergeHistory(h(0, ['甲', 20]), h(300, ['甲', 30], ['丙', 7]));
  assert.deepEqual(got(noTime), { 甲: 20, 丙: 7 });
  assert.equal(noTime.fetchedAt, undefined);
  assert.deepEqual(got(lcx.mergeHistory(mine, { groups: { weapon: [null, { name: '壞' }], x: 5 } })), { 甲: 20, 乙: 5 });
  assert.equal(lcx.mergeHistory(mine, { groups: 'x' }), mine);
});

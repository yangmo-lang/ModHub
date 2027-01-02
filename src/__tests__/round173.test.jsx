// 1.7.3：藍圖收藏復原與合併、轉換佇列、設定搜尋
import { beforeEach, expect, it, vi } from 'vitest';
import { addSaved, loadSaved, mergeSaved, updateSaved } from '../lib/blueprintSaved.js';
import { removeWithUndo } from '../lib/savedUndo.js';
import { createQueue } from '../lib/convertQueue.js';
import { sectionsFor, SETTINGS_SECTIONS } from '../lib/settingsSections.js';
import { pushRecentVideo } from '../lib/videoUrl.js';

beforeEach(() => localStorage.clear());

it('移除收藏可以復原名稱、備註與位置', () => {
  for (const c of ['EF01a', 'EF01b', 'EF01c']) addSaved({ code: c });
  updateSaved('EF01b', { label: '我的', note: '備註' });
  const before = loadSaved();
  const toast = vi.fn();
  removeWithUndo('EF01b', toast);
  expect(loadSaved()).toHaveLength(2);
  toast.mock.calls[0][2].run();
  expect(loadSaved()).toEqual(before);
});

it('合併收藏：改過名稱的優先，不看收藏時間', () => {
  const mine = { code: 'EF01a', label: '我取的', savedAt: 10, editedAt: 50 };
  const other = { code: 'EF01a', label: '預設', savedAt: 90 };
  expect(mergeSaved([mine], [other])[0]).toMatchObject({ label: '我取的', savedAt: 90, editedAt: 50 });
  expect(mergeSaved([other], [mine])[0].label).toBe('我取的');
  expect(mergeSaved([mine], [{ ...mine, label: '較晚改', editedAt: 60 }])[0].label).toBe('較晚改');
});

it('轉換佇列：同路線接在後面、不重複；換路線說明拿掉幾個', () => {
  const q = createQueue({ api: () => ({}) });
  const r = { source: 'cn', target: 'asia' };
  const it2 = (...c) => c.map((code) => ({ code }));
  q.add(it2('EF01a', 'EF01b'), r);
  expect(q.add(it2('EF01b', 'EF01c'), r)).toEqual({ dropped: 0 });
  expect(q.get().items.map((x) => x.code)).toEqual(['EF01a', 'EF01b', 'EF01c']);
  expect(q.add(it2('EFO01z'), { source: 'asia', target: 'cn' })).toEqual({ dropped: 3 });
});

it('英文介面的設定清單沒有「翻譯」', () => {
  expect(sectionsFor('en').some((x) => x.title === '翻譯')).toBe(false);
  expect(sectionsFor('zh-TW')).toBe(SETTINGS_SECTIONS);
});

it('影片看完：最近觀看不再從舊的秒數開始', () => {
  const u = 'https://www.youtube.com/watch?v=abcdefghijk';
  pushRecentVideo('SRMI', `${u}&t=580`, '攻略');
  expect(pushRecentVideo('SRMI', u, '')[0].url).toContain('t=580');
  expect(pushRecentVideo('SRMI', u, '', { exact: true })[0].url).not.toContain('t=');
});

it('轉換佇列：送出過、還沒查到結果的保留編號，不會重送', () => {
  const q = createQueue({ api: () => ({}) });
  const r = { source: 'cn', target: 'asia' };
  q.load([{ code: 'EF01a' }], r);
  Object.assign(q.get().items[0], { status: 'failed', retry: true, jobId: 'J1' });
  q.add([{ code: 'EF01b' }], r);
  expect(q.get().items.map((x) => [x.code, x.jobId])).toEqual([['EF01a', 'J1'], ['EF01b', '']]);
});

import { describe, it, expect, beforeEach } from 'vitest';
import { BATCH, createQueue } from '../lib/convertQueue.js';
import { addCodes, loadList, parseItems, replaceCode } from '../lib/importList.js';

const ROUTE = { source: 'cn', target: 'asia' };
const code = (i) => `EF01abcdefgh${i}`;
const out = (c) => c.replace('EF01', 'EFO01');
const items = (n) => Array.from({ length: n }, (_, i) => ({ code: code(i), label: `名${i}` }));
const tooFast = { tooFast: true };

/** 假的時鐘與服務：wait 立刻推進時間；預設每個任務查一次就完成 */
function setup({ submit, job, hold } = {}) {
  let time = 0;
  const log = [];
  const waits = [];
  const codes = {};
  let flying = 0;
  let most = 0;
  const api = {
    bpConvSubmit: async (req) => {
      log.push(req.code);
      const r = await submit?.(req, log.length);
      if (r) return r;
      most = Math.max(most, ++flying);
      const id = `j${log.length}`;
      codes[id] = req.code;
      return { id, status: 'running' };
    },
    bpConvJob: async ({ id, queued }) => {
      expect(queued).toBe(true);
      const r = await job?.(id);
      if (r) return r;
      flying -= 1;
      return { id, status: 'succeeded', outputCode: out(codes[id]), name: '' };
    },
  };
  const wait = async (ms) => { waits.push(ms); time += ms; await hold?.(ms); };
  const q = createQueue({ api: () => api, wait, now: () => time });
  return { q, log, waits, api, most: () => most };
}

beforeEach(() => localStorage.clear());

describe('importList', () => {
  it('parseItems 讀括號裡的名稱；太遠、換行、太長的不算', () => {
    const text = `《明日方舟：终末地》蓝图 [首墩准备]分享码${code(1)} 请复制\n【電池】 ${code(2)}「礦」藍圖碼：${code(3)} ${code(4)}\n[上一行]\n${code(5)}\n[遠]這裡隔了非常非常非常非常長的一段說明${code(6)} [${'長'.repeat(41)}]${code(7)} ${code(1)}`;
    expect(parseItems(text).map((x) => x.label)).toEqual(['首墩准备', '電池', '礦', '', '', '', '']);
  });

  it('加入帶名稱的項目；replaceCode 原地換、保留名稱、重複就拿掉舊的', () => {
    addCodes([{ code: code(1), label: '甲' }, code(2), { code: code(3), label: '' }]);
    replaceCode(code(1), out(code(1)), '新名');
    replaceCode(code(2), out(code(2)), '乙');
    replaceCode(code(9), out(code(9)), '不存在');
    expect(loadList()).toEqual([{ code: out(code(1)), label: '甲' }, { code: out(code(2)), label: '乙' }, { code: code(3), label: '' }]);
    replaceCode(code(3), out(code(1)));
    expect(loadList().map((x) => x.code)).toEqual([out(code(1)), out(code(2))]);
  });
});

describe('convertQueue', () => {
  it('照順序、同時只有一個、每次最多 10 個，清單裡的碼原地換掉', async () => {
    const h = setup();
    addCodes(items(12));
    h.q.load(items(12), ROUTE);
    await h.q.run();
    expect(h.log).toEqual(items(BATCH).map((x) => x.code));
    expect(h.most()).toBe(1);
    expect(h.waits.filter((ms) => ms === 2000).length).toBe(9);
    expect(h.q.get().message).toMatch('還有 2 個');
    expect(loadList()[0]).toEqual({ code: out(code(0)), label: '名0' });
    expect(loadList()[11].code).toBe(code(11));
    await h.q.run();
    expect(h.log.length).toBe(12);
    expect(h.q.get().items.every((x) => x.status === 'succeeded')).toBe(true);
    h.q.setRoute({ source: 'cn', target: 'eu' });
    expect(h.q.get().route.target).toBe('asia'); // 轉出來的不改標
  });

  it('還沒開始時目標跟著頁面；轉換失敗的記下原因、接著做下一個', async () => {
    const h = setup({ job: async (id) => (id === 'j1' ? { id, status: 'failed', error: '審核沒過' } : null) });
    h.q.load(items(2), ROUTE);
    h.q.setRoute({ source: 'cn', target: 'eu' });
    expect(h.q.get().route.target).toBe('eu');
    await h.q.run();
    expect(h.q.get().items.map((x) => [x.status, x.error])).toEqual([['failed', '審核沒過'], ['succeeded', '']]);
  });

  it('429：等 60 秒重送同一個，三次之後停下', async () => {
    const h = setup({ submit: (_r, n) => (n === 1 ? tooFast : null) });
    h.q.load(items(1), ROUTE);
    await h.q.run();
    expect(h.log).toEqual([code(0), code(0)]);
    expect(h.waits).toContain(60000);
    const always = setup({ submit: () => tooFast });
    always.q.load(items(2), ROUTE);
    await always.q.run();
    expect(always.log).toEqual(Array(4).fill(code(0)));
    expect(always.q.get().items[0].status).toBe('waiting');
    expect(always.q.get().message).toMatch('太頻繁');
  });

  it('等待中按停止馬上結束，不再送', async () => {
    let q;
    const h = setup({ submit: () => tooFast, hold: (ms) => { if (ms === 60000) { setTimeout(() => q.stop(), 0); return new Promise(() => {}); } } });
    q = h.q;
    q.load(items(3), ROUTE);
    await q.run();
    expect(h.log.length).toBe(1);
    expect(q.get().running).toBe(false);
    expect(q.get().message).toBe('已停止');
  });

  it('轉換中按停止：目前這個追完，下一個不送；執行中不能清除或重新載入', async () => {
    let q;
    const h = setup({ job: async () => { q.stop(); q.clear(); expect(q.load(items(1), ROUTE)).toBe(false); return null; } });
    q = h.q;
    q.load(items(3), ROUTE);
    await q.run();
    expect(h.log.length).toBe(1);
    expect(q.get().items.map((x) => x.status)).toEqual(['succeeded', 'waiting', 'waiting']);
  });

  it('連續兩次送不出去就停', async () => {
    const h = setup({ submit: () => { throw new Error('連不上'); } });
    h.q.load(items(5), ROUTE);
    await h.q.run();
    expect(h.log.length).toBe(2);
    expect(h.q.get().message).toMatch('連續兩次');
  });

  it('查進度連續失敗 5 次算失敗；再按一次只接著查、不重送', async () => {
    let down = true;
    const h = setup({ job: async () => { if (down) throw new Error('斷線'); return null; } });
    h.q.load(items(1), ROUTE);
    await h.q.run();
    expect(h.q.get().items[0]).toMatchObject({ status: 'failed', retry: true });
    expect(h.waits.length).toBe(5);
    down = false;
    await h.q.run();
    expect(h.log.length).toBe(1);
    expect(h.q.get().items[0].status).toBe('succeeded');
  });

  it('15 分鐘還沒完成：標記、整輪停下', async () => {
    const h = setup({ job: async (id) => ({ id, status: 'running' }) });
    h.q.load(items(2), ROUTE);
    await h.q.run();
    expect(h.log.length).toBe(1);
    expect(h.q.get().items.map((x) => x.status)).toEqual(['failed', 'waiting']);
    expect(h.q.get().message).toMatch('還在審查');
  });

  it('服務端已經沒有這個任務：不再一直查舊的，下次重新送出', async () => {
    const h = setup({ job: async (id) => (id === 'j1' ? { gone: true } : null) });
    h.q.load(items(1), ROUTE);
    await h.q.run();
    expect(h.q.get().items[0]).toMatchObject({ status: 'failed', retry: true, jobId: '' });
    expect(h.waits.length).toBe(1);
    await h.q.run();
    expect(h.log).toEqual([code(0), code(0)]);
    expect(h.q.get().items[0].status).toBe('succeeded');
  });
});

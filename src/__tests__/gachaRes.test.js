import { beforeEach, describe, expect, it } from 'vitest';
import { RES_FIELDS, loadRes, resItems, saveRes } from '../lib/gachaRes.js';

describe('角色圖的抽卡資源', () => {
  beforeEach(() => localStorage.clear());

  it('換算可抽幾抽；武庫配額 1980 一次十連、只算武器；都沒填就什麼都不顯示', () => {
    expect(resItems('SRMI', { cur: 12480, pass: 37 })).toEqual([{ label: '星瓊', value: 12480 }, { label: '星軌專票', value: 37 }, { label: '可抽', value: 115, pulls: true }]);
    expect(resItems('EFMI', { cur: 999, pass: '', quota: 3280 })).toEqual([{ label: '嵌晶玉', value: 999 }, { label: '武庫配額', value: 3280 }, { label: '角色可抽', value: 1, pulls: true }, { label: '武器可抽', value: 10, pulls: true }]);
    expect(resItems('EFMI', { cur: '', pass: '', quota: 5 })).toEqual([{ label: '武庫配額', value: 5 }, { label: '武器可抽', value: 0, pulls: true }]);
    expect([1979, 1980, 3960].map((quota) => resItems('EFMI', { cur: '', pass: '', quota }).at(-1).value)).toEqual([0, 10, 20]);
    expect(resItems('GIMI', { cur: 0, pass: '' })).toEqual([{ label: '原石', value: 0 }, { label: '可抽', value: 0, pulls: true }]);
    for (const g of Object.keys(RES_FIELDS)) expect(resItems(g, loadRes(g))).toEqual([]);
  });

  it('付費貨幣先換成抽卡貨幣再一起算：終末地 1 換 75，其他 1 換 1', () => {
    const pulls = (g, v) => resItems(g, v).find((x) => x.pulls).value;
    expect(pulls('EFMI', { cur: 425, prem: 1 })).toBe(1);
    expect(pulls('EFMI', { cur: 424, prem: 1 })).toBe(0);
    expect(pulls('EFMI', { prem: 20, pass: 2 })).toBe(5);
    for (const g of ['GIMI', 'SRMI', 'ZZMI']) expect(pulls(g, { cur: 100, prem: 60 })).toBe(1);
    expect(resItems('ZZMI', { prem: 300 }).map((x) => x.label)).toEqual(['菲林底片', '可抽']);
  });

  it('每款遊戲分開記；亂填的數字會整理；存檔壞掉當作沒填', () => {
    expect(saveRes('GIMI', { cur: '1234.9', pass: '-5' })).toEqual({ cur: 1234, prem: '', pass: 0 });
    expect(saveRes('ZZMI', { cur: 'abc', pass: '99999999999' })).toEqual({ cur: '', prem: '', pass: 9999999 });
    expect(loadRes('GIMI')).toEqual({ cur: 1234, prem: '', pass: 0 });
    expect(loadRes('SRMI')).toEqual({ cur: '', prem: '', pass: '' });
    localStorage.setItem('modhub.gachaRes.GIMI', '{壞掉');
    expect(loadRes('GIMI')).toEqual({ cur: '', prem: '', pass: '' });
  });

  it('第一次先帶入舊版抽卡規劃填過的抽數與貨幣；自己清空之後不再帶回來', () => {
    localStorage.setItem('modhub.gachaPlan.SRMI', JSON.stringify({ currency: 3200, pulls: 10 }));
    expect(loadRes('SRMI')).toEqual({ cur: 3200, prem: '', pass: 10 });
    saveRes('SRMI', { cur: '', pass: '' });
    expect(loadRes('SRMI')).toEqual({ cur: '', prem: '', pass: '' });
  });
});

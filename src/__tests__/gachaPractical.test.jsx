import { describe, expect, it } from 'vitest';
import { staleNotice } from '../Gacha.jsx';
import { startFromGroup } from '../GachaPlanner.jsx';

const DAY = 86400000;

describe('官方紀錄保留期限提醒', () => {
  it('4 個月內不提醒，接近與超過 6 個月分別說明', () => {
    const now = 400 * DAY;
    expect(staleNotice(now - 30 * DAY, now)).toBe('');
    expect(staleNotice(now - 150 * DAY, now)).toContain('30 天內');
    expect(staleNotice(now - 200 * DAY, now)).toContain('可能有紀錄已經查不到');
  });
});

describe('抽卡規劃的大保底', () => {
  it('出貨清單比紀錄舊時以 lastUp 為準', () => {
    expect(startFromGroup({ lastUp: false }).guaranteed).toBe(true);
    expect(startFromGroup({ lastUp: true, banners: [{ entries: [{ type: 'top', isUp: false, time: 1 }] }] }).guaranteed).toBe(false);
  });
});

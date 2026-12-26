import React from 'react';
import { describe, it, expect, afterEach, beforeEach } from 'vitest';
import { render, screen, fireEvent, cleanup } from '@testing-library/react';
import { MODELS, modelKeyFor, topRate, simulate, worstCase, plan } from '../lib/gachaOdds.js';
import GachaPlanner, { startFromGroup } from '../GachaPlanner.jsx';

afterEach(() => { cleanup(); localStorage.clear(); });

describe('gachaOdds', () => {
  it('卡池對應模型', () => {
    expect(modelKeyFor('GIMI', 'gi:301')).toBe('hoyoChar');
    expect(modelKeyFor('GIMI', 'gi:200')).toBe(null);
    expect(modelKeyFor('SRMI', 'hsr:12')).toBe('hsrCone');
    expect(modelKeyFor('ZZMI', 'GACHA_TYPE_WEAPON_UP')).toBe('zzzEngine');
    expect(modelKeyFor('EFMI', 'char:E_CharacterGachaPoolType_Special')).toBe('efChar');
    expect(modelKeyFor('EFMI', 'weapon')).toBe('efWeapon');
  });
  it('軟保底與硬保底', () => {
    const m = MODELS.hoyoChar;
    expect(topRate(m, 0)).toBe(0.006);
    expect(topRate(m, 73)).toBeCloseTo(0.066);
    expect(topRate(m, 89)).toBe(1);
  });
  it('原神角色池：期望抽數約 93、大保底 90 抽必拿到', () => {
    const cdf = simulate(MODELS.hoyoChar, {}, 1, 180);
    let e = 0;
    for (let n = 1; n <= 180; n++) e += 1 - cdf[n - 1];
    expect(e).toBeGreaterThan(92);
    expect(e).toBeLessThan(95);
    expect(cdf[180]).toBeCloseTo(1, 6);
    expect(simulate(MODELS.hoyoChar, { guaranteed: true }, 1, 90)[90]).toBeCloseTo(1, 6);
    expect(simulate(MODELS.hoyoChar, { pity: 80, guaranteed: true }, 1, 10)[10]).toBeCloseTo(1, 6);
  });
  it('最壞情況', () => {
    expect(worstCase(MODELS.hoyoChar, { pity: 30 }, 1)).toBe(150);
    expect(worstCase(MODELS.hoyoChar, { pity: 30, guaranteed: true }, 2)).toBe(60 + 180);
    expect(worstCase(MODELS.efChar, { bannerPaid: 50 }, 1)).toBe(70);
    expect(worstCase(MODELS.efChar, { bannerPaid: 50, gotUp: true }, 1)).toBe(null);
  });
  it('終末地：本期付費到 120 抽一定拿到 UP', () => {
    const r = plan('efChar', { pity: 0, bannerPaid: 100 }, { pulls: 20 });
    expect(r.chance).toBeCloseTo(1, 6);
    expect(plan('efChar', { pity: 0, bannerPaid: 100, gotUp: true }, { pulls: 20 }).chance).toBeLessThan(0.5);
  });
});

describe('GachaPlanner', () => {
  beforeEach(() => localStorage.clear());
  it('終末地：角色池和武器池用不同的資源，和角色圖共用同一份', () => {
    localStorage.setItem('modhub.gachaRes.EFMI', JSON.stringify({ cur: 5000, pass: 2, quota: 1980 }));
    const total = (key) => { const { container, unmount } = render(<GachaPlanner gameId="EFMI" group={{ key, banners: [] }} alwaysOpen />); const s = container.querySelector('.gplan-big small').textContent; const labels = [...container.querySelectorAll('.gplan-form label')].map((l) => l.textContent.trim()); unmount(); return [s, labels]; };
    const [char, cl] = total('Special');
    expect(char).toMatch(/用 12 抽/);
    expect(cl).toEqual(expect.arrayContaining(['嵌晶玉', '衍質源石', '特許尋訪憑證']));
    const [weapon, wl] = total('weapon');
    expect(weapon).toMatch(/用 10 抽/);
    expect(wl).toContain('武庫配額');
    expect(wl).not.toContain('嵌晶玉');
    render(<GachaPlanner gameId="EFMI" group={{ key: 'Special', banners: [] }} alwaysOpen />);
    fireEvent.change(screen.getByLabelText('特許尋訪憑證'), { target: { value: '7' } });
    expect(JSON.parse(localStorage.getItem('modhub.gachaRes.EFMI'))).toMatchObject({ cur: 5000, pass: 7, quota: 1980 });
  });
  const group = {
    key: 'gi:301', pityNow: 40,
    banners: [{ entries: [{ type: 'top', isUp: false, time: 2, name: 'X' }, { type: 'top', isUp: true, time: 1, name: 'Y' }] }],
  };
  it('從紀錄帶入已墊與大保底', () => {
    expect(startFromGroup(group)).toEqual({ pity: 40, guaranteed: true, bannerPaid: 0, gotUp: false });
  });
  it('展開後輸入抽數顯示機率；常駐池不顯示', () => {
    const { container } = render(<GachaPlanner gameId="GIMI" group={group} T={{ top: '5★' }} />);
    fireEvent.click(screen.getByText('🎯 抽卡規劃'));
    fireEvent.change(screen.getByLabelText('糾纏之緣'), { target: { value: '50' } });
    // 已墊 40 + 大保底：50 抽到 90 必定拿到
    expect(container.querySelector('.gplan-big b').textContent).toBe('100%');
    expect(screen.getByText('50', { selector: 'b' })).toBeTruthy();
    cleanup();
    const r = render(<GachaPlanner gameId="GIMI" group={{ key: 'gi:200', banners: [] }} />);
    expect(r.container.textContent).toBe('');
  });
});

describe('抽卡規劃入口', () => {
  it('每個有抽卡紀錄的遊戲都有可選卡池，key 都對得到模型', async () => {
    const { PLAN_POOLS } = await import('../GachaPlanner.jsx');
    for (const g of ['GIMI', 'SRMI', 'ZZMI', 'EFMI']) {
      expect(PLAN_POOLS[g].length).toBeGreaterThan(0);
      for (const p of PLAN_POOLS[g]) expect(modelKeyFor(g, p.key)).not.toBe(null);
    }
  });
  it('有紀錄就帶入同類卡池的分組，沒有就給空分組', async () => {
    const { groupForPool } = await import('../GachaPlanner.jsx');
    const groups = [{ key: 'char:E_CharacterGachaPoolType_Special', pityNow: 30 }];
    expect(groupForPool('EFMI', { key: 'Special' }, groups).pityNow).toBe(30);
    expect(groupForPool('EFMI', { key: 'weapon' }, groups)).toEqual({ key: 'weapon' });
    expect(groupForPool('GIMI', { key: 'gi:301' }, undefined)).toEqual({ key: 'gi:301' });
    // 星鐵聯動池的已墊不能帶到一般活動躍遷
    expect(groupForPool('SRMI', { key: 'hsr:11' }, [{ key: 'hsr:21', pityNow: 60 }])).toEqual({ key: 'hsr:11' });
  });
  it('沒有紀錄也能直接打開規劃並切換卡池', async () => {
    const { PlanView } = await import('../Gacha.jsx');
    render(<PlanView gameId="GIMI" vis={null} T={{ top: '5★', bigText: 'UP' }} onClose={() => {}} />);
    expect(screen.getByText('🎯 抽卡規劃')).toBeTruthy();
    expect(screen.getByLabelText('糾纏之緣')).toBeTruthy();
    fireEvent.click(screen.getByText('武器活動祈願'));
    expect(screen.getAllByText(/UP 武器/).length).toBeGreaterThan(0);
  });
});

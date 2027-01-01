const test = require('node:test');
const assert = require('node:assert');
const crypto = require('node:crypto');
const rec = require('../electron/records.cjs');

test('時間格式：物件、unix 秒、空值', () => {
  assert.strictEqual(rec.fmtTime({ year: 2026, month: 3, day: 5, hour: 4, minute: 0 }), '2026/03/05 04:00');
  assert.strictEqual(rec.fmtTime({ year: 0, month: 0, day: 0 }), '');
  assert.strictEqual(rec.fmtTime(null), '');
  assert.strictEqual(rec.fmtTime('0'), '');
  assert.match(rec.fmtTime(1700000000), /^2023\/11\/1[45] \d\d:\d\d$/);
  assert.strictEqual(rec.fmtSecs(125), '2 分 5 秒');
  assert.strictEqual(rec.fmtSecs(0), '');
  assert.strictEqual(rec.fmtPercent(1234), '12.34%');
  assert.strictEqual(rec.fmtPercent(500), '5%');
});

test('HoYoLAB DS：t,r,md5(salt=…&t=…&r=…)', () => {
  const ds = rec.hoyoDs('salt', 1700000000000, () => 0);
  const [t, r, h] = ds.split(',');
  assert.strictEqual(t, '1700000000');
  assert.strictEqual(r, 'aaaaaa');
  assert.strictEqual(h, crypto.createHash('md5').update('salt=salt&t=1700000000&r=aaaaaa').digest('hex'));
});

test('SKPORT 簽名：MD5(HEX(HMAC-SHA256(path+query+ts+headerJson)))（和 Python 算出的值一致）', () => {
  assert.strictEqual(rec.skSign('/api/v1/game/player/binding', '', '1700000000', 'abc'), '0d396af4112fccaa97606857bfd6096d');
  assert.notStrictEqual(rec.skSign('/api/v1/game/endfield/card/detail', 'roleId=1&serverId=2', '1700000000', 'abc'), rec.skSign('/api/v1/game/endfield/card/detail', '', '1700000000', 'abc'));
});

test('HoYoLAB 錯誤碼 → 看得懂的說明', () => {
  assert.match(rec.hoyoError('戰績', { retcode: 10102 }, '星鐵').message, /沒有公開/);
  assert.match(rec.hoyoError('戰績', { retcode: -100 }, '星鐵').message, /重新登入/);
  assert.match(rec.hoyoError('戰績', { retcode: 1034 }, '絕區零').message, /驗證/);
  assert.match(rec.hoyoError('戰績', { retcode: 7, message: 'x' }, '絕區零').message, /7 x/);
});

const T = { year: 2026, month: 11, day: 20, hour: 4, minute: 0 };
const hsrAvatar = (id, extra = {}) => ({ id, level: 80, rank: 1, rarity: 5, icon: `https://x/${id}.png`, element: 'fire', ...extra });

test('星鐵：概況、角色排序與光錐、忘卻之庭樓層與隊伍', () => {
  const r = rec.normalizeHsr({
    role: { uid: '800000001', name: '開拓者', server: 'Asia', level: 70 },
    index: { stats: { active_days: 300, avatar_num: 40, achievement_num: 500, chest_num: 2000, abyss_process: '已通關第十二層', dream_paster_num: 30 } },
    avatars: { avatar_list: [
      { id: 1001, name: '三月七', level: 80, rank: 6, rarity: 4, element: 'ice', icon: 'a' },
      { id: 1212, name: '鏡流', level: 80, rank: 0, rarity: 5, element: 'ice', icon: 'b', equip: { name: '此身為劍', level: 80, rank: 1, icon: 'c', rarity: 5 } },
    ] },
    moc: [{
      has_data: true, star_num: 33, extra_star_num: 0, max_floor: '混沌回憶 12', battle_num: 24,
      groups: [{ name_mi18n: '永恆的長夜', begin_time: T, end_time: T }],
      all_floor_detail: [{ name: '混沌回憶 12', star_num: 3, round_num: 6, is_fast: false, node_1: { challenge_time: T, avatars: [hsrAvatar(1212)] }, node_2: { challenge_time: T, avatars: [hsrAvatar(1001, { rarity: 4 })] } }],
    }, { has_data: false, all_floor_detail: [], groups: [] }],
    pf: [{ has_data: true, star_num: 12, max_floor: '4', battle_num: 4, groups: [{ name_mi18n: 'PF' }], all_floor_detail: [{ name: '4', star_num: 3, node_1: { score: 20000, avatars: [hsrAvatar(1)] }, node_2: { score: 20000, avatars: [hsrAvatar(2)] } }] }],
    as: [],
    peak: { challenge_peak_records: [{
      group: { name_mi18n: '異相一', begin_time: T, end_time: T }, boss_info: { name_mi18n: '首領', hard_mode_name_mi18n: '極難' }, has_challenge_record: true, battle_num: 3, mob_stars: 9, boss_stars: 3,
      mob_infos: [{ maze_id: 1, monster_name: '騎士甲' }],
      mob_records: [{ maze_id: 1, has_challenge_record: true, star_num: 3, round_num: 2, challenge_time: T, avatars: [hsrAvatar(3)] }],
      boss_record: { has_challenge_record: true, star_num: 3, round_num: 5, hard_mode: true, challenge_time: T, avatars: [hsrAvatar(4)] },
    }] },
  });
  assert.strictEqual(r.gameId, 'SRMI');
  assert.deepStrictEqual(r.stats.find((s) => s.label === '活躍天數'), { label: '活躍天數', value: '300' });
  assert.deepStrictEqual(r.characters.map((c) => c.name), ['鏡流', '三月七']); // 5★ 在前
  assert.strictEqual(r.characters[0].weapon.name, '此身為劍');
  assert.strictEqual(r.characters[0].rank, '0 魂');
  const moc = r.challenges.find((c) => c.key === 'moc' && c.period === '本期');
  assert.strictEqual(moc.name, '永恆的長夜');
  assert.strictEqual(moc.begin, '2026/11/20 04:00');
  assert.strictEqual(moc.floors[0].result, '★★★');
  assert.strictEqual(moc.floors[0].detail, '6 輪');
  assert.deepStrictEqual(moc.floors[0].teams.map((t) => t.label), ['上半', '下半']);
  assert.strictEqual(moc.floors[0].teams[0].members[0].id, '1212');
  assert.strictEqual(r.challenges.find((c) => c.key === 'moc' && c.period === '上期').hasData, false);
  const pf = r.challenges.find((c) => c.key === 'pf');
  assert.strictEqual(pf.floors[0].detail, '40000 分');
  const peak = r.challenges.find((c) => c.key === 'peak');
  assert.deepStrictEqual(peak.floors.map((f) => f.name), ['騎士甲', '首領（極難）']);
  assert.ok(peak.hasData);
});

test('絕區零：代理人帶音擎與技能、式輿防衛戰 v2、危局強襲戰', () => {
  const agent = (id, rarity) => ({ id, name_mi18n: `A${id}`, level: 60, rank: 2, rarity, element_type: 203, role_square_url: `u${id}` });
  const r = rec.normalizeZzz({
    role: { uid: '1300000001', name: '繩匠', server: 'Asia' },
    index: { stats: { active_days: 100, avatar_num: 20, world_level_name: '傳說', cur_period_zone_layer_count: 7, buddy_num: 10, achievement_count: 300 } },
    basic: { avatar_list: [agent(1011, 'A'), agent(1091, 'S')] },
    infos: new Map([['1091', { weapon: { name: '深海訪客', level: 60, star: 1, icon: 'w', rarity: 'S' }, skills: [{ level: 12 }, { level: 11 }] }]]),
    shiyu: [{
      hadal_ver: 'v2',
      hadal_info_v2: {
        hadal_begin_time: T, hadal_end_time: T, pass_fifth_floor: true,
        brief: { score: 60000, max_score: 65000, rank_percent: 250, rating: 'S+', battle_time: 400 },
        fourth_layer_detail: { rating: 'S', challenge_time: T, layer_challenge_info_list: [{ battle_time: 90, avatar_list: [agent(1091, 'S')], buddy: { name: '鯊牙布' } }, { battle_time: 80, avatar_list: [agent(1011, 'A')] }] },
        fitfh_layer_detail: { layer_challenge_info_list: [{ rating: 'S', score: 20000, max_score: 22000, battle_time: 100, monster_pic: 'm', avatar_list: [agent(1091, 'S')] }] },
      },
    }, null],
    assault: [{
      has_data: true, total_score: 50000, total_star: 9, rank_percent: 1200, start_time: T, end_time: T,
      list: [{ score: 20000, star: 3, total_star: 3, challenge_time: T, boss: [{ name: '冥寧芙', icon: 'b' }], buffer: [{ name: '增益' }], avatar_list: [agent(1091, 'S')], buddy: null }],
    }],
  });
  assert.deepStrictEqual(r.characters.map((c) => c.id), ['1091', '1011']);
  assert.strictEqual(r.characters[0].weapon.refine, '精煉 1');
  assert.strictEqual(r.characters[0].skills, '12/11');
  assert.strictEqual(r.characters[0].rank, '影畫 2');
  assert.strictEqual(r.characters[0].element, '電');
  assert.strictEqual(r.characters[1].weapon, null);
  const sy = r.challenges.find((c) => c.key === 'shiyu');
  assert.ok(sy.hasData);
  assert.deepStrictEqual(sy.summary.map((s) => s.label), ['評級', '分數', '排名', '總時間', '第五防線']);
  assert.strictEqual(sy.summary.find((s) => s.label === '排名').value, '前 2.5%');
  assert.deepStrictEqual(sy.floors.map((f) => f.name), ['第五防線 · 關卡 1', '第四防線 · 上半', '第四防線 · 下半']);
  assert.strictEqual(sy.floors[1].teams[0].label, '邦布 鯊牙布');
  assert.strictEqual(r.challenges.filter((c) => c.key === 'shiyu').length, 1); // 上期是 null 時略過
  const as = r.challenges.find((c) => c.key === 'assault');
  assert.strictEqual(as.floors[0].name, '冥寧芙');
  assert.strictEqual(as.floors[0].detail, '20000 分 · 增益');
  assert.strictEqual(as.summary.find((s) => s.label === '排名').value, '前 12%');
});

test('絕區零：式輿防衛戰 v1 格式', () => {
  const sy = rec.zzzShiyu({ hadal_ver: 'v1', hadal_info_v1: { has_data: true, max_layer: 7, fast_layer_time: 300, rating_list: [{ rating: 'S', times: 7 }], all_floor_detail: [{ layer_index: 7, rating: 'S', zone_name: '第七防線', floor_challenge_time: T, node_1: { avatars: [{ id: 1, level: 60, rank: 0, rarity: 'S' }] }, node_2: { avatars: [] } }] } }, '本期');
  assert.strictEqual(sy.floors[0].name, '第七防線');
  assert.strictEqual(sy.floors[0].teams.length, 1);
  assert.strictEqual(sy.summary[0].value, 'S×7');
});

test('終末地：名片 → 幹員、帳號概況、地區發展，沒有挑戰紀錄時說明', () => {
  const r = rec.normalizeEndfield({
    role: { roleId: '1', serverId: '2', name: 'Endmin' },
    detail: {
      base: { roleId: '1', name: '管理員', serverName: 'Asia', level: 40, worldLevel: 4, charNum: 12, weaponNum: 20, docNum: 50, createTime: 1700000000 },
      dungeon: { curStamina: 120, maxStamina: 240, maxTs: 0 },
      bpSystem: { curLevel: 30, maxLevel: 60 },
      dailyMission: { dailyActivation: 100, maxDailyActivation: 100 },
      achieve: { count: 15 },
      chars: [
        { charData: { id: 'c1', name: '佩麗卡', avatarSqUrl: 'p', rarity: { key: 'rarity_5' }, property: { value: '物理' }, profession: { value: '近衛' } }, level: 60, evolvePhase: 3, potentialLevel: 1, userSkills: { a: { level: 7 }, b: { level: 5 } } },
        { charData: { id: 'c2', name: '管理員', rarity: { key: 'rarity_6' } }, level: 70, evolvePhase: 4, potentialLevel: 0, weapon: { weaponData: { name: '劍', iconUrl: 'w', rarity: { key: 'rarity_6' } }, level: 70, refineLevel: 2 } },
      ],
      domain: [{ name: '四號谷地', level: 5, settlements: [{ name: '據點', level: 3 }], collections: [{ puzzleCount: 2, trchestCount: 3 }, { puzzleCount: 1 }] }],
    },
  });
  assert.strictEqual(r.role.name, '管理員');
  assert.deepStrictEqual(r.characters.map((c) => c.id), ['c2', 'c1']);
  assert.strictEqual(r.characters[0].weapon.refine, '潛能 2');
  assert.strictEqual(r.characters[1].stage, '突破 3');
  assert.strictEqual(r.characters[1].skills, '7/5');
  assert.strictEqual(r.characters[1].profession, '近衛');
  assert.strictEqual(r.stats.find((s) => s.label === '理智').value, '120/240');
  assert.ok(!r.stats.some((s) => s.label === '理智回滿'));
  assert.deepStrictEqual(r.domains[0].collections, { 謎題: 3, 寶箱: 3 });
  assert.deepStrictEqual(r.challenges, []);
  assert.match(r.note, /沒有公開/);
});

test('終末地：查詢流程（授權 → cred → 簽名 token → 綁定角色 → 名片），請求都有簽名', async () => {
  const calls = [];
  const http = async (url, init = {}) => {
    calls.push({ url, init });
    if (url.includes('/oauth2/v2/grant')) {
      assert.deepStrictEqual(JSON.parse(init.body), { token: 'ACC', appCode: '6eb76d4e13aa36e6', type: 0 });
      return { status: 0, data: { code: 'CODE' } };
    }
    if (url.includes('generate_cred_by_code')) return { code: 0, data: { cred: 'CRED' } };
    if (url.includes('/auth/refresh')) return { code: 0, data: { token: 'SALT' } };
    if (url.includes('/player/binding')) return { code: 0, data: { list: [{ appCode: 'endfield', bindingList: [{ defaultRole: { roleId: '9', serverId: '3', nickname: 'Me' }, roles: [{ roleId: '8', serverId: '3', nickname: 'Alt' }, { roleId: '9', serverId: '3', nickname: 'Me', serverName: 'Asia' }] }] }] } };
    if (url.includes('/card/detail')) return { code: 0, data: { detail: { base: { roleId: '9', name: 'Me', level: 30 }, chars: [] } } };
    throw new Error(`unexpected ${url}`);
  };
  const r = await rec.fetchEndfield({ provider: 'gryphline', accountToken: 'ACC', http, now: () => 1700000000000 });
  assert.strictEqual(r.role.uid, '9');
  assert.deepStrictEqual(r.roles.map((x) => x.uid), ['8', '9']);
  const card = calls.find((c) => c.url.includes('/card/detail'));
  assert.strictEqual(card.url, 'https://zonai.skport.com/api/v1/game/endfield/card/detail?roleId=9&serverId=3');
  assert.strictEqual(card.init.headers['sk-game-role'], '3_9_3');
  assert.strictEqual(card.init.headers.cred, 'CRED');
  assert.strictEqual(card.init.headers.sign, rec.skSign('/api/v1/game/endfield/card/detail', 'roleId=9&serverId=3', '1700000000', 'SALT'));
  // 指定角色
  const r2 = await rec.fetchEndfield({ provider: 'gryphline', accountToken: 'ACC', http, roleId: '8', now: () => 1700000000000 });
  assert.ok(calls.filter((c) => c.url.includes('/card/detail')).pop().url.includes('roleId=8'));
  assert.strictEqual(r2.role.uid, '9'); // 名片回傳的 base.roleId 優先
});

test('終末地：授權失敗時提示重新登入', async () => {
  const http = async () => ({ status: 3, msg: 'token expired' });
  await assert.rejects(rec.fetchEndfield({ provider: 'gryphline', accountToken: 'X', http }), /重新登入/);
});

test('星鐵：查詢流程帶 DS，個別挑戰失敗時繼續並列出警告', async () => {
  const seen = [];
  const fetchJson = async (url, init) => {
    seen.push({ url, init });
    assert.ok(init.headers.ds && init.headers['x-rpc-client_type'] === '5');
    const p = new URL(url).pathname.split('/api/')[1];
    if (p === 'index') return { retcode: 0, data: { stats: { active_days: 1 } } };
    if (p === 'avatar/info') return { retcode: 0, data: { avatar_list: [{ id: 1, name: 'A', level: 1, rank: 0, rarity: 4 }] } };
    if (p === 'challenge_boss') return { retcode: 10102, message: 'private' };
    return { retcode: 0, data: { has_data: false, all_floor_detail: [], groups: [] } };
  };
  const r = await rec.fetchHsr({ role: { uid: '8', region: 'prod_official_asia', name: 'n' }, fetchJson });
  assert.strictEqual(r.characters.length, 1);
  assert.strictEqual(r.warnings.length, 2);
  assert.match(r.warnings[0], /末日幻影.*沒有公開/);
  assert.ok(seen[0].url.includes('server=prod_official_asia') && seen[0].url.includes('role_id=8'));
});

test('星鐵：概況讀不到（例如登入失效）時整個查詢失敗', async () => {
  const fetchJson = async () => ({ retcode: -100, message: 'login' });
  await assert.rejects(rec.fetchHsr({ role: { uid: '8', region: 'r' }, fetchJson }), /重新登入/);
});

test('絕區零：危局強襲戰用 uid/region，其他用 role_id/server；代理人詳情每 8 個一批', async () => {
  const seen = [];
  const ids = Array.from({ length: 10 }, (_, i) => ({ id: 1000 + i, level: 60, rank: 0, rarity: 'A' }));
  const fetchJson = async (url) => {
    seen.push(url);
    const u = new URL(url);
    const p = u.pathname.split('/api/zzz/')[1];
    if (p === 'avatar/basic') return { retcode: 0, data: { avatar_list: ids } };
    if (p === 'avatar/info') return { retcode: 0, data: { avatar_list: u.searchParams.getAll('id_list[]').map((id) => ({ id, weapon: null })) } };
    return { retcode: 0, data: {} };
  };
  await rec.fetchZzz({ role: { uid: '13', region: 'prod_gf_jp' }, fetchJson });
  const info = seen.filter((u) => u.includes('avatar/info'));
  assert.strictEqual(info.length, 2);
  assert.strictEqual(new URL(info[0]).searchParams.getAll('id_list[]').length, 8);
  assert.ok(info[0].includes('id_list[]=1000') && !info[0].includes('%5B'), '中括號不能編碼');
  const mem = seen.find((u) => u.includes('hadal_mem_detail_v2'));
  assert.ok(mem.includes('uid=13') && mem.includes('region=prod_gf_jp'));
  assert.ok(seen.find((u) => u.includes('hadal_info_v2')).includes('role_id=13'));
});

test('星鐵挑戰：上期的名稱與日期取對應的那一期（官方 groups 同時列出本期與上期）', () => {
  const t = (m, d) => ({ year: 2026, month: m, day: d, hour: 4, minute: 0 });
  const groups = [
    { schedule_id: 1036, begin_time: t(11, 2), end_time: t(12, 14), name_mi18n: '本期名稱' },
    { schedule_id: 1035, begin_time: t(9, 28), end_time: t(11, 2), name_mi18n: '上期名稱' },
  ];
  // 忘卻之庭：有 schedule_id
  const moc = rec.hsrChallenge('moc', '忘卻之庭', { schedule_id: 1035, groups, has_data: false, all_floor_detail: [] }, '上期');
  assert.equal(moc.name, '上期名稱');
  assert.match(moc.begin, /2026\/09\/28/);
  // 虛構敘事 / 末日幻影：沒有 schedule_id，依期別
  assert.equal(rec.hsrChallenge('pf', '虛構敘事', { groups, all_floor_detail: [] }, '上期').name, '上期名稱');
  assert.equal(rec.hsrChallenge('pf', '虛構敘事', { groups, all_floor_detail: [] }, '本期').name, '本期名稱');
});

test('絕區零：代理人詳情整批失敗時改成一個一個查，查不到的列在警告', async () => {
  const fetchJson = async (url) => {
    const u = new URL(url);
    const p = u.pathname.split('/api/zzz/')[1];
    if (p === 'avatar/basic') return { retcode: 0, data: { avatar_list: [{ id: 1, level: 60, rank: 0, rarity: 'S' }, { id: 2, level: 60, rank: 0, rarity: 'A' }] } };
    if (p === 'avatar/info') {
      const ids = u.searchParams.getAll('id_list[]');
      if (ids.length > 1 || ids[0] === '2') return { retcode: -400005, message: '參數錯誤' };
      return { retcode: 0, data: { avatar_list: [{ id: 1, weapon: { name: 'W', level: 60, star: 1 } }] } };
    }
    return { retcode: 0, data: {} };
  };
  const r = await rec.fetchZzz({ role: { uid: '13', region: 'prod_gf_jp' }, fetchJson });
  assert.strictEqual(r.characters.find((c) => c.id === '1').weapon.name, 'W');
  assert.strictEqual(r.characters.find((c) => c.id === '2').weapon, null);
  assert.match(r.warnings.join(), /1 位代理人沒有音擎/);
});

test('角標：命座＋專武精煉（專武才加）', () => {
  assert.strictEqual(rec.badgeOf(6, { refineNum: 1 }, true), '6+1');
  assert.strictEqual(rec.badgeOf(6, { refineNum: 5 }, false), '6');
  assert.strictEqual(rec.badgeOf(2, null, true), '2');
  const hsr = rec.normalizeHsr({ role: { uid: '1' }, avatars: { avatar_list: [{ id: 1, name: 'A', rank: 2, rarity: 5, equip: { name: 'L', rank: 1, rarity: 5 } }] } });
  assert.strictEqual(hsr.characters[0].badge, '2+1'); // 沒有武器 id 的舊資料照稀有度
  // 鏡流穿別人的專武：有對照時不算；穿自己的才算
  const list = [{ id: 1212, rank: 0, rarity: 5, equip: { id: 23009, rank: 1, rarity: 5 } }, { id: 1205, rank: 1, rarity: 5, equip: { id: 23009, rank: 2, rarity: 5 } }];
  const h2 = rec.normalizeHsr({ role: { uid: '1' }, avatars: { avatar_list: list }, sig: { 1212: '23014', 1205: '23009' } });
  assert.deepStrictEqual(h2.characters.map((c) => [c.id, c.badge]).sort(), [['1205', '1+2'], ['1212', '0']]);
  // 絕區零：艾蓮 1191 穿深海訪客 14119 是專武，穿硫磺石 14104 不是
  const z = rec.normalizeZzz({ role: { uid: '1' }, basic: { avatar_list: [{ id: 1191, rank: 0, rarity: 'S' }, { id: 1211, rank: 2, rarity: 'S' }] },
    infos: new Map([['1191', { weapon: { id: 14119, star: 1, rarity: 'S' } }], ['1211', { weapon: { id: 14104, star: 3, rarity: 'S' } }]]) });
  assert.deepStrictEqual(z.characters.map((c) => [c.id, c.badge]).sort(), [['1191', '0+1'], ['1211', '2']]);
  const ef = rec.normalizeEndfield({ role: {}, detail: { chars: [{ charData: { name: '萊萬汀', rarity: { key: 'rarity_6' } }, potentialLevel: 3, weapon: { weaponData: { name: '熔鑄火焰', rarity: { key: 'rarity_6' } }, refineLevel: 2 } }] } });
  assert.strictEqual(ef.characters[0].badge, '3+3'); // 終末地武器從 1 起算
  const efMax = rec.normalizeEndfield({ role: {}, detail: { chars: [{ charData: { name: '小刻', rarity: { key: 'rarity_6' } }, potentialLevel: 5, weapon: { weaponData: { name: '甜美交易', rarity: { key: 'rarity_6' } }, refineLevel: 5 } },
    { charData: { name: '庄方宜', rarity: { key: 'rarity_6' } }, potentialLevel: 0, weapon: { weaponData: { name: '孤舟', rarity: { key: 'rarity_6' } }, refineLevel: 0 } }] } });
  assert.deepStrictEqual(efMax.characters.map((c) => c.badge).sort(), ['0+1', '5+6']);
});

test('原神：角色、深境螺旋、幻想真境劇詩、幽境危戰', () => {
  const av = (id, extra = {}) => ({ id, name: `C${id}`, level: 90, rarity: 5, element: 'Pyro', icon: 'i', ...extra });
  const r = rec.normalizeGi({
    role: { uid: '800000000', name: '旅行者', server: 'Asia' },
    index: { stats: { active_day_number: 1000, avatar_number: 80, achievement_number: 1200, spiral_abyss: '12-3' } },
    chars: { list: [
      av(10000046, { actived_constellation_num: 6, weapon: { id: 13501, name: '護摩之杖', rarity: 5, level: 90, affix_level: 1 } }),
      av(2, { rarity: 4, actived_constellation_num: 6, weapon: { name: '西風', rarity: 4, level: 90, affix_level: 5 } }),
    ] },
    abyss: [{ start_time: '1700000000', end_time: '1701000000', total_star: 36, max_floor: '12-3', total_battle_times: 12, total_win_times: 12,
      floors: [{ index: 11, levels: [{ index: 1, star: 3, max_star: 3, battles: [] }] }, { index: 12, levels: [{ index: 1, star: 2, max_star: 3, battles: [{ index: 1, timestamp: '1700000500', avatars: [av(1)] }, { index: 2, avatars: [av(2)] }] }] }] }, null],
    theater: { data: [{ has_data: true, schedule: { start_time: 1700000000, end_time: 1701000000 }, stat: { difficulty_id: 4, max_round_id: 10, medal_num: 10, coin_num: 20, rent_cnt: 1 }, detail: { rounds_data: [{ round_id: 1, is_get_medal: true, finish_time: 1700000600, avatars: [{ avatar_id: 1, name: 'C1', image: 'x', level: 90, rarity: 5, element: 'Hydro' }] }] } }] },
    stygian: { data: [{ schedule: { name: '第一期', start_time: '1700000000', end_time: '1701000000' }, single: { has_data: true, best: { difficulty: 6, second: 120 }, challenge: [{ name: 'A', second: 60, teams: [{ avatar_id: 1, name: 'C1', image: 'x', level: 90, rarity: 5, rank: 2 }], monster: { name: '魔像', icon: 'm' } }] } }] },
  });
  assert.deepStrictEqual(r.characters.map((c) => c.badge), ['6+1', '6']);
  assert.strictEqual(r.characters[0].weapon.refine, '精煉 1');
  assert.strictEqual(r.characters[0].element, '火');
  const ab = r.challenges.find((c) => c.key === 'abyss');
  assert.deepStrictEqual(ab.floors.map((f) => f.name), ['第 12 層 · 第 1 間', '第 11 層 · 第 1 間']);
  assert.deepStrictEqual(ab.floors[0].teams.map((t) => t.label), ['上半', '下半']);
  assert.strictEqual(ab.floors[0].result, '★★☆');
  assert.strictEqual(r.challenges.filter((c) => c.key === 'abyss').length, 1);
  const th = r.challenges.find((c) => c.key === 'theater');
  assert.strictEqual(th.summary.find((s) => s.label === '難度').value, '卓越');
  assert.strictEqual(th.floors[0].teams[0].members[0].element, '水');
  const sg = r.challenges.find((c) => c.key === 'stygian');
  assert.strictEqual(sg.name, '第一期');
  assert.strictEqual(sg.floors[0].name, '魔像');
  assert.strictEqual(sg.floors[0].teams[0].members[0].rank, '2 命');
});

test('原神：character/list 用 POST、其他用 GET，都帶 role_id/server 與 DS', async () => {
  const seen = [];
  const fetchJson = async (url, init) => {
    seen.push({ url, init });
    assert.ok(init.headers.ds);
    const p = new URL(url).pathname.split('/genshin/api/')[1];
    if (p === 'character/list') {
      assert.strictEqual(init.method, 'POST');
      assert.deepStrictEqual(JSON.parse(init.body), { role_id: '8', server: 'os_asia' });
      return { retcode: 0, data: { list: [] } };
    }
    return { retcode: 0, data: {} };
  };
  const r = await rec.fetchGi({ role: { uid: '8', region: 'os_asia' }, fetchJson });
  assert.deepStrictEqual(r.warnings, []);
  assert.ok(seen.find((x) => x.url.includes('spiralAbyss')).url.includes('role_id=8&server=os_asia'));
});

test('角色橫幅：玩家資訊、角標、武器，內容會跳脫', () => {
  const banner = require('../electron/records-banner.cjs');
  const html = banner.bannerHtml({
    gameId: 'GIMI', fetchedAt: Date.UTC(2026, 11, 5), role: { uid: '8001', name: '<旅行者>', server: 'Asia', level: 60 },
    stats: [{ label: '活躍天數', value: '1000' }],
    characters: [
      { id: '1', name: '胡桃', icon: 'https://x/a.png', level: 90, rarity: 5, badge: '1+1', weapon: { name: '護摩之杖', icon: 'https://x/w.png' } },
      { id: '2', name: '行秋', icon: '', level: 90, rarity: 4, badge: '6', weapon: null },
    ],
  });
  assert.ok(html.includes('&lt;旅行者&gt;') && !html.includes('<旅行者>'));
  assert.match(html, /<div class="c sig"[\s\S]*?<em>1\+1<\/em>/);
  assert.match(html, /<div class="c bare low"[\s\S]*?<em>6<\/em>/);
  assert.ok(html.indexOf('5 星') < html.indexOf('4 星'), '依稀有度分段，高的在前');
  assert.ok(html.includes('護摩之杖'));
  for (const junk of ['活躍天數', 'Asia', '沒有裝備', 'Lv.60']) assert.ok(!html.includes(junk), `不放和角色無關的資訊：${junk}`);
  assert.ok(html.includes('UID 8001'));
});

test('角色圖：有立繪就用立繪並備好頭像；武器寫全名、等級、精煉；不寫屬性', () => {
  const { bannerHtml, artUrl } = require('../electron/records-banner.cjs');
  const c = { id: '1', name: '甲', level: 80, rarity: 5, element: 'ice', icon: 'https://x/i.png', image: 'https://x/a.png?a=1&b="', weapon: { name: '很長的光錐名稱', icon: 'https://x/w.png', level: 70, refine: '疊影 3', rarity: 4 } };
  const html = bannerHtml({ gameId: 'SRMI', role: {}, stats: [], characters: [c, { ...c, id: '2', rarity: 4, image: '' }] });
  assert.match(html, /<img class="art" src="https:\/\/x\/a\.png\?a=1&amp;b=&quot;" data-fb="https:\/\/x\/i\.png"/);
  assert.equal(html.match(/class="art" src/g).length, 1, '沒有立繪的用頭像');
  assert.match(html, /很長的光錐名稱<\/b><span>Lv\.70 · 疊影 3/);
  assert.ok(!/>\s*(ice|冰)\s*</.test(html));
  assert.equal(artUrl('https://act-webstatic.hoyoverse.com/game_record/hkrpg/custom/avatar_image/1@2x.png'), 'https://act-webstatic.hoyoverse.com/game_record/hkrpg/custom/avatar_image/1@2x.png?x-oss-process=image/format,webp');
  assert.equal(artUrl('https://static.skport.com/a.png'), 'https://static.skport.com/a.png');
});

test('角色圖：每排都填滿，張數最多差一張，越上面越大；低稀有度一排最多 9 張', () => {
  const { rowsOf } = require('../electron/records-banner.cjs');
  for (let n = 1; n <= 120; n++) {
    for (const lead of [true, false]) {
      const r = rowsOf(n, lead);
      assert.equal(r.reduce((a, b) => a + b, 0), n, `${n}`);
      assert.ok(r.every((x, i) => i === 0 || x >= r[i - 1]), `${n}: ${r}`);
      assert.ok(Math.max(...r) <= (lead ? 7 : 9), `${n}: ${r}`);
      if (n >= 8) assert.ok(Math.min(...r) >= (lead ? 4 : 5), `${n}: ${r}`);
    }
  }
  assert.deepEqual([rowsOf(16, true), rowsOf(29, true), rowsOf(22, false)], [[5, 5, 6], [5, 6, 6, 6, 6], [7, 7, 8]]);
});

test('角色圖：同稀有度把練度高的排前面；人很少的低稀有度併到上一組', () => {
  const { bannerHtml } = require('../electron/records-banner.cjs');
  const c = (name, rarity, level, badge = '0', weapon = null) => ({ id: name, name, rarity, level, badge, weapon });
  const list = [c('低等', 6, 20, '5'), c('滿等無專武', 6, 90, '1'), c('滿等有專武', 6, 90, '1+1'), ...Array.from({ length: 7 }, (_, i) => c(`五星${i}`, 5, 80)), c('四星', 4, 90)];
  const html = bannerHtml({ gameId: 'EFMI', role: {}, stats: [], characters: list });
  const order = [...html.matchAll(/<b class="n">(.*?)<\/b>/g)].map((m) => m[1]);
  assert.deepEqual(order.slice(0, 3), ['滿等有專武', '滿等無專武', '低等']);
  assert.equal(order.at(-1), '四星');
  assert.equal(html.match(/<section>/g).length, 2);
  assert.equal(list[0].name, '低等', '不改到原本的順序');
  // 封面與不分段：先看稀有度，等級、命座更高的五星不會排到六星前面
  const ef = [c('五星滿潛', 5, 90, '5'), c('六星', 6, 80), c('六星低', 6, 1), c('四星', 4, 90, '5')].map((x) => ({ ...x, image: 'https://x/a.png' }));
  const flat = bannerHtml({ gameId: 'EFMI', role: {}, characters: ef }, ef, { group: false });
  assert.match(flat, /<b class="hn">六星<\/b>/);
  assert.deepEqual([...flat.matchAll(/<b class="n">(.*?)<\/b>/g)].map((m) => m[1]), ['六星低', '五星滿潛', '四星']);
});

test('角色圖：原神從圖鑑補立繪（旅行者對得上），圖鑑讀不到就維持頭像', () => {
  const { withCodexArt } = require('../electron/records-banner.cjs');
  const codex = { sections: [{ items: [{ id: 10, kind: 'character', portrait: 'p10' }, { id: '5-2', kind: 'character', portrait: 'p5' }, { id: 7, kind: 'weapon', portrait: 'w' }] }] };
  const list = [{ id: '10' }, { id: '5' }, { id: '7' }, { id: '10', image: 'own' }];
  assert.deepEqual(withCodexArt(list, codex).map((c) => c.image), ['p10', 'p5', undefined, 'own']);
  assert.deepEqual(withCodexArt(list, codex).map((c) => c.portrait), ['p10', 'p5', undefined, 'p10'], '封面用完整立繪');
  assert.deepEqual(withCodexArt(list, null), list);
  assert.equal(list[0].image, undefined, '不改到原本的資料');
});

test('角色圖：立繪載不到改用頭像，頭像也載不到才藏起來', async () => {
  const { renderBanner } = require('../electron/records-banner.cjs');
  const img = (loads) => {
    const im = { complete: true, naturalWidth: 0, style: {}, dataset: { fb: 'icon' }, classList: { remove: (c) => { im.removed = c; } } };
    Object.defineProperty(im, 'src', { set(v) { im.url = v; setTimeout(() => { if (loads) { im.naturalWidth = 9; im.onload(); } else im.onerror(); }, 5); } });
    return im;
  };
  const [ok, bad] = [img(true), img(false)];
  const document = { images: [ok, bad], body: { offsetHeight: 100 } };
  const r = await renderBanner('<html></html>', { BrowserWindow: fakeWindow(document) });
  assert.equal(r.missing, 2, '換成頭像的也算沒載到');
  assert.deepEqual([ok.url, ok.removed, ok.style.visibility], ['icon', 'art', undefined]);
  assert.equal(bad.style.visibility, 'hidden');
});

test('角色圖：封面主角可以指定，不會在下面重複出現；沒指定用練度最高的；兩三位時不用封面', () => {
  const { bannerHtml } = require('../electron/records-banner.cjs');
  const c = (name, level) => ({ id: name, name, rarity: 5, level, badge: '0', image: 'https://x/a.png', portrait: `https://x/${name}.webp`, icon: 'https://x/i.png' });
  const all = [c('甲', 90), c('乙', 80), c('丙', 70), c('丁', 60)];
  const run = (list, opts) => { const html = bannerHtml({ gameId: 'SRMI', role: {}, stats: [{ label: '天數', value: 1 }], characters: list }, list, opts); return { html, hero: /<b class="hn[^>]*>(.*?)<\/b>/.exec(html)?.[1], cards: [...html.matchAll(/<b class="n">(.*?)<\/b>/g)].map((m) => m[1]).join('') }; };
  let r = run(all, {});
  assert.deepEqual([r.hero, r.cards], ['甲', '乙丙丁']);
  assert.ok(r.html.includes('src="https://x/甲.webp" data-fb="https://x/a.png\nhttps://x/i.png"'), '完整立繪載不到依序換成戰績的圖、頭像');
  assert.match(r.html, /5 星<small>4<\/small>/, '人數包含主角');
  r = run(all, { hero: { SRMI: '丙', ZZMI: '丁' } });
  assert.deepEqual([r.hero, r.cards], ['丙', '甲乙丁']);
  assert.equal(run(all, { hero: { SRMI: '已經不在的角色' } }).hero, '甲');
  assert.deepEqual([run(all.slice(0, 3), {}).hero, run(all.slice(0, 3), {}).cards], [undefined, '甲乙丙']);
  r = run(all.slice(0, 1), {});
  assert.deepEqual([r.hero, r.cards, r.html.includes('<section>')], ['甲', '', false]);
  assert.equal(run(all.slice(0, 1), { group: false }).html.includes('<section>'), false);
});

test('角色圖：滿命／滿潛的特效分級；0 命不顯示角標', () => {
  const { fxOf, bannerHtml } = require('../electron/records-banner.cjs');
  const c = (badge, rarity) => ({ id: badge, name: `x${badge}`, badge, rarity, level: 1 });
  const cases = [
    ['GIMI', '6', 5, 'max'], ['GIMI', '6+1', 5, 'max'], ['GIMI', '6+5', 5, 'ultra'], ['GIMI', '5+5', 5, ''], ['GIMI', '6', 4, 'low'], ['GIMI', '6+5', 4, 'low'],
    ['ZZMI', '6+1', 'S', 'max'], ['ZZMI', '6+5', 'S', 'ultra'], ['ZZMI', '6', 'A', 'low'], ['SRMI', '0', 5, ''],
    ['EFMI', '5+1', 6, 'max'], ['EFMI', '5+6', 6, 'ultra'], ['EFMI', '5+5', 6, 'max'], ['EFMI', '5', 5, 'low'], ['EFMI', '4+6', 6, ''],
  ];
  for (const [gid, badge, rarity, want] of cases) assert.equal(fxOf(c(badge, rarity), gid), want, `${gid} ${badge} ${rarity}`);
  assert.equal(fxOf({ rarity: 5 }, 'GIMI'), '');
  const html = bannerHtml({ gameId: 'EFMI', role: {}, characters: [c('5+6', 6), c('5+1', 6), c('0', 6)] });
  assert.match(html, /class="c sig bare max ultra"[\s\S]*?<em>5\+6<\/em>/);
  assert.match(html, /<em>5\+1<\/em>/);
  assert.equal(html.match(/<em>/g).length, 2);
});

test('角色圖：抽卡資源有填才顯示，內容會跳脫，看不懂的略過', () => {
  const { bannerHtml } = require('../electron/records-banner.cjs');
  const run = (res) => bannerHtml({ gameId: 'GIMI', role: {}, characters: [] }, [], { res });
  for (const none of [undefined, [], 'x', [null, { label: 'a', value: '5' }, { label: 'b', value: NaN }]]) assert.ok(!run(none).includes('class="rs"'));
  const html = run([{ label: '<原石>', value: 12480 }, { label: '可抽', value: 0, pulls: true }]);
  assert.match(html, /<div class="rs"><div><b>12,480<\/b><span>&lt;原石&gt;<\/span><\/div><div class="pl"><b>0<\/b><span>可抽<\/span><\/div><\/div>/);
});

test('角色圖：頁面先不載圖，圖床不回應時才不會卡在開頁面', async () => {
  const { renderBanner, bannerHtml } = require('../electron/records-banner.cjs');
  const pages = [];
  const Base = fakeWindow({ images: [], body: { offsetHeight: 100 } });
  class Win extends Base { async loadURL(u) { pages.push(decodeURIComponent(u)); } }
  let seen = null;
  const c = { id: '1', name: 'a>b', rarity: 5, level: 1, image: 'https://x/a.png?q=1&r=">', icon: 'https://x/i.png', weapon: { name: 'w', icon: 'https://x/w.png' } };
  await renderBanner(bannerHtml({ gameId: 'SRMI', role: {}, characters: [c] }), { BrowserWindow: Win, onWindow: (w) => { seen = w; } });
  assert.ok(seen instanceof Win);
  assert.ok(pages[0].includes('data-src="https://x/a.png'));
  assert.ok(!/<img[^>]*\ssrc=/.test(pages[0]));
});

test('角色圖：很長的圖分段截圖再依序拼起來', async () => {
  const { renderBanner, SCALE } = require('../electron/records-banner.cjs');
  const document = { images: [], body: { offsetHeight: 2300 } };
  const seen = [];
  const Win = fakeWindow(document, seen);
  const { png, missing } = await renderBanner('<html></html>', { BrowserWindow: Win });
  assert.equal(missing, 0);
  assert.deepEqual(seen, [[0, 1000 * SCALE], [1000, 1000 * SCALE], [2000, 300 * SCALE]]);
  assert.deepEqual(require('../electron/png-stream.cjs').pngSize(png), { width: 2, height: 2300 * SCALE });
});

test('角色橫幅：可以不顯示名字或 UID', () => {
  const banner = require('../electron/records-banner.cjs');
  const data = { gameId: 'SRMI', role: { uid: '800123', name: '開拓者', server: 'Asia', level: 70 }, stats: [], characters: [] };
  const both = banner.bannerHtml(data, [], {});
  assert.ok(both.includes('開拓者') && both.includes('UID 800123'));
  const noName = banner.bannerHtml(data, [], { showName: false });
  assert.ok(!noName.includes('開拓者') && noName.includes('角色一覽') && noName.includes('UID 800123'));
  const noUid = banner.bannerHtml(data, [], { showUid: false });
  assert.ok(noUid.includes('開拓者') && !noUid.includes('800123'));
});

// ---- 終末地每日簽到（SKPORT） ----
function efHttp({ hasToday = false, claimCode = 0 } = {}) {
  const calls = [];
  const http = async (url, init = {}) => {
    calls.push({ url, init });
    if (url.includes('/oauth2/v2/grant')) return { status: 0, data: { code: 'CODE' } };
    if (url.includes('generate_cred_by_code')) return { code: 0, data: { cred: 'CRED' } };
    if (url.includes('/auth/refresh')) return { code: 0, data: { token: 'SALT' } };
    if (url.includes('/player/binding')) return { code: 0, data: { list: [{ appCode: 'endfield', bindingList: [{ defaultRole: { roleId: '9', serverId: '3', nickname: 'Me' }, roles: [{ roleId: '9', serverId: '3', nickname: 'Me' }] }] }] } };
    if (url.endsWith('/web/v1/game/endfield/attendance')) {
      if ((init.method || 'GET') === 'POST') return claimCode === 0 ? { code: 0, data: { awardIds: [{ id: 'a3' }], resourceInfoMap: { a3: { name: '嵌晶玉', count: 50 } } } } : { code: claimCode, message: 'fail' };
      return { code: 0, data: { hasToday, calendar: [{ awardId: 'a1', done: true }, { awardId: 'a2', done: hasToday }, { awardId: 'a3', done: false, available: true }], resourceInfoMap: { a1: { name: '折金票', count: 1000 }, a2: { name: '作戰記錄', count: 3 }, a3: { name: '嵌晶玉', count: 50 } } } };
    }
    throw new Error(`unexpected ${url}`);
  };
  return { http, calls };
}

test('終末地簽到：只讀狀態時不會送出簽到，帶角色與 V2 簽名', async () => {
  const { http, calls } = efHttp();
  const r = await rec.endfieldAttendance({ provider: 'gryphline', accountToken: 'ACC', http, now: () => 1700000000000 });
  assert.deepStrictEqual({ signed: r.signed, days: r.days, reward: r.reward.name }, { signed: false, days: 1, reward: '作戰記錄' });
  const att = calls.filter((c) => c.url.includes('/attendance'));
  assert.strictEqual(att.length, 1);
  assert.strictEqual(att[0].init.headers['sk-game-role'], '3_9_3');
  assert.strictEqual(att[0].init.headers.sign, rec.skSign('/web/v1/game/endfield/attendance', '', '1700000000', 'SALT'));
});

test('終末地簽到：還沒簽就 POST（不自動重送），回傳拿到的獎勵', async () => {
  const { http, calls } = efHttp();
  const r = await rec.endfieldAttendance({ provider: 'gryphline', accountToken: 'ACC', http, claim: true, now: () => 1700000000000 });
  assert.deepStrictEqual({ ok: r.ok, already: r.already, days: r.days, reward: r.reward }, { ok: true, already: false, days: 2, reward: { name: '嵌晶玉', cnt: 50, icon: '' } });
  const post = calls.find((c) => c.init.method === 'POST' && c.url.includes('/attendance'));
  assert.strictEqual(post.init.once, true);
  assert.strictEqual(post.init.body, undefined);
  assert.strictEqual(post.init.headers.sign, rec.skSign('/web/v1/game/endfield/attendance', '', '1700000000', 'SALT'));
});

test('終末地簽到：今天簽過就不再送出；簽到失敗會丟錯', async () => {
  const done = efHttp({ hasToday: true });
  const r = await rec.endfieldAttendance({ provider: 'gryphline', accountToken: 'ACC', http: done.http, claim: true });
  assert.deepStrictEqual({ ok: r.ok, already: r.already, days: r.days, reward: r.reward.name }, { ok: true, already: true, days: 2, reward: '作戰記錄' });
  assert.ok(!done.calls.some((c) => c.init.method === 'POST' && c.url.includes('/attendance')));
  const bad = efHttp({ claimCode: 10001 });
  await assert.rejects(rec.endfieldAttendance({ provider: 'gryphline', accountToken: 'ACC', http: bad.http, claim: true }), /attendance：10001/);
});

test('星鐵屬性：HoYoLAB 回英文，顯示成中文', () => {
  const records = require('../electron/records.cjs');
  const r = records.normalizeHsr({ role: { uid: '1' }, avatars: { avatar_list: [{ id: 1, name: 'A', element: 'ice' }, { id: 2, name: 'B', element: 'imaginary' }] } });
  assert.deepStrictEqual(r.characters.map((c) => c.element).sort(), ['冰', '虛數'].sort());
});

/** 假的離屏視窗：頁面程式跑在假的 document 上；seen 記下每次截圖的 [捲動位置, 高度] */
function fakeWindow(document, seen = []) {
  return class {
    constructor() {
      let y = 0, height = 0, n = 0;
      this.setContentSize = (_w, h) => { height = h; };
      this.webContents = {
        setZoomFactor() {},
        executeJavaScript: (code) => new Function('document', 'window', 'requestAnimationFrame', `return ${code}`)(document, { scrollTo: (_x, v) => { y = v; } }, (f) => f()),
        capturePage: async () => { seen.push([y, height]); const id = ++n; const h = height; return { getSize: () => ({ width: 2, height: h }), toBitmap: () => Buffer.alloc(2 * h * 4, id) }; },
      };
    }
    async loadURL() {}
    isDestroyed() { return true; }
  };
}

test('角色圖：一開始就載入失敗的圖片也要藏起來', async () => {
  const { renderBanner } = require('../electron/records-banner.cjs');
  const broken = { complete: true, naturalWidth: 0, style: {} };
  const fine = { complete: true, naturalWidth: 10, style: {} };
  const document = { images: [broken, fine], body: { offsetHeight: 100 } };
  await renderBanner('<html></html>', { BrowserWindow: fakeWindow(document) });
  assert.strictEqual(broken.style.visibility, 'hidden');
  assert.strictEqual(fine.style.visibility, undefined);
});

test('絕區零：300 是流明；式輿防衛戰概況回 0 但有挑戰資料時由各層推算', () => {
  const run = (count, shiyu) => rec.normalizeZzz({ role: { uid: '1' }, index: { stats: { cur_period_zone_layer_count: count } }, basic: { avatar_list: [{ id: 1, rarity: 'S', element_type: 300 }, { id: 2, rarity: 'A', element_type: 205 }] }, shiyu: [shiyu, null] });
  const count = (...a) => run(...a).stats.find((s) => s.label === '式輿防衛戰')?.value;
  assert.deepStrictEqual(run(0, null).characters.map((c) => c.element), ['流明', '以太']);
  const team = { avatar_list: [{ id: 1, rarity: 'S' }], battle_time: 60 };
  const v2 = (d) => ({ hadal_ver: 'v2', hadal_info_v2: d });
  const f4 = { rating: 'S', layer_challenge_info_list: [team] };
  assert.strictEqual(count(0, v2({ pass_fifth_floor: true, fitfh_layer_detail: { layer_challenge_info_list: [team] }, fourth_layer_detail: f4 })), '5 防線');
  assert.strictEqual(count(0, v2({ pass_fifth_floor: false, fourth_layer_detail: f4 })), '4 防線');
  assert.strictEqual(count(0, v2({ fourth_layer_detail: { layer_challenge_info_list: [team] } })), undefined, '有資料但推不出來：不顯示');
  assert.strictEqual(count(0, { hadal_ver: 'v1', hadal_info_v1: { has_data: true, max_layer: 7, all_floor_detail: [{ layer_index: 7, rating: 'S' }] } }), '7 防線');
  assert.strictEqual(count(0, null), '0 防線', '真的沒打');
  assert.strictEqual(count(3, null), '3 防線');
});

test('匯出圖：圖載好了還要等解碼完才截，不然立繪會是空白的', async () => {
  const { renderBanner } = require('../electron/records-banner.cjs');
  let script = '';
  class Win {
    constructor() { this.webContents = { setZoomFactor() {}, executeJavaScript: async (s) => { if (s.includes('offsetHeight')) script = s; return { height: 100, missing: 0 }; }, capturePage: async () => ({ getSize: () => ({ width: 2, height: 2 }), toBitmap: () => Buffer.alloc(16) }) }; }
    async loadURL() {}
    setContentSize() {}
    isDestroyed() { return true; }
  }
  await renderBanner('<p>x</p>', { BrowserWindow: Win });
  let ready = false;
  const im = { complete: true, naturalWidth: 9, style: {}, decode: () => new Promise((r) => { setTimeout(() => { ready = true; r(); }, 30); }) };
  const r = await new Function('document', `return ${script}`)({ images: [im], body: { offsetHeight: 10 } });
  assert.deepEqual([ready, im.decoding, r.missing], [true, 'sync', 0]);
});

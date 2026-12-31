const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const fix = require('../electron/maaend-ocrfix.cjs');
const { parseJsonc } = require('../electron/maaend.cjs');

// MaaEnd nodes.json 的片段（CRLF，和實際檔案一樣）
const NODES = [
  '{',
  '    "InOperationalManual": {',
  '        "recognition": {',
  '            "param": {',
  '                "expected": [',
  '                    "行动手册",',
  '                    "行動手冊",',
  '                    "(?i)Operational\\\\s*Manual"',
  '                ],',
  '                "roi": [0, 0, 215, 60]',
  '            },',
  '            "type": "OCR"',
  '        }',
  '    },',
  '    "Other": {',
  '        "expected": ["行動手冊"]',
  '    }',
  '}',
  '',
].join('\r\n');

/** 不看「每個字繁簡都認」那一層補的（外面包 (?:…)），只看其他補丁 */
const plain = (list) => list.filter((s) => !s.startsWith('(?:'));

function fixture(text = NODES) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'modhub-meocr-'));
  for (const d of ['resource', 'resource_adb']) {
    fs.mkdirSync(path.join(root, d, 'pipeline'), { recursive: true });
    fs.writeFileSync(path.join(root, d, 'pipeline', 'nodes.json'), text);
  }
  fs.mkdirSync(path.join(root, 'resource_empty'));
  return root;
}

test('OCR 補丁：在「行動手冊」後面補一行「行動手册」，保留縮排與 CRLF，每個 resource 資料夾都套用', () => {
  const root = fixture();
  const n = fix.status(root).pending;
  assert.ok(n >= 2);
  assert.equal(fix.apply(root), n);
  const text = fs.readFileSync(path.join(root, 'resource', 'pipeline', 'nodes.json'), 'utf8');
  assert.match(text, /\r\n {20}"行動手冊",\r\n {20}"行動手册",\r\n/);
  const j = JSON.parse(text);
  assert.deepEqual(plain(j.InOperationalManual.recognition.param.expected).slice(0, 3), ['行动手册', '行動手冊', '行動手册']);
  assert.deepEqual(j.Other.expected, ['行動手冊'], '同一行裡的陣列不動');
  assert.equal(fix.apply(root), 0, '已補上就不再重複');
  assert.deepEqual(fix.status(root), { found: true, pending: 0 });
});

test('OCR 補丁：MaaEnd 更新蓋掉後重新套用；移除後和原本一模一樣', () => {
  const root = fixture();
  const file = path.join(root, 'resource', 'pipeline', 'nodes.json');
  fix.apply(root);
  fs.writeFileSync(file, NODES);
  const n = fix.status(root).pending;
  assert.ok(n >= 1);
  assert.equal(fix.apply(root), n);
  assert.equal(fix.remove(root), n * 2, '兩個資源資料夾');
  assert.equal(fs.readFileSync(file, 'utf8'), NODES);
  assert.equal(fix.remove(root), 0);
});

test('OCR 補丁：倉儲節點頁籤與「交易」按鈕的誤讀也補上，desc 那一行不動', () => {
  const text = [
    '{',
    '    "CheckLocalDepotNodeText": {',
    '        "expected": [',
    '            "本地仓储节点",',
    '            "本地區",',
    '            "本地區倉儲節點",',
    '            "(?i)Local\\\\s*Depot\\\\s*Node"',
    '        ]',
    '    },',
    '    "OutpostTradingSubmitTrade": {',
    '        "desc": "交易",',
    '        "expected": [',
    '            "交易",',
    '            "(?i)Trade"',
    '        ]',
    '    }',
    '}',
    '',
  ].join('\r\n');
  const root = fixture(text);
  const n = fix.apply(root);
  const j = JSON.parse(fs.readFileSync(path.join(root, 'resource', 'pipeline', 'nodes.json'), 'utf8'));
  assert.deepEqual(j.CheckLocalDepotNodeText.expected.filter((x) => /^本地/.test(x)), ['本地仓储节点', '本地區', '本地區倉儲節點', '本地区倉儲節點']);
  assert.ok(n >= 4);
  assert.deepEqual(j.OutpostTradingSubmitTrade.expected, ['交易', 'ぐ勿', '(?i)Trade']);
  assert.equal(j.OutpostTradingSubmitTrade.desc, '交易');
  assert.equal(fix.remove(root), n);
  assert.equal(fs.readFileSync(path.join(root, 'resource', 'pipeline', 'nodes.json'), 'utf8'), text);
});

test('OCR 補丁：沒有這個比對字或找不到 MaaEnd 時不改', () => {
  const plain = '{\n    "A": {\n        "expected": [\n            "x",\n            "y"\n        ]\n    }\n}\n';
  const root = fixture(plain);
  assert.equal(fix.apply(root), 0);
  assert.equal(fs.readFileSync(path.join(root, 'resource', 'pipeline', 'nodes.json'), 'utf8'), plain);
  assert.deepEqual(fix.status(path.join(root, 'nope')), { found: false, pending: 0 });
});

// tasks\*.json 的片段：JSONC（註解、結尾逗號）、CRLF、最後一個元素沒有逗號
const TASK = [
  '{',
  '    // 註解裡的 "expected": [',
  '    "A": {',
  '        "label": "员养成",',
  '        "expected": [',
  '            "员养成",',
  '            "Operator Progression"',
  '        ],',
  '    },',
  '    "B": {',
  '        "expected": [',
  '            // 剩余时间',
  '            "^(\\\\d+小时|[1-7]天)"',
  '        ]',
  '    },',
  '    "C": {',
  '        "desc": "武器养成",',
  '        "expected": [',
  '            "武器养成",',
  '            "武器養成"',
  '        ]',
  '    },',
  '}',
  '',
].join('\r\n');

test('OCR 補丁：tasks（含子資料夾）補繁體寫法，保持 JSONC 合法、不重複，移除後逐位元組相同', () => {
  const root = fixture();
  fs.mkdirSync(path.join(root, 'tasks', 'Sub'), { recursive: true });
  const a = path.join(root, 'tasks', 'P.json');
  const b = path.join(root, 'tasks', 'Sub', 'Q.json');
  fs.writeFileSync(a, TASK);
  fs.writeFileSync(b, TASK);
  const n = fix.status(root).pending;
  assert.equal(fix.apply(root), n);
  const text = fs.readFileSync(a, 'utf8');
  const j = parseJsonc(text);
  assert.deepEqual(plain(j.A.expected), ['員養成', '员养成', 'Operator Progression']);
  assert.deepEqual(plain(j.B.expected), ['^(\\d+小時|[1-7]天)', '^(\\d+小时|[1-7]天)'], '最後一個元素沒有逗號也可以');
  assert.deepEqual(plain(j.C.expected), ['武器养成', '武器養成'], '已經有繁體就不補');
  assert.equal(j.A.label, '员养成');
  assert.equal(j.C.desc, '武器养成');
  assert.ok(!/[^\r]\n/.test(text), '維持 CRLF');
  assert.equal(fix.apply(root), 0);
  assert.equal(fix.status(root).pending, 0);
  assert.equal(fix.remove(root), n);
  assert.equal(fs.readFileSync(a, 'utf8'), TASK);
  assert.equal(fs.readFileSync(b, 'utf8'), TASK);
});

test('OCR 補丁：讀不懂的 tasks 檔跳過，其他照常', (t) => {
  t.mock.method(console, 'warn', () => {});
  const root = fixture();
  fs.mkdirSync(path.join(root, 'tasks'));
  const broken = '{\n  "expected": [\n    "员养成"\n  ]\n';
  fs.writeFileSync(path.join(root, 'tasks', 'bad.json'), broken);
  fs.writeFileSync(path.join(root, 'tasks', 'good.json'), TASK);
  assert.ok(fix.apply(root) >= 2 + 2);
  assert.ok(fs.readFileSync(path.join(root, 'tasks', 'good.json'), 'utf8').includes('員養成'));
  assert.equal(fs.readFileSync(path.join(root, 'tasks', 'bad.json'), 'utf8'), broken);
  assert.equal(console.warn.mock.callCount(), 1);
});

test('協議空間的分頁名稱：庫存規劃（nodes.json）與任務選項只列簡體的都補上', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'modhub-ocrtab-'));
  const w = (rel, value) => { const f = path.join(root, rel); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, JSON.stringify(value, null, 4)); return f; };
  const tab = (name, en) => ({ patch: { SwitchTab: { expected: [name, en] } } });
  const nodes = w('resource/pipeline/nodes.json', { A: tab('员养成', 'Operator Progression'), B: tab('武器养成', 'Weapon Progression'), C: tab('危境预演', 'Crisis Drills') });
  const task = w('tasks/ProtocolSpace.json', { option: tab('危境预演', 'Crisis Drills') });
  const before = [nodes, task].map((f) => fs.readFileSync(f, 'utf8'));
  const added = fix.apply(root);
  const n = JSON.parse(fs.readFileSync(nodes, 'utf8'));
  assert.deepEqual(['A', 'B', 'C'].map((k) => plain(n[k].patch.SwitchTab.expected)[0]), ['員養成', '武器養成', '危境預演']);
  assert.equal(plain(JSON.parse(fs.readFileSync(task, 'utf8')).option.patch.SwitchTab.expected)[0], '危境預演');
  assert.equal(fix.status(root).pending, 0);
  assert.equal(fix.remove(root), added);
  assert.deepEqual([nodes, task].map((f) => fs.readFileSync(f, 'utf8')), before);
});

test('繁簡混讀：逐字兩種寫法都接受，不相干的字不會誤中；線索庫滿的提示多一個「到」也認得', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'modhub-ocrmix-'));
  const file = path.join(root, 'resource', 'pipeline', 'nodes.json');
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const src = JSON.stringify({
    Goods: { expected: ['选择交易货品', '選擇交易貨品', '(?i)Select'] },
    Clue: { expected: ['已达自有线索库容量上限', '已達自有線索庫容量上限', 'Local clue library is full'] },
    Pillar: { expected: ['倒塌的天师桩', '倒塌的天師樁'] },
    Cabin: { expected: ['制造舱'] },
    Other: { expected: ['選擇交易'], desc: '選擇交易貨品' },
  }, null, 4);
  fs.writeFileSync(file, src);
  const added = fix.apply(root);
  const n = JSON.parse(fs.readFileSync(file, 'utf8'));
  const hit = (k, s) => n[k].expected.some((e) => new RegExp(e.replace('(?i)', '')).test(s));
  for (const s of ['//選择交易貨品', '//选擇交易货品', '選擇交易貨品']) assert.ok(hit('Goods', s), s);
  assert.ok(!hit('Goods', '天王坪援助點'));
  assert.ok(hit('Clue', '已達到自有線索庫容量上限') && hit('Clue', '已達到自有线索庫容量上限'));
  assert.ok(hit('Pillar', '{}拍攝倒塌的天師椿'));
  assert.ok(hit('Cabin', '製造艙Ⅱ'));
  assert.deepEqual([plain(n.Other.expected), n.Other.desc], [['選擇交易'], '選擇交易貨品']);
  assert.equal(fix.status(root).pending, 0);
  assert.equal(fix.apply(root), 0);
  assert.equal(fix.remove(root), added);
  assert.equal(fs.readFileSync(file, 'utf8'), src);
  assert.equal(fix.mixed('地區', '地区'), '地(?:區|区)');
});

test('nodes.json 只列簡體「恢复理智」的：補上繁體並可還原；新版已經有的不重複加', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'modhub-ocrnode-'));
  const file = path.join(root, 'resource', 'pipeline', 'nodes.json');
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const old = '{\n    "Dialog": {\n        "expected": [\n            "恢复理智"\n        ],\n        "roi": [\n            50\n        ]\n    }\n}\n';
  fs.writeFileSync(file, old);
  const n = fix.apply(root);
  assert.deepEqual(plain(JSON.parse(fs.readFileSync(file, 'utf8')).Dialog.expected), ['恢復理智', '恢复理智']);
  assert.equal(fix.apply(root), 0);
  assert.equal(fix.remove(root), n);
  assert.equal(fs.readFileSync(file, 'utf8'), old);
  const now = old.replace('"恢复理智"', '"恢复理智",\n            "恢復理智"');
  fs.writeFileSync(file, now);
  fix.apply(root);
  assert.deepEqual(plain(JSON.parse(fs.readFileSync(file, 'utf8')).Dialog.expected), ['恢复理智', '恢復理智']);
  fix.remove(root);
  assert.equal(fs.readFileSync(file, 'utf8'), now);
});

// MaaEnd v3.7 真的有的節點：清單只列簡體，繁中遊戲卡在這些畫面
const AUTO = [
  '{',
  '    "__ScenePrivateLoginPristineMonthlyPassConfirm": {',
  '        "expected": [',
  '            "焕新月卡赠礼",',
  '            "周年庆典月卡",',
  '            "煥新月卡贈禮",',
  '            "月パス特典"',
  '        ]',
  '    },',
  '    "InReceptionRoomCollectionClues": {',
  '        "expected": [',
  '            "收集线索"',
  '        ]',
  '    },',
  '    "ExpressionRecognitionCurrentCredit": {',
  '        "expected": [',
  '            "^(\\\\d+[KkMm万]?)$"',
  '        ]',
  '    },',
  '    "BatchDeleteFriendsInactive": {',
  '        "expected": [',
  '            "天.*前在线"',
  '        ]',
  '    }',
  '}',
  '',
].join('\r\n');

test('繁體中文支援：每個字繁簡都認；週年慶典月卡、收集線索、混讀都對得上；刪好友不動；移除後一模一樣', () => {
  const r = fix.patchAuto(AUTO);
  const d = JSON.parse(r.text);
  const hit = (node, s) => d[node].expected.some((e) => new RegExp(e).test(s));
  for (const s of ['週年慶典月卡', '周年慶典月卡', '周年庆典月卡', '煥新月卡赠礼']) assert.ok(hit('__ScenePrivateLoginPristineMonthlyPassConfirm', s), s);
  assert.ok(!hit('__ScenePrivateLoginPristineMonthlyPassConfirm', '今日月卡獎勵'));
  for (const s of ['收集線索', '收集线索', '收集缐索'.replace('缐', '綫')]) assert.ok(hit('InReceptionRoomCollectionClues', s), s);
  assert.ok(hit('ExpressionRecognitionCurrentCredit', '12萬') && !hit('ExpressionRecognitionCurrentCredit', '12億'));
  assert.ok(!hit('BatchDeleteFriendsInactive', '30天前在線'));
  assert.equal(fix.patchAuto(r.text).added, 0, '不重複補');
  assert.equal(fix.unpatchAuto(r.text).text, AUTO);
});

test('繁體中文支援：日文、已經繁簡都認的、沒有繁簡之分的不補；只列簡體時多認台灣用語', () => {
  for (const s of ['月パス残り', '月卡剩(?:餘|余)天(?:數|数)', '理智不足', 'Confirm']) assert.deepEqual(fix.variantsOf(s), { both: '', taiwan: '' }, s);
  assert.equal(fix.variantsOf('设置').taiwan, '(?:設定)');
  assert.ok(new RegExp(fix.variantsOf('点击领取奖励').taiwan).test('點按領取獎勵'));
  const list = (items) => JSON.stringify({ InSetting: { expected: items } }, null, 4);
  assert.ok(!fix.patchAuto(list(['设置', '設置'])).text.includes('設定'), '清單已經有繁體：用 MaaEnd 自己的寫法');
  assert.ok(fix.patchAuto(list(['设置'])).text.includes('設定'));
});

test('繁體中文支援：任務選項（tasks，可以有註解）也補，移除後逐位元組相同', () => {
  const root = fixture(NODES);
  const f = path.join(root, 'tasks', 'A.json');
  fs.mkdirSync(path.dirname(f), { recursive: true });
  const text = '{\n  // 註解\n  "option": {\n    "Pick": {\n      "InGoods": {\n        "expected": [\n          "紧急货物"\n        ]\n      }\n    }\n  }\n}\n';
  fs.writeFileSync(f, text);
  fix.apply(root);
  const got = parseJsonc(fs.readFileSync(f, 'utf8')).option.Pick.InGoods.expected;
  assert.ok(got.some((e) => new RegExp(e).test('緊急貨物')));
  assert.equal(fix.status(root).pending, 0);
  fix.remove(root);
  assert.equal(fs.readFileSync(f, 'utf8'), text);
});

test('基質詞條繁體別名：補進 matcher_config.json（含繁體、台灣用語「蓄能」與混讀），移除後逐位元組還原', () => {
  const root = fixture(NODES);
  const dir = path.join(root, 'data', 'EssenceFilter');
  fs.mkdirSync(dir, { recursive: true });
  const matcher = [
    '{',
    '    "data_version": "2026-11-25 09:47:47 UTC",',
    '    "essenceAliases": {',
    '        "CN": {',
    '            "进发": "迸发",',
    '            "法术伤害提升": "法术提升",',
    '            "源石技艺提升": "源石技艺强度提升"',
    '        }',
    '    }',
    '}',
    '',
  ].join('\r\n');
  const weapons = JSON.stringify({
    wpn_1: {
      skills: {
        CN: ['敏捷提升·大', '暴击率提升·大', '切骨·大'],
        TC: ['敏捷提升·大', '暴擊率提升·大', '切骨·大'],
      },
    },
    wpn_2: {
      skills: {
        CN: ['智识提升·大', '终结技充能效率提升·大', '迸发·大'],
        TC: ['智識提升·大', '終結技蓄能效率提升·大', '迸發·大'],
      },
    },
  }, null, 4);
  const mf = path.join(dir, 'matcher_config.json');
  fs.writeFileSync(mf, matcher);
  fs.writeFileSync(path.join(dir, 'weapons_output.json'), weapons);

  const pendingBefore = fix.status(root).pending;
  assert.ok(pendingBefore > 0);
  const added = fix.apply(root);
  assert.equal(added, pendingBefore);
  const patched = JSON.parse(fs.readFileSync(mf, 'utf8')).essenceAliases.CN;
  assert.equal(patched['暴擊率提升'], '暴击率提升');
  assert.equal(patched['智識提升'], '智识提升');
  assert.equal(patched['迸發'], '迸发');
  assert.equal(patched['進發'], '迸发');
  assert.equal(patched['法術傷害提升'], '法术提升');
  assert.equal(patched['法术傷害提升'], '法术提升');
  assert.equal(patched['源石技藝提升'], '源石技艺强度提升');
  assert.equal(patched['終結技蓄能效率提升'], '终结技充能效率提升');
  assert.equal(patched['终结技蓄能效率提升'], '终结技充能效率提升');
  assert.equal(patched['終結技充能效率提升'], '终结技充能效率提升');
  assert.equal(fix.status(root).pending, 0);
  assert.equal(fix.apply(root), 0);
  assert.ok(fix.leftover(root) > 0);
  assert.equal(fix.remove(root), added);
  assert.equal(fix.leftover(root), 0);
  assert.equal(fs.readFileSync(mf, 'utf8'), matcher);
});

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
  assert.deepEqual(fix.status(root), { found: true, pending: 2 }, '只算獨占一行的比對字');
  assert.equal(fix.apply(root), 2);
  const text = fs.readFileSync(path.join(root, 'resource', 'pipeline', 'nodes.json'), 'utf8');
  assert.match(text, /\r\n {20}"行動手冊",\r\n {20}"行動手册",\r\n/);
  const j = JSON.parse(text);
  assert.deepEqual(j.InOperationalManual.recognition.param.expected.slice(0, 3), ['行动手册', '行動手冊', '行動手册']);
  assert.deepEqual(j.Other.expected, ['行動手冊'], '同一行裡的陣列不動');
  assert.equal(fix.apply(root), 0, '已補上就不再重複');
  assert.deepEqual(fix.status(root), { found: true, pending: 0 });
});

test('OCR 補丁：MaaEnd 更新蓋掉後重新套用；移除後和原本一模一樣', () => {
  const root = fixture();
  const file = path.join(root, 'resource', 'pipeline', 'nodes.json');
  fix.apply(root);
  fs.writeFileSync(file, NODES);
  assert.equal(fix.status(root).pending, 1);
  assert.equal(fix.apply(root), 1);
  assert.equal(fix.remove(root), 2);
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
  assert.equal(fix.apply(root), 4);
  const j = JSON.parse(fs.readFileSync(path.join(root, 'resource', 'pipeline', 'nodes.json'), 'utf8'));
  assert.deepEqual(j.CheckLocalDepotNodeText.expected.slice(2, 4), ['本地區倉儲節點', '本地区倉儲節點']);
  assert.deepEqual(j.OutpostTradingSubmitTrade.expected, ['交易', 'ぐ勿', '(?i)Trade']);
  assert.equal(j.OutpostTradingSubmitTrade.desc, '交易');
  assert.equal(fix.remove(root), 4);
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
  assert.equal(fix.status(root).pending, 2 + 4);
  assert.equal(fix.apply(root), 6);
  const text = fs.readFileSync(a, 'utf8');
  const j = parseJsonc(text);
  assert.deepEqual(j.A.expected, ['員養成', '员养成', 'Operator Progression']);
  assert.deepEqual(j.B.expected, ['^(\\d+小時|[1-7]天)', '^(\\d+小时|[1-7]天)'], '最後一個元素沒有逗號也可以');
  assert.deepEqual(j.C.expected, ['武器养成', '武器養成'], '已經有繁體就不補');
  assert.equal(j.A.label, '员养成');
  assert.equal(j.C.desc, '武器养成');
  assert.ok(!/[^\r]\n/.test(text), '維持 CRLF');
  assert.equal(fix.apply(root), 0);
  assert.equal(fix.status(root).pending, 0);
  assert.equal(fix.remove(root), 6);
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
  assert.equal(fix.apply(root), 2 + 2);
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
  assert.equal(fix.apply(root), 4);
  const n = JSON.parse(fs.readFileSync(nodes, 'utf8'));
  assert.deepEqual(['A', 'B', 'C'].map((k) => n[k].patch.SwitchTab.expected[0]), ['員養成', '武器養成', '危境預演']);
  assert.equal(JSON.parse(fs.readFileSync(task, 'utf8')).option.patch.SwitchTab.expected[0], '危境預演');
  assert.equal(fix.status(root).pending, 0);
  assert.equal(fix.remove(root), 4);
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
  assert.equal(fix.apply(root), 4);
  const n = JSON.parse(fs.readFileSync(file, 'utf8'));
  const hit = (k, s) => n[k].expected.some((e) => new RegExp(e.replace('(?i)', '')).test(s));
  for (const s of ['//選择交易貨品', '//选擇交易货品', '選擇交易貨品']) assert.ok(hit('Goods', s), s);
  assert.ok(!hit('Goods', '天王坪援助點'));
  assert.ok(hit('Clue', '已達到自有線索庫容量上限') && hit('Clue', '已達到自有线索庫容量上限'));
  assert.ok(hit('Pillar', '{}拍攝倒塌的天師椿'));
  assert.ok(hit('Cabin', '製造艙Ⅱ'));
  assert.deepEqual(n.Other, { expected: ['選擇交易'], desc: '選擇交易貨品' });
  assert.equal(fix.status(root).pending, 0);
  assert.equal(fix.apply(root), 0);
  assert.equal(fix.remove(root), 4);
  assert.equal(fs.readFileSync(file, 'utf8'), src);
  assert.equal(fix.mixed('地區', '地区'), '地(?:區|区)');
});

test('nodes.json 只列簡體「恢复理智」的：補上繁體並可還原；新版已經有的不重複加', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'modhub-ocrnode-'));
  const file = path.join(root, 'resource', 'pipeline', 'nodes.json');
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const old = '{\n    "Dialog": {\n        "expected": [\n            "恢复理智"\n        ],\n        "roi": [\n            50\n        ]\n    }\n}\n';
  fs.writeFileSync(file, old);
  assert.equal(fix.status(root).pending, 1);
  assert.equal(fix.apply(root), 1);
  assert.deepEqual(JSON.parse(fs.readFileSync(file, 'utf8')).Dialog.expected, ['恢復理智', '恢复理智']);
  assert.equal(fix.apply(root), 0);
  assert.equal(fix.remove(root), 1);
  assert.equal(fs.readFileSync(file, 'utf8'), old);
  const now = old.replace('"恢复理智"', '"恢复理智",\n            "恢復理智"');
  fs.writeFileSync(file, now);
  assert.equal(fix.apply(root), 0);
  assert.equal(fix.remove(root), 0);
  assert.equal(fs.readFileSync(file, 'utf8'), now);
});

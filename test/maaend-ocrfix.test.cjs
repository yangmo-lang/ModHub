const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const fix = require('../electron/maaend-ocrfix.cjs');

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

test('OCR 補丁：沒有這個比對字或找不到 MaaEnd 時不改', () => {
  const plain = '{\n    "A": {\n        "expected": [\n            "x",\n            "y"\n        ]\n    }\n}\n';
  const root = fixture(plain);
  assert.equal(fix.apply(root), 0);
  assert.equal(fs.readFileSync(path.join(root, 'resource', 'pipeline', 'nodes.json'), 'utf8'), plain);
  assert.deepEqual(fix.status(path.join(root, 'nope')), { found: false, pending: 0 });
});

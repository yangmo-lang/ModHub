const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const zhtw = require('../electron/maaend-zhtw.cjs');

const MAP = { 點: '点', 擊: '击' };
function root(text) {
  const r = fs.mkdtempSync(path.join(os.tmpdir(), 'me-zhtw-'));
  fs.mkdirSync(path.dirname(zhtw.keysFile(r)), { recursive: true });
  fs.writeFileSync(zhtw.keysFile(r), text);
  return r;
}

test('convertKeys：只換整行一個字的，保留換行', () => {
  const r = zhtw.convertKeys('點\r\n擊\n點擊\nA', MAP);
  assert.equal(r.text, '点\r\n击\n點擊\nA');
  assert.equal(r.changed, 2);
});

test('舊版留下的備份：字典還是改過的樣子 → 還原並刪備份', () => {
  const r = root('點\n擊\n');
  zhtw.install(r, MAP);
  assert.equal(fs.readFileSync(zhtw.keysFile(r), 'utf8'), '点\n击\n');
  const st = zhtw.remove(r, MAP);
  assert.equal(fs.readFileSync(zhtw.keysFile(r), 'utf8'), '點\n擊\n');
  assert.equal(fs.existsSync(zhtw.backupFile(r)), false);
  assert.equal(st.installed, false);
});

test('MaaEnd 已經換成新字典：只刪備份，不動新字典', () => {
  const r = root('點\n');
  zhtw.install(r, MAP);
  fs.writeFileSync(zhtw.keysFile(r), '新\n字典\n');
  zhtw.remove(r, MAP);
  assert.equal(fs.readFileSync(zhtw.keysFile(r), 'utf8'), '新\n字典\n');
  assert.equal(fs.existsSync(zhtw.backupFile(r)), false);
});

test('沒有字典 / 沒有備份', () => {
  assert.equal(zhtw.status('', MAP).found, false);
  const r = root('A\n');
  assert.deepEqual(zhtw.remove(r, MAP), { found: true, installed: false, outdated: false, pending: 0 });
});

const test = require('node:test');
const assert = require('node:assert');
const path = require('node:path');
const ob = require('../electron/onboarding.cjs');

test('在常見位置找 XXMI：有 MOD 的遊戲多的排前面', () => {
  const env = { APPDATA: 'C:\\Users\\u\\AppData\\Roaming', USERPROFILE: 'C:\\Users\\u' };
  const have = new Set([
    path.join('C:\\Users\\u\\AppData\\Roaming', 'XXMI Launcher', 'Resources', 'Bin', 'XXMI Launcher.exe'),
    path.join('D:\\Games', 'XXMI Launcher', 'SRMI', 'Mods'),
    path.join('D:\\Games', 'XXMI Launcher', 'GIMI', 'Mods'),
  ]);
  const r = ob.detect({ env, drives: 'CD', exists: (p) => have.has(p) });
  assert.equal(r.length, 2);
  assert.equal(r[0].root, path.join('D:\\Games', 'XXMI Launcher'));
  assert.deepEqual(r[0].games, ['SRMI', 'GIMI']);
  assert.equal(r[1].exe, true);
  assert.deepEqual(r[1].games, []);
});

test('什麼都沒有時回傳空的', () => {
  assert.deepEqual(ob.detect({ env: {}, drives: 'C', exists: () => false }), []);
});

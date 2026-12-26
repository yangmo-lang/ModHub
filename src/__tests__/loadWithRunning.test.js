import { it, expect } from 'vitest';
import { loadWithRunning } from '../lib/loadWithRunning.js';

it('清單先出來，執行中查到再補；重新讀取時沿用上次的狀態', async () => {
  let data = null;
  const seen = [];
  const set = (fn) => { data = fn(data); seen.push(data); };
  let answer;
  const ask = () => new Promise((r) => { answer = r; });
  await loadWithRunning(Promise.resolve({ tasks: [1] }), ask, set);
  expect(data).toEqual({ tasks: [1], running: undefined });
  answer(true);
  await new Promise((r) => setTimeout(r));
  expect(data.running).toBe(true);
  await loadWithRunning(Promise.resolve({ tasks: [2] }), ask, set);
  expect(data).toEqual({ tasks: [2], running: true });
  await loadWithRunning(Promise.resolve({ tasks: [3] }), () => Promise.reject(new Error('x')), set); // 查不到程序：清單照常
  expect(data.tasks).toEqual([3]);
  await expect(loadWithRunning(Promise.reject(new Error('壞了')), ask, set)).rejects.toThrow('壞了');
});

import { useSyncExternalStore } from 'react';

// 下載進度高頻更新獨立存放：避免每 200ms 進度推播觸發整個 App → Sidebar → LocalView → 所有 ModCard 重繪
let jobs = [];
const listeners = new Set();
const notify = () => { for (const fn of listeners) fn(); };

export function getJobs() { return jobs; }

export function setJobsList(list) {
  jobs = Array.isArray(list) ? list : [];
  notify();
}

export function upsertJob(job) {
  jobs = jobs.some((x) => x.id === job.id)
    ? jobs.map((x) => (x.id === job.id ? job : x))
    : [job, ...jobs];
  notify();
}

export function removeJobById(id) {
  const next = jobs.filter((x) => x.id !== id);
  if (next.length === jobs.length) return;
  jobs = next;
  notify();
}

export function subscribeJobs(fn) {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

export function useJobs() {
  return useSyncExternalStore(subscribeJobs, getJobs, getJobs);
}

import { useCallback, useEffect, useRef, useState } from 'react';
import { api, errText } from './common.jsx';

// 三套自動每日（三月七小助手、MaaEnd、OneDragon）分頁共用的狀態：
// 讀狀態（切回視窗時重讀）、下載進度、啟動階段、執行按鈕、存設定、下載官方檔案。
// tool = { status?, onProgress?, onStage, run, download?, downloadedMsg?(path) }，都是 window.modhub 上的函式名稱
export default function useAutomationTool(tool) {
  const [st, setSt] = useState(null);
  const [msg, setMsg] = useState('');
  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState(null);
  const [stage, setStage] = useState(null);
  const [running, setRunning] = useState(false);
  const mounted = useRef(true);
  const refreshSeq = useRef(0);
  const runTimer = useRef(null);

  const refresh = useCallback(() => {
    if (!tool.status) return Promise.resolve();
    const seq = ++refreshSeq.current;
    return api[tool.status]()
      .then((v) => { if (mounted.current && seq === refreshSeq.current) setSt(v); })
      .catch((e) => { if (mounted.current && seq === refreshSeq.current) setMsg(errText(e)); });
  }, [tool.status]);

  useEffect(() => {
    mounted.current = true;
    refresh();
    const offs = [];
    if (tool.onProgress) offs.push(api[tool.onProgress](setProgress));
    offs.push(api[tool.onStage]((s) => setStage(s?.stage || null)));
    // 切回這個視窗時重讀（使用者可能剛在工具裡改了設定）
    const onFocus = () => refresh();
    if (tool.status) window.addEventListener('focus', onFocus);
    return () => {
      mounted.current = false;
      clearTimeout(runTimer.current);
      for (const off of offs) if (typeof off === 'function') off();
      window.removeEventListener('focus', onFocus);
    };
  }, [refresh, tool.onProgress, tool.onStage, tool.status]);

  const save = async (patch) => {
    setSt((s) => ({ ...s, ...patch }));
    try {
      await api.saveSettings(patch);
    } catch (e) {
      if (mounted.current) setMsg(errText(e));
    } finally {
      refresh();
    }
  };

  // 錯誤由主視窗的 <prefix>:error 提示，這裡只管按鈕狀態
  const runAction = async (fn) => {
    setRunning(true);
    try { await fn(); } catch { /* 主視窗會提示 */ } finally {
      clearTimeout(runTimer.current);
      runTimer.current = setTimeout(() => { if (mounted.current) setRunning(false); }, 3000);
    }
  };
  const run = () => runAction(() => api[tool.run]());

  const download = async () => {
    setBusy(true);
    setMsg('');
    try {
      const r = await api[tool.download]();
      if (mounted.current && !r.cancelled) setMsg(tool.downloadedMsg ? tool.downloadedMsg(r.path) : `已下載到 ${r.path}`);
    } catch (e) {
      if (mounted.current) setMsg(errText(e));
    } finally {
      if (mounted.current) setBusy(false);
    }
  };

  const starting = running || Boolean(stage);
  const progressText = busy ? (progress?.total ? `下載中 ${Math.round((progress.received / progress.total) * 100)}%` : '下載中…') : '';

  return { st, setSt, msg, setMsg, busy, setBusy, progress, progressText, stage, running, starting, refresh, save, run, runAction, download };
}

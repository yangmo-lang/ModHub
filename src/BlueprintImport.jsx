import React, { useEffect, useState } from 'react';
import { api, errText } from './common.jsx';
import { addToList, loadList, parseItems, saveList } from './lib/importList.js';
import { convertQueue } from './lib/convertQueue.js';

const DONE = 'MaaEnd 已跑完匯入，請到遊戲的共享藍圖確認';
const NOT_DONE = 'MaaEnd 沒有跑完匯入，請到遊戲的共享藍圖確認，或打開 MaaEnd 看紀錄';

/** 把清單裡的藍圖碼交給 MaaEnd 貼進遊戲 */
export default function BlueprintImport({ showToast, modeSwitch, onConvert, onConvertAll }) {
  const [list, setList] = useState(loadList);
  const [cleared, setCleared] = useState(null);
  const [copied, setCopied] = useState('');
  const copyCode = (code) => {
    navigator.clipboard?.writeText(code).then(() => { setCopied(code); setTimeout(() => setCopied((c) => (c === code ? '' : c)), 1500); }).catch(() => {});
  }; // 清空前的備份，誤點可一鍵復原
  const [text, setText] = useState('');
  const [state, setState] = useState(null); // { running, region, ready, reason, last }
  const [result, setResult] = useState(null); // { state, count }
  const [starting, setStarting] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    let alive = true;
    const off = api.onMeImport((r) => { setResult(r); setState((s) => s && { ...s, running: false }); });
    api.meImportState()
      .then((s) => { if (!alive) return; setState(s); if (s.last) setResult(s.last); })
      .catch((e) => { if (alive) setError(errText(e)); });
    return () => { alive = false; off?.(); };
  }, []);

  // 排隊轉換做完一個就會把清單裡的舊碼換掉
  useEffect(() => convertQueue.subscribe(() => setList(loadList())), []);

  const add = () => {
    const codes = parseItems(text);
    if (!codes.length) { showToast('沒有找到藍圖碼（EF01 或 EFO01 開頭）', 'error'); return; }
    setCleared(null);
    setList(addToList(showToast, codes));
    setText('');
  };
  const addFromClip = async () => {
    try {
      const clip = await navigator.clipboard?.readText?.();
      const codes = parseItems(clip || '');
      if (!codes.length) { showToast('剪貼簿裡沒有找到藍圖碼（EF01 或 EFO01 開頭）', 'error'); return; }
      setCleared(null);
      setList(addToList(showToast, codes));
    } catch { showToast('讀不到剪貼簿內容', 'error'); }
  };
  const clearAll = () => {
    setCleared(list);
    setList(saveList([]));
  };
  const restoreCleared = () => {
    if (!cleared?.length) return;
    setList(saveList(cleared));
    setCleared(null);
  };
  const remove = (code) => setList(saveList(list.filter((x) => x.code !== code)));
  const isWrong = (code) => (state?.region === 'cn' ? !code.startsWith('EF01') : state?.region === 'global' && code.startsWith('EF01'));
  const wrongItems = list.filter((x) => isWrong(x.code));
  const wrong = wrongItems.length;
  const running = Boolean(state?.running);

  const start = async () => {
    setStarting(true);
    setError('');
    setResult(null);
    try {
      const r = await api.meImportBlueprints(list.map((x) => x.code).join('\n'));
      if (!r?.cancelled) setState((s) => s && { ...s, running: true });
    } catch (e) { setError(errText(e)); } finally { setStarting(false); }
  };

  return (
    <div className="blueprint">
      <header className="toolbar">{modeSwitch}</header>
      <div className="blueprint-body">
        <h2 className="bp-title">匯入遊戲</h2>
        <p className="card-meta">貼上藍圖碼或整段攻略文字，ModHub 會挑出藍圖碼，交給 MaaEnd 逐一貼進遊戲、存到共享藍圖</p>
        <textarea className="paste" rows={4} value={text} onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => { if ((e.ctrlKey || e.metaKey) && e.key === 'Enter' && text.trim()) { e.preventDefault(); add(); } }}
          placeholder="貼上藍圖碼或整段攻略文字（Ctrl+Enter 加入清單）" aria-label="藍圖碼或攻略文字" spellCheck={false} />
        <div className="row">
          <button className="btn" onClick={add} disabled={!text.trim()}>加入清單</button>
          {navigator.clipboard?.readText && <button className="btn" onClick={addFromClip}>從剪貼簿加入</button>}
          {list.length > 0 && <button className="btn" onClick={clearAll}>清空</button>}
          {cleared?.length > 0 && list.length === 0 && <button className="btn" onClick={restoreCleared}>復原已清空（{cleared.length}）</button>}
          <button className="btn primary" onClick={start} disabled={!state?.ready || !list.length || wrong > 0 || starting || running}>
            {running ? 'MaaEnd 匯入中…' : `匯入到遊戲（${list.length}）`}
          </button>
        </div>
        <p className="card-meta">只能匯入你伺服器的碼（亞服和歐美服也不通用）。先開好遊戲並進入世界。MaaEnd 會用滑鼠鍵盤操作遊戲約幾分鐘，途中不要動滑鼠；開始時會跳出系統管理員權限詢問。MaaEnd 是第三方工具，風險自負。</p>
        {state && !state.ready && <div className="warn-box">{state.reason}</div>}
        {error && <div className="warn-box">{error}</div>}
        {wrong > 0 && <div className="warn-box"><div>清單裡有 {wrong} 個藍圖碼是其他伺服器的，請按旁邊的「轉換」換成你的伺服器，或移除它們。</div><button className="btn small" onClick={() => onConvertAll(wrongItems, state.region)}>全部轉換（{wrong}）</button></div>}
        {result && (result.state === 'done' ? <div className="card-meta" role="status">{DONE}</div> : <div className="warn-box">{NOT_DONE}</div>)}
        <div className="bp-list">
          {list.map((x) => (
            <div key={x.code} className="bp-item">
              <span className="bp-label">{x.label || '（沒有名稱）'}</span>
              <code className="bp-code">{x.code}</code>
              <span className="bp-acts">
                <button className={`btn small ${copied === x.code ? 'primary' : ''}`} onClick={() => copyCode(x.code)}>{copied === x.code ? '已複製' : '複製'}</button>
                {isWrong(x.code) && <button className="btn small" onClick={() => onConvert(x.code, x.code.startsWith('EF01') ? 'cn' : 'asia')}>轉換</button>}
                <button className="btn small" onClick={() => remove(x.code)}>移除</button>
              </span>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}

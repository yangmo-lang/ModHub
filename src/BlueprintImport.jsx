import React, { useEffect, useMemo, useRef, useState } from 'react';
import { api, errText } from './common.jsx';
import { addToList, loadList, moveItem, parseItems, renameItem, saveList, subscribeImportList } from './lib/importList.js';
import { addSaved, guessRegion, loadSaved, removeSaved, subscribeSaved } from './lib/blueprintSaved.js';
import { convertQueue } from './lib/convertQueue.js';

const DONE = 'MaaEnd 已跑完匯入，請到遊戲的共享藍圖確認';
const NOT_DONE = 'MaaEnd 沒有跑完匯入，請到遊戲的共享藍圖確認，或打開 MaaEnd 看紀錄';

/** 把清單裡的藍圖碼交給 MaaEnd 貼進遊戲 */
export default function BlueprintImport({ showToast, modeSwitch, onConvert, onConvertAll }) {
  const [list, setList] = useState(loadList);
  const [cleared, setCleared] = useState(null); // 清空前的備份，誤點可一鍵復原
  const [copied, setCopied] = useState('');
  const copyTimer = useRef(null);
  useEffect(() => () => clearTimeout(copyTimer.current), []);
  const [text, setText] = useState('');
  const [state, setState] = useState(null); // { running, region, ready, reason, last }
  const [result, setResult] = useState(null); // { state, count }
  const [starting, setStarting] = useState(false);
  const [error, setError] = useState('');
  const [editingCode, setEditingCode] = useState('');
  const [editingLabel, setEditingLabel] = useState('');
  const [dragIdx, setDragIdx] = useState(-1);
  const [overIdx, setOverIdx] = useState(-1);
  const [savedCodes, setSavedCodes] = useState(() => new Set(loadSaved().map((x) => x.code)));

  const copyCode = (code) => {
    navigator.clipboard?.writeText(code).then(() => {
      setCopied(code);
      clearTimeout(copyTimer.current);
      copyTimer.current = setTimeout(() => setCopied((c) => (c === code ? '' : c)), 1500);
    }).catch(() => {});
  };

  const copyAllCodes = async () => {
    if (!list.length) return;
    try {
      await navigator.clipboard?.writeText(list.map((x) => `${x.label ? `[${x.label}] ` : ''}${x.code}`).join('\n'));
      showToast(`已複製 ${list.length} 組藍圖碼`);
    } catch (e) { showToast(`複製失敗：${errText(e)}`, 'error'); }
  };

  useEffect(() => {
    let alive = true;
    const off = api.onMeImport((r) => { setResult(r); setState((s) => s && { ...s, running: false }); });
    api.meImportState()
      .then((s) => { if (!alive) return; setState(s); if (s.last) setResult(s.last); })
      .catch((e) => { if (alive) setError(errText(e)); });
    // 照提示去開過 MaaEnd 再回來：重新看一次準備好了沒、是哪一服
    const again = () => { api.meImportState().then((s) => { if (alive) setState(s); }).catch(() => {}); };
    window.addEventListener('focus', again);
    return () => { alive = false; off?.(); window.removeEventListener('focus', again); };
  }, []);

  // 排隊轉換或其他分頁異動清單時即時同步
  useEffect(() => convertQueue.subscribe(() => setList(loadList())), []);
  useEffect(() => subscribeImportList(setList), []);
  useEffect(() => subscribeSaved((items) => setSavedCodes(new Set(items.map((x) => x.code)))), []);

  const parsedPreview = useMemo(() => (text.trim() ? parseItems(text) : []), [text]);
  const existingSet = useMemo(() => new Set(list.map((x) => x.code)), [list]);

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

  const removeWrong = () => {
    if (!wrong) return;
    setList(saveList(list.filter((x) => !isWrong(x.code))));
    showToast(`已移除 ${wrong} 個異服藍圖碼`);
  };

  const startEdit = (x) => {
    setEditingCode(x.code);
    setEditingLabel(x.label || '');
  };
  const commitEdit = () => {
    if (!editingCode) return;
    setList(renameItem(editingCode, editingLabel));
    setEditingCode('');
    setEditingLabel('');
  };
  const cancelEdit = () => {
    setEditingCode('');
    setEditingLabel('');
  };

  const toggleSave = (x) => {
    if (savedCodes.has(x.code)) {
      removeSaved(x.code);
      showToast('已從個人收藏移除');
    } else {
      const r = addSaved({ code: x.code, label: x.label, region: guessRegion(x.code) });
      if (r.full) showToast('個人收藏已滿（最多 200 個）', 'error');
      else showToast('已加入個人藍圖收藏');
    }
  };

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
        {text.trim() && (
          <div className="bp-paste-preview" aria-live="polite">
            {parsedPreview.length === 0 ? (
              <span className="card-meta">尚未辨識到藍圖碼（請確認為 EF01 或 EFO01 開頭）</span>
            ) : (() => {
              const cnCount = parsedPreview.filter((x) => x.code.startsWith('EF01')).length;
              const globalCount = parsedPreview.length - cnCount;
              const dupCount = parsedPreview.filter((x) => existingSet.has(x.code)).length;
              return (
                <>
                  <span className="card-meta">
                    辨識到 <b>{parsedPreview.length}</b> 組藍圖碼（國服 {cnCount} · 國際服 {globalCount}{dupCount > 0 ? ` · 已在清單 ${dupCount}` : ''}）
                  </span>
                  <div className="bp-preview-chips">
                    {parsedPreview.slice(0, 6).map((x) => (
                      <span key={x.code} className={`bp-site-badge ${existingSet.has(x.code) ? 'muted' : ''}`}>
                        <span translate="no">{x.label || x.code.slice(0, 12)}</span>
                      </span>
                    ))}
                    {parsedPreview.length > 6 && <span className="card-meta">…等 {parsedPreview.length} 組</span>}
                  </div>
                </>
              );
            })()}
          </div>
        )}
        <div className="row">
          <button className="btn" onClick={add} disabled={!text.trim()}>加入清單</button>
          {navigator.clipboard?.readText && <button className="btn" onClick={addFromClip}>從剪貼簿加入</button>}
          {list.length > 0 && <button className="btn ghost" onClick={copyAllCodes} title="複製清單裡所有藍圖碼">📋 複製全部碼</button>}
          {list.length > 0 && <button className="btn" onClick={clearAll}>清空</button>}
          {cleared?.length > 0 && list.length === 0 && <button className="btn" onClick={restoreCleared}>復原已清空（{cleared.length}）</button>}
          <button className="btn primary" onClick={start} disabled={!state?.ready || !list.length || wrong > 0 || starting || running}>
            {running ? 'MaaEnd 匯入中…' : `匯入到遊戲（${list.length}）`}
          </button>
        </div>
        <p className="card-meta">只能匯入你伺服器的碼（亞服和歐美服也不通用）。先開好遊戲並進入世界。MaaEnd 會用滑鼠鍵盤操作遊戲約幾分鐘，途中不要動滑鼠；開始時會跳出系統管理員權限詢問。點擊名稱可改名，也可以拖曳或用 ↑↓ 調整匯入順序。MaaEnd 是第三方工具，風險自負。</p>
        {state && !state.ready && <div className="warn-box">{state.reason}</div>}
        {error && <div className="warn-box">{error}</div>}
        {wrong > 0 && (
          <div className="warn-box">
            <div>清單裡有 {wrong} 個藍圖碼是其他伺服器的，請按旁邊的「轉換」換成你的伺服器，或移除它們。</div>
            <div className="row" style={{ gap: 6, marginTop: 6 }}>
              <button className="btn small" onClick={() => onConvertAll(wrongItems, state.region)}>全部轉換（{wrong}）</button>
              <button className="btn small ghost" onClick={removeWrong}>移除異服碼（{wrong}）</button>
            </div>
          </div>
        )}
        {result && (result.state === 'done' ? <div className="card-meta" role="status">{DONE}</div> : <div className="warn-box">{NOT_DONE}</div>)}
        <div className="bp-list">
          {list.map((x, idx) => (
            <div
              key={x.code}
              className={`bp-item ${dragIdx === idx ? 'bp-dragging' : ''} ${overIdx === idx && dragIdx !== idx ? 'bp-drag-over' : ''}`}
              draggable={editingCode !== x.code}
              onDragStart={() => setDragIdx(idx)}
              onDragOver={(e) => { e.preventDefault(); if (overIdx !== idx) setOverIdx(idx); }}
              onDragLeave={() => { if (overIdx === idx) setOverIdx(-1); }}
              onDrop={(e) => {
                e.preventDefault();
                if (dragIdx >= 0 && dragIdx !== idx) setList(moveItem(dragIdx, idx));
                setDragIdx(-1);
                setOverIdx(-1);
              }}
              onDragEnd={() => { setDragIdx(-1); setOverIdx(-1); }}
            >
              {editingCode === x.code ? (
                <input
                  className="bp-inline-edit"
                  value={editingLabel}
                  onChange={(e) => setEditingLabel(e.target.value)}
                  onBlur={commitEdit}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') { e.preventDefault(); commitEdit(); }
                    else if (e.key === 'Escape') { e.preventDefault(); cancelEdit(); }
                  }}
                  placeholder="輸入藍圖名稱（Enter 儲存）"
                  aria-label="編輯藍圖名稱"
                  autoFocus
                />
              ) : (
                <button
                  type="button"
                  className="bp-label bp-label-btn"
                  onClick={() => startEdit(x)}
                  title="點擊修改名稱"
                >
                  {x.label ? <span translate="no">{x.label}</span> : '（沒有名稱，點此命名）'}
                </button>
              )}
              <code className="bp-code">{x.code}</code>
              <span className="bp-acts">
                <button className="btn small ghost" disabled={idx === 0} onClick={() => setList(moveItem(idx, idx - 1))} title="上移" aria-label="上移">↑</button>
                <button className="btn small ghost" disabled={idx === list.length - 1} onClick={() => setList(moveItem(idx, idx + 1))} title="下移" aria-label="下移">↓</button>
                <button className="btn small" onClick={() => toggleSave(x)} aria-pressed={savedCodes.has(x.code)} title={savedCodes.has(x.code) ? '取消個人收藏' : '加入個人收藏'}>{savedCodes.has(x.code) ? '★' : '☆'}</button>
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

// 總覽的「依序執行自動每日」：順序、關機排最後、定時、監看都在主程序（electron/daily-chain.cjs），這裡只負責設定、挑要跑哪幾套與顯示進度
import React, { useCallback, useEffect, useRef, useState } from 'react';
import { api, errText, TimePresets } from './common.jsx';
import { sameGameDay } from './lib/gameDay.js';
import { CHAIN_SETTINGS_EVENT, takeGotoChain } from './lib/gotoChain.js';

const TOOL = { SRMI: 'm7a', ZZMI: 'od', EFMI: 'me' };
const GAME_OF = { m7a: 'SRMI', od: 'ZZMI', me: 'EFMI' };
const NAME = { m7a: '星鐵', od: '絕區零', me: '終末地' };

/** 依序執行的狀態；視窗重建或重新整理後用 chainStatus 接回 */
export function useDailyChain() {
  const [chain, setChain] = useState(null);
  useEffect(() => {
    let live = true;
    let pushed = false; // 事件比查詢結果新
    const off = api.onDailyChain?.((s) => { pushed = true; setChain(s); });
    Promise.resolve(api.dailyChainStatus?.()).then((s) => { if (live && !pushed && s) setChain(s); }).catch(() => {});
    return () => { live = false; off?.(); };
  }, []);
  return [chain, setChain];
}

/** 今天已經全部成功：不用再跑 */
function succeededToday(r) {
  return Boolean(r && sameGameDay(r.startedAt) && !r.running && !r.none && !r.fail && !r.notrun);
}

function confirmText(plan, skipped) {
  return [
    `依序執行：${plan.order.map((t) => t.label).join(' → ')}`,
    skipped.length ? `今天已經成功、這次跳過：${skipped.join('、')}` : '',
    '',
    '執行期間工具會控制滑鼠和鍵盤，請不要使用電腦。',
    '沒有設定「免確認啟動」的話，每一套開始時可能跳系統管理員詢問，沒人按就會跳過那一套。',
    plan.odClose ? '絕區零也設定了跑完關機類動作：這次改成只關閉遊戲（不改你存的設定）。' : '',
    plan.power ? `最後的${plan.power.label}跑完會執行：${plan.power.text}。` : '',
  ].filter((l, i) => l || i === 2).join('\n');
}

/** 清單上每一套今天的狀態 */
function todayState(tool, game, chain) {
  if (chain?.running && chain.current === tool.id) return { text: '執行中' };
  if (!tool.ready) return { text: '找不到工具或還沒設定好，到時間會跳過', bad: true };
  const r = game?.daily?.result;
  if (r?.running) return { text: '執行中' };
  if (!r || !sameGameDay(r.startedAt)) return { text: '今天還沒跑' };
  if (succeededToday(r)) return { text: '今天已成功' };
  return { text: r.none ? '今天沒有執行紀錄' : '今天沒有全部成功', bad: true };
}

/** 排序、勾選、定時。cfg 來自主程序的 chain.config()；save(patch) 存設定後重讀 */
function ChainSettings({ cfg, games, chain, save, onOpenDaily }) {
  const rows = useRef(null);
  const moved = useRef(null);
  const order = cfg.tools.map((t) => t.id);
  const gameOf = (id) => games.find((g) => TOOL[g.id] === id);
  const label = (id) => NAME[id];
  const readyCount = cfg.tools.filter((t) => t.ready).length;
  const picked = cfg.tools.filter((t) => t.ready && !t.skip).map((t) => t.id);

  // 移動後焦點留在同一套上（移到頭尾時那顆按鈕會不能按，改停在另一顆），鍵盤才能連續調整
  useEffect(() => {
    const m = moved.current;
    if (!m) return;
    moved.current = null;
    const buttons = [...rows.current.querySelectorAll(`[data-tool="${m.id}"] button[data-dir]`)];
    (buttons.find((b) => b.dataset.dir === m.dir && !b.disabled) || buttons.find((b) => !b.disabled))?.focus();
  });
  const move = (i, step, dir) => {
    const next = [...order];
    [next[i], next[i + step]] = [next[i + step], next[i]];
    moved.current = { id: order[i], dir };
    save({ chainOrder: next.join(',') });
  };
  const toggle = (id, on) => save({ chainSkip: cfg.tools.filter((t) => (t.id === id ? !on : t.skip)).map((t) => t.id).join(',') });

  return (
    <div className="chain-panel" id="chain-panel" role="group" aria-label="依序執行的順序與定時">
      <p className="card-meta">前一套跑完才會開下一套，不用自己估時間；ModHub 要開著（可縮在系統匣）。</p>
      <ol className="chain-list" ref={rows}>
        {cfg.tools.map((t, i) => {
          const st = todayState(t, gameOf(t.id), chain);
          return (
            <li key={t.id} data-tool={t.id}>
              <span className="chain-no">{i + 1}.</span>
              <button type="button" className="btn small" data-dir="up" disabled={i === 0} onClick={() => move(i, -1, 'up')} aria-label={`${t.label}往前`} title="往前">▲</button>
              <button type="button" className="btn small" data-dir="down" disabled={i === cfg.tools.length - 1} onClick={() => move(i, 1, 'down')} aria-label={`${t.label}往後`} title="往後">▼</button>
              <label className="check"><input type="checkbox" checked={!t.skip} onChange={(e) => toggle(t.id, e.target.checked)} />{t.label}<span className="chain-tool">{gameOf(t.id)?.daily?.tool}</span></label>
              <span className={st.bad ? 'error-text' : 'card-meta'}>{st.text}</span>
              {onOpenDaily && GAME_OF[t.id] && <button type="button" className="link" onClick={() => onOpenDaily(GAME_OF[t.id])}>調整任務</button>}
              {!t.skip && t.power && <span className="card-meta warn-text">跑完會{t.power}：因為會{t.power}，實際排在最後</span>}
            </li>
          );
        })}
      </ol>
      {cfg.run.join() !== picked.filter((id) => cfg.run.includes(id)).join() && <p className="card-meta">實際順序：{cfg.run.map(label).join(' → ')}{cfg.odClose ? '（絕區零這次只關閉遊戲）' : ''}</p>}
      {cfg.skipped.map((s) => <p key={s.id} className="card-meta warn-text">{label(s.id)}不會執行：{s.message}</p>)}
      {readyCount === 1 && <p className="card-meta">目前只有一套可用；其他工具設定好後，會照上面的順序接著跑。</p>}
      {!picked.length && <p className="card-meta warn-text">沒有勾選可用的工具，到時間不會執行任何一套。</p>}
      <div className="chain-time">
        <label className="check"><input type="checkbox" checked={cfg.enabled} onChange={(e) => (e.target.checked ? save({ chainScheduleEnabled: true, chainScheduleTime: cfg.time }) : save({ chainScheduleEnabled: false }))} />每天自動依序執行</label>
        <input type="time" className="od-time" aria-label="依序執行開始時間" value={cfg.time} onChange={(e) => e.target.value && save({ chainScheduleTime: e.target.value })} />
        <TimePresets value={cfg.time} disabled={!cfg.enabled} onPick={(v) => save({ chainScheduleTime: v })} />
        {cfg.enabled && cfg.next && <span className="card-meta">下一次執行：{cfg.next.day === 'today' ? '今天' : '明天'} {cfg.next.time}</span>}
      </div>
      <p className="card-meta">{cfg.enabled ? '有勾選的工具，自己的定時先暫停（設定保留，關掉這裡就恢復）。' : '開啟後，有勾選的工具自己的定時會暫停；今天這個時間已過的話，從明天開始。'}{chain?.running ? '正在執行的這一次不受影響。' : ''}</p>
      {cfg.powerNote?.next.length > 0 && <p className="card-meta warn-text">跑完會{cfg.powerNote.power}，之後的{cfg.powerNote.next.join('、')}定時就不會執行；把它也勾進上面的清單就會排好。</p>}
      {cfg.powerNote?.catchUp && <p className="card-meta warn-text">當天補跑時，跑完也會{cfg.powerNote.power}。</p>}
      {cfg.enabled && !cfg.openAtLogin && (
        <p className="card-meta warn-text">重新開機後要先打開 ModHub，定時才會執行。<button type="button" className="link" onClick={() => save({ openAtLogin: true })}>開機時自動啟動 ModHub</button></p>
      )}
    </div>
  );
}

export default function DailyChain({ games, chain, setChain, showToast, onChanged, onOpenDaily }) {
  const [asking, setAsking] = useState(false);
  const [cfg, setCfg] = useState(null);
  const [open, setOpen] = useState(false);
  const toggleRef = useRef(null);
  const wantFocus = useRef(false);
  const all = games.filter((g) => TOOL[g.id] && g.daily?.ready);
  const running = Boolean(chain?.running);
  const info = (g) => cfg?.tools.find((t) => t.id === TOOL[g.id]);
  // 手動按鈕和定時用同一份順序與勾選
  const place = (g) => (cfg ? cfg.tools.findIndex((t) => t.id === TOOL[g.id]) : 0);
  const ready = all.filter((g) => !info(g)?.skip).sort((a, b) => place(a) - place(b));

  const mounted = useRef(true);
  const cfgSeq = useRef(0);
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);
  const loadCfg = useCallback(() => {
    const seq = ++cfgSeq.current;
    return Promise.resolve(api.dailyChainConfig?.())
      .then((c) => { if (mounted.current && seq === cfgSeq.current && c?.tools) setCfg(c); })
      .catch((e) => { if (mounted.current && seq === cfgSeq.current) showToast?.(errText(e), 'error'); });
  }, [showToast]);
  useEffect(() => { loadCfg(); }, [games, running, loadCfg]);
  useEffect(() => {
    const show = () => { takeGotoChain(); setOpen(true); wantFocus.current = true; };
    if (takeGotoChain()) show();
    window.addEventListener(CHAIN_SETTINGS_EVENT, show);
    return () => window.removeEventListener(CHAIN_SETTINGS_EVENT, show);
  }, []);
  useEffect(() => {
    if (!wantFocus.current || !open || !cfg || !toggleRef.current) return;
    wantFocus.current = false;
    toggleRef.current.scrollIntoView?.({ block: 'nearest' });
    toggleRef.current.focus();
  });

  if (!running && !all.length) return null;

  const save = async (patch) => {
    // 先改畫面：時間欄打到一半不能被舊值蓋掉，換順序後焦點也要馬上跟著走
    setCfg((c) => {
      const next = { ...c };
      if (patch.chainScheduleTime) next.time = patch.chainScheduleTime;
      if ('chainScheduleEnabled' in patch) next.enabled = patch.chainScheduleEnabled;
      if (patch.chainOrder) next.tools = patch.chainOrder.split(',').map((id) => c.tools.find((t) => t.id === id));
      if (patch.chainSkip !== undefined) next.tools = next.tools.map((t) => ({ ...t, skip: patch.chainSkip.split(',').includes(t.id) }));
      return next;
    });
    try {
      await api.saveSettings(patch);
      onChanged?.(); // 總覽重讀後 games 換新，連帶重讀 cfg
    } catch (e) {
      showToast?.(errText(e), 'error');
    }
    await loadCfg();
  };

  const start = async () => {
    setAsking(true);
    try {
      let todo = ready.filter((g) => !succeededToday(g.daily.result));
      if (!todo.length) {
        if (!window.confirm('今天的自動每日都跑成功了，要全部再跑一次嗎？')) return;
        todo = ready;
      }
      const ids = todo.map((g) => TOOL[g.id]);
      const plan = await api.dailyChainPlan(ids);
      const skipped = ready.filter((g) => !todo.includes(g)).map((g) => NAME[TOOL[g.id]]);
      if (!window.confirm(confirmText(plan, skipped))) return;
      setChain(await api.dailyChainStart(ids));
    } catch (e) {
      showToast?.(errText(e), 'error');
    } finally {
      setAsking(false);
    }
  };
  const stop = async () => {
    try { setChain(await api.dailyChainStop()); } catch (e) { showToast?.(errText(e), 'error'); }
  };

  return (
    <div className="ov-todo" role="region" aria-label="依序執行自動每日">
      <b>自動每日</b>
      {running ? (
        <>
          <span className="card-meta">
            {chain.current ? `依序執行中：${NAME[chain.current]}` : '依序執行中：等上一套結束'}
            {chain.queue.length ? ` · 接下來 ${chain.queue.map((id) => NAME[id]).join('、')}` : ''}
          </span>
          <button type="button" className="btn small" disabled={chain.stopping} onClick={stop}>{chain.stopping ? '跑完這個就會停' : '跑完這個就停'}</button>
        </>
      ) : ready.length >= 2 && (
        <button type="button" className="btn small" disabled={asking} onClick={start} title={`一套跑完才開下一套：${ready.map((g) => NAME[TOOL[g.id]]).join('、')}`}>▶ 依序執行自動每日</button>
      )}
      {cfg && (
        <button type="button" ref={toggleRef} className="btn small" aria-expanded={open} aria-controls="chain-panel" onClick={() => setOpen((v) => !v)}>排序與定時 {open ? '▴' : '▾'}</button>
      )}
      {cfg?.enabled && !open && cfg.next && <span className="card-meta ov-on">下一次：{cfg.next.day === 'today' ? '今天' : '明天'} {cfg.next.time}</span>}
      {running
        ? chain.done.map((d) => <span key={d.id} className={d.state === 'ok' ? 'card-meta' : 'error-text'}>{d.text}</span>)
        : chain?.attention && sameGameDay(chain.at) && <span className="error-text">{chain.summary}</span>}
      {open && cfg && <ChainSettings cfg={cfg} games={games} chain={chain} save={save} onOpenDaily={onOpenDaily} />}
    </div>
  );
}

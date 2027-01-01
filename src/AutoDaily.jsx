import React, { useEffect, useRef, useState } from 'react';
import useOdReload from './useOdReload.js';
import { api, errText, GearButton, MoveButtons, TimePresets } from './common.jsx';
import useAutomationTool from './useAutomationTool.js';
import OneDragonTasks from './OneDragonTasks.jsx';
import ElevatedSettings from './Elevated.jsx';
import OneDragonSettingsForm from './OneDragonSettingsForm.jsx';
import DailyResult from './DailyResult.jsx';
import { FromPlanner } from './FarmLink.jsx';
import ScheduleNote from './ScheduleNote.jsx';
import OverlayHint from './OverlayHint.jsx';

/** 絕區零一條龍（第三方工具 OneDragon）：資料夾、跑完動作、帳號實例、定時；改了就直接存 */
const OD_AFTER = [['close', '關閉遊戲'], ['none', '不動作'], ['shutdown', '關閉遊戲並關機（60 秒後）'], ['sleep', '關閉遊戲並睡眠'], ['hibernate', '關閉遊戲並休眠']];
export function OneDragonSettings({ onRun, onReopen = onRun, starting = false, onFound, compact = false }) {
  const [st, setSt] = useState(null);
  const [loadErr, setLoadErr] = useState('');
  const [msg, setMsg] = useState('');
  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState(null);
  const [savedKey, setSavedKey] = useState(''); // 免確認啟動要看的設定（已經存檔的值，不是正在打的字）
  const mounted = useRef(true);
  const refreshSeq = useRef(0);
  const refresh = () => {
    const seq = ++refreshSeq.current;
    return api.odStatus()
      .then((s) => {
        if (!mounted.current || seq !== refreshSeq.current) return;
        setLoadErr('');
        setSt(s);
        setSavedKey(`${s.odAfter}|${s.odInstance}|${s.found}`);
      })
      .catch((e) => {
        if (!mounted.current || seq !== refreshSeq.current) return;
        setLoadErr(errText(e));
      });
  };
  const found = st?.found;
  useEffect(() => { onFound?.(found || ''); }, [found]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    mounted.current = true;
    refresh();
    const off = api.onOdProgress(setProgress);
    return () => { mounted.current = false; off?.(); };
  }, []);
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
  if (!st) {
    return loadErr
      ? <div className="update-settings od-settings"><div className="error-text">{loadErr}</div><button className="btn small" onClick={refresh}>重試</button></div>
      : null;
  }
  const download = async () => {
    setBusy(true);
    setMsg('');
    try {
      const r = await api.odDownloadInstaller();
      if (!r.cancelled) setMsg(`已下載到 ${r.path}，請自己雙擊安裝（需要系統管理員權限），裝好後在上面選資料夾。`);
    } catch (e) { setMsg(errText(e)); } finally { setBusy(false); }
  };
  if (compact && st.found) {
    const sched = st.odScheduleEnabled ? `定時 ${st.odScheduleTime || ''}` : '未定時';
    const warnText = st.zhtw?.outdated ? '繁中外掛需更新' : '';
    return (
      <div className="update-settings od-settings">
        <div className="row" style={{ alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
          <span className="card-meta">✓ OneDragon · {sched}</span>
          {warnText && <span className="badge manual">{warnText}</span>}
        </div>
        {st.lastResult && <DailyResult tool="od" result={st.lastResult} onRefresh={refresh} onRerun={({ reopen }) => (reopen ? onReopen() : onRun())} rerunDisabled={starting} refreshOnFocus />}
        {msg && <div className="card-meta">{msg}</div>}
      </div>
    );
  }
  return (
    <div className="update-settings od-settings">
      <b>絕區零一條龍（OneDragon）</b>
      <span className="card-meta">
        由第三方工具 <button className="link" onClick={() => api.openExternal(st.pages.github)}>ZenlessZoneZero-OneDragon</button>（GPL-3.0）執行每日任務；
        ModHub 只負責啟動。它會模擬操作遊戲，可能違反遊戲條款，風險自負。<OverlayHint game="絕區零" button="一條龍" />
      </span>
      <div className="row">
        <input value={st.odRoot} placeholder={st.found ? `自動找到：${st.found}` : 'OneDragon 資料夾（含 OneDragon-Launcher.exe 或 OneDragon-RuntimeLauncher.exe）'} onChange={(e) => setSt({ ...st, odRoot: e.target.value })} onBlur={() => save({ odRoot: st.odRoot.trim() })} onKeyDown={(e) => { if (e.key === 'Enter' && !e.nativeEvent.isComposing) e.currentTarget.blur(); }} />
        <button className="btn" onClick={async () => { const p = await api.pickFolder(); if (p) save({ odRoot: p }); }}>瀏覽</button>
      </div>
      {st.found
        ? <span className="card-meta">✓ {st.exe}</span>
        : (
          <div className="row">
            <span className="card-meta">{st.configuredButMissing ? '這個資料夾裡找不到 OneDragon-Launcher.exe 或 OneDragon-RuntimeLauncher.exe' : '還沒找到 OneDragon'}</span>
            <button className="btn small" disabled={busy} onClick={download}>{busy ? (progress?.total ? `下載中 ${Math.round((progress.received / progress.total) * 100)}%` : '下載中…') : '下載官方安裝程式'}</button>
            <button className="link" onClick={() => api.openExternal(st.pages.home)}>官方網站</button>
          </div>
        )}
      <div className="row">
        <label className="inline">跑完之後
          <select className="sel" value={st.odAfter} onChange={(e) => save({ odAfter: e.target.value })}>
            {OD_AFTER.map(([k, l]) => <option key={k} value={k}>{l}</option>)}
          </select>
        </label>
        <label className="inline">開遊戲
          <select className="sel fit" value={st.odLaunchVia} onChange={(e) => save({ odLaunchVia: e.target.value })} title="Epic 版請選 XXMI：OneDragon 直接執行遊戲 exe 時少了 Epic 啟動參數，遊戲會自己關掉">
            <option value="xxmi">ModHub 先透過 XXMI 開（載入 MOD）</option>
            <option value="onedragon">交給 OneDragon 開</option>
          </select>
        </label>
        <label className="inline">帳號實例
          <input className="od-inst" value={st.odInstance} placeholder="全部" onChange={(e) => setSt({ ...st, odInstance: e.target.value })} onKeyDown={(e) => { if (e.key === 'Enter' && !e.nativeEvent.isComposing) e.currentTarget.blur(); }} onBlur={() => {
            const v = st.odInstance.replace(/，/g, ',').replace(/\s/g, '');
            if (v && !/^\d+(,\d+)*$/.test(v)) { setMsg('帳號實例要填編號，多個用逗號分隔，例如 1,2；這次的輸入沒有儲存'); refresh(); return; }
            setMsg('');
            save({ odInstance: v });
          }} title="OneDragon 的帳號實例編號，多個用英文逗號分隔，例如 1,2；留空 = OneDragon 的預設" />
          {st.gamePath?.instances?.length > 1 && (() => {
            const picked = new Set(String(st.odInstance || '').split(',').map((x) => x.trim()).filter(Boolean));
            const toggleInst = (n) => {
              const id = String(n);
              const next = new Set(picked);
              if (next.has(id)) next.delete(id); else next.add(id);
              const v = [...next].sort((a, b) => Number(a) - Number(b)).join(',');
              setMsg('');
              save({ odInstance: v });
            };
            return (
              <span className="time-presets" role="group" aria-label="快速選取帳號實例">
                {st.gamePath.instances.map((i) => (
                  <button key={i.idx} type="button" className={`time-chip ${picked.has(String(i.idx)) ? 'active' : ''}`}
                    onClick={() => toggleInst(i.idx)} title={`切換實例 ${i.idx}`}>#{i.idx}</button>
                ))}
              </span>
            );
          })()}
        </label>
      </div>
      <div className="row">
        <label className="check"><input type="checkbox" checked={Boolean(st.odScheduleEnabled)} disabled={Boolean(st.takeover)} onChange={(e) => save({ odScheduleEnabled: e.target.checked })} />每天定時執行</label>
        <input type="time" className="od-time" value={st.odScheduleTime} disabled={!st.odScheduleEnabled || Boolean(st.takeover)} onChange={(e) => e.target.value && save({ odScheduleTime: e.target.value })} />
        <TimePresets value={st.odScheduleTime} disabled={!st.odScheduleEnabled || Boolean(st.takeover)} onPick={(v) => save({ odScheduleTime: v })} />
        <ScheduleNote st={st} enabled={st.odScheduleEnabled} lastRunDate={st.odLastRunDate} save={save} />
      </div>
      {st.found && st.gamePath && (() => {
        const missing = st.gamePath.instances.filter((i) => !i.path);
        return (
          <div className="row od-zhtw">
            <b>遊戲路徑</b>
            {missing.length === 0
              ? <span className="card-meta">✓ {[...new Set(st.gamePath.instances.map((i) => i.path))].join('、')}</span>
              : st.gamePath.exe
                ? <span className="card-meta">OneDragon 還沒設定遊戲路徑（實例 {missing.map((i) => i.idx).join('、')}）；執行一條龍前 ModHub 會自動填入 {st.gamePath.exe}</span>
                : <span className="error-text">OneDragon 還沒設定遊戲路徑，ModHub 也找不到 ZenlessZoneZero.exe（請到「設定」確認 XXMI 資料夾，或在 OneDragon 的「帳戶管理 → 遊戲路徑」設定）</span>}
          </div>
        );
      })()}
      {st.found && st.gamePath && (() => {
        const { guess, labels, instances } = st.gamePath;
        const L = (r) => labels[r] || r;
        const unset = instances.filter((i) => i.region == null);
        const isCn = (r) => r === 'cn' || r === 'cn_b';
        // 已設定、但國服 / 國際服和遊戲本身不符（OneDragon 會找錯視窗標題）
        const wrong = guess.region ? instances.filter((i) => i.region != null && isCn(i.region || 'cn') !== isCn(guess.region)) : [];
        return (
          <div className="row od-zhtw">
            <b>遊戲區服</b>
            {unset.length > 0
              ? (guess.region
                ? <span className="card-meta">OneDragon 還沒設定區服（實例 {unset.map((i) => i.idx).join('、')}，它會當成國服而找不到國際服的遊戲視窗）；執行一條龍前 ModHub 會自動設為 {L(guess.region)}（依 {guess.source === 'config.ini' ? '遊戲的 config.ini' : guess.source === '預設' ? '遊戲是國際服，抽卡紀錄沒有 UID，預設港澳台服' : `遊戲是國際服，抽卡紀錄 ${guess.source}`}）</span>
                : <span className="error-text">OneDragon 還沒設定區服（會當成國服），ModHub 也判斷不出遊戲是國服還是國際服；國際服請在 OneDragon 的「帳戶管理」設定區服，否則它找不到遊戲視窗</span>)
              : <span className="card-meta">✓ {[...new Set(instances.map((i) => L(i.region)))].join('、')}</span>}
            {wrong.length > 0 && <span className="error-text">實例 {wrong.map((i) => i.idx).join('、')} 的區服是 {L(wrong[0].region)}，但遊戲是{isCn(guess.region) ? '國服' : '國際服'}：OneDragon 會找不到遊戲視窗，請在 OneDragon 的「帳戶管理」改成正確的區服</span>}
          </div>
        );
      })()}
      {st.found && (
        <div className="row od-zhtw">
          <b>繁體中文遊戲畫面</b>
          {st.zhtw?.installed
            ? <span className="card-meta">✓ 已安裝支援外掛{st.zhtw.outdated ? '（有新版）' : ''}；遊戲文字用繁體中文即可</span>
            : <span className="card-meta">OneDragon 只認簡體中文 / 英文畫面。遊戲文字是繁體中文時，安裝 ModHub 的支援外掛（把辨識到的繁體字轉成簡體再比對）</span>}
          {(!st.zhtw?.installed || st.zhtw.outdated) && (
            <button className="btn small" disabled={busy} onClick={async () => {
              setBusy(true);
              try { setSt(await api.odZhtwInstall()); setMsg('已安裝繁體中文支援，下次啟動 OneDragon 生效'); } catch (e) { setMsg(errText(e)); } finally { setBusy(false); }
            }}>{st.zhtw?.installed ? '更新外掛' : '安裝外掛'}</button>
          )}
          {st.zhtw?.installed && (
            <button className="link" disabled={busy} onClick={async () => {
              setBusy(true);
              try { setSt(await api.odZhtwRemove()); setMsg('已把外掛移到資源回收筒，下次啟動 OneDragon 生效'); } catch (e) { setMsg(errText(e)); } finally { setBusy(false); }
            }}>移除</button>
          )}
        </div>
      )}
      <DailyResult tool="od" result={st.lastResult} onRefresh={refresh} onRerun={({ reopen }) => (reopen ? onReopen() : onRun())} rerunDisabled={starting} refreshOnFocus />
      {st.found && <ElevatedSettings compact key={savedKey} />}
      {msg && <div className="card-meta">{msg}</div>}
    </div>
  );
}


/** 離開次數欄位：清空或沒改就還原、不存；存不進去也還原 */
async function commitTimes(e, old, min, max, onChange) {
  const el = e.target;
  const typed = el.value.trim() === '' ? NaN : Math.round(Number(el.value));
  const n = Math.max(min, Math.min(max, typed));
  if (Number.isFinite(n) && typed !== old && n !== old && await onChange(n)) return;
  el.value = old;
}
const BATTERY = '合成电池'; // 不是副本，沒有編隊和自動戰鬥

/** 計畫細項：卡片數（實戰模擬室）、Buff / 等級（惡名狩獵）、預備編隊、自動戰鬥（遊戲內配隊時）、已完成次數 */
function PlanDetail({ p, cfg, busy, onChange }) {
  const opt = (list) => list.map(([v, l]) => <option key={String(v)} value={String(v)}>{l}</option>);
  const isNh = p.category_name === '恶名狩猎';
  const fights = p.category_name !== BATTERY;
  return (
    <div className="od-plan-detail">
      {p.category_name === '实战模拟室' && (
        <label className="inline">卡片數
          <select className="sel" value={String(p.card_num)} disabled={busy} onChange={(e) => onChange({ card_num: e.target.value })}>{opt(cfg.choices.card_num)}</select>
        </label>
      )}
      {isNh && (
        <label className="inline">等級
          <select className="sel" value={String(p.level)} disabled={busy} onChange={(e) => onChange({ level: e.target.value })}>{opt(cfg.choices.level)}</select>
        </label>
      )}
      {isNh && (
        <label className="inline">Buff
          <select className="sel" value={String(p.notorious_hunt_buff_num)} disabled={busy} onChange={(e) => onChange({ notorious_hunt_buff_num: Number(e.target.value) })}>{opt(cfg.choices.notorious_hunt_buff_num)}</select>
        </label>
      )}
      {fights && (
        <label className="inline">預備編隊
          <select className="sel" value={String(p.predefined_team_idx)} disabled={busy} onChange={(e) => onChange({ predefined_team_idx: Number(e.target.value) })}>
            <option value="-1">遊戲內配隊</option>
            {(cfg.teams || []).map((t) => <option key={t.value} value={String(t.value)}>{t.label}</option>)}
          </select>
        </label>
      )}
      {fights && p.predefined_team_idx === -1 && (
        <label className="inline">自動戰鬥
          <select className="sel" value={p.auto_battle_config} disabled={busy} onChange={(e) => onChange({ auto_battle_config: e.target.value })}>
            {!(cfg.autoBattle || []).includes(p.auto_battle_config) && <option value={p.auto_battle_config}>{cfg.labels[p.auto_battle_config] || p.auto_battle_config}</option>}
            {(cfg.autoBattle || []).map((a) => <option key={a} value={a}>{cfg.labels[a] || a}</option>)}
          </select>
        </label>
      )}
      <label className="inline">已完成
        <input type="number" min="0" max={p.plan_times} className="od-times" defaultValue={p.run_times} disabled={busy} key={`${p.plan_id}-${p.run_times}`}
          onKeyDown={(e) => { if (e.key === 'Enter') e.currentTarget.blur(); }}
          onBlur={(e) => commitTimes(e, p.run_times, 0, p.plan_times, (run_times) => onChange({ run_times }))} /> / {p.plan_times}
      </label>
    </div>
  );
}

/** 在（可能更新過的）清單裡找同一個計畫；舊設定檔裡的計畫沒有編號，用位置找。已經不在了回傳 -1 */
const findPlan = (list, p, i) => (p.plan_id ? list.findIndex((x) => x.plan_id === p.plan_id) : list[i]?.plan_id || list[i]?.mission_type_name !== p.mission_type_name ? -1 : i);

/** 體力刷本 / 惡名狩獵：副本計畫（依序執行；每筆可設次數與細項） */
export function ChargePlanEditor({ idx, appId = 'charge_plan' }) {
  const [cfg, setCfg] = useState(null);
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  const [open, setOpen] = useState(null);
  const nh = appId === 'notorious_hunt';
  const [draft, setDraft] = useState({ category: nh ? '恶名狩猎' : '', type: '', mission: '', times: 1 });
  const seq = useRef(0); // 較早送出的讀取比較晚回來時不能蓋掉新的
  const saving = useRef(false);
  const steps = useRef(new Map()); // ＋ / − 還沒寫進設定檔的次數：計畫 → { times, timer, save, sent }
  const line = useRef(Promise.resolve()); // 一次只寫一筆：每次都是讀最新的清單再整份寫回，同時寫會互相蓋掉
  const writing = useRef(0);
  const scope = `${idx}|${appId}`;
  const scopeNow = useRef(scope);
  scopeNow.current = scope;
  // 離開或換帳號實例：還在等的馬上寫，不能丟掉
  useEffect(() => {
    const map = steps.current;
    return () => { for (const [pid, s] of [...map]) { clearTimeout(s.timer); map.delete(pid); if (!s.sent) s.save(); } };
  }, [scope]);
  const load = () => {
    const n = ++seq.current;
    api.odAppConfig(idx, appId).then((c) => { if (n === seq.current) setCfg(c); }).catch((e) => { if (n === seq.current) setErr(errText(e)); });
  };
  useEffect(load, [idx, appId]);
  const root = useOdReload(load, saving);
  if (err && !cfg) return <div className="error-text">{err}</div>;
  if (!cfg) return <div className="card-meta">讀取中…</div>;
  const L = (s) => (s ? cfg.labels[s] || s : '');
  // 掉落物（OneDragon 資料裡有標註的才顯示：區域巡防的驅動盤套裝、實戰模擬室的產出）
  const withDrop = (name, drop) => (drop ? `${L(name)}（${L(drop)}）` : L(name));
  const dropOf = (p) => {
    const t = cfg.compendium.find((c) => c.category === p.category_name)?.types.find((x) => x.name === p.mission_type_name);
    return (p.mission_name && t?.drops?.[p.mission_name]) || t?.drop || '';
  };
  /**
   * 只把這次的改動套到檔案裡最新的清單：畫面上的可能是舊的，整份存回去會蓋掉 OneDragon 記的次數和在那邊改的計畫。
   * 沒改過的計畫不送已完成次數
   */
  const change = (fn) => {
    const here = () => scopeNow.current === scope; // 換到別的實例了：照樣寫，但不動畫面
    writing.current += 1;
    saving.current = true;
    setBusy(true);
    const job = line.current.then(() => write(fn, here));
    line.current = job;
    return job;
  };
  /** 伺服器回來的清單再套上還沒寫的次數，不然連按時數字會跳回去 */
  const withSteps = (c) => ({ ...c, plan_list: c.plan_list.map((x, k) => { const s = steps.current.get(x.plan_id || `idx:${k}`); return s ? { ...x, plan_times: s.times } : x; }) });
  const write = async (fn, here) => {
    if (here()) seq.current += 1;
    try {
      const fresh = await api.odAppConfig(idx, appId);
      const next = fn(fresh.plan_list);
      const got = next ? await api.odSetAppConfig(idx, appId, { plan_list: next.map((p) => (fresh.plan_list.includes(p) ? { ...p, run_times: undefined } : p)) }) : fresh;
      if (here()) { setCfg(withSteps(got)); setErr(''); }
      return true;
    } catch (e) { if (here()) setErr(errText(e)); return false; } finally {
      writing.current -= 1;
      if (!writing.current) { saving.current = steps.current.size > 0; setBusy(false); }
    }
  };
  /** 改一個計畫；patch 沒有 run_times 就不送次數 */
  const edit = (p, i, patch) => change((list) => {
    const at = findPlan(list, p, i);
    return at < 0 ? null : list.map((x, k) => (k === at ? { ...x, run_times: undefined, ...patch } : x));
  });
  /** 連續點 ＋ / − 時先更新畫面，防抖 300ms 後一次寫入設定檔，避免連按卡頓 */
  const stepTimes = (p, i, pid, nextVal) => {
    clearTimeout(steps.current.get(pid)?.timer);
    const step = { times: nextVal, sent: false, save: () => edit(p, i, { plan_times: nextVal }) };
    step.timer = setTimeout(async () => {
      step.sent = true;
      await step.save();
      // 寫完才放掉：排在前面的那筆回來時，才不會把數字蓋回舊的。中間又按過就留著新的
      if (steps.current.get(pid) === step) steps.current.delete(pid);
      saving.current = writing.current > 0 || steps.current.size > 0;
    }, 300);
    steps.current.set(pid, step);
    saving.current = true; // 等著寫的時候不要重讀
    setCfg((cur) => (cur ? withSteps(cur) : cur));
  };
  const remove = (p, i) => change((list) => { const at = findPlan(list, p, i); return at < 0 ? null : list.filter((_, k) => k !== at); });
  const duplicate = (p, i) => change((list) => {
    const at = findPlan(list, p, i);
    if (at < 0) return null;
    const copy = { ...list[at], plan_id: '', run_times: 0 };
    const next = [...list];
    next.splice(at + 1, 0, copy);
    return next;
  });
  const resetDoneAll = () => change((list) => list.map((x) => ({ ...x, run_times: 0 })));
  const plans = cfg.plan_list;
  const hasDone = plans.some((p) => (Number(p.run_times) || 0) > 0);
  const cat = cfg.compendium.find((c) => c.category === draft.category);
  const type = cat?.types.find((t) => t.name === draft.type);
  const canAdd = cat && (!cat.types.length || (type && (!type.missions.length || draft.mission)));
  const move = (i, d) => change((list) => {
    const at = findPlan(list, plans[i], i);
    if (at < 0 || !list[at + d]) return null;
    const n = [...list];
    [n[at], n[at + d]] = [n[at + d], n[at]];
    return n;
  });
  return (
    <div ref={root} className="od-detail">
      <div className="row plan-head-row">
        <b>{nh ? '惡名狩獵計畫' : '副本計畫'}</b>
        {hasDone && <button type="button" className="link" disabled={busy} onClick={resetDoneAll} title="把所有計畫的已完成次數歸零">重設已完成次數</button>}
      </div>
      {plans.length === 0 && <div className="card-meta">還沒有計畫：在下面選要刷的{nh ? '目標' : '副本'}後按「新增」。</div>}
      {plans.map((p, i) => {
        const done = Number(p.run_times) || 0;
        const goal = Number(p.plan_times) || 1;
        const pid = p.plan_id || `idx:${i}`;
        return (
        <React.Fragment key={pid}>
          <div className="od-plan">
            <span className="od-plan-name">
              {[...new Set([nh ? null : p.category_name, p.mission_type_name, p.mission_name].filter(Boolean))].map(L).join(' / ')}
              <span className={`plan-prog ${done >= goal ? 'done' : ''}`} title={`已完成 ${done} / ${goal} 次`}>{done}/{goal}</span>
              {dropOf(p) && <small className="od-drop">掉落：{L(dropOf(p))}</small>}
            </span>
            <span className="step-btns">
              <button type="button" className="icon-btn" disabled={goal <= 1} onClick={() => stepTimes(p, i, pid, Math.max(1, goal - 1))} title="減少 1 次" aria-label="減少 1 次">−</button>
              <label className="inline">次數
                <input type="number" min="1" max="999" className="od-times" defaultValue={p.plan_times} disabled={busy} key={`${pid}-${p.plan_times}`}
                  onKeyDown={(e) => { if (e.key === 'Enter') e.currentTarget.blur(); }}
                  onBlur={(e) => commitTimes(e, p.plan_times, 1, 999, (plan_times) => edit(p, i, { plan_times }))} />
              </label>
              <button type="button" className="icon-btn" disabled={goal >= 999} onClick={() => stepTimes(p, i, pid, Math.min(999, goal + 1))} title="增加 1 次" aria-label="增加 1 次">＋</button>
            </span>
            <span className="od-move">
              <button type="button" className="icon-btn" disabled={busy} onClick={() => duplicate(p, i)} title="複製這個計畫" aria-label="複製這個計畫">⧉</button>
              <GearButton open={open === pid} onClick={() => setOpen(open === pid ? null : pid)} title="編隊、自動戰鬥、卡片數等細項" />
              <MoveButtons index={i} count={plans.length} disabled={busy} onMove={move} />
              <button type="button" className="icon-btn danger" disabled={busy} onClick={() => remove(p, i)} title="刪除這個計畫" aria-label="刪除這個計畫">✕</button>
            </span>
          </div>
          {open === pid && <PlanDetail p={p} cfg={cfg} busy={busy} onChange={(patch) => edit(p, i, patch)} />}
        </React.Fragment>
        );
      })}
      <div className="od-plan add">
        {!nh && (
          <select className="sel" value={draft.category} onChange={(e) => setDraft({ ...draft, category: e.target.value, type: '', mission: '' })}>
            <option value="">選分類…</option>
            {cfg.compendium.map((c) => <option key={c.category} value={c.category}>{L(c.category)}</option>)}
          </select>
        )}
        {cat?.types.length > 0 && (
          <select className="sel" value={draft.type} onChange={(e) => { const only = cat.types.find((t) => t.name === e.target.value)?.missions; setDraft({ ...draft, type: e.target.value, mission: only?.length === 1 ? only[0] : '' }); }}>
            <option value="">選{cat.category === '实战模拟室' ? '類型' : '目標'}…</option>
            {cat.types.map((t) => <option key={t.name} value={t.name}>{withDrop(t.name, t.drop)}</option>)}
          </select>
        )}
        {type?.missions.length > 0 && (
          <select className="sel" value={draft.mission} onChange={(e) => setDraft({ ...draft, mission: e.target.value })}>
            <option value="">選副本…</option>
            {type.missions.map((m) => <option key={m} value={m}>{withDrop(m, type.drops?.[m])}</option>)}
          </select>
        )}
        <label className="inline">次數 <input type="number" min="1" max="999" className="od-times" value={draft.times} onChange={(e) => setDraft({ ...draft, times: e.target.value })} /></label>
        <button className="btn small" disabled={!canAdd || busy} onClick={async () => {
          const times = Math.max(1, Math.min(999, Math.round(Number(draft.times) || 1)));
          const plan = { category_name: draft.category, mission_type_name: draft.type, mission_name: type?.missions.length ? draft.mission : null, plan_times: times };
          if (await change((list) => [...list, plan])) setDraft({ ...draft, mission: type?.missions.length === 1 ? draft.mission : '', times: 1 });
        }}>新增</button>
      </div>
      {err && <div className="error-text">{err}</div>}
      <span className="card-meta">依序刷完每個計畫的次數後換下一個；按 ⚙ 調整編隊、自動戰鬥{nh ? '、等級、Buff' : '、卡片數'}與已完成次數。</span>
    </div>
  );
}

// 有細項設定的任務：一般欄位用 OneDragonSettingsForm；體力刷本 / 惡名狩獵另外有計畫清單
const SETTINGS_APPS = new Set(['random_play', 'coffee', 'daily_signin', 'charge_plan', 'notorious_hunt', 'drive_disc_dismantle', 'intel_board', 'life_on_line',
  'hollow_eval_speed', 'lost_void', 'withered_domain', 'suibian_temple', 'world_patrol', 'shiyu_defense', 'redemption_code']);
const PLAN_APPS = new Set(['charge_plan', 'notorious_hunt']);

function TaskDetail({ idx, appId }) {
  return (
    <>
      <OneDragonSettingsForm idx={idx} appId={appId} />
      {PLAN_APPS.has(appId) && <ChargePlanEditor idx={idx} appId={appId} />}
    </>
  );
}

/** 主畫面「絕區零 → 自動每日」：OneDragon 設定、任務勾選與順序、各任務的設定 */
const STAGE = { retry: '準備自動重跑…', closing: '關閉遊戲…', launching: '透過 XXMI 開遊戲…', waiting: '等遊戲開好…', onedragon: '啟動 OneDragon…' };
const OD_TOOL = { onStage: 'onOdStage', run: 'odRun' }; // 狀態與設定由 OneDragonSettings 自己讀

const COMPACT_OD_KEY = 'modhub.daily.compact.od';
export default function AutoDaily({ showToast, onOpenPlanner }) {
  const { stage, starting, run, runAction } = useAutomationTool(OD_TOOL);
  const [found, setFound] = useState(''); // 換了 OneDragon 資料夾，任務清單要重讀
  const [compactEnv, setCompactEnvState] = useState(() => { try { return localStorage.getItem(COMPACT_OD_KEY) === '1'; } catch { return false; } });
  const toggleEnv = () => setCompactEnvState((v) => {
    const next = !v;
    try { localStorage.setItem(COMPACT_OD_KEY, next ? '1' : '0'); } catch {}
    return next;
  });
  return (
    <div className="autodaily">
      <header className="toolbar">
        <b className="ad-title">自動每日（OneDragon 一條龍）</b>
        <div className="spacer" />
        {stage && <span className="card-meta">{STAGE[stage] || stage}</span>}
        {found && (
          <>
            <button className="btn ghost" onClick={toggleEnv}>{compactEnv ? '展開環境設定' : '收合環境設定'}</button>
            {api.odOpenGui && <button className="btn" disabled={starting} onClick={() => api.odOpenGui().catch((e) => showToast?.(errText(e), 'error'))} title="開啟 OneDragon 主視窗編輯編隊、自動戰鬥或挑戰配置">開啟 OneDragon</button>}
          </>
        )}
        <button className="btn primary" disabled={starting} onClick={run}>{starting ? '啟動中…' : '▶ 執行一條龍'}</button>
      </header>
      <div className="ad-body">
        <OneDragonSettings onRun={run} onReopen={() => runAction(() => api.odRerun())} starting={starting} onFound={setFound} compact={Boolean(found && compactEnv)} />
        <div className="update-settings">
          {found && <FromPlanner onClick={onOpenPlanner} />}
          <OneDragonTasks key={found} detail={(t, idx) => (SETTINGS_APPS.has(t.id) ? <TaskDetail idx={idx} appId={t.id} /> : null)} />
        </div>
      </div>
    </div>
  );
}

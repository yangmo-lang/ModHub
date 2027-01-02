import { locale } from './i18n/index.js';
import React, { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { errText } from './lib/errText.js';
import { addToList, loadList, parseItems, subscribeImportList } from './lib/importList.js';
import { addSaved, guessRegion, loadSaved, subscribeSaved } from './lib/blueprintSaved.js';
import { removeWithUndo } from './lib/savedUndo.js';
import { BATCH, convertQueue, pending } from './lib/convertQueue.js';

const api = () => window.modhub;
const fmt = (t) => (t ? new Date(t).toLocaleString(locale()) : '');
const PAGE_URL = 'https://blueprint.akedata.wiki/';
export const REGIONS = [['cn', '國服'], ['asia', '亞服'], ['eu', '歐美服']];
const regionName = (k) => REGIONS.find(([key]) => key === k)?.[1] || k;
const STATUS = { queued: '排隊中', running: '進行中', succeeded: '已完成', failed: '失敗' };
const PREF_KEY = 'modhub.bpconv.route';
const prefix = (r) => (r === 'cn' ? 'EF01' : 'EFO01');
const isDone = (j) => j && j.status !== 'queued' && j.status !== 'running';

/** 送出前檢查（主程序也會再檢查一次） */
export function checkInput(source, target, code) {
  if (source === target) return '來源與目標要選不同的伺服器。';
  const c = code.trim();
  if (!c) return '請貼上來源伺服器的藍圖碼。';
  if (!/^[A-Za-z0-9]{1,64}$/.test(c) || c === prefix(source)) return '藍圖碼格式不對：只能有英文字母與數字。';
  if (!c.startsWith(prefix(source))) {
    const hint = c.startsWith('EFO01') ? '這個碼看起來是亞服或歐美服的。' : c.startsWith('EF01') ? '這個碼看起來是國服的。' : '';
    return `${regionName(source)}的藍圖碼應該以 ${prefix(source)} 開頭。${hint}`;
  }
  return '';
}

export function loadRoute() {
  try {
    const r = JSON.parse(localStorage.getItem(PREF_KEY) || '{}');
    const ok = (k) => REGIONS.some(([key]) => key === k);
    if (ok(r.source) && ok(r.target) && r.source !== r.target) return r;
  } catch { /* 用預設 */ }
  return { source: 'cn', target: 'asia' };
}

/** 一次貼了很多碼：挑多數那一邊（國服 / 國際服）的排隊，回傳 { items, route, skipped } */
export function queueFromPaste(found, route) {
  const cn = found.filter((x) => x.code.startsWith('EF01'));
  const intl = found.filter((x) => !x.code.startsWith('EF01'));
  const useCn = cn.length > intl.length || (cn.length === intl.length && found[0].code.startsWith('EF01'));
  const source = useCn ? 'cn' : route.source !== 'cn' ? route.source : 'asia';
  let target = route.target;
  if (useCn && target === 'cn') target = 'asia';
  if (!useCn && (route.source === 'cn' || target === source)) target = 'cn';
  return { items: useCn ? cn : intl, route: { source, target }, skipped: useCn ? intl.length : cn.length };
}

/** 終末地藍圖跨服轉換：呼叫 AKEBluePrint 的公開服務，在目標服產生新的藍圖碼 */
export default function BlueprintConvert({ showToast, modeSwitch, prefill }) {
  const queue = useSyncExternalStore(convertQueue.subscribe, convertQueue.get);
  const [route, setRoute] = useState(() => {
    if (!prefill?.code && convertQueue.get().items.length) return convertQueue.get().route;
    const r = loadRoute();
    if (!prefill || !REGIONS.some(([k]) => k === prefill.source)) return r;
    return { source: prefill.source, target: r.target !== prefill.source ? r.target : prefill.source === 'cn' ? 'asia' : 'cn' };
  });
  const [code, setCode] = useState(prefill?.code || '');
  const [formErr, setFormErr] = useState('');
  const [busy, setBusy] = useState('');
  const [accounts, setAccounts] = useState(null);
  const [job, setJob] = useState(null);
  const [preview, setPreview] = useState(null); // { req?, message, blueprint?, canConvert }
  const [history, setHistory] = useState([]);
  const [hq, setHq] = useState('');
  const [hStatus, setHStatus] = useState('all'); // 'all' | 'succeeded' | 'failed'
  const [hTarget, setHTarget] = useState('all'); // 'all' | 'cn' | 'asia' | 'eu'
  const [inImport, setInImport] = useState(() => new Set(loadList().map((x) => x.code)));
  const [inSaved, setInSaved] = useState(() => new Set(loadSaved().map((x) => x.code)));
  const [recent, setRecent] = useState(null);
  const [recentErr, setRecentErr] = useState('');
  const [copied, setCopied] = useState('');
  useEffect(() => subscribeImportList((list) => setInImport(new Set(list.map((x) => x.code)))), []);
  useEffect(() => subscribeSaved((list) => setInSaved(new Set(list.map((x) => x.code)))), []);
  const timer = useRef(null);
  const previewToken = useRef(0);
  const watching = useRef(null); // 正在追進度的任務 id（同時只追一個）
  const viewing = useRef(null); // 進度卡片目前顯示的任務 id：看舊紀錄時，追蹤中的任務不能把畫面搶回去
  const alive = useRef(true);

  // 換了藍圖碼或伺服器，舊的預覽就收掉：留著的話「轉換到…」按下去轉的是舊的那張
  const dropPreview = () => { previewToken.current++; setPreview((p) => (p?.req ? null : p)); };
  const setR = (next) => { setRoute(next); localStorage.setItem(PREF_KEY, JSON.stringify(next)); setFormErr(''); dropPreview(); convertQueue.setRoute(next); };
  const loadStatus = () => api().bpConvStatus().then(setAccounts).catch(() => setAccounts(null));
  const loadHistory = () => api().bpConvHistory().then((h) => alive.current && setHistory(h || [])).catch(() => {});

  const follow = (j) => {
    if (!alive.current || !j) return;
    clearTimeout(timer.current);
    watching.current = j.id;
    viewing.current = j.id;
    setJob(j);
    update(j);
  };
  const update = (j) => {
    if (viewing.current === j.id) setJob(j);
    if (isDone(j)) {
      watching.current = null;
      loadHistory();
      loadStatus();
      if (j.status === 'succeeded') showToast(`轉換完成：${regionName(j.target)}的藍圖碼已產生`);
      return;
    }
    poll(j, 0);
  };
  // 查進度偶爾失敗（斷線、服務忙）很常見：先自動重試幾次，不要一次就停止追蹤
  const poll = (j, fails) => {
    timer.current = setTimeout(async () => {
      // 回應回來時可能已經改追別的任務或被移除了：舊的結果丟掉
      const stale = () => !alive.current || watching.current !== j.id;
      try { const next = await api().bpConvJob(j.id); if (!stale()) update(next); } catch (e) {
        if (stale()) return;
        const again = fails < 4;
        setJob((cur) => (cur?.id === j.id ? { ...cur, progress: `${errText(e)}（${again ? '自動重試中' : '可以在下面的紀錄裡按「更新」再查一次'}）` } : cur));
        if (again) poll(j, fails + 1);
        else watching.current = null;
      }
    }, 3000 * (fails + 1));
  };

  const followRef = useRef(null);
  followRef.current = follow;

  useEffect(() => {
    alive.current = true;
    loadStatus();
    (async () => {
      const h = await api().bpConvHistory().catch(() => []);
      if (!alive.current) return;
      setHistory(h || []);
      // 上次離開時還沒跑完的任務，接著追
      const unfinished = (h || []).find((x) => !isDone(x));
      // 排隊轉換自己在查進度，不要重複查
      if (unfinished && !convertQueue.get().running) followRef.current(unfinished);
    })();
    return () => { alive.current = false; clearTimeout(timer.current); };
  }, []);

  // 排隊中每做完一個就更新紀錄；整輪結束時通知
  const finishedCount = queue.items.filter((x) => x.status === 'succeeded' || x.status === 'failed').length;
  const wasRunning = useRef(queue.running);
  useEffect(() => { if (finishedCount) { loadHistory(); loadStatus(); } }, [finishedCount]);
  useEffect(() => {
    if (wasRunning.current && !queue.running) showToast(queue.message);
    wasRunning.current = queue.running;
  }, [queue.running, queue.message, showToast]);

  const onPaste = (e) => {
    const text = e.clipboardData?.getData('text') || '';
    const found = parseItems(text);
    if (!found.length || (found.length === 1 && text.trim() === found[0].code)) return; // 只貼一個碼：照一般貼上
    e.preventDefault();
    if (found.length === 1) { onCode(found[0].code); return; }
    const next = queueFromPaste(found, route);
    const r = convertQueue.add(next.items, next.route);
    if (!r) { showToast('排隊轉換正在進行中，先等它做完或按「停止」', 'error'); return; }
    setR(next.route);
    if (r.dropped) showToast(`換了伺服器，之前排隊還沒轉的 ${r.dropped} 個已拿掉`, 'error');
    if (next.skipped) showToast(`國服和國際服的碼混在一起，只排了數量多的那一邊，略過 ${next.skipped} 個`, 'error');
  };
  const copyAll = () => copy(queue.items.filter((x) => x.output).map((x) => x.output).join('\n'));
  const addAll = () => addToList(showToast, queue.items.filter((x) => x.output).map((x) => ({ code: x.output, label: x.label || x.name })));

  const onCode = (v) => {
    setCode(v);
    setFormErr('');
    dropPreview();
    const c = v.trim();
    // 貼上的碼開頭和來源伺服器對不上時，自動改來源
    if (c.startsWith('EF01') && route.source !== 'cn') setR({ source: 'cn', target: route.target === 'cn' ? 'asia' : route.target });
    else if (c.startsWith('EFO01') && route.source === 'cn') setR({ source: route.target === 'cn' ? 'asia' : route.target, target: 'cn' });
  };
  const swap = () => setR({ source: route.target, target: route.source });
  const request = () => {
    const err = checkInput(route.source, route.target, code);
    setFormErr(err);
    return err ? null : { ...route, code: code.trim() };
  };

  const submit = async (req, { force = false } = {}) => {
    if (busy || convertQueue.get().running) return; // 一次只送一個
    if (!force) {
      const hit = history.find((h) => h.status === 'succeeded' && h.outputCode && h.source === req.source && h.target === req.target && h.inputCode === req.code);
      if (hit) {
        viewing.current = hit.id;
        setPreview(null);
        previewToken.current++;
        setJob({ ...hit, fromCache: true });
        showToast('本機已有此藍圖的轉換紀錄，已直接顯示結果');
        return;
      }
    }
    setBusy('submit');
    try {
      const j = await api().bpConvSubmit(req);
      setPreview(null);
      previewToken.current++;
      follow(j);
      loadHistory();
    } catch (e) {
      if (preview) setPreview((p) => p && { ...p, message: errText(e) });
      else setFormErr(errText(e));
    } finally { setBusy(''); }
  };

  const startPreview = async (req) => {
    const token = ++previewToken.current;
    setPreview({ req, message: '正在讀取來源藍圖…', canConvert: true });
    const live = () => alive.current && token === previewToken.current;
    try {
      const id = await api().bpConvStartPreview(req);
      for (let i = 0; i < 80 && live(); i++) {
        const r = await api().bpConvPreview(id);
        if (!live()) return;
        if (r.status === 'ready') { setPreview({ req, message: '', blueprint: r.blueprint, canConvert: true }); return; }
        if (r.status === 'failed') { setPreview({ req, message: r.error, canConvert: false }); return; }
        setPreview((p) => p && { ...p, message: r.progress || '正在讀取來源藍圖…' });
        await new Promise((ok) => setTimeout(ok, 1500));
      }
      if (live()) setPreview((p) => p && { ...p, message: '讀取預覽逾時，可以直接轉換或稍後再試。' });
    } catch (e) { if (live()) setPreview((p) => p && { ...p, message: errText(e) }); }
  };

  const jobPreview = async (j) => {
    const token = ++previewToken.current;
    setPreview({ message: '正在讀取藍圖…', canConvert: false, route: j });
    try {
      const bp = await api().bpConvJobPreview(j.id);
      if (token === previewToken.current && alive.current) setPreview({ message: '', blueprint: bp, canConvert: false, route: j });
    } catch (e) { if (token === previewToken.current && alive.current) setPreview((p) => p && { ...p, message: errText(e) }); }
  };

  const copy = async (text) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(text);
      showToast('已複製藍圖碼');
      setTimeout(() => setCopied((c) => (c === text ? '' : c)), 1500);
    } catch (e) { showToast(`複製失敗：${errText(e)}`, 'error'); }
  };
  const view = (h) => {
    if (!isDone(h) && watching.current !== h.id && !queue.running) { follow(h); return; } // 還沒完成、又沒在追的：接著查進度
    viewing.current = h.id;
    setJob(h);
  };
  const refreshOne = async (h) => {
    if (queue.running) return; // 進度看上面的排隊清單
    try { follow(await api().bpConvJob(h.id)); } catch (e) { showToast(errText(e), 'error'); loadHistory(); }
  };
  const forget = async (h) => {
    if (watching.current === h.id) { watching.current = null; clearTimeout(timer.current); }
    await api().bpConvForget(h.id).catch(() => {});
    if (job?.id === h.id) setJob(null);
    loadHistory();
  };
  const clearFailed = async () => {
    const failed = history.filter((h) => h.status === 'failed');
    if (!failed.length) return;
    await Promise.all(failed.map((h) => api().bpConvForget(h.id).catch(() => {})));
    if (job && failed.some((h) => h.id === job.id)) setJob(null);
    setHStatus((s) => (s === 'failed' ? 'all' : s));
    showToast(`已清除 ${failed.length} 筆失敗紀錄`);
    loadHistory();
  };
  const loadRecent = () => api().bpConvRecent().then((r) => { setRecent(r); setRecentErr(''); }).catch((e) => setRecentErr(errText(e)));

  const acct = accounts?.[route.target];
  const todo = Math.min(BATCH, pending(queue.items).length);
  const done = queue.items.filter((x) => x.status === 'succeeded').length;
  const started = queue.items.some((x) => x.status !== 'waiting');
  const stateName = (s) => (s === 'waiting' ? '等待中' : STATUS[s]);
  const CopyBtn = ({ text }) => (
    <button className={`btn small ${copied === text ? 'primary' : ''}`} onClick={() => copy(text)}>{copied === text ? '已複製' : '複製'}</button>
  );

  const AddBtn = ({ text, name }) => {
    const added = inImport.has(text);
    return (
      <button className={`btn small ${added ? 'ghost' : ''}`} onClick={() => addToList(showToast, [text], name)} title={added ? '已在「匯入遊戲」的清單中' : '加到「匯入遊戲」的清單'}>
        {added ? '✓ 已加入' : '＋匯入'}
      </button>
    );
  };

  const SaveBtn = ({ text, name, target }) => {
    const saved = inSaved.has(text);
    return (
      <button
        className="btn small"
        aria-pressed={saved}
        title={saved ? '取消個人收藏' : '加入個人收藏'}
        onClick={() => {
          if (saved) removeWithUndo(text, showToast);
          else {
            const r = addSaved({ code: text, label: name || '', tag: target ? `${regionName(target)}轉換` : '', region: guessRegion(text), server: target });
            if (r.full) showToast('個人收藏已滿（最多 200 個）', 'error');
            else showToast('已加入個人藍圖收藏');
          }
        }}
      >
        {saved ? '★' : '☆'}
      </button>
    );
  };

  return (
    <div className="blueprint">
      <header className="toolbar">
        {modeSwitch}
        <div className="spacer" />
        <button className="btn" onClick={() => api().openExternal(PAGE_URL)}>原網頁</button>
      </header>

      <div className="blueprint-body">
        <h2 className="bp-title">藍圖跨服轉換</h2>
        <p className="card-meta">國服、亞服、歐美服的藍圖碼不通用。貼上來源伺服器的藍圖碼，轉換服務會在目標伺服器重新分享這張藍圖，產生新的藍圖碼。新的碼要經過遊戲的分享審核，通常要等十幾秒到幾分鐘。</p>

        <div className="bpc-form">
          <label className="bpc-field">
            <span>來源</span>
            <select value={route.source} onChange={(e) => setR({ source: e.target.value, target: e.target.value === route.target ? route.source : route.target })} aria-label="來源伺服器">
              {REGIONS.map(([k, n]) => <option key={k} value={k}>{n}</option>)}
            </select>
          </label>
          <button className="btn small bpc-swap" onClick={swap} title="對調來源與目標">⇄</button>
          <label className="bpc-field">
            <span>目標</span>
            <select value={route.target} onChange={(e) => setR({ target: e.target.value, source: e.target.value === route.source ? route.target : route.source })} aria-label="目標伺服器">
              {REGIONS.map(([k, n]) => <option key={k} value={k}>{n}</option>)}
            </select>
          </label>
          <input
            className="bpc-code"
            value={code}
            onChange={(e) => onCode(e.target.value)}
            onPaste={onPaste}
            onKeyDown={(e) => {
              if (e.nativeEvent.isComposing || e.keyCode === 229) return;
              if (e.key === 'Enter' && !busy && !queue.running) { const r = request(); if (r) submit(r); }
            }}
            placeholder={`${prefix(route.source)}…，或貼上整段攻略`}
            aria-label={`${regionName(route.source)}藍圖碼`}
            spellCheck={false}
          />
          <button className="btn" disabled={!!busy} onClick={() => { const r = request(); if (r) startPreview(r); }}>預覽</button>
          <button className="btn primary" disabled={!!busy || queue.running} onClick={() => { const r = request(); if (r) submit(r); }}>{busy === 'submit' ? '送出中…' : '轉換'}</button>
        </div>
        {formErr && <div className="warn-box">{formErr}</div>}
        {acct && (
          <div className="card-meta">
            {regionName(route.target)}轉換帳號：可用 {acct.available} / {acct.total} 個{acct.frozen ? `，凍結 ${acct.frozen} 個` : ''}
            {acct.available === 0 && '。目前沒有可用帳號，送出後可能要排很久或失敗。'}
          </div>
        )}

        {queue.items.length > 0 && (
          <div className="bpc-card">
            <div className="bpc-row">
              <strong>排隊轉換 {regionName(queue.route.source)} → {regionName(queue.route.target)}</strong>
              <div className="spacer" />
              <span className="card-meta">完成 {done}／{queue.items.length}</span>
            </div>
            <div className="row">
              {queue.running
                ? <button className="btn small" onClick={() => convertQueue.stop()}>停止</button>
                : todo > 0 && <button className="btn primary small" disabled={!!busy || watching.current !== null} onClick={() => convertQueue.run()}>{started ? `繼續轉換（${todo}）` : `開始轉換（${todo}）`}</button>}
              {done > 0 && <button className="btn small" onClick={copyAll}>複製全部新碼</button>}
              {done > 0 && <button className="btn small" onClick={addAll}>全部加入匯入清單</button>}
              {!queue.running && <button className="btn small" onClick={() => convertQueue.clear()}>清除</button>}
            </div>
            <div className="card-meta">轉換服務是免費的，ModHub 一次只送一個，每次最多 10 個</div>
            {queue.message && <div className="card-meta" role="status">{queue.message}</div>}
            <div className="bp-list">
              {queue.items.map((x) => (
                <div key={x.code} className="bp-item">
                  <span className="bp-label">{x.label || x.name || '（沒有名稱）'}{(x.error || x.progress) && <><br /><small className="card-meta">{x.error || x.progress}</small></>}</span>
                  <code className="bp-code">{x.output || x.code}</code>
                  <span className="bp-acts">
                    <span className={`bpc-state ${x.status}`}>{stateName(x.status)}</span>
                    {x.output && <SaveBtn text={x.output} name={x.label || x.name} target={queue.route.target} />}
                    {x.output && <CopyBtn text={x.output} />}
                    {x.output && <AddBtn text={x.output} name={x.label || x.name} />}
                    {x.status !== 'running' && (
                      <button className="link danger" title="從排隊清單移除" aria-label={`移除 ${x.label || x.code}`} onClick={() => convertQueue.remove(x.code)}>✕</button>
                    )}
                  </span>
                </div>
              ))}
            </div>
          </div>
        )}

        {preview && (
          <div className="bpc-card">
            <div className="bpc-row">
              <strong>預覽</strong>
              <span className="card-meta">{regionName((preview.req || preview.route).source)} → {regionName((preview.req || preview.route).target)}</span>
              <div className="spacer" />
              <button className="link" onClick={() => { previewToken.current++; setPreview(null); }}>關閉</button>
            </div>
            {preview.blueprint && (
              <>
                <div className="bpc-name">{preview.blueprint.name || '（沒有名稱）'}</div>
                {preview.blueprint.desc && <div className="card-meta">{preview.blueprint.desc}</div>}
                <div className="card-meta">大小 {preview.blueprint.width} × {preview.blueprint.depth} · {preview.blueprint.nodes} 個設施</div>
              </>
            )}
            {preview.message && <div className="card-meta">{preview.message}</div>}
            {preview.req && preview.canConvert && (
              <div><button className="btn primary small" disabled={!!busy || queue.running} onClick={() => submit(preview.req)}>{busy === 'submit' ? '送出中…' : `轉換到${regionName(preview.req.target)}`}</button></div>
            )}
          </div>
        )}

        {job && (
          <div className="bpc-card">
            <div className="bpc-row">
              <strong>{regionName(job.source)} → {regionName(job.target)}</strong>
              <span className={`bpc-state ${job.status}`}>{STATUS[job.status] || job.status}</span>
              {job.fromCache && <span className="bp-site-badge">本機紀錄（免排隊）</span>}
              <div className="spacer" />
              {job.fromCache && job.inputCode && (
                <button className="link" disabled={!!busy || queue.running} onClick={() => submit({ source: job.source, target: job.target, code: job.inputCode }, { force: true })}>仍要重新轉換</button>
              )}
              {job.hasPreview && <button className="link" onClick={() => jobPreview(job)}>預覽</button>}
            </div>
            {job.name && <div className="bpc-name">{job.name}</div>}
            <div className="card-meta">{job.error ? `${job.error}${job.errorCode && !/^HTTP_/.test(job.errorCode) ? `（${job.errorCode}）` : ''}` : job.progress}</div>
            {job.outputCode && (
              <div className="bp-item">
                <span className="bp-label">{regionName(job.target)}藍圖碼</span>
                <code className="bp-code">{job.outputCode}</code>
                <span className="bp-acts">
                  <SaveBtn text={job.outputCode} name={job.name} target={job.target} />
                  <CopyBtn text={job.outputCode} />
                  <AddBtn text={job.outputCode} name={job.name} />
                </span>
              </div>
            )}
          </div>
        )}

        {(() => {
          const failedCount = history.filter((h) => h.status === 'failed').length;
          const okCount = history.filter((h) => h.status === 'succeeded').length;
          const targets = [...new Set(history.map((h) => h.target).filter(Boolean))];
          const needle = hq.trim().toLowerCase();
          const vis = history.filter((h) => {
            if (hStatus !== 'all' && h.status !== hStatus) return false;
            if (hTarget !== 'all' && h.target !== hTarget) return false;
            if (needle && ![h.name, h.outputCode, h.inputCode, regionName(h.source), regionName(h.target)].some((s) => s && String(s).toLowerCase().includes(needle))) return false;
            return true;
          });
          const addableHist = vis.filter((h) => h.outputCode && !inImport.has(h.outputCode));
          return (
            <>
              <div className="row" style={{ alignItems: 'center', marginTop: 16, flexWrap: 'wrap', gap: 8 }}>
                <h3 className="bp-section" style={{ margin: 0 }}>我的轉換紀錄{history.length ? `（${history.length}）` : ''}</h3>
                {((failedCount > 0 && okCount > 0) || (hStatus !== 'all' && history.length > 0)) && (
                  <div className="seg small">
                    <button className={hStatus === 'all' ? 'active' : ''} onClick={() => setHStatus('all')}>全部</button>
                    <button className={hStatus === 'succeeded' ? 'active' : ''} onClick={() => setHStatus('succeeded')}>成功 {okCount}</button>
                    <button className={hStatus === 'failed' ? 'active' : ''} onClick={() => setHStatus('failed')}>失敗 {failedCount}</button>
                  </div>
                )}
                {(targets.length >= 2 || (hTarget !== 'all' && history.length > 0)) && (
                  <div className="seg small">
                    <button className={hTarget === 'all' ? 'active' : ''} onClick={() => setHTarget('all')}>全部目標</button>
                    {REGIONS.filter(([k]) => targets.includes(k)).map(([k, n]) => (
                      <button key={k} className={hTarget === k ? 'active' : ''} onClick={() => setHTarget(k)}>{n}</button>
                    ))}
                  </div>
                )}
                {addableHist.length > 1 && (
                  <button className="btn small" onClick={() => addToList(showToast, addableHist.map((h) => ({ code: h.outputCode, label: h.name || '' })))}>
                    全部成功碼加入匯入（{addableHist.length}）
                  </button>
                )}
                {failedCount > 0 && (
                  <button className="link danger" onClick={clearFailed}>清除失敗（{failedCount}）</button>
                )}
                <span className="spacer" />
                {(history.length >= 4 || hq) && (
                  <input className="search" value={hq} onChange={(e) => setHq(e.target.value)} placeholder="搜尋名稱或藍圖碼…" aria-label="搜尋轉換紀錄" style={{ maxWidth: 220 }} />
                )}
              </div>
              {history.length === 0 ? <div className="card-meta">還沒有轉換過。紀錄只存在這台電腦。</div>
                : !vis.length ? <div className="card-meta">{needle ? `沒有符合「${hq.trim()}」的轉換紀錄` : '沒有符合篩選條件的轉換紀錄'}</div>
                : (
                  <div className="bp-list">
                    {vis.map((h) => (
                      <div key={h.id} className={`bpc-hist ${job?.id === h.id ? 'active' : ''}`}>
                        <div className="bpc-hist-info">
                          <div>
                            {regionName(h.source)} → {regionName(h.target)} · <span className={`bpc-state ${h.status}`}>{STATUS[h.status] || h.status}</span>
                            {h.name && <> · {h.name}</>}
                          </div>
                          {h.outputCode ? <code className="bp-code">{h.outputCode}</code> : h.error ? <div className="card-meta">{h.error}</div> : null}
                          <small className="card-meta">{fmt(h.createdAt)}</small>
                        </div>
                        <div className="bpc-hist-acts">
                          {h.outputCode && <SaveBtn text={h.outputCode} name={h.name} target={h.target} />}
                          {h.outputCode && <CopyBtn text={h.outputCode} />}
                          {h.outputCode && <AddBtn text={h.outputCode} name={h.name} />}
                          {h.status === 'failed' && h.inputCode && (
                            <button className="link" disabled={!!busy || queue.running} onClick={() => submit({ source: h.source, target: h.target, code: h.inputCode }, { force: true })}>↻ 重試</button>
                          )}
                          <button className="link" disabled={queue.running && !isDone(h)} onClick={() => (isDone(h) ? view(h) : refreshOne(h))}>{isDone(h) ? '查看' : '更新'}</button>
                          <button className="link danger" onClick={() => forget(h)}>移除</button>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
            </>
          );
        })()}

        <details className="bpc-recent" onToggle={(e) => { if (e.currentTarget.open && !recent) loadRecent(); }}>
          <summary>其他玩家最近轉換的藍圖</summary>
          {recentErr && <div className="warn-box">{recentErr}</div>}
          {recent && recent.length === 0 && <div className="card-meta">還沒有紀錄。</div>}
          {recent && (
            <div className="bp-list">
              {recent.map((r) => (
                <div key={r.code} className="bp-item">
                  <span className="bp-label">{r.name || '（沒有名稱）'}<br /><small className="card-meta">{regionName(r.target)} · {fmt(r.at)}</small></span>
                  <code className="bp-code">{r.code}</code>
                  <span className="bp-acts">
                    <SaveBtn text={r.code} name={r.name} target={r.target} />
                    <CopyBtn text={r.code} />
                    <AddBtn text={r.code} name={r.name} />
                  </span>
                </div>
              ))}
            </div>
          )}
        </details>

        <div className="bp-credit">
          轉換服務：<button className="link" onClick={() => api().openExternal(PAGE_URL)}>AKEBluePrint（blueprint.akedata.wiki）</button>，
          由該服務用自己在各伺服器的遊戲帳號讀取來源藍圖並在目標伺服器重新分享；ModHub 只呼叫它公開的轉換介面並顯示結果，
          藍圖碼與藍圖內容會送到該服務。服務帳號與伺服器的費用由作者負擔，覺得好用可以到原網頁贊助支持。遊戲相關內容版權屬上海鷹角網路。
        </div>
      </div>
    </div>
  );
}

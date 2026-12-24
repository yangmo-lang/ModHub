import React, { useEffect, useRef, useState } from 'react';

const api = () => window.modhub;
const errText = (e) => String(e?.message || e).replace(/^Error invoking remote method '[^']+': (Error: )?/, '');
const fmt = (t) => (t ? new Date(t).toLocaleString() : '');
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

function loadRoute() {
  try {
    const r = JSON.parse(localStorage.getItem(PREF_KEY) || '{}');
    const ok = (k) => REGIONS.some(([key]) => key === k);
    if (ok(r.source) && ok(r.target) && r.source !== r.target) return r;
  } catch { /* 用預設 */ }
  return { source: 'cn', target: 'asia' };
}

/** 終末地藍圖跨服轉換：呼叫 AKEBluePrint 的公開服務，在目標服產生新的藍圖碼 */
export default function BlueprintConvert({ showToast, modeSwitch, prefill }) {
  const [route, setRoute] = useState(() => {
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
  const [recent, setRecent] = useState(null);
  const [recentErr, setRecentErr] = useState('');
  const [copied, setCopied] = useState('');
  const timer = useRef(null);
  const previewToken = useRef(0);
  const watching = useRef(null); // 正在追進度的任務 id（同時只追一個）
  const viewing = useRef(null); // 進度卡片目前顯示的任務 id：看舊紀錄時，追蹤中的任務不能把畫面搶回去
  const alive = useRef(true);

  // 換了藍圖碼或伺服器，舊的預覽就收掉：留著的話「轉換到…」按下去轉的是舊的那張
  const dropPreview = () => { previewToken.current++; setPreview((p) => (p?.req ? null : p)); };
  const setR = (next) => { setRoute(next); localStorage.setItem(PREF_KEY, JSON.stringify(next)); setFormErr(''); dropPreview(); };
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
      }
    }, 3000 * (fails + 1));
  };

  useEffect(() => {
    alive.current = true;
    loadStatus();
    (async () => {
      const h = await api().bpConvHistory().catch(() => []);
      if (!alive.current) return;
      setHistory(h || []);
      // 上次離開時還沒跑完的任務，接著追
      const pending = (h || []).find((x) => !isDone(x));
      if (pending) follow(pending);
    })();
    return () => { alive.current = false; clearTimeout(timer.current); previewToken.current++; };
  }, []);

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

  const submit = async (req) => {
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
    if (!isDone(h) && watching.current !== h.id) { follow(h); return; } // 還沒完成、又沒在追的：接著查進度
    viewing.current = h.id;
    setJob(h);
  };
  const refreshOne = async (h) => {
    try { follow(await api().bpConvJob(h.id)); } catch (e) { showToast(errText(e), 'error'); loadHistory(); }
  };
  const forget = async (h) => {
    if (watching.current === h.id) { watching.current = null; clearTimeout(timer.current); }
    await api().bpConvForget(h.id).catch(() => {});
    if (job?.id === h.id) setJob(null);
    loadHistory();
  };
  const loadRecent = () => api().bpConvRecent().then((r) => { setRecent(r); setRecentErr(''); }).catch((e) => setRecentErr(errText(e)));

  const acct = accounts?.[route.target];
  const CopyBtn = ({ text }) => (
    <button className={`btn small ${copied === text ? 'primary' : ''}`} onClick={() => copy(text)}>{copied === text ? '已複製' : '複製'}</button>
  );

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
            onKeyDown={(e) => { if (e.key === 'Enter') { const r = request(); if (r) submit(r); } }}
            placeholder={`${regionName(route.source)}藍圖碼，${prefix(route.source)}…`}
            spellCheck={false}
          />
          <button className="btn" disabled={!!busy} onClick={() => { const r = request(); if (r) startPreview(r); }}>預覽</button>
          <button className="btn primary" disabled={!!busy} onClick={() => { const r = request(); if (r) submit(r); }}>{busy === 'submit' ? '送出中…' : '轉換'}</button>
        </div>
        {formErr && <div className="warn-box">{formErr}</div>}
        {acct && (
          <div className="card-meta">
            {regionName(route.target)}轉換帳號：可用 {acct.available} / {acct.total} 個{acct.frozen ? `，凍結 ${acct.frozen} 個` : ''}
            {acct.available === 0 && '。目前沒有可用帳號，送出後可能要排很久或失敗。'}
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
              <div><button className="btn primary small" disabled={!!busy} onClick={() => submit(preview.req)}>{busy === 'submit' ? '送出中…' : `轉換到${regionName(preview.req.target)}`}</button></div>
            )}
          </div>
        )}

        {job && (
          <div className="bpc-card">
            <div className="bpc-row">
              <strong>{regionName(job.source)} → {regionName(job.target)}</strong>
              <span className={`bpc-state ${job.status}`}>{STATUS[job.status] || job.status}</span>
              <div className="spacer" />
              {job.hasPreview && <button className="link" onClick={() => jobPreview(job)}>預覽</button>}
            </div>
            {job.name && <div className="bpc-name">{job.name}</div>}
            <div className="card-meta">{job.error ? `${job.error}${job.errorCode && !/^HTTP_/.test(job.errorCode) ? `（${job.errorCode}）` : ''}` : job.progress}</div>
            {job.outputCode && (
              <div className="bp-item">
                <span className="bp-label">{regionName(job.target)}藍圖碼</span>
                <code className="bp-code">{job.outputCode}</code>
                <CopyBtn text={job.outputCode} />
              </div>
            )}
          </div>
        )}

        <h3 className="bp-section">我的轉換紀錄</h3>
        {history.length === 0 ? <div className="card-meta">還沒有轉換過。紀錄只存在這台電腦。</div> : (
          <div className="bp-list">
            {history.map((h) => (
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
                  {h.outputCode && <CopyBtn text={h.outputCode} />}
                  <button className="link" onClick={() => (isDone(h) ? view(h) : refreshOne(h))}>{isDone(h) ? '查看' : '更新'}</button>
                  <button className="link danger" onClick={() => forget(h)}>移除</button>
                </div>
              </div>
            ))}
          </div>
        )}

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
                  <CopyBtn text={r.code} />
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

import React, { useEffect, useMemo, useRef, useState } from 'react';
import { fmtSize } from './common.jsx';
import { useDialog } from './lib/useDialog.js';
import { errText } from './lib/errText.js';
import { fixesNow } from './lib/fixLeftover.js';
import { useJobs } from './lib/jobsStore.js';

const api = window.modhub;
const STATUS = {
  queued: '等待中', downloading: '下載中', verifying: '校驗中', extracting: '解壓中', ready: '待安裝',
  installing: '安裝中', done: '已安裝', error: '失敗', cancelled: '已取消', paused: '已暫停',
};
const SOURCE = { gamebanana: 'GameBanana', nexus: 'Nexus', local: '本機檔案' };

const canResume = (j) => !j.needsLink && (j.status === 'paused' || (j.status === 'error' && j.resumable));

const ver = (v) => (v ? `（v${String(v).replace(/^v/i, '')}）` : '');
/** 「舊檔名 → 新檔名」：同一頁的造型常只差一個數字，要寫出來才看得出有沒有換錯 */
const fileChange = (from, j) => (from?.fileName ? `${from.fileName}${ver(from.version)} → ${j.fileName}${ver(j.meta?.version)}` : j.fileName);

/**
 * 可以不逐一確認、一次裝完的更新：取代同一個 MOD、位置照舊，而且沒有任何需要使用者選或看過的東西
 * （可執行檔、多個版本、裡面還有壓縮檔、看起來不像 MOD 的都要逐一確認）
 */
export function quickUpdates(jobs) {
  const list = jobs.filter((j) => {
    const a = j.analysis;
    // 上次沒裝成功的（遊戲開著、磁碟滿）也算：處理完可以再一次裝完
    return j.status === 'ready' && j.replacePath && a && !a.executables.length && !a.nestedArchives.length
      && a.variants.length <= 1 && !a.effFramework && (a.iniCount > 0 || a.effMod) && (j.replaceLoader !== 'eff' || a.effMod);
  });
  // 同一個舊版有兩份新檔在等：要裝哪一份讓使用者自己挑
  return list.filter((j) => jobs.filter((x) => x.status === 'ready' && x.replacePath === j.replacePath).length === 1);
}

const activeCount = (jobs) => jobs.filter((j) => !['done', 'cancelled'].includes(j.status)).length;

/** 清單開著沒：有新的工作（或一開始就有還沒做完的）才自動打開，使用者收起來之後不再彈出 */
export function useJobsOpen(jobs) {
  const [open, setOpen] = useState(false);
  const seen = useRef(new Set());
  useEffect(() => {
    const fresh = jobs.filter((j) => !seen.current.has(j.id));
    seen.current = new Set(jobs.map((j) => j.id));
    if (activeCount(fresh)) setOpen(true);
  }, [jobs]);
  return [open, setOpen];
}

/** 左側欄的「下載」按鈕：清單收起來時只剩它，不會浮在內容上擋住卡片的按鈕 */
export function JobsButton({ jobs: propJobs, open, onToggle }) {
  const storeJobs = useJobs();
  const jobs = propJobs ?? storeJobs;
  if (!jobs.length) return null;
  const active = activeCount(jobs);
  return <button className={`game settings-btn ${open ? 'on' : ''}`} aria-expanded={open} onClick={onToggle} title="下載 / 安裝清單">⇩ 下載{active ? <span className="tab-badge">{active}</span> : null}</button>;
}

/** 下載 / 安裝佇列（右下角），收起來時不佔畫面 */
export function JobsPanel({ jobs: propJobs, open, onClose, onInstall, onDismiss, onShowInstalled, gameNames }) {
  const storeJobs = useJobs();
  const jobs = propJobs ?? storeJobs;
  const [passwords, setPasswords] = useState({});
  const [bulk, setBulk] = useState({ busy: false, msg: '' });
  if (!jobs.length || !open) return null;
  const downloading = jobs.filter((j) => ['downloading', 'queued'].includes(j.status));
  const resumable = jobs.filter(canResume);
  const finished = jobs.filter((j) => ['done', 'cancelled'].includes(j.status));
  const failed = jobs.filter((j) => j.status === 'error');
  const canRetry = (j) => j.status === 'error' && !canResume(j) && !j.needPassword && j.source !== 'local' && Boolean(j.modId && j.fileId);
  const retryable = failed.filter(canRetry);
  const updates = quickUpdates(jobs);
  const installUpdates = async () => {
    const names = updates.slice(0, 10).map((j) => `・${j.title}\n　${fileChange(j.replaceFile, j)}`).join('\n') + (updates.length > 10 ? `\n…等 ${updates.length} 個` : '');
    if (!window.confirm(`一次安裝 ${updates.length} 個更新？\n${names}\n\n沿用原本的資料夾，舊版會備份到「設定 → 備份」。`)) return;
    setBulk({ busy: true, msg: '' });
    const failed = [];
    for (const j of updates) {
      try {
        await api.installJob(j.id, { replace: true, updateOnly: true, excludeExecutables: true, ...(j.replaceLoader === 'eff' ? { loader: 'eff' } : {}) });
      } catch (e) {
        failed.push(`${j.title}：${errText(e)}`);
      }
    }
    setBulk({ busy: false, msg: `已更新 ${updates.length - failed.length} 個（遊戲內按 F10 重新載入）${failed.length ? `；${failed.length} 個沒裝成功：${failed[0]}` : ''}` });
  };
  const active = activeCount(jobs);
  const trashableLocals = jobs.filter((j) => j.status === 'done' && j.source === 'local' && j.localPath && !j.localTrashed);
  const trashAllLocals = async () => {
    let ok = 0;
    let fail = '';
    for (const j of trashableLocals) {
      try { await api.trashLocalJob?.(j.id); ok++; } catch (e) { if (!fail) fail = errText(e); }
    }
    setBulk({ busy: false, msg: fail ? `已清 ${ok} 個原壓縮檔，部分失敗：${fail}` : `已將 ${ok} 個原壓縮檔移到資源回收筒` });
  };
  return (
    <div className="jobs open">
      <button className="jobs-head" onClick={onClose} title="收起來（左側欄的「下載」可以再打開）">
        下載 / 安裝 {active ? `（${active}）` : ''} <span>▾</span>
      </button>
      {(downloading.length > 1 || resumable.length > 1 || retryable.length > 1 || finished.length > 1 || failed.length > 1 || updates.length > 1 || trashableLocals.length > 1 || bulk.msg || bulk.busy) && (
        <div className="jobs-bulk">
          {updates.length > 1 && !bulk.busy && <button className="link" onClick={installUpdates}>全部安裝更新（{updates.length}）</button>}
          {bulk.busy && <span>安裝中…</span>}
          {downloading.length > 1 && <button className="link" onClick={() => downloading.forEach((j) => api.pauseJob(j.id))}>全部暫停</button>}
          {resumable.length > 1 && <button className="link" onClick={() => resumable.forEach((j) => api.resumeJob(j.id))}>全部繼續（{resumable.length}）</button>}
          {retryable.length > 1 && <button className="link" onClick={() => retryable.forEach((j) => api.retryJob?.(j.id))}>全部重試（{retryable.length}）</button>}
          {trashableLocals.length > 1 && <button className="link" onClick={trashAllLocals}>清原壓縮檔（{trashableLocals.length}）</button>}
          {finished.length > 1 && <button className="link" onClick={() => finished.forEach((j) => onDismiss(j))}>清除已完成（{finished.length}）</button>}
          {failed.length > 1 && <button className="link" onClick={() => failed.forEach((j) => onDismiss(j))}>清除失敗（{failed.length}）</button>}
          {bulk.msg && <span role="status">{bulk.msg}</span>}
        </div>
      )}
      <div className="jobs-list">
        {jobs.map((j) => {
          const pct = j.total ? Math.min(100, Math.round((j.received / j.total) * 100)) : 0;
          return (
            <div key={j.id} className={`job ${j.status}`}>
              <div className="job-title" translate="no" title={j.title}>{j.title}</div>
              <div className="job-sub">
                {gameNames[j.gameId]} · {SOURCE[j.source]} · {STATUS[j.status]}
                {['downloading', 'paused'].includes(j.status) || j.resumable ? ` ${pct}%（${fmtSize(j.received)} / ${fmtSize(j.total || 0)}）` : ''}
                {j.status === 'downloading' && j.retrying ? ` · 連線中斷，第 ${j.retrying} 次重新連線…` : ''}
              </div>
              {(['downloading', 'paused'].includes(j.status) || j.resumable) && <div className={`bar ${j.status !== 'downloading' ? 'paused' : ''}`}><span style={{ width: `${pct}%` }} /></div>}
              {j.note && <div className="job-sub">{j.note}</div>}
              {j.error && <div className="error-text">{j.error}</div>}
              {j.needPassword && (
                <form className="job-password" onSubmit={(e) => { e.preventDefault(); if (passwords[j.id]) api.unpackJob(j.id, { password: passwords[j.id] }); }}>
                  <input className="search" aria-label="壓縮檔密碼" placeholder="壓縮檔密碼" value={passwords[j.id] || ''} onChange={(e) => setPasswords((p) => ({ ...p, [j.id]: e.target.value }))} />
                  <button type="submit" className="btn small">解壓</button>
                </form>
              )}
              <div className="job-actions">
                {j.status === 'ready' && <button className="link" onClick={() => onInstall(j)}>安裝…</button>}
                {['downloading', 'queued'].includes(j.status) && <button className="link" onClick={() => api.pauseJob(j.id)}>暫停</button>}
                {j.needsLink && <button className="link" onClick={() => api.openExternal(j.pageUrl)}>開啟網頁</button>}
                {canResume(j) && <button className="link" onClick={() => api.resumeJob(j.id)}>{j.status === 'paused' ? '繼續' : '從中斷處繼續'}</button>}
                {canRetry(j) && <button className="link" onClick={() => api.retryJob?.(j.id)}>重試</button>}
                {j.status === 'done' && onShowInstalled && j.installedPath && j.installedLoader !== 'eff' && <button className="link" onClick={() => onShowInstalled(j.gameId, j.installedPath)}>在清單裡看</button>}
                {j.status === 'done' && <button className="link" onClick={() => api.openPath(j.installedLoader === 'eff' ? 'EFF' : j.gameId, j.installedPath)}>開啟資料夾</button>}
                {j.status === 'done' && j.source === 'local' && j.localPath && !j.localTrashed && (
                  <button className="link" title="把原本拖入安裝的壓縮檔移到資源回收筒以釋放空間" onClick={() => api.trashLocalJob?.(j.id).catch((e) => setBulk({ busy: false, msg: `清除失敗：${errText(e)}` }))}>清原壓縮檔</button>
                )}
                {/* 安裝中主程序不接受移除：按了沒反應的按鈕不要放 */}
                {j.status !== 'installing' && (
                  <button className="link" onClick={() => onDismiss(j)}>
                    {['downloading', 'verifying', 'queued'].includes(j.status) ? '取消' : '移除'}
                  </button>
                )}
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}

const DISABLE_OTHERS_KEY = 'modhub.installDisableOthers';

const ASK = '?';

/** 安裝確認：選角色分類、資料夾名稱、安全選項 */
export function InstallDialog({ job, characters, categories, place, onClose, onDone }) {
  const [busy, setBusy] = useState(false);
  const dlg = useDialog({ onClose: busy ? null : onClose, label: '安裝 MOD', dirty: () => named && !replacing });
  const [cur, setCur] = useState(job); // 改解裡面的壓縮檔後，分析結果會換掉
  const a = cur.analysis;
  // ASK：上次只裝了其中一個，這次對不到是哪一個：要使用者選，不能默默全部裝進去
  const firstVariant = (list, was) => (list.length <= 1 || !was ? '' : list.includes(was) ? was : ASK);
  const [variant, setVariant] = useState(() => firstVariant(a.variants, job.replaceVariant));
  const [nestedPassword, setNestedPassword] = useState('');
  const sortedChars = useMemo(() => [...characters].sort((x, y) => x.nameTw.localeCompare(y.nameTw, 'zh-Hant')), [characters]);
  const otherCats = useMemo(() => categories.filter((c) => !c.character && !c.virtual), [categories]);
  // place：拖到哪個角色上（explicit）、或拖進來時正在看哪個角色。明確拖上去的最優先，其次檔名認出來的，再來才是正在看的
  const [target, setTarget] = useState(place?.explicit ? place.target : job.suggest ? `char:${job.suggest.charId}` : place?.target || '');
  const defaultName = (x) => (x.rootName && !/^[0-9a-f-]{36}$/i.test(x.rootName) ? x.rootName.replace(/^DISABLED_?/i, '') || x.rootName : job.title);
  const [folderName, setFolderName] = useState(() => defaultName(a));
  const [named, setNamed] = useState(false); // 自己改過資料夾名稱
  const pickVariant = (v) => { setVariant(v); setNamed(false); setFolderName(v ? `${defaultName(a)}-${v}` : defaultName(a)); };
  const [excludeExec, setExcludeExec] = useState(true);
  // replacePath 只有確定是同一個 MOD（按「更新」、重新下載、檔案的新版）才有：這時預設取代，其他都預設另外裝一份
  const [replace, setReplace] = useState(Boolean(job.replacePath));
  const [choices, setChoices] = useState(() => (job.replacePath ? [{ path: job.replacePath, loader: job.replaceLoader === 'eff' ? 'eff' : 'xxmi', why: 'page', ...job.replaceFile }] : []));
  const [picked, setPicked] = useState(job.replacePath || '');
  useEffect(() => {
    let alive = true;
    Promise.resolve(api.replaceChoices?.(job.id)).then((r) => {
      if (!alive || !r) return;
      setChoices(r.list);
      setPicked(r.current || '');
      if (!r.current) setReplace(false);
    }).catch(() => {}); // 讀不到就維持工作原本記的
    return () => { alive = false; };
  }, [job.id]);
  const [disableOthers, setDisableOthersState] = useState(() => {
    try { return localStorage.getItem(DISABLE_OTHERS_KEY) === '1'; } catch { return false; }
  });
  const setDisableOthers = (v) => {
    setDisableOthersState(v);
    try { localStorage.setItem(DISABLE_OTHERS_KEY, v ? '1' : '0'); } catch {}
  };
  const [catQuery, setCatQuery] = useState('');
  const catNeedle = catQuery.trim().toLowerCase();
  const matchedChars = useMemo(() => (catNeedle ? sortedChars.filter((c) => `${c.nameTw || ''} ${c.name || ''} ${c.en || ''}`.toLowerCase().includes(catNeedle)) : sortedChars), [sortedChars, catNeedle]);
  const matchedCats = useMemo(() => (catNeedle ? otherCats.filter((c) => `${c.displayName || ''} ${c.name || ''}`.toLowerCase().includes(catNeedle)) : otherCats), [otherCats, catNeedle]);
  const filteredChars = useMemo(() => {
    if (!catNeedle) return sortedChars;
    return sortedChars.filter((c) => `char:${c.id}` === target || matchedChars.includes(c));
  }, [sortedChars, catNeedle, target, matchedChars]);
  const filteredCats = useMemo(() => {
    if (!catNeedle) return otherCats;
    return otherCats.filter((c) => `cat:${c.name}` === target || matchedCats.includes(c));
  }, [otherCats, catNeedle, target, matchedCats]);
  // 搜尋結果唯一命中時自動選取，避免忘記手動切下拉而誤裝到「不分類」
  useEffect(() => {
    if (!catNeedle) return;
    if (matchedChars.length === 1 && matchedCats.length === 0) setTarget(`char:${matchedChars[0].id}`);
    else if (matchedChars.length === 0 && matchedCats.length === 1) setTarget(`cat:${matchedCats[0].name}`);
  }, [catNeedle]); // eslint-disable-line react-hooks/exhaustive-deps -- 只在搜尋字改變時選一次，之後可以自己改選
  // 終末地的 EFF MOD：每次問要裝到 EFF 還是 XXMI（取代既有版本時預設沿用原本的位置）
  const askLoader = job.gameId === 'EFMI' && a.effMod;
  const [loader, setLoader] = useState(askLoader ? (job.replaceLoader === 'eff' ? 'eff' : '') : 'xxmi');
  const toEff = loader === 'eff';
  // 名稱相同但沒有來源的（自己放進去的舊版）：只列要裝的那個分類裡的
  const here = (c) => (c.charId ? target === `char:${c.charId}` : target === `cat:${c.category}` || (!target && c.category === '未分類'));
  const options = choices.filter((c) => (c.loader === 'eff') === toEff && (c.why === 'page' || here(c)));
  const old = options.length === 1 ? options[0] : options.find((c) => c.path === picked);
  const replacing = replace && Boolean(old); // 更新時位置與資料夾名稱照舊，不用再選
  const oldParts = String(old?.path || '').split(/[\\/]/);
  const label = (c) => `${c.path.split(/[\\/]/).pop().replace(/^DISABLED_?/i, '')}${c.fileName ? ` · ${c.fileName}` : c.why === 'name' ? ' · 沒有來源紀錄' : ''}`;
  const [err, setErr] = useState('');
  const unpack = async (nested) => {
    setBusy(true);
    setErr('');
    try {
      const next = await api.unpackJob(job.id, { nested, password: nestedPassword });
      setCur(next);
      setVariant(firstVariant(next.analysis.variants, next.replaceVariant));
      setFolderName(defaultName(next.analysis));
      setNamed(false);
      const nextAsk = job.gameId === 'EFMI' && next.analysis.effMod;
      setLoader(nextAsk ? (job.replaceLoader === 'eff' ? 'eff' : '') : 'xxmi');
    } catch (e) {
      setErr(errText(e));
    } finally {
      setBusy(false);
    }
  };

  useEffect(() => setErr(''), [target]);

  const submit = async () => {
    setBusy(true);
    setErr('');
    const opts = { folderName, excludeExecutables: excludeExec, replace: replacing, disableOthers: Boolean(disableOthers && !toEff && !replacing && target) };
    if (replacing) opts.replacePath = old.path;
    if (variant) opts.variant = variant;
    const fixes = opts.disableOthers ? fixesNow(job.gameId) : null;
    if (toEff) opts.loader = 'eff';
    else if (target.startsWith('char:')) opts.charId = target.slice(5);
    else if (target.startsWith('cat:')) opts.categoryName = target.slice(4);
    try {
      const p = await api.installJob(job.id, opts);
      onDone(p, fixes);
    } catch (e) {
      setErr(errText(e));
      setBusy(false);
    }
  };

  return (
    <div className="modal-bg" onClick={busy ? undefined : onClose}>
      <div className="modal install" onClick={(e) => e.stopPropagation()} {...dlg}>
        <h3>安裝：<span translate="no">{job.title}</span></h3>
        <div className="analysis">
          <span>{a.fileCount} 個檔案 · {fmtSize(a.totalSize)} · {a.iniCount} 個 ini</span>
          {a.effFramework && <div className="warn-box">這是 EFF 框架本體（plugin/eff.dll），不是 MOD。請到終末地「本機 MOD → EFF」按「安裝 EFF」。</div>}
          {a.iniCount === 0 && !a.effMod && <div className="warn-box">找不到任何 .ini，這可能不是 3DMigoto MOD（或需要再解壓一層）。</div>}
          {a.nestedArchives.length > 0 && (
            <div className="warn-box">
              裡面還有壓縮檔（可能是多個版本）。要裝哪一個就按「改解這個」：
              {a.nestedArchives.slice(0, 12).map((n) => (
                <div key={n} className="row nested-row"><span>{n}</span><button type="button" className="btn small" disabled={busy} onClick={() => unpack(n)}>改解這個</button></div>
              ))}
              {err.includes('密碼') && <input className="search" aria-label="壓縮檔密碼" placeholder="輸入密碼後再按一次「改解這個」" value={nestedPassword} onChange={(e) => setNestedPassword(e.target.value)} />}
            </div>
          )}
          {a.variants.length > 1 && <div className="info-box">包含 {a.variants.length} 個子 MOD。通常是同一角色的不同版本，一起裝在遊戲裡會互相衝突。</div>}
          {a.executables.length > 0 && (
            <div className="warn-box">
              含有 {a.executables.length} 個可執行檔：{a.executables.slice(0, 4).join('、')}{a.executables.length > 4 ? '…' : ''}
              <label className="check"><input type="checkbox" checked={excludeExec} onChange={(e) => setExcludeExec(e.target.checked)} />不安裝這些檔案（建議）</label>
            </div>
          )}
        </div>

        {askLoader && (
          <div className="loader-pick">
            <div className="info-box">這是 EFF（Endfield Framework）格式的 MOD（mod.ini 有 [Mod] format=、*.effres），要裝到哪裡？</div>
            <label className="check"><input type="radio" name="loader" checked={loader === 'eff'} onChange={() => setLoader('eff')} />EFF：遊戲資料夾的 plugin\mods（需要已安裝 EFF）</label>
            <label className="check"><input type="radio" name="loader" checked={loader === 'xxmi'} onChange={() => setLoader('xxmi')} />XXMI：EFMI\Mods（一般 3DMigoto MOD 的位置）</label>
          </div>
        )}
        {a.variants.length > 1 && (
          <label>要裝哪一個版本
            <select className="sel wide" value={variant} onChange={(e) => pickVariant(e.target.value)}>
              {variant === ASK && <option value={ASK}>請選擇（上次裝的是「{job.replaceVariant}」）</option>}
              <option value="">全部一起裝（{a.variants.length} 個）</option>
              {a.variants.map((v) => <option key={v} value={v}>只裝 {v}</option>)}
            </select>
          </label>
        )}
        {replacing && old.fileName && <div className="info-box file-change">換掉的檔案：<b>{fileChange(old, job)}</b></div>}
        {replacing && (
          <div className="card-meta">會沿用原本的資料夾「{oldParts.slice(-2).join(' / ')}」：啟用狀態、分類、標籤、預設組合、選過的 MOD 選項和自訂預覽圖都保留。直接改在舊版 ini 裡的設定不會帶過來（舊版在「設定 → 備份」）。</div>
        )}
        {!toEff && !replacing && <label>放到哪個分類
          {sortedChars.length > 10 && (
            <div className="search-wrap install-cat-search">
              <input className="search" placeholder="搜尋角色或分類…（Enter 選第一筆）" aria-label="搜尋角色或分類"
                value={catQuery} onChange={(e) => setCatQuery(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Escape' && catQuery) { e.stopPropagation(); setCatQuery(''); }
                  else if (e.key === 'Enter' && catNeedle) {
                    e.preventDefault();
                    if (matchedChars.length) setTarget(`char:${matchedChars[0].id}`);
                    else if (matchedCats.length) setTarget(`cat:${matchedCats[0].name}`);
                  }
                }} />
              {catQuery && <button type="button" className="search-clear" onClick={() => setCatQuery('')} title="清除搜尋" aria-label="清除搜尋">✕</button>}
            </div>
          )}
          <select className="sel wide" value={target} onChange={(e) => setTarget(e.target.value)}>
            <option value="">不分類（直接放在 Mods）</option>
            <optgroup label="角色">
              {filteredChars.map((c) => <option key={c.id} value={`char:${c.id}`}>{c.nameTw}{c.en ? `（${c.en}）` : ''}{job.suggest?.charId === c.id ? '　← 建議' : ''}</option>)}
            </optgroup>
            {filteredCats.length > 0 && (
              <optgroup label="其他分類">
                {filteredCats.map((c) => <option key={c.name} value={`cat:${c.name}`}>{c.displayName}</option>)}
              </optgroup>
            )}
          </select>
        </label>}
        {toEff && <div className="card-meta">EFF 依 MOD 內容判斷角色，直接放在 plugin\mods\&lt;資料夾名稱&gt;。</div>}
        {!replacing && (
          <label>MOD 資料夾名稱
            <input className="search" value={folderName} onChange={(e) => { setFolderName(e.target.value); setNamed(true); }} />
          </label>
        )}
        {options.length > 0 && !replace && (
          <div className="info-box">
            {options.some((c) => c.why === 'page') ? '這一頁你已經裝了' : '這個分類裡有名稱相同的 MOD，可能是舊版'}：{options.map((c) => `「${label(c)}」`).join('、')}。這次會另外裝一份。
          </div>
        )}
        {options.length > 0 && (
          <label className="check"><input type="checkbox" checked={replace} onChange={(e) => setReplace(e.target.checked)} />取代已安裝的舊版本（舊版會備份，不會直接刪除）</label>
        )}
        {replace && options.length > 1 && (
          <label>要取代哪一個
            <select className="sel wide" value={old?.path || ''} onChange={(e) => setPicked(e.target.value)}>
              <option value="">請選擇</option>
              {options.map((c) => <option key={c.path} value={c.path}>{label(c)}{c.enabled === false ? '（停用中）' : ''}</option>)}
            </select>
          </label>
        )}
        {target && !toEff && !replacing && (
          <label className="check"><input type="checkbox" checked={disableOthers} onChange={(e) => setDisableOthers(e.target.checked)} />停用同分類的其他 MOD（一角一皮）</label>
        )}
        {err && <div className="error-text">{err}</div>}
        <div className="row end">
          <button className="btn ghost" onClick={onClose} disabled={busy}>稍後</button>
          <button className="btn primary" onClick={submit} disabled={busy || variant === ASK || !folderName.trim() || !loader || a.effFramework || (replace && options.length > 1 && !old)}>{busy ? '安裝中…' : '安裝'}</button>
        </div>
      </div>
    </div>
  );
}

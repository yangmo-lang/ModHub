import React, { useEffect, useRef, useState } from 'react';
import { api, errText } from './common.jsx';
import { useDialog } from './lib/useDialog.js';
import { pressable } from './lib/a11y.js';
import { RES_FIELDS, loadRes, resItems, resPulls, saveRes } from './lib/gachaRes.js';
import { charId } from './lib/teams.js';
import ArtDialog from './ArtDialog.jsx';
import { ChooseChar, SelectChars } from './CharPick.jsx';

const NONE = []; // 固定同一個陣列，才不會一直重新產圖

/** 角色圖預覽：主程序產生 PNG，這裡顯示，再決定儲存或複製。給了 teams 就是配隊圖，給了 build 就是單一角色的配裝圖 */
export default function BannerPreview({ gameId, ids = NONE, chars = NONE, teams, build, onClose, showToast, onArtChange }) {
  const title = build ? '配裝圖預覽' : teams ? '配隊圖預覽' : '角色圖預覽';
  const full = !teams && !build; // 只有角色圖有封面、分段和抽卡資源
  const buildUid = build?.uid, buildId = build?.id; // 外面每次給新物件也不重新產圖
  const dlg = useDialog({ onClose, label: title });
  const [img, setImg] = useState(null);
  const [busy, setBusy] = useState(true);
  const [error, setError] = useState('');
  // 顯示選項記在本機，下次產生沿用
  const [opts, setOpts] = useState(() => {
    try { return { group: true, showName: true, showUid: true, ...JSON.parse(localStorage.getItem('modhub.recordsBanner') || '{}') }; } catch { return { group: true, showName: true, showUid: true }; }
  });
  const setOpt = (k, v) => setOpts((o) => { const n = { ...o, [k]: v }; try { localStorage.setItem('modhub.recordsBanner', JSON.stringify(n)); } catch {} return n; });
  const hero = opts.hero?.[gameId] || '';
  // 角色圖和多隊的圖可以自己取標題（一隊的就用隊名）；配裝圖也依角色記住上次標題；按「套用」才重新產圖
  const titleKey = full ? 'charTitle' : teams?.length > 1 ? 'teamTitle' : '';
  // 連 UID 一起記：別的玩家的同一個角色不能沿用這個標題（裡面常有人名）
  const buildKey = buildId != null ? `${buildUid || ''}:${buildId}` : '';
  const ownTitle = build ? (opts.buildTitles?.[gameId]?.[buildKey] || '') : titleKey ? opts[titleKey]?.[gameId] || '' : '';
  const [titleDraft, setTitleDraft] = useState(ownTitle);
  useEffect(() => { setTitleDraft(ownTitle); }, [ownTitle]);
  const applyTitle = (e) => {
    e.preventDefault();
    const v = titleDraft.trim();
    if (busy || v === ownTitle) return;
    if (build) {
      const prevGame = opts.buildTitles?.[gameId] || {};
      const nextGame = { ...prevGame };
      if (v) nextGame[buildKey] = v; else delete nextGame[buildKey];
      setOpt('buildTitles', { ...opts.buildTitles, [gameId]: nextGame });
    } else setOpt(titleKey, { ...opts[titleKey], [gameId]: v });
  };
  const [picking, setPicking] = useState(''); // 'select'＝選角色、'art'＝挑要換圖的那位
  const [artFor, setArtFor] = useState(null);
  const [rev, setRev] = useState(0); // 換了角色圖：重新產圖
  // 抽卡資源：draft 是正在填的，按「套用」才重新產圖
  const [res, setRes] = useState(() => loadRes(gameId));
  const [draft, setDraft] = useState(res);
  const [resOpen] = useState(() => resItems(gameId, res).length > 0); // 填過才展開
  const applyRes = (e) => { e.preventDefault(); const v = saveRes(gameId, draft); setDraft(v); setRes(v); };
  const clearRes = () => {
    const empty = Object.fromEntries((RES_FIELDS[gameId] || []).map(([k]) => [k, '']));
    const v = saveRes(gameId, empty);
    setDraft(v);
    setRes(v);
  };
  const draftHasAny = (RES_FIELDS[gameId] || []).some(([k]) => draft[k] !== '' && draft[k] != null);
  const estPulls = full && draftHasAny ? resPulls(gameId, draft) : 0;
  const estWeaponPulls = full && gameId === 'EFMI' && draft.quota !== '' && draft.quota != null ? resPulls(gameId, draft, true) : 0;
  const pool = ids.length ? chars.filter((c) => ids.includes(c.id || c.name)) : chars;
  // 記「不要放的」，之後新拿到的角色預設會出現；全被藏掉（搜尋結果剛好都沒勾）就當沒設
  const hidden = (full && opts.hide?.[gameId]) || NONE;
  const kept = pool.filter((c) => !hidden.includes(charId(c)));
  const heroes = kept.length ? kept : pool;
  const narrowed = heroes.length < pool.length;
  // 圖裡有哪些角色：換角色圖用
  const inImage = build ? chars.filter((c) => String(c.id) === String(buildId))
    : teams ? [...new Set(teams.flatMap((t) => t.members.map(String)))].map((id) => chars.find((c) => charId(c) === id)).filter(Boolean)
    : heroes;
  const changeArt = () => (inImage.length === 1 ? setArtFor(inImage[0]) : setPicking('art'));
  const [zoom, setZoom] = useState(false);
  useEffect(() => {
    let alive = true;
    setBusy(true); setError('');
    const items = full ? resItems(gameId, res) : [];
    // 只給畫面用的選項不用送出去
    const charOpts = () => {
      const o = { ...opts, ...(items.length && { res: items }), ...(ownTitle && { title: ownTitle }) };
      delete o.hide; delete o.charTitle; delete o.teamTitle; delete o.buildTitles;
      return o;
    };
    const job = buildId != null
      ? api.recordsRenderBanner(gameId, null, { build: { uid: buildUid, id: buildId }, showName: opts.showName, showUid: opts.showUid, ...(ownTitle && { title: ownTitle }) })
      : teams
      ? api.recordsRenderBanner(gameId, null, { showName: opts.showName, showUid: opts.showUid, ...(ownTitle && { title: ownTitle }), teams })
      : api.recordsRenderBanner(gameId, narrowed ? heroes.map((c) => c.id || c.name) : ids.length ? ids : null, charOpts());
    job
      .then((r) => { if (alive && r) setImg(r); })
      .catch((e) => { if (alive) setError(errText(e)); })
      .finally(() => { if (alive) setBusy(false); });
    return () => { alive = false; };
  }, [gameId, ids, teams, buildUid, buildId, opts, res, ownTitle, rev]); // eslint-disable-line react-hooks/exhaustive-deps
  const save = async () => { try { const p = await api.recordsSaveBanner(); if (p) showToast(build ? `已儲存配裝圖：${p}` : teams ? `已儲存配隊圖：${p}` : `已儲存角色圖：${p}`); } catch (e) { showToast(errText(e), 'error'); } };
  // 由主程序複製：CSP 不讓畫面用 fetch 讀圖
  const copy = async () => {
    try {
      await api.recordsCopyBanner();
      showToast('已複製到剪貼簿，可以直接貼到聊天軟體');
    } catch (e) { showToast(`複製失敗：${errText(e)}`, 'error'); }
  };
  useEffect(() => () => { api.recordsReleaseBanner?.()?.catch?.(() => {}); }, []); // 關掉預覽：主程序的 PNG 不用留著
  // Ctrl+C 複製圖片、Ctrl+S 儲存圖片（不在輸入框且沒有選字時）
  const actRef = useRef({ copy, save, ready: false });
  actRef.current = { copy, save, ready: Boolean(img && !busy && !picking && !artFor) };
  useEffect(() => {
    const onKey = (e) => {
      if (!actRef.current.ready || !(e.ctrlKey || e.metaKey) || e.shiftKey || e.altKey) return;
      if (e.target.closest?.('input, textarea, select')) return;
      const k = e.key.toLowerCase();
      if (k === 's') { e.preventDefault(); actRef.current.save(); }
      else if (k === 'c' && !window.getSelection?.()?.toString()) { e.preventDefault(); actRef.current.copy(); }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);
  const viewRef = useRef(null);
  useEffect(() => { if (viewRef.current) { viewRef.current.scrollLeft = 0; viewRef.current.scrollTop = 0; } }, [zoom, img]);
  return (
    <>
    <div className="modal-bg" onClick={onClose}>
      <div className="modal rec-banner-modal" onClick={(e) => e.stopPropagation()} {...dlg}>
        <div className="row rec-banner-head">
          <h3>{title}</h3>
          {img && (build
            ? <span className="card-meta">{img.width}×{img.height}</span>
            : teams
            ? <span className="card-meta">{img.teams ?? teams.length} 隊 · {img.width}×{img.height}</span>
            : <span className="card-meta">{img.count} 位 · {img.width}×{img.height}</span>)}
          {img?.missing > 0 && !busy && (
            <span className="error-text">
              有 {img.missing} 張圖沒載到 <button type="button" className="link" onClick={() => setRev((n) => n + 1)}>↻ 重試</button>
            </span>
          )}
          <div className="spacer" />
          {inImage.length > 0 && <button type="button" className="btn" onClick={changeArt}>換角色圖</button>}
          <button className="btn" onClick={() => setZoom((z) => !z)} disabled={!img || busy}>{zoom ? '符合寬度' : '原始大小'}</button>
        </div>
        <div className="row rec-banner-head art-opts">
          {full && pool.length > 1 && (
            <button type="button" className="btn" onClick={() => setPicking('select')}>{narrowed ? `選角色（${heroes.length}/${pool.length}）` : '選角色'}</button>
          )}
          {full && heroes.length > 3 && (
            <label className="rec-hero-pick">封面角色
              <select value={heroes.some((c) => (c.id || c.name) === hero) ? hero : ''} onChange={(e) => setOpt('hero', { ...opts.hero, [gameId]: e.target.value })}>
                <option value="">自動（練度最高）</option>
                {heroes.map((c) => <option key={c.id || c.name} value={c.id || c.name}>{c.name}</option>)}
              </select>
            </label>
          )}
          {(titleKey || build) && (
            <form className="rec-title" onSubmit={applyTitle}>
              <label className="rec-hero-pick">標題 <input maxLength={20} value={titleDraft} placeholder="自己取一個" onChange={(e) => setTitleDraft(e.target.value)} /></label>
              <button className="btn" disabled={titleDraft.trim() === ownTitle}>套用</button>
            </form>
          )}
          <div className="art-checks">
            <label className="check"><input type="checkbox" checked={opts.showName} onChange={(e) => setOpt('showName', e.target.checked)} /> 顯示名字</label>
            <label className="check"><input type="checkbox" checked={opts.showUid} onChange={(e) => setOpt('showUid', e.target.checked)} /> 顯示 UID</label>
            {full && <label className="check"><input type="checkbox" checked={opts.group} onChange={(e) => setOpt('group', e.target.checked)} /> 依稀有度分段</label>}
          </div>
        </div>
        {full && (
          <details className="rec-res-box" open={resOpen}>
          <summary title="官方戰績沒有提供目前的數量，要自己填">抽卡資源</summary>
          <form className="row rec-res" onSubmit={applyRes}>
            {(RES_FIELDS[gameId] || []).map(([k, label]) => (
              <label key={k}>{label} <input type="number" min="0" inputMode="numeric" value={draft[k]} onChange={(e) => setDraft({ ...draft, [k]: e.target.value })} /></label>
            ))}
            <button className="btn" disabled={busy || RES_FIELDS[gameId].every(([k]) => String(draft[k]) === String(res[k]))}>套用</button>
            {draftHasAny && <button type="button" className="btn ghost" disabled={busy} onClick={clearRes}>清空</button>}
            {draftHasAny && (
              <span className="rec-res-est">
                預估可抽 <b>{estPulls}</b> 抽{estWeaponPulls > 0 ? ` · 武器 ${estWeaponPulls} 抽` : ''}
              </span>
            )}
            <small className="muted">官方查不到，要自己填；留空就不顯示</small>
          </form>
          </details>
        )}
        <div ref={viewRef} className={`rec-banner-view ${zoom ? 'zoom' : ''}`}>
          {busy && <div className="rec-banner-busy">產生中…（等立繪下載完）</div>}
          {error && <div className="warn-box big">{error}</div>}
          {img && <img src={img.url} alt={build ? '配裝圖' : teams ? '配隊圖' : '角色圖'} style={{ opacity: busy ? 0.35 : 1, ...(zoom ? { width: Math.round(img.width / 2) } : {}) }} onClick={() => setZoom((z) => !z)} {...pressable(() => setZoom((z) => !z), zoom ? '縮小' : '放大')} />}
        </div>
        <div className="row end">
          <button className="btn" onClick={onClose}>關閉</button>
          <button className="btn" onClick={copy} disabled={!img || busy} title="複製圖片到剪貼簿（Ctrl+C）">📋 複製圖片</button>
          <button className="btn primary" onClick={save} disabled={!img || busy} title="儲存成 PNG 圖片（Ctrl+S）">💾 儲存圖片</button>
        </div>
      </div>
    </div>
    {picking === 'art' && <ChooseChar chars={inImage} onClose={() => setPicking('')} onPick={(c) => { setPicking(''); setArtFor(c); }} />}
    {picking === 'select' && (
      <SelectChars chars={pool} hidden={narrowed ? hidden : NONE} onClose={() => setPicking('')}
        onApply={(off) => { setPicking(''); setOpt('hide', { ...opts.hide, [gameId]: [...hidden.filter((id) => !pool.some((c) => charId(c) === id)), ...off] }); }} />
    )}
    {artFor && <ArtDialog gameId={gameId} c={artFor} showToast={showToast} onClose={() => setArtFor(null)} onSaved={(c, url) => { setRev((n) => n + 1); onArtChange?.(c, url); }} />}
    </>
  );
}

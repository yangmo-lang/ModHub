import { locale } from './i18n/index.js';
import React, { useState } from 'react';
import { api, errText } from './common.jsx';
import { loadTeams, MAX_TEAMS, mergeTeams, teamsGame, teamsLeft } from './lib/teams.js';
import { loadSaved, mergeSaved, SAVED_KEY, SAVED_MAX } from './lib/blueprintSaved.js';

export const SECTIONS = [
  ['settings', '設定'],
  ['automation', '工具位置與定時'],
  ['presets', '預設組合'],
  ['manualMap', '角色手動對應'],
  ['tags', 'MOD 標籤與備註'],
  ['gacha', '抽卡紀錄'],
  ['planner', '養成計畫'],
  ['recordsHistory', '戰績歷史'],
  ['showcaseSaved', '保存的展示櫃'],
  ['onlineFavs', '線上收藏與追蹤作者'],
  ['hoyoCodes', '兌換碼紀錄'],
  ['modUsage', 'MOD 停用時間'],
  ['bpHistory', '藍圖轉換紀錄'],
  ['localData', '藍圖收藏、抽卡規劃與配隊'],
];
const BP_FAVS = 'modhub.blueprint.favs';

// 全部交給主程序挑（白名單在 electron/data-transfer.cjs）
const localSnapshot = () => Object.fromEntries(Array.from({ length: localStorage.length }, (_, i) => localStorage.key(i))
  .filter((k) => k.startsWith('modhub.')).map((k) => [k, localStorage.getItem(k)]));

/** 匯入的 localStorage 內容寫回：藍圖收藏和配隊跟現有的合併，其他以匯入的為準；回傳放不下的收藏藍圖與配隊數 */
function restoreLocal(values = {}) {
  let left = 0;
  let teams = 0;
  for (const [k, v] of Object.entries(values)) {
    let next = v;
    if (k === BP_FAVS) {
      let mine = [];
      try { const list = JSON.parse(localStorage.getItem(k)); if (Array.isArray(list)) mine = list; } catch { /* 壞掉的就用匯入的 */ }
      try {
        const incoming = JSON.parse(v);
        if (!Array.isArray(incoming)) continue;
        next = JSON.stringify([...new Set([...mine, ...incoming])]);
      } catch { continue; }
    }
    if (k === SAVED_KEY) {
      try {
        const incoming = JSON.parse(v);
        if (!Array.isArray(incoming)) continue;
        const merged = mergeSaved(loadSaved(), incoming);
        const have = new Set(merged.map((x) => x.code));
        left = new Set(incoming.map((x) => String(x?.code || '').trim()).filter((c) => c && !have.has(c))).size;
        next = JSON.stringify(merged);
      } catch { continue; }
    }
    if (teamsGame(k)) {
      try {
        const incoming = JSON.parse(v);
        if (!Array.isArray(incoming)) continue;
        const merged = mergeTeams(loadTeams(teamsGame(k)), incoming);
        teams += teamsLeft(merged, incoming);
        next = JSON.stringify(merged);
      } catch { continue; }
    }
    try { localStorage.setItem(k, next); } catch {}
  }
  return { left, teams };
}

/** 設定 → 匯出 / 匯入設定與資料（換電腦、重灌用） */
export default function DataTransfer({ onImported = () => window.location.reload() }) {
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState(null);
  const [pending, setPending] = useState(null); // { file, exportedAt, version, summary }
  const [pick, setPick] = useState({});

  const run = async (fn) => {
    setBusy(true);
    setMsg(null);
    try { await fn(); } catch (e) { setMsg({ kind: 'error', text: errText(e) }); } finally { setBusy(false); }
  };
  const doExport = () => run(async () => {
    await api.dataStashLocal(localSnapshot());
    const r = await api.dataExport();
    if (!r) return;
    const parts = SECTIONS.filter(([k]) => r.summary[k]).map(([k, label]) => `${label} ${r.summary[k].text}`).join('、');
    setMsg({ kind: 'info', text: `已匯出到 ${r.file}（${parts}）` });
  });
  const choose = () => run(async () => {
    const r = await api.dataImportPick();
    if (!r) return;
    setPending(r);
    // 工具位置與定時會決定自動執行哪個程式：預設不勾，看過內容再自己勾
    setPick(Object.fromEntries(SECTIONS.map(([k]) => [k, k !== 'automation' && (r.summary[k]?.count || 0) > 0])));
  });
  const apply = () => run(async () => {
    const sections = SECTIONS.map(([k]) => k).filter((k) => pick[k]);
    if (pick.localData) await api.dataStashLocal(localSnapshot()); // 匯入前的備份要連介面這邊的資料一起留
    const r = await api.dataImportApply(sections);
    const { left, teams } = r.done.includes('localData') ? restoreLocal(pending.summary.localData?.values) : { left: 0, teams: 0 };
    const full = (left ? `；收藏藍圖最多 ${SAVED_MAX} 個，有 ${left} 個放不下沒有匯入` : '') + (teams ? `；每款遊戲最多 ${MAX_TEAMS} 個配隊，有 ${teams} 個放不下沒有匯入` : '');
    setPending(null);
    const skipped = r.skipped?.length ? `；${r.skipped.length} 個資料夾路徑在這台電腦上不存在，沿用目前的設定` : '';
    const warn = (r.warnings || []).map((w) => `；${w}`).join('');
    setMsg({ kind: 'info', text: `匯入完成（${r.done.map((k) => SECTIONS.find(([x]) => x === k)?.[1] || k).join('、')}）${skipped}${full}${warn}，原本的資料備份在 ${r.backupDir}。即將重新載入介面…` });
    setTimeout(onImported, skipped || full || warn ? 3500 : 1500);
  });

  return (
    <div className="update-settings data-transfer">
      <b>匯出 / 匯入設定與資料</b>
      <span className="card-meta">換電腦或重灌時用：設定、預設組合、角色手動對應、MOD 標籤、抽卡紀錄、養成計畫、藍圖收藏等存成一個 JSON 檔。不含 MOD 檔案、Nexus 金鑰、背景圖與官方帳號登入。</span>
      <div className="row">
        <button className="btn small" disabled={busy} onClick={doExport}>匯出…</button>
        <button className="btn small" disabled={busy} onClick={choose}>匯入…</button>
      </div>
      {pending && (
        <div className="dt-import" role="group" aria-label="要匯入的項目">
          <div className="row">
            <span className="card-meta">
              {pending.file}
              {pending.exportedAt ? ` · 匯出於 ${new Date(pending.exportedAt).toLocaleString(locale())}` : ''}
              {pending.version ? ` · v${pending.version}` : ''}
            </span>
            <span className="spacer" />
            <button type="button" className="link" onClick={() => setPick(Object.fromEntries(SECTIONS.map(([k]) => [k, k !== 'automation' && (pending.summary[k]?.count || 0) > 0])))}>全選常用</button>
            <button type="button" className="link" onClick={() => setPick({})}>全不選</button>
          </div>
          {SECTIONS.map(([k, label]) => (
            <React.Fragment key={k}>
            <label className="check">
              <input type="checkbox" checked={Boolean(pick[k])} disabled={!pending.summary[k]?.count} onChange={(e) => setPick({ ...pick, [k]: e.target.checked })} />
              {label}（{pending.summary[k]?.text || '沒有'}）
            </label>
            {k === 'automation' && pending.summary[k]?.items?.length > 0 && (
              <div className="dt-auto card-meta">
                {pending.summary[k].items.map((x) => <div key={x}>{x}</div>)}
                <b>會決定 ModHub 自動執行哪個程式。只有你自己匯出的檔案才勾；新電腦的位置不同時不用勾，ModHub 會自己找。</b>
              </div>
            )}
            </React.Fragment>
          ))}
          <span className="card-meta">和目前的資料合併：抽卡紀錄依紀錄合併不會變少；同一個預設組合、同一個資料夾的手動對應、同一個遊戲的養成計畫以匯入的為準。匯入前會先備份。</span>
          <div className="row">
            <button className="btn small primary" disabled={busy || !Object.values(pick).some(Boolean)} onClick={apply}>匯入選取的項目</button>
            <button className="btn small ghost" disabled={busy} onClick={() => setPending(null)}>取消</button>
          </div>
        </div>
      )}
      {msg && <div className={msg.kind === 'error' ? 'error-text' : 'card-meta'}>{msg.text}</div>}
    </div>
  );
}

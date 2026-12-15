import React, { useState } from 'react';
import { api, errText } from './common.jsx';

export const SECTIONS = [
  ['settings', '設定'],
  ['presets', '預設組合'],
  ['manualMap', '角色手動對應'],
  ['tags', 'MOD 標籤與備註'],
  ['gacha', '抽卡紀錄'],
  ['planner', '養成計畫'],
  ['recordsHistory', '戰績歷史'],
  ['onlineFavs', '線上收藏與追蹤作者'],
  ['hoyoCodes', '兌換碼紀錄'],
  ['modUsage', 'MOD 停用時間'],
  ['bpHistory', '藍圖轉換紀錄'],
];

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
    const r = await api.dataExport();
    if (!r) return;
    const parts = SECTIONS.filter(([k]) => r.summary[k]).map(([k, label]) => `${label} ${r.summary[k].text}`).join('、');
    setMsg({ kind: 'info', text: `已匯出到 ${r.file}（${parts}）` });
  });
  const choose = () => run(async () => {
    const r = await api.dataImportPick();
    if (!r) return;
    setPending(r);
    setPick(Object.fromEntries(SECTIONS.map(([k]) => [k, (r.summary[k]?.count || 0) > 0])));
  });
  const apply = () => run(async () => {
    const sections = SECTIONS.map(([k]) => k).filter((k) => pick[k]);
    const r = await api.dataImportApply(sections);
    setPending(null);
    const skipped = r.skipped?.length ? `；${r.skipped.length} 個資料夾路徑在這台電腦上不存在，沿用目前的設定` : '';
    setMsg({ kind: 'info', text: `匯入完成（${r.done.map((k) => SECTIONS.find(([x]) => x === k)[1]).join('、')}）${skipped}，原本的資料備份在 ${r.backupDir}。即將重新載入介面…` });
    setTimeout(onImported, skipped ? 3500 : 1500);
  });

  return (
    <div className="update-settings data-transfer">
      <b>匯出 / 匯入設定與資料</b>
      <span className="card-meta">換電腦或重灌時用：設定、預設組合、角色手動對應、MOD 標籤、抽卡紀錄、養成計畫存成一個 JSON 檔。不含 Nexus 金鑰、背景圖與官方帳號登入。</span>
      <div className="row">
        <button className="btn small" disabled={busy} onClick={doExport}>匯出…</button>
        <button className="btn small" disabled={busy} onClick={choose}>匯入…</button>
      </div>
      {pending && (
        <div className="dt-import" role="group" aria-label="要匯入的項目">
          <span className="card-meta">
            {pending.file}
            {pending.exportedAt ? ` · 匯出於 ${new Date(pending.exportedAt).toLocaleString()}` : ''}
            {pending.version ? ` · v${pending.version}` : ''}
          </span>
          {SECTIONS.map(([k, label]) => (
            <label key={k} className="check">
              <input type="checkbox" checked={Boolean(pick[k])} disabled={!pending.summary[k]?.count} onChange={(e) => setPick({ ...pick, [k]: e.target.checked })} />
              {label}（{pending.summary[k]?.text || '沒有'}）
            </label>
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

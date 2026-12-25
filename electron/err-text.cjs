// 底層丟出的英文或技術訊息 → 看得懂的話。原文留在括號裡（回報問題時用得到），完整內容另外在錯誤紀錄。
// 所有 IPC 的錯誤都從 logger.wrapIpc 經過這裡；放在回傳資料裡的錯誤（error、warnings）由各處自己呼叫。
const path = require('node:path');

// 已經說明過原因的訊息不再加工（後面括號裡的原文也不重複翻）
const EXPLAINED = /連不上|請檢查網路|逾時|磁碟空間不足|正被其他程式|沒有寫入|回傳的不是資料|寫不進去|不是正確的資料格式|無法讀寫|內部出錯/;

const nameOf = (p) => path.win32.basename(String(p || '')) || String(p || '');
const fsText = (code, file) => {
  const n = nameOf(file);
  if (code === 'ENOSPC') return `磁碟空間不足，「${n}」沒有存到。請清出空間後再試一次`;
  if (code === 'ENOENT') return `找不到「${n}」，可能已經移走或刪除`;
  if (code === 'EEXIST' || code === 'ENOTEMPTY') return `「${n}」已經存在，或裡面還有檔案`;
  return `「${n}」無法讀寫：可能是唯讀、沒有權限，或正被其他程式使用。關掉相關程式後再試一次`;
};
const httpText = (status, host) => {
  const from = `HTTP ${status}${host ? `，${host}` : ''}`;
  if (status >= 500) return `伺服器暫時出錯（${from}），請稍後再試`;
  if (status === 429) return `查詢太頻繁，被伺服器擋下（${from}），請過幾分鐘再試`;
  if (status === 404) return `網站上找不到這項資料（${from}）`;
  if (status === 401 || status === 403) return `伺服器拒絕了這次連線（${from}），請稍後再試；需要登入的服務請重新登入`;
  return `伺服器回應錯誤（${from}）`;
};

const RULES = [
  [/(?:TypeError: )?fetch failed/, (m, e) => `連不上伺服器，請檢查網路後再試（${['fetch failed', e?.cause?.code].filter(Boolean).join('：')}）`],
  [/(?:TimeoutError: )?The operation was aborted due to timeout/, (m) => `等太久沒有回應（逾時），請稍後再試（${m[0]}）`],
  [/(?:net::)?ERR_[A-Z_]+(?: \(-\d+\))?(?: loading '[^']*')?/, (m) => `連不上伺服器，請檢查網路後再試（${m[0]}）`],
  [/(?:SyntaxError: )?(?:Unexpected token .+|Unexpected end of JSON input|Unexpected non-whitespace .+|Expected .+ in JSON at position .+|.+ is not valid JSON)$/s, (m) => `內容不是正確的資料格式，可能是網站在維護、要求人機驗證，或檔案不完整（${m[0].slice(0, 160)}）`],
  [/\b(E[A-Z]{3,}): [^,]+, \w+ '([^']+)'(?: -> '([^']+)')?/, (m) => `${fsText(m[1], m[3] || m[2])}（${m[1]}，${m[3] || m[2]}）`],
  [/^HTTP (\d{3})(?:（([^（）]+)）)?$/, (m) => httpText(Number(m[1]), m[2])],
  [/^(?:TypeError: |ReferenceError: )?(?:Cannot (?:read|set) propert.+|.+ is not (?:a function|defined|iterable))$/s, (m) => `ModHub 內部出錯，請到「設定 → 錯誤紀錄」匯出診斷資訊回報（${m[0].slice(0, 160)}）`],
];

/** 錯誤物件或文字 → 給使用者看的文字；本來就看得懂的照原樣 */
function humanize(e) {
  const raw = String(e?.message ?? e ?? '');
  if (EXPLAINED.test(raw)) return raw;
  for (const [re, say] of RULES) {
    const m = re.exec(raw);
    if (m) return raw.slice(0, m.index) + say(m, e) + raw.slice(m.index + m[0].length);
  }
  return raw;
}

/** IPC 用：訊息需要翻譯時換成新的 Error，不用就丟原本那個 */
function readableError(e) {
  const text = humanize(e);
  if (e instanceof Error && text === e.message) return e;
  return Object.assign(new Error(text), { cause: e, ...(e?.code ? { code: e.code } : {}), ...(e?.status ? { status: e.status } : {}) });
}

/** 第三方工具的設定檔（YAML / JSON）解析失敗：說第幾行、怎麼救，解析器的原文只留第一行 */
function badConfig(e, file, tool) {
  const reason = String(e?.reason || e?.message || e).split('\n')[0];
  if (e?.code) return `讀不到 ${file}：${humanize(e)}`;
  const line = e?.mark ? e.mark.line + 1 : Number(/line (\d+)/.exec(String(e?.message))?.[1]) || 0;
  return `讀不懂 ${file}：${line ? `第 ${line} 行附近` : '內容'}的格式有錯。請打開 ${tool} 重新存一次設定；旁邊有 .modhub-bak 的話，也可以用它還原（${reason}）`;
}

module.exports = { humanize, readableError, badConfig };

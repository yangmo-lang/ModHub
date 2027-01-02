// 設定視窗的區段：頂端的跳轉列與 Ctrl+K 共用。title 是區段裡的標題文字，用它找到要捲到的位置
/** 英文介面沒有「翻譯」（只能翻成中文） */
export const sectionsFor = (lang) => (lang === 'en' ? SETTINGS_SECTIONS.filter((x) => x.title !== '翻譯') : SETTINGS_SECTIONS);
export const SETTINGS_SECTIONS = [
  { title: '外觀', label: '外觀', keywords: 'language 語言 english 簡體 theme 主題 字體 深色 淺色 截圖資料夾' },
  { title: '自訂背景', label: '背景', keywords: 'background 桌布' },
  { title: '資料夾', label: '資料夾', keywords: 'xxmi qaq 路徑 終末地 安裝位置' },
  { title: '啟動遊戲', label: '啟動', keywords: '開遊戲前檢查 prelaunch' },
  { title: '遊戲內面板', label: '遊戲內面板', keywords: 'hotkey overlay 快捷鍵 疊加介面 alt+n video youtube bilibili 攻略影片' },
  { title: '系統匣', label: '系統匣', keywords: 'tray 開機自動啟動 縮小 關閉' },
  { title: '免確認啟動', label: '免確認', keywords: 'uac 系統管理員 權限' },
  { title: '自動每日', label: '每日補跑', keywords: '定時 補跑' },
  { title: 'Nexus Mods', label: 'Nexus', keywords: 'nxm api key 金鑰 下載' },
  { title: '翻譯', label: '翻譯', keywords: 'translate 離線 日文 英文 藍圖網站 japanese' },
  { title: 'MOD 備份', label: '備份', keywords: 'backup 還原 舊版' },
  { title: '儲存空間', label: '儲存空間', keywords: 'storage cache 快取 磁碟 硬碟 清除' },
  { title: '匯出 / 匯入設定與資料', label: '匯出匯入', keywords: 'export import 換電腦 重灌' },
  { title: '錯誤紀錄', label: '紀錄', keywords: 'log 診斷 回報' },
  { title: '版本', label: '版本更新', keywords: 'update 檢查更新 modhub' },
];

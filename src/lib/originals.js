// 3D 預覽：MOD 沒改的部位用遊戲原版補上。要下載，所以使用者勾過一次才會用（之後每個 MOD 都照做）
import { api } from '../common.jsx';

const KEY = 'modhub.model.original';
export const originalsOn = () => { try { return localStorage.getItem(KEY) === '1'; } catch { return false; } };
export const setOriginalsOn = (on) => { try { localStorage.setItem(KEY, on ? '1' : '0'); } catch { /* 存不了就只有這次有效 */ } };

/** 認角色、把缺的下載好；認不出來或已經齊了回 null／不下載。@returns { who, count, bytes, changed: 要補的和上次不同 } | null */
export async function readyOriginals(scanId, path) {
  const info = await api.modOriginals(scanId, path);
  if (info?.bytes) await api.modOriginalsGet(scanId, path);
  return info && { ...info, changed: Boolean(info.changed || info.bytes) };
}

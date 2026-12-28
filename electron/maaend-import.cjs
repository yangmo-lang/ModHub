// 藍圖「匯入遊戲」：把藍圖碼交給 MaaEnd 內建的 ImportBluePrints 任務逐一貼進遊戲
// 做法：在 MaaEnd 的設定裡暫時加一個只有這項任務的實例，用 -i 指定它執行，MaaEnd 關掉後拿掉；使用者自己的實例不動
const meTasks = require('./maaend-tasks.cjs');
const { IMPORT_ID, configFile } = require('./maaend.cjs');
const fs = require('node:fs');

const IMPORT_NAME = 'ModHub 匯入藍圖';
const TASK = 'ImportBluePrints';
const INPUT = 'ImportBluePrintsText';
const MAX_CODES = 50;
const MAX_TEXT = 200000;
const CODE_RE = /(?<![A-Za-z0-9])EFO?01[A-Za-z0-9]{8,60}(?![A-Za-z0-9])/g;
const COPY_KEYS = ['controllerName', 'resourceName', 'controllerId', 'resourceId', 'savedDevice'];

/** 整段文字裡的藍圖碼，不重複、照出現順序 */
const parseCodes = (text) => [...new Set(String(text || '').slice(0, MAX_TEXT).match(CODE_RE) || [])];

/** me.guessRegion 的伺服器 → 藍圖碼分的兩邊：'cn' | 'global' | '' */
const serverOf = (region) => (['CN', 'Bilibili', 'TapTap'].includes(region) ? 'cn' : ['Global', 'Steam', 'Epic'].includes(region) ? 'global' : '');

/** 匯入前檢查；不行就丟出說明原因的錯誤 */
function checkCodes(codes, region) {
  if (!codes.length) throw new Error('沒有找到藍圖碼（EF01 或 EFO01 開頭）');
  if (codes.length > MAX_CODES) throw new Error(`一次最多匯入 ${MAX_CODES} 個藍圖碼，現在有 ${codes.length} 個`);
  const cn = codes.filter((c) => c.startsWith('EF01')).length;
  const global = codes.length - cn;
  const server = serverOf(region);
  if (server === 'cn' && global) throw new Error(`有 ${global} 個是國際服的藍圖碼，你的遊戲是國服：請先用「跨服轉換」換成國服的碼`);
  if (server === 'global' && cn) throw new Error(`有 ${cn} 個是國服的藍圖碼，你的遊戲是國際服：請先用「跨服轉換」換成國際服的碼`);
  if (!server && cn && global) throw new Error('清單裡同時有國服（EF01）和國際服（EFO01）的藍圖碼：請只留你伺服器的，其他的先用「跨服轉換」');
  return codes;
}

/** 這個版本的 MaaEnd、這個實例的控制器能不能匯入藍圖；不行就說明原因 */
function assertSupported(def, inst) {
  const task = def.tasks[TASK];
  const option = def.options[TASK];
  if (!task?.option.includes(TASK) || option?.type !== 'input' || !option.inputs?.some((i) => i.name === INPUT)) throw new Error('這個版本的 MaaEnd 沒有匯入藍圖功能，請先更新 MaaEnd');
  if (!meTasks.applies(task.controller, inst.controllerName) || !meTasks.applies(task.resource, inst.resourceName)) throw new Error('MaaEnd 的匯入藍圖只能用在電腦版：請在 MaaEnd 把這個實例的控制器改成電腦版再匯入');
}

/** 加上暫時的實例（控制器、資源照來源實例）；上次留下的同一個會換掉 */
function addInstance(root, sourceId, codes) {
  const cfg = meTasks.readConfig(root);
  const source = cfg.instances.find((i) => i && String(i.id) === String(sourceId));
  if (!source) throw new Error('找不到這個 MaaEnd 實例（可能已在 MaaEnd 裡刪除），請重新讀取');
  assertSupported(meTasks.loadInterface(root), source);
  const inst = { id: IMPORT_ID, name: IMPORT_NAME };
  for (const k of COPY_KEYS) if (source[k] !== undefined) inst[k] = structuredClone(source[k]);
  inst.tasks = [{
    id: meTasks.newId(new Set(cfg.instances.flatMap((i) => (i?.tasks || []).map((t) => String(t?.id))))),
    taskName: TASK,
    enabled: true,
    ...(inst.controllerName && { enabledByController: { [inst.controllerName]: true } }),
    optionValues: { [TASK]: { type: 'input', values: { [INPUT]: codes.join('\n') } } },
  }];
  cfg.instances = [...cfg.instances.filter((i) => i?.id !== IMPORT_ID), inst];
  meTasks.writeConfig(root, cfg);
}

/** 暫時的實例還在不在；讀不到設定當作沒有 */
function hasInstance(root) {
  try { return meTasks.readConfig(root).instances.some((i) => i?.id === IMPORT_ID); } catch { return false; }
}

/** 拿掉暫時的實例；本來就沒有就不寫檔。回傳有沒有拿掉 */
function removeInstance(root) {
  if (!root || !fs.existsSync(configFile(root))) return false;
  const cfg = meTasks.readConfig(root);
  const rest = cfg.instances.filter((i) => i?.id !== IMPORT_ID);
  if (rest.length === cfg.instances.length) return false;
  cfg.instances = rest;
  // MaaEnd 可能把它記成上次用的分頁：只拿掉指到它的那幾個鍵
  for (const [obj, key] of [[cfg.settings, 'autoStartInstanceId'], [cfg.settings, 'lastActiveInstanceId'], [cfg, 'lastActiveInstanceId']]) {
    if (obj?.[key] === IMPORT_ID) delete obj[key];
  }
  meTasks.writeConfig(root, cfg);
  return true;
}

module.exports = { IMPORT_ID, IMPORT_NAME, MAX_CODES, parseCodes, serverOf, checkCodes, addInstance, hasInstance, removeInstance };

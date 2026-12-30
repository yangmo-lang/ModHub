// 延遲載入 js-yaml（938 KB）：未操作自動每日 YAML 設定時不在啟動階段解析，節省冷啟動時間與常駐記憶體
let _yaml = null;
const get = () => (_yaml ||= require('js-yaml'));
module.exports = {
  load: (...args) => get().load(...args),
  dump: (...args) => get().dump(...args),
  get DEFAULT_SCHEMA() { return get().DEFAULT_SCHEMA; },
  get Type() { return get().Type; },
};

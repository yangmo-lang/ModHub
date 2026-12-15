// 介面可以用的 window.modhub API（electron/preload.cjs）→ 型別宣告 src/modhub-api.d.ts
//   node scripts/api-types.cjs          重新產生
//   node scripts/api-types.cjs --check  只檢查是不是最新的（test/api-contract.test.cjs 也會檢查）
// 編輯器（VS Code）靠這個檔案在 api.xxx( 時提示有哪些函式、要幾個參數、對應哪個 IPC 頻道
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.join(__dirname, '..');
const PRELOAD = path.join(ROOT, 'electron', 'preload.cjs');
const OUT = path.join(ROOT, 'src', 'modhub-api.d.ts');

/**
 * 讀 preload 裡 exposeInMainWorld('modhub', { ... }) 的每一項：
 * { name, kind: 'invoke' | 'send' | 'event' | 'other', params: [名稱], channel }
 */
function parsePreload(src) {
  const start = src.indexOf("exposeInMainWorld('modhub', {");
  if (start < 0) throw new Error('preload.cjs 裡找不到 exposeInMainWorld(\'modhub\'');
  const body = src.slice(start);
  const out = [];
  const re = /^\s{2}([A-Za-z_$][\w$]*):\s*(.+)$/gm;
  for (const m of body.matchAll(re)) {
    const [, name, rest] = m;
    let e = /^on\('([^']+)'\)/.exec(rest);
    if (e) { out.push({ name, kind: 'event', params: ['cb'], channel: e[1] }); continue; }
    e = /^(?:async\s*)?\(([^)]*)\)\s*=>\s*(.*)$/.exec(rest) || /^(?:async\s*)?([A-Za-z_$][\w$]*)\s*=>\s*(.*)$/.exec(rest);
    if (!e) { out.push({ name, kind: 'other', params: [], channel: '' }); continue; }
    const params = e[1].split(',').map((p) => p.trim().replace(/\s*=.*$/, '')).filter(Boolean);
    const inv = /ipcRenderer\.(invoke|send)\('([^']+)'/.exec(e[2]);
    out.push({ name, kind: inv ? inv[1] : 'other', params, channel: inv ? inv[2] : '' });
  }
  if (out.length < 50) throw new Error(`preload API 只讀到 ${out.length} 個，解析規則可能失效`);
  // 一行寫了兩項（或跨行）時上面的規則會漏掉：用 IPC 呼叫的總數對一下
  const ipcCalls = (body.match(/ipcRenderer\.(?:invoke|send)\('/g) || []).length + (body.match(/\bon\('/g) || []).length;
  const parsed = out.filter((e) => e.kind !== 'other').length;
  if (ipcCalls !== parsed) throw new Error(`preload 有 ${ipcCalls} 個 IPC 呼叫，只解析到 ${parsed} 個：每項請寫在單獨一行`);
  return out;
}

function render(entries) {
  const lines = [
    '// 自動產生：node scripts/api-types.cjs（來源 electron/preload.cjs），不要手改',
    '// 參數型別都是 any：這裡只管「有沒有這個函式、最多幾個參數、對應哪個 IPC 頻道」',
    '/* eslint-disable */',
    'interface ModhubApi {',
  ];
  for (const e of entries) {
    const params = e.params.map((p) => (p.startsWith('...') ? `${p}: any[]` : `${p}?: any`)).join(', ');
    if (e.kind === 'event') {
      lines.push(`  /** 事件 ${e.channel}；回傳取消訂閱的函式 */`, `  ${e.name}(cb: (payload: any) => void): () => void;`);
    } else if (e.kind === 'send') {
      lines.push(`  /** ${e.channel}（不等回應） */`, `  ${e.name}(${params}): void;`);
    } else {
      lines.push(...(e.channel ? [`  /** ${e.channel} */`] : []), `  ${e.name}(${params}): ${e.kind === 'invoke' ? 'Promise<any>' : 'any'};`);
    }
  }
  lines.push('}', '', 'interface Window {', '  modhub: ModhubApi;', '}', '');
  return lines.join('\n');
}

function generate() {
  return render(parsePreload(fs.readFileSync(PRELOAD, 'utf8').replace(/\r\n/g, '\n')));
}

if (require.main === module) {
  const text = generate();
  if (process.argv.includes('--check')) {
    const cur = fs.existsSync(OUT) ? fs.readFileSync(OUT, 'utf8') : '';
    if (cur.replace(/\r\n/g, '\n') !== text) { console.error('src/modhub-api.d.ts 不是最新的，請執行 node scripts/api-types.cjs'); process.exit(1); }
    console.log('src/modhub-api.d.ts 是最新的');
  } else {
    fs.writeFileSync(OUT, text);
    console.log(`已產生 ${path.relative(ROOT, OUT)}`);
  }
}

module.exports = { parsePreload, render, generate, OUT };

// 覆蓋率報告：主程序（node --test 內建覆蓋率）＋ 介面（vitest + v8）
// 結果：終端機印摘要；coverage/ui/ 有介面的 HTML 報告；coverage/summary.md 給 CI 貼到 job summary
// 每個 electron/ 檔案的行覆蓋率都列出來，低於 LOW 的標出來，方便挑下一個要補測試的檔案
const { spawnSync } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.join(__dirname, '..');
const OUT = path.join(ROOT, 'coverage');
const LOW = 50;
fs.mkdirSync(OUT, { recursive: true });

function run(cmd, args) {
  const r = spawnSync(cmd, args, { cwd: ROOT, encoding: 'utf8', shell: process.platform === 'win32', maxBuffer: 64 * 1024 * 1024 });
  return { code: r.status ?? 1, out: `${r.stdout || ''}${r.stderr || ''}` };
}

/** node --test 的覆蓋率表格：「# file | line % | branch % | funcs % | uncovered」，資料夾用縮排表示 */
function parseNodeTable(text) {
  const rows = [];
  const dirs = []; // dirs[深度] = 資料夾名稱
  for (const raw of text.split('\n')) {
    const line = raw.replace(/^[#ℹ] ?/, '');
    const cells = line.split('|');
    if (cells.length < 4) continue;
    const name = cells[0].trimEnd();
    const depth = name.length - name.trimStart().length;
    const label = name.trim();
    if (!label || label === 'file') continue;
    const nums = cells.slice(1, 4).map((c) => c.trim());
    if (!nums[0]) { dirs[depth] = label; dirs.length = depth + 1; continue; }
    const file = label === 'all files' ? label : [...dirs.slice(0, depth), label].join('/');
    rows.push({ file, line: +nums[0], branch: +nums[1], funcs: +nums[2] });
  }
  return rows;
}

const main = run('node', ['--test', '--experimental-test-coverage', '--test-coverage-include=electron/**', 'test/*.test.cjs']);
const rows = parseNodeTable(main.out).filter((r) => r.file === 'all files' || /\.cjs$/.test(r.file));
const total = rows.find((r) => r.file === 'all files');
const ui = run('npx', ['vitest', 'run', '--coverage']);
let uiSum = null;
try { uiSum = JSON.parse(fs.readFileSync(path.join(OUT, 'ui', 'coverage-summary.json'), 'utf8')).total; } catch { /* vitest 失敗 */ }

const low = rows.filter((r) => r.file !== 'all files' && r.line < LOW).sort((a, b) => a.line - b.line);
const md = [
  '## 測試覆蓋率',
  '',
  '| 範圍 | 行 | 分支 | 函式 |',
  '|---|---|---|---|',
  total ? `| 主程序 electron/ | ${total.line}% | ${total.branch}% | ${total.funcs}% |` : '| 主程序 electron/ | （沒有結果） | | |',
  uiSum ? `| 介面 src/ | ${uiSum.lines.pct}% | ${uiSum.branches.pct}% | ${uiSum.functions.pct}% |` : '| 介面 src/ | （沒有結果） | | |',
  '',
  `### 行覆蓋率低於 ${LOW}% 的主程序檔案（${low.length}）`,
  '',
  ...low.map((r) => `- ${r.file}：${r.line}%`),
  '',
].join('\n');
fs.writeFileSync(path.join(OUT, 'summary.md'), md);
console.log(md);
if (process.env.GITHUB_STEP_SUMMARY) fs.appendFileSync(process.env.GITHUB_STEP_SUMMARY, md);

if (main.code || ui.code) {
  if (main.code) console.error(main.out.split('\n').filter((l) => /^not ok|# fail/.test(l)).join('\n'));
  if (ui.code) console.error(ui.out.slice(-3000));
  console.error('測試沒有全部通過');
  process.exit(1);
}

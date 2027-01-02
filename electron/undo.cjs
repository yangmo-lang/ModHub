// 操作復原：啟用 / 停用、移動、改名其實都是「資料夾改名」，記下每一步的 from → to，復原時反過來改回去
// 刪除、封存不能這樣復原（在資源回收筒、封存清單），只記一筆記號：不記的話 Ctrl+Z 會去復原更早、不相干的操作
const fs = require('node:fs');
const path = require('node:path');
const { fsError } = require('./scanner.cjs');

const MAX = 30;

/** child 在 parent 裡面（不含相同） */
function isInside(parent, child) {
  const rel = path.relative(path.resolve(parent), path.resolve(child));
  return Boolean(rel) && !rel.startsWith('..') && !path.isAbsolute(rel);
}

/** 同一個 MOD 的另一種名稱（啟用 ↔ 停用）：兩個並存的話會共用標籤，而且都切換不了 */
const counterpart = (p) => path.join(path.dirname(p), /^DISABLED_?/i.test(path.basename(p)) ? path.basename(p).replace(/^DISABLED_?/i, '') : `DISABLED_${path.basename(p)}`);

/** Mods\X\X → Mods\X：外層資料夾只剩這個 MOD 與 _cover 圖時，先把 MOD 搬出來、刪掉外層，再改回原名 */
function unnest(from, to) {
  const parent = from;
  const leftovers = fs.readdirSync(parent, { withFileTypes: true }).filter((e) => path.join(parent, e.name) !== path.resolve(to) && path.join(parent, e.name) !== to);
  const onlyCover = leftovers.every((e) => e.isFile() && /^_cover\.[a-z0-9]+$/i.test(e.name)) && path.dirname(path.resolve(to)) === path.resolve(parent);
  if (!onlyCover) throw new Error('原本的位置已有同名資料夾');
  const temp = path.join(path.dirname(parent), `.modhub-undo-${Date.now()}`);
  fs.renameSync(to, temp);
  try {
    for (const e of leftovers) fs.rmSync(path.join(parent, e.name), { force: true });
    fs.rmdirSync(parent);
  } catch (e) {
    try { fs.renameSync(temp, to); } catch {} // 刪不掉外層就搬回去
    throw e;
  }
  try {
    fs.renameSync(temp, from);
  } catch (e) {
    try { fs.mkdirSync(parent, { recursive: true }); fs.renameSync(temp, to); } catch {}
    throw e;
  }
}

function createUndo({ max = MAX, now = () => Date.now() } = {}) {
  const stack = []; // { id, gameId, label, steps: [{ from, to }], group, at }
  let seq = 0;

  // 各遊戲分開看：在別款做過操作，不影響回到這一款時復原
  const lastOf = (gameId) => stack.findLast((x) => x.gameId === gameId);

  /** 記一筆；同一個 group（例如「只啟用這個」分兩次呼叫）合併成一筆 */
  function record(gameId, label, steps, group) {
    const real = (steps || []).filter((s) => s && s.from && s.to && s.from !== s.to);
    if (!real.length) return null;
    const top = lastOf(gameId);
    if (group && top && top.group === group) {
      top.steps.push(...real);
      top.at = now();
      return top.id;
    }
    stack.push({ id: ++seq, gameId, label, steps: real, group: group || null, at: now() });
    // 上限也是每款各算，在別款連續操作不會把這一款的擠掉
    const mine = stack.filter((x) => x.gameId === gameId);
    if (mine.length > max) stack.splice(stack.indexOf(mine[0]), 1);
    return seq;
  }

  /** 記下「東西已經不在原位」的操作；where：'trash' | 'archive'；ids：封存的 id，還原時用來拿掉記號 */
  function gone(gameId, label, where, ids = []) {
    stack.push({ id: ++seq, gameId, label, steps: [], gone: where, ids: [...ids], group: null, at: now() });
    const mine = stack.filter((x) => x.gameId === gameId);
    if (mine.length > max) stack.splice(stack.indexOf(mine[0]), 1);
  }

  /** 封存的東西還原了：整批都還原後拿掉那筆記號，不然 Ctrl+Z 還會叫人去還原 */
  function restored(archiveId) {
    const i = stack.findIndex((x) => x.gone && x.ids.includes(archiveId));
    if (i < 0) return;
    stack[i].ids = stack[i].ids.filter((x) => x !== archiveId);
    if (!stack[i].ids.length) stack.splice(i, 1);
  }

  const peek = (gameId) => {
    const top = lastOf(gameId);
    return top ? { id: top.id, label: top.label, count: top.steps.length, at: top.at, ...(top.gone && { gone: top.gone }) } : null;
  };

  /**
   * 復原這個遊戲最近的一筆
   * @param onMoved (from, to, step) 每改回一個資料夾後呼叫（更新預設組合的路徑）
   */
  function undo(gameId, onMoved = () => {}) {
    const top = lastOf(gameId);
    if (!top) return null;
    stack.splice(stack.indexOf(top), 1);
    if (top.gone) return { label: top.label, done: 0, errors: [], gone: top.gone };
    const errors = [];
    const locked = []; // 被別的程式占用、關掉就能再試的步驟
    let done = 0;
    for (const s of [...top.steps].reverse()) {
      const name = path.basename(s.from).replace(/^DISABLED_/i, '');
      try {
        if (!fs.existsSync(s.to)) throw new Error('資料夾已經不在了');
        const caseOnly = s.from.toLowerCase() === s.to.toLowerCase();
        const nested = isInside(s.from, s.to);
        if (nested) {
          // 移進同名分類（Mods\X → Mods\X\X）：分類資料夾是這次才建的，裡面只有封面時拿掉再搬回來
          unnest(s.from, s.to);
          onMoved(s.to, s.from, s);
          done++;
          continue;
        }
        if (!caseOnly && (fs.existsSync(s.from) || (fs.existsSync(counterpart(s.from)) && counterpart(s.from).toLowerCase() !== s.to.toLowerCase()))) throw new Error('原本的位置已有同名資料夾');
        fs.mkdirSync(path.dirname(s.from), { recursive: true });
        if (caseOnly) {
          const temp = path.join(path.dirname(s.to), `.modhub-undo-${Date.now()}`);
          fs.renameSync(s.to, temp);
          try {
            fs.renameSync(temp, s.from);
          } catch (e) {
            try { if (fs.existsSync(temp) && !fs.existsSync(s.to)) fs.renameSync(temp, s.to); } catch {}
            throw e;
          }
        } else {
          fs.renameSync(s.to, s.from);
        }
        onMoved(s.to, s.from, s);
        done++;
      } catch (e) {
        errors.push(`${name}：${fsError(e, s.to).message}`);
        if (/^(EPERM|EBUSY|EACCES)$/.test(e.code)) locked.unshift(s);
      }
    }
    // 放回去，再按一次還是復原這一筆；丟掉的話，下一次會復原到更早、不相干的操作
    if (locked.length) stack.push({ ...top, steps: locked });
    return { label: top.label, done, errors };
  }

  return { record, gone, restored, peek, undo, _stack: stack };
}

module.exports = { createUndo, MAX };

// 操作復原：啟用 / 停用、移動、改名其實都是「資料夾改名」，記下每一步的 from → to，復原時反過來改回去
// 刪除不在這裡（已經移到資源回收筒，從回收筒還原即可）
const fs = require('node:fs');
const path = require('node:path');

const MAX = 30;

function createUndo({ max = MAX, now = () => Date.now() } = {}) {
  const stack = []; // { id, gameId, label, steps: [{ from, to }], group, at }
  let seq = 0;

  /** 記一筆；同一個 group（例如「只啟用這個」分兩次呼叫）合併成一筆 */
  function record(gameId, label, steps, group) {
    const real = (steps || []).filter((s) => s && s.from && s.to && s.from !== s.to);
    if (!real.length) return null;
    const top = stack[stack.length - 1];
    if (group && top && top.group === group && top.gameId === gameId) {
      top.steps.push(...real);
      top.at = now();
      return top.id;
    }
    stack.push({ id: ++seq, gameId, label, steps: real, group: group || null, at: now() });
    while (stack.length > max) stack.shift();
    return seq;
  }

  const peek = (gameId) => {
    const top = stack[stack.length - 1];
    return top && top.gameId === gameId ? { id: top.id, label: top.label, count: top.steps.length, at: top.at } : null;
  };

  /**
   * 復原最近一筆（只限同一個遊戲）
   * @param onMoved (from, to) 每改回一個資料夾後呼叫（更新預設組合的路徑）
   */
  function undo(gameId, onMoved = () => {}) {
    const top = stack[stack.length - 1];
    if (!top || top.gameId !== gameId) return null;
    stack.pop();
    const errors = [];
    let done = 0;
    for (const s of [...top.steps].reverse()) {
      const name = path.basename(s.from).replace(/^DISABLED_/i, '');
      try {
        if (!fs.existsSync(s.to)) throw new Error('資料夾已經不在了');
        const caseOnly = s.from.toLowerCase() === s.to.toLowerCase();
        if (!caseOnly && fs.existsSync(s.from)) throw new Error('原本的位置已有同名資料夾');
        fs.mkdirSync(path.dirname(s.from), { recursive: true });
        if (caseOnly) {
          const temp = path.join(path.dirname(s.to), `.modhub-undo-${Date.now()}`);
          fs.renameSync(s.to, temp);
          fs.renameSync(temp, s.from);
        } else {
          fs.renameSync(s.to, s.from);
        }
        onMoved(s.to, s.from);
        done++;
      } catch (e) {
        errors.push(`${name}：${e.message}`);
      }
    }
    return { label: top.label, done, errors };
  }

  return { record, peek, undo, _stack: stack };
}

module.exports = { createUndo, MAX };

// 自己組的配隊：存在這台電腦的 localStorage，每款遊戲一份
export const TEAM_SIZE = { SRMI: 4, GIMI: 4, EFMI: 4, ZZMI: 3 };
export const MAX_TEAMS = 20;
const NAME_MAX = 20;
const CHALLENGE_MAX = 12;
const keyOf = (gameId) => `modhub.teams.${gameId}`;
const isObj = (v) => Boolean(v) && typeof v === 'object' && !Array.isArray(v);
const isText = (v) => typeof v === 'string' && v !== '';

/** 讀回存的配隊；壞掉的 JSON、格式不對的項目都丟掉 */
export function loadTeams(gameId) {
  try {
    const list = JSON.parse(localStorage.getItem(keyOf(gameId)) || '[]');
    if (!Array.isArray(list)) return [];
    const size = TEAM_SIZE[gameId] || 4;
    const seen = new Set();
    const out = [];
    for (const x of list) {
      if (!isObj(x) || !isText(x.id) || seen.has(x.id) || !isText(x.name) || !Array.isArray(x.members)) continue;
      const members = [...new Set(x.members.filter(isText))].slice(0, size);
      if (!members.length) continue;
      const b = x.buddy;
      const buddy = isObj(b) && isText(b.id) && isText(b.name) ? { id: b.id, name: b.name, icon: typeof b.icon === 'string' ? b.icon : '' } : null;
      seen.add(x.id);
      out.push({ id: x.id, name: x.name.slice(0, NAME_MAX), members, buddy });
    }
    return out.slice(0, MAX_TEAMS);
  } catch { return []; }
}

/** 存不了（空間滿了、被停用）回 false */
export function saveTeams(gameId, teams) {
  try {
    localStorage.setItem(keyOf(gameId), JSON.stringify(teams));
    return true;
  } catch { return false; }
}

/** localStorage 的鍵是哪一款的配隊；不是配隊回 undefined */
export const teamsGame = (key) => /^modhub\.teams\.([A-Z]{4})$/.exec(key)?.[1];

/** 匯入時：這台電腦的在前，只補上沒有的那幾隊 */
export function mergeTeams(mine, imported) {
  const have = new Set(mine.map((x) => x.id));
  return [...mine, ...imported.filter((x) => !have.has(x.id))].slice(0, MAX_TEAMS);
}

/** 匯入後放不下的有幾隊 */
export const teamsLeft = (merged, imported) => { const have = new Set(merged.map((x) => x.id)); return imported.filter((x) => !have.has(x.id)).length; };

/** 角色的識別；官方偶爾沒給 id，和戰績其他地方一樣改用名字 */
export const charId = (c) => String(c.id || c.name);

/** 第一個沒用過的「配隊 N」；format 讓介面換成目前的語言 */
export function nextTeamName(teams, format = (n) => `配隊 ${n}`) {
  const used = new Set(teams.map((x) => x.name));
  let n = 1;
  while (used.has(format(n))) n += 1;
  return format(n);
}

/** 點一下加到最後面、再點一下拿掉；滿了就不動 */
export function toggleMember(members, id, size) {
  if (members.includes(id)) return members.filter((x) => x !== id);
  return members.length >= size ? members : [...members, id];
}

/** 挑戰紀錄標籤裡的邦布名字（只有絕區零有） */
export const buddyOf = (label) => /邦布 (.+)$/.exec(label || '')?.[1] || '';

/** 挑戰紀錄裡用過的隊伍（本期在前、不看順序去重複），只留自己有的角色。buddy 是邦布的名字（只有絕區零寫在標籤裡） */
export function challengeTeams(challenges, characters, size) {
  const own = new Map((characters || []).map((c) => [charId(c), c]));
  const current = (ch) => (ch.period === '本期' ? 0 : 1);
  const seen = new Set();
  const out = [];
  for (const ch of [...(challenges || [])].sort((a, b) => current(a) - current(b))) {
    for (const floor of ch.floors || []) {
      for (const team of floor.teams || []) {
        // 等級比自己那一隻高的是借來的角色
        const members = [...new Set((team.members || [])
          .filter((m) => own.has(String(m.id)) && Number(m.level) <= Number(own.get(String(m.id)).level))
          .map((m) => String(m.id)))].slice(0, size);
        const key = [...members].sort().join(',');
        if (members.length < 2 || seen.has(key)) continue;
        seen.add(key);
        const buddy = buddyOf(team.label);
        out.push({ label: [ch.title, floor.name].filter(Boolean).join(' · '), members, buddy });
        if (out.length >= CHALLENGE_MAX) return out;
      }
    }
  }
  return out;
}

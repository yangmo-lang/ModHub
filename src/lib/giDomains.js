/**
 * 原神天賦書的秘境開放日：每個地區三套書，週一 / 四、週二 / 五、週三 / 六輪流，週日全開
 * 每天 04:00（伺服器時間）換日；這裡用本機時間減 4 小時，亞服（UTC+8）玩家在台灣剛好對上
 * 名稱用簡體與繁體都比對（材料名稱來自 nanoka，轉過繁體）
 */
const SERIES = [
  // [週一四, 週二五, 週三六]
  ['自由', '抗爭', '詩文'], // 蒙德
  ['繁榮', '勤勞', '黃金'], // 璃月
  ['浮世', '風雅', '天光'], // 稻妻
  ['諍言', '巧思', '篤行'], // 須彌
  ['公平', '正義', '秩序'], // 楓丹
  ['角逐', '焚燔', '紛爭'], // 納塔
  ['月光', '樂園', '浪跡'], // 挪德卡萊
  ['慈愛', '堅忍', '榮光'], // 至冬
];
const SIMPLE = { 抗爭: '抗争', 詩文: '诗文', 繁榮: '繁荣', 勤勞: '勤劳', 黃金: '黄金', 風雅: '风雅', 諍言: '诤言', 篤行: '笃行', 正義: '正义', 紛爭: '纷争', 樂園: '乐园', 浪跡: '浪迹', 慈愛: '慈爱', 堅忍: '坚忍', 榮光: '荣光' };
export const DAY_NAMES = ['日', '一', '二', '三', '四', '五', '六'];
const SLOT_DAYS = [[1, 4], [2, 5], [3, 6]];

const BOOK_RE = /[「"“]([^」"”]+)[」"”]的(教導|指引|哲學|教导|哲学)/;

/**
 * 天賦書材料 → { series, days: [週幾] }；不是天賦書回 null
 * @param week nanoka 給的輪替（0 週一四、1 週二五、2 週三六）；沒有就查上面的表
 */
export function bookDays(name, week) {
  const m = BOOK_RE.exec(String(name || ''));
  if (!m) return null;
  const word = m[1];
  if (SLOT_DAYS[week]) {
    const known = SERIES.flat().find((s) => s === word || SIMPLE[s] === word);
    return { series: known || word, days: [...SLOT_DAYS[week], 0] };
  }
  for (const row of SERIES) {
    for (let i = 0; i < 3; i++) {
      if (row[i] === word || SIMPLE[row[i]] === word) return { series: row[i], days: [...SLOT_DAYS[i], 0] };
    }
  }
  return null;
}

/** 遊戲裡的「今天」是週幾（04:00 換日） */
export function gameWeekday(now = new Date()) {
  return new Date(now.getTime() - 4 * 3600 * 1000).getDay();
}

/** 今天開放的天賦書系列 */
export function todayBooks(now = new Date()) {
  const d = gameWeekday(now);
  if (d === 0) return SERIES.flat();
  const slot = SLOT_DAYS.findIndex((x) => x.includes(d));
  return SERIES.map((row) => row[slot]);
}

/** 「今天可刷」或「週二、週五」 */
export function dayText(info, now = new Date()) {
  if (!info) return '';
  const d = gameWeekday(now);
  if (info.days.includes(d)) return '今天可刷';
  return info.days.filter((x) => x !== 0).map((x) => `週${DAY_NAMES[x]}`).join('、');
}

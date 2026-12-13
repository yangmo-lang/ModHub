// 戰績：角色狀況與深淵類挑戰紀錄（入口模組）
//
// 各遊戲實作拆分在 ./records/：
//   shared.cjs    共用常數、時間／排名格式化、專武角標、HoYoLAB DS 與錯誤處理
//   hsr.cjs       星鐵（HoYoLAB：忘卻之庭、虛構敘事、末日幻影、異相仲裁）
//   zzz.cjs       絕區零（HoYoLAB：式輿防衛戰、危局強襲戰）
//   gi.cjs        原神（HoYoLAB：深境螺旋、幻想真境劇詩、幽境危戰）
//   endfield.cjs  終末地（SKPORT / 森空島：名片、幹員、每日簽到）
//
// API 來源：genshin.py（seriaati/genshin.py）、skport-api-docs（AixLnyt/skport-api-docs）
const {
  RECORD_GAMES, HSR_RECORD, ZZZ_RECORD, GI_RECORD, SK, badgeOf,
  fmtTime, fmtSecs, fmtPercent, hoyoDs, hoyoError,
} = require('./records/shared.cjs');
const { hsrChallenge, hsrPeak, normalizeHsr, fetchHsr } = require('./records/hsr.cjs');
const { zzzShiyu, zzzAssault, normalizeZzz, fetchZzz } = require('./records/zzz.cjs');
const { giAbyss, giTheater, giStygian, normalizeGi, fetchGi } = require('./records/gi.cjs');
const { skSign, normalizeEndfield, skSession, fetchEndfield, efAttendanceInfo, endfieldAttendance } = require('./records/endfield.cjs');

module.exports = {
  RECORD_GAMES, HSR_RECORD, ZZZ_RECORD, GI_RECORD, SK, badgeOf,
  fmtTime, fmtSecs, fmtPercent, hoyoDs, hoyoError, skSign,
  normalizeHsr, normalizeZzz, normalizeEndfield, normalizeGi, giAbyss, giTheater, giStygian, hsrChallenge, hsrPeak, zzzShiyu, zzzAssault,
  fetchHsr, fetchZzz, fetchGi, fetchEndfield, skSession, endfieldAttendance, efAttendanceInfo,
};

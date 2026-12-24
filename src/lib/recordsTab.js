// 戰績分頁上次看的子分頁：連看幾款的深淵時不用每款都再點一次
// 放在獨立的小模組，總覽要指定子分頁時不必把延後載入的 Records 拉進主程式包
let lastTab = 'chars';
export const getRecordsTab = () => lastTab;
export const setRecordsTab = (t) => { lastTab = t; };

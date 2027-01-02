// 用測試資料夾（MODHUB_USER_DATA）開 ModHub 時，不自動找電腦裡真的 MaaEnd、OneDragon、三月七小助手：
// 測試的設定是空的，一找到就會照空的設定去改它們的檔案。要測就在設定裡指定測試用的資料夾
const isolated = () => Boolean(process.env.MODHUB_USER_DATA);

module.exports = { isolated };

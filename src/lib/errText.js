// IPC 錯誤 → 給人看的文字：拿掉 Electron 加的前綴與錯誤類別（Error:、TypeError: …）。
// 英文原文翻成中文在主程序做（electron/err-text.cjs），這裡只負責去前綴。整個介面共用這一份
export const errText = (e) => String(e?.message || e)
  .replace(/^Error invoking remote method '[^']+': /, '')
  .replace(/^(?:[A-Z]\w*)?Error: /, '');

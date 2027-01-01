import { useRef, useState } from 'react';

/**
 * 設定表單的存檔排隊：一次存一筆，照順序
 * 平常存檔時整張表單先鎖住，避免連點。soft 是「離開數字欄位」引起的存檔：按下別的按鈕也會先離開欄位，
 * 鎖住會把那一下點擊吃掉，正在填的下一格也會被中斷而沒存到，所以不鎖，接著的動作排在後面存。
 * 呼叫端要先把新的值反映在畫面上，後面那一筆才會以新的內容為準
 * @returns { busy, run(fn, soft) → Promise, saving：ref，還沒存完的筆數 }
 */
export default function useSaveQueue() {
  const [busy, setBusy] = useState(false);
  const saving = useRef(0);
  const chain = useRef(Promise.resolve());
  const run = (fn, soft = false) => {
    saving.current += 1;
    if (!soft) setBusy(true);
    const p = chain.current.then(fn).finally(() => {
      saving.current -= 1;
      if (!saving.current) setBusy(false);
    });
    chain.current = p.catch(() => {});
    return p;
  };
  return { busy, run, saving };
}

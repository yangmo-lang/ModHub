import React, { useEffect, useState } from 'react';
import { api } from './common.jsx';

/** 「在遊戲內面板（快捷鍵）選○○就有「○○」按鈕」：快捷鍵讀目前的設定，不寫死 Alt+N */
export default function OverlayHint({ game, button }) {
  const [hotkey, setHotkey] = useState('');
  useEffect(() => { Promise.resolve(api.overlayGetHotkey?.()).then((h) => setHotkey(h?.hotkey || '')).catch(() => {}); }, []);
  return <>在遊戲內面板{hotkey ? `（${hotkey}）` : ''}選{game}就有「{button}」按鈕。</>;
}

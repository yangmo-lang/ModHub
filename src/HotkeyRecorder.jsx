import React, { useEffect, useState } from 'react';
import { t } from './i18n/index.js';

// KeyboardEvent → Electron accelerator 的按鍵名稱
function keyName(e) {
  const c = e.code || '';
  if (/^Key[A-Z]$/.test(c)) return c.slice(3);
  if (/^Digit\d$/.test(c)) return c.slice(5);
  if (/^F\d{1,2}$/.test(c)) return c;
  if (/^Numpad\d$/.test(c)) return `num${c.slice(6)}`;
  const map = {
    Space: 'Space', Tab: 'Tab', Backspace: 'Backspace', Delete: 'Delete', Insert: 'Insert', Enter: 'Enter',
    ArrowUp: 'Up', ArrowDown: 'Down', ArrowLeft: 'Left', ArrowRight: 'Right', Home: 'Home', End: 'End',
    PageUp: 'PageUp', PageDown: 'PageDown', Backquote: '`', Minus: '-', Equal: '=', BracketLeft: '[',
    BracketRight: ']', Backslash: '\\', Semicolon: ';', Quote: "'", Comma: ',', Period: '.', Slash: '/',
  };
  return map[c] || null;
}

/** 快捷鍵輸入框：點一下後直接按組合鍵。錄的時候呼叫 suspend(true)，免得按到目前的快捷鍵就被觸發 */
export default function HotkeyRecorder({ value, onApply, suspend, onStart, label }) {
  const [recording, setRecording] = useState(false);
  useEffect(() => () => { suspend(false); }, []); // eslint-disable-line react-hooks/exhaustive-deps
  const start = () => { onStart?.(); setRecording(true); suspend(true); };
  const stop = () => { setRecording(false); suspend(false); };
  const onKeyDown = async (e) => {
    if (!recording) return;
    e.preventDefault();
    e.stopPropagation();
    if (e.key === 'Escape' && !e.altKey && !e.ctrlKey && !e.shiftKey) { stop(); return; }
    const k = keyName(e);
    if (!k) return; // 只按了修飾鍵，繼續等
    const mods = [e.ctrlKey && 'Ctrl', e.altKey && 'Alt', e.shiftKey && 'Shift', e.metaKey && 'Super'].filter(Boolean);
    await onApply([...mods, k].join('+'));
    stop(); // 換的若是別組快捷鍵，暫停中的那幾個要恢復
  };
  return (
    <input
      className={`hotkey-input ${recording ? 'recording' : ''}`}
      aria-label={label}
      readOnly
      value={recording ? t('請按下組合鍵…（Esc 取消）') : value || t('（已停用）')} // 編譯時不會翻 value
      onClick={start}
      onBlur={() => recording && stop()}
      onKeyDown={onKeyDown}
      title="點一下後按下新的組合鍵"
    />
  );
}

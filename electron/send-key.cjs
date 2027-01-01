// 把 MOD ini 裡的 [Key…] 按鍵字串轉成 Windows 虛擬鍵碼，並透過標準 Win32 SendInput 送給執行中的遊戲視窗
//
// - 不注入遊戲、不讀寫記憶體，純粹在目前使用者權限下呼叫標準 SendInput（含硬體掃描碼與擴充鍵旗標）
// - 若遊戲以系統管理員權限執行而 ModHub 為一般權限，Windows UIPI 會擋下輸入；啟動前先偵測並明確告知使用者，不靜默失敗
// - 使用單一常駐 PowerShell 子程序（首次點擊才啟動，閒置 3 分鐘自動結束），避免每次點擊重複編譯 C# 造成延遲
const { spawn } = require('node:child_process');
const { exesOf } = require('./overlay.cjs');

const IDLE_MS = 3 * 60 * 1000;
const REQUEST_TIMEOUT_MS = 12000;

const MOD_VK = {
  ctrl: 0x11, control: 0x11, vk_control: 0x11,
  lctrl: 0xa2, lcontrol: 0xa2, vk_lcontrol: 0xa2,
  rctrl: 0xa3, rcontrol: 0xa3, vk_rcontrol: 0xa3,
  alt: 0x12, menu: 0x12, vk_menu: 0x12,
  lalt: 0xa4, lmenu: 0xa4, vk_lmenu: 0xa4,
  ralt: 0xa5, rmenu: 0xa5, vk_rmenu: 0xa5,
  shift: 0x10, vk_shift: 0x10,
  lshift: 0xa0, vk_lshift: 0xa0,
  rshift: 0xa1, vk_rshift: 0xa1,
  win: 0x5b, lwin: 0x5b, vk_lwin: 0x5b,
  rwin: 0x5c, vk_rwin: 0x5c,
};

const KEY_VK = {
  back: 0x08, backspace: 0x08, tab: 0x09,
  return: 0x0d, enter: 0x0d,
  pause: 0x13, capital: 0x14, capslock: 0x14,
  escape: 0x1b, esc: 0x1b, space: 0x20,
  prior: 0x21, pgup: 0x21, pageup: 0x21,
  next: 0x22, pgdn: 0x22, pagedown: 0x22,
  end: 0x23, home: 0x24,
  left: 0x25, up: 0x26, right: 0x27, down: 0x28,
  snapshot: 0x2c, printscreen: 0x2c,
  insert: 0x2d, delete: 0x2e, del: 0x2e,
  multiply: 0x6a, add: 0x6b, subtract: 0x6d, decimal: 0x6e, divide: 0x6f,
  numlock: 0x90, scroll: 0x91, scrolllock: 0x91,
  oem_1: 0xba, ';': 0xba,
  oem_plus: 0xbb, '=': 0xbb, '+': 0xbb,
  oem_comma: 0xbc, ',': 0xbc,
  oem_minus: 0xbd, '-': 0xbd,
  oem_period: 0xbe, '.': 0xbe,
  oem_2: 0xbf, '/': 0xbf,
  oem_3: 0xc0, '`': 0xc0, '~': 0xc0,
  oem_4: 0xdb, '[': 0xdb,
  oem_5: 0xdc, '\\': 0xdc,
  oem_6: 0xdd, ']': 0xdd,
  oem_7: 0xde, "'": 0xde,
};

const EXTENDED_VK = new Set([
  0x21, 0x22, 0x23, 0x24, 0x25, 0x26, 0x27, 0x28, // PageUp/Down, End, Home, Arrows
  0x2c, 0x2d, 0x2e, // PrintScreen, Insert, Delete
  0x5b, 0x5c, // LWin, RWin
  0x6f, 0x90, // Numpad Divide, NumLock
  0xa3, 0xa5, // RCtrl, RAlt
]);

const MOUSE_VK = new Set([0x01, 0x02, 0x04, 0x05, 0x06]);
const MOD_SET = new Set(Object.values(MOD_VK));

/** 把單一 3DMigoto 按鍵代號轉成 Windows 虛擬鍵碼；無法以鍵盤送出回傳 null */
function tokenToVk(token) {
  const low = String(token || '').trim().toLowerCase();
  if (!low || low.startsWith('no_') || low.startsWith('xb_')) return null;
  if (MOD_VK[low] !== undefined) return { vk: MOD_VK[low], mod: true };
  const stripped = low.replace(/^vk_/, '');
  if (/^(l|r|m|x)button\d?$/.test(stripped)) return null;
  if (KEY_VK[stripped] !== undefined) return { vk: KEY_VK[stripped], mod: false };
  if (/^[a-z]$/.test(stripped)) return { vk: stripped.toUpperCase().charCodeAt(0), mod: false };
  if (/^[0-9]$/.test(stripped)) return { vk: stripped.charCodeAt(0), mod: false };
  if (/^numpad[0-9]$/.test(stripped)) return { vk: 0x60 + Number(stripped.slice(6)), mod: false };
  if (/^f([1-9]|1[0-9]|2[0-4])$/.test(stripped)) return { vk: 0x6f + Number(stripped.slice(1)), mod: false };
  if (/^0x[0-9a-f]{1,2}$/.test(low)) {
    const code = parseInt(low, 16);
    if (code < 0x08 || code > 0xfe || MOUSE_VK.has(code)) return null;
    return { vk: code, mod: MOD_SET.has(code) };
  }
  return null;
}

/** 擋掉會誤關遊戲或鎖定電腦的系統組合鍵 */
function isDangerousCombo(mods, keys) {
  const hasAlt = mods.some((m) => m === 0x12 || m === 0xa4 || m === 0xa5);
  const hasCtrl = mods.some((m) => m === 0x11 || m === 0xa2 || m === 0xa3);
  const hasWin = mods.some((m) => m === 0x5b || m === 0x5c);
  if (hasAlt && keys.includes(0x73)) return true; // Alt+F4
  if (hasAlt && keys.includes(0x09)) return true; // Alt+Tab
  if (hasCtrl && hasAlt && keys.includes(0x2e)) return true; // Ctrl+Alt+Del
  if (hasWin && keys.includes(0x4c)) return true; // Win+L
  return false;
}

/**
 * 解析 3DMigoto 的 key / back 原文（例如 `no_alt ctrl 7`、`no_modifiers \`、`vk_numpad5`）
 * @returns {{ mods: number[], keys: number[] } | null} 無法送出時回傳 null
 */
function parseKeyCombo(raw) {
  const tokens = String(raw || '').trim().split(/\s+/).filter(Boolean);
  if (!tokens.length) return null;
  const mods = [];
  const keys = [];
  for (const t of tokens) {
    const low = t.toLowerCase();
    if (low.startsWith('no_')) continue;
    const r = tokenToVk(t);
    if (!r) return null;
    if (r.mod) { if (!mods.includes(r.vk)) mods.push(r.vk); }
    else if (!keys.includes(r.vk)) keys.push(r.vk);
  }
  if (!keys.length || keys.length > 3 || isDangerousCombo(mods, keys)) return null;
  return { mods, keys };
}

/** gameId（含 EFF）→ 對應遊戲的執行檔名稱清單（不含副檔名，給 Process.GetProcessesByName 用） */
function processNamesFor(gameId) {
  const id = gameId === 'EFF' ? 'EFMI' : gameId;
  return exesOf(id).map((exe) => exe.replace(/\.exe$/i, ''));
}

// 單一常駐 PowerShell 幫手：首次啟動編譯 C# 一次，之後從 stdin 逐行讀 JSON 請求並回覆 JSON
const HELPER_SCRIPT = `
$ErrorActionPreference = 'Stop'
[Console]::InputEncoding = [Text.Encoding]::UTF8
[Console]::OutputEncoding = [Text.Encoding]::UTF8

Add-Type -TypeDefinition @"
using System;
using System.Diagnostics;
using System.Runtime.InteropServices;
using System.Security.Principal;
using System.Threading;

public static class ModHubKeySender {
  [StructLayout(LayoutKind.Sequential)]
  struct MOUSEINPUT { public int dx; public int dy; public uint mouseData; public uint dwFlags; public uint time; public IntPtr dwExtraInfo; }
  [StructLayout(LayoutKind.Sequential)]
  struct KEYBDINPUT { public ushort wVk; public ushort wScan; public uint dwFlags; public uint time; public IntPtr dwExtraInfo; }
  [StructLayout(LayoutKind.Sequential)]
  struct HARDWAREINPUT { public uint uMsg; public ushort wParamL; public ushort wParamH; }
  [StructLayout(LayoutKind.Explicit)]
  struct InputUnion {
    [FieldOffset(0)] public MOUSEINPUT mi;
    [FieldOffset(0)] public KEYBDINPUT ki;
    [FieldOffset(0)] public HARDWAREINPUT hi;
  }
  [StructLayout(LayoutKind.Sequential)]
  struct INPUT { public uint type; public InputUnion u; }

  const uint INPUT_KEYBOARD = 1;
  const uint KEYEVENTF_EXTENDEDKEY = 0x0001;
  const uint KEYEVENTF_KEYUP = 0x0002;
  const uint PROCESS_QUERY_LIMITED_INFORMATION = 0x1000;
  const uint TOKEN_QUERY = 0x0008;
  const int SW_RESTORE = 9;

  [DllImport("user32.dll", SetLastError = true)] static extern uint SendInput(uint nInputs, INPUT[] pInputs, int cbSize);
  [DllImport("user32.dll")] static extern uint MapVirtualKey(uint uCode, uint uMapType);
  [DllImport("user32.dll")] static extern bool SetForegroundWindow(IntPtr hWnd);
  [DllImport("user32.dll")] static extern IntPtr GetForegroundWindow();
  [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr hWnd, out uint pid);
  [DllImport("user32.dll")] static extern bool IsIconic(IntPtr hWnd);
  [DllImport("user32.dll")] static extern bool IsWindowVisible(IntPtr hWnd);
  [DllImport("user32.dll")] static extern bool ShowWindow(IntPtr hWnd, int nCmdShow);
  [DllImport("kernel32.dll", SetLastError = true)] static extern IntPtr OpenProcess(uint access, bool inherit, int pid);
  [DllImport("kernel32.dll", SetLastError = true)] static extern bool CloseHandle(IntPtr h);
  [DllImport("advapi32.dll", SetLastError = true)] static extern bool OpenProcessToken(IntPtr proc, uint access, out IntPtr token);
  [DllImport("advapi32.dll", SetLastError = true)] static extern bool GetTokenInformation(IntPtr token, int infoClass, out int info, int len, out int retLen);

  static bool IsSelfElevated() {
    try {
      using (var id = WindowsIdentity.GetCurrent()) {
        return new WindowsPrincipal(id).IsInRole(WindowsBuiltInRole.Administrator);
      }
    } catch { return false; }
  }

  static bool IsProcessElevated(int pid) {
    IntPtr hProc = OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, false, pid);
    if (hProc == IntPtr.Zero) return true;
    try {
      IntPtr hTok;
      if (!OpenProcessToken(hProc, TOKEN_QUERY, out hTok)) {
        // ERROR_ACCESS_DENIED (5) indicates the target process runs at a higher privilege level
        return Marshal.GetLastWin32Error() == 5;
      }
      try {
        int elev = 0, ret = 0;
        if (GetTokenInformation(hTok, 20, out elev, 4, out ret)) return elev != 0;
        return false;
      } finally { CloseHandle(hTok); }
    } finally { CloseHandle(hProc); }
  }

  static bool IsExtended(int vk) {
    return (vk >= 0x21 && vk <= 0x28) || vk == 0x2c || vk == 0x2d || vk == 0x2e ||
           vk == 0x5b || vk == 0x5c || vk == 0x6f || vk == 0x90 || vk == 0xa3 || vk == 0xa5;
  }

  static INPUT MakeKey(int vk, bool up) {
    uint flags = (up ? KEYEVENTF_KEYUP : 0u) | (IsExtended(vk) ? KEYEVENTF_EXTENDEDKEY : 0u);
    INPUT inp = new INPUT();
    inp.type = INPUT_KEYBOARD;
    inp.u.ki = new KEYBDINPUT {
      wVk = (ushort)vk,
      wScan = (ushort)MapVirtualKey((uint)vk, 0),
      dwFlags = flags,
      time = 0,
      dwExtraInfo = IntPtr.Zero
    };
    return inp;
  }

  static bool SendMany(int[] vks, bool up) {
    if (vks == null || vks.Length == 0) return true;
    INPUT[] arr = new INPUT[vks.Length];
    for (int i = 0; i < vks.Length; i++) {
      int idx = up ? (vks.Length - 1 - i) : i;
      arr[i] = MakeKey(vks[idx], up);
    }
    return SendInput((uint)arr.Length, arr, Marshal.SizeOf(typeof(INPUT))) == (uint)arr.Length;
  }

  // SendInput always goes to the foreground window: wait until it really belongs to the game
  public static bool WaitForeground(int pid, int ms) {
    for (int waited = 0; ; waited += 20) {
      uint owner = 0;
      IntPtr fg = GetForegroundWindow();
      if (fg != IntPtr.Zero) GetWindowThreadProcessId(fg, out owner);
      if (owner == (uint)pid) return true;
      if (waited >= ms) return false;
      Thread.Sleep(20);
    }
  }

  public static string SendToGame(string[] procNames, int[] mods, int[] keys) {
    Process target = null;
    Process fallback = null;
    foreach (var name in procNames) {
      Process[] list;
      try { list = Process.GetProcessesByName(name); } catch { continue; }
      foreach (var p in list) {
        try {
          if (p.MainWindowHandle != IntPtr.Zero) {
            if (IsWindowVisible(p.MainWindowHandle)) { target = p; break; }
            if (fallback == null) fallback = p;
          }
        } catch {}
      }
      if (target != null) break;
    }
    if (target == null) target = fallback;
    if (target == null) return "NOT_RUNNING";

    if (!IsSelfElevated() && IsProcessElevated(target.Id)) return "UIPI";

    IntPtr hwnd = target.MainWindowHandle;
    if (IsIconic(hwnd)) ShowWindow(hwnd, SW_RESTORE);
    if (GetForegroundWindow() != hwnd) {
      SetForegroundWindow(hwnd);
      Thread.Sleep(40);
    } else {
      Thread.Sleep(15);
    }
    if (!WaitForeground(target.Id, 400)) return "NOT_FOREGROUND";

    bool ok = true;
    if (mods != null && mods.Length > 0) {
      ok = SendMany(mods, false) && ok;
      Thread.Sleep(15);
    }
    ok = SendMany(keys, false) && ok;
    Thread.Sleep(65);
    ok = SendMany(keys, true) && ok;
    if (mods != null && mods.Length > 0) {
      Thread.Sleep(15);
      ok = SendMany(mods, true) && ok;
    }
    return ok ? "OK" : "BLOCKED";
  }
}
"@

[Console]::Out.WriteLine('READY')
[Console]::Out.Flush()

while ($null -ne ($line = [Console]::In.ReadLine())) {
  if ([string]::IsNullOrWhiteSpace($line)) { continue }
  $reqId = 0
  try {
    $req = $line | ConvertFrom-Json
    $reqId = [int]$req.id
    $names = [string[]]@($req.procs)
    $mods = [int[]]@($req.mods)
    $keys = [int[]]@($req.keys)
    $code = [ModHubKeySender]::SendToGame($names, $mods, $keys)
    [Console]::Out.WriteLine(('{"id":' + $reqId + ',"code":"' + $code + '"}'))
  } catch {
    $msg = ($_.Exception.Message -replace '[\\\\"]', ' ' -replace '[\\r\\n]+', ' ')
    [Console]::Out.WriteLine(('{"id":' + $reqId + ',"code":"ERR","msg":"' + $msg + '"}'))
  }
  [Console]::Out.Flush()
}
`;

const CODE_ERROR = {
  NOT_RUNNING: { reason: 'not_running', message: '找不到執行中的遊戲視窗，請先啟動遊戲' },
  UIPI: { reason: 'uipi', message: '遊戲以系統管理員權限執行中，Windows 會擋下一般權限送出的按鍵；請改以系統管理員身分開啟 ModHub，或直接按鍵盤觸發' },
  NOT_FOREGROUND: { reason: 'not_foreground', message: '沒辦法切回遊戲視窗，按鍵沒有送出；請點一下遊戲畫面再試，或直接按鍵盤觸發' },
  BLOCKED: { reason: 'blocked', message: '無法將按鍵送進遊戲視窗，請改直接按鍵盤觸發' },
};

/** 建立常駐按鍵發送器（首次呼叫才啟動幫手程序，閒置自動關閉，排隊依序送出） */
function createKeySender({ spawnImpl = spawn, idleMs = IDLE_MS } = {}) {
  let child = null;
  let readyPromise = null;
  let idleTimer = null;
  let nextId = 1;
  let queue = Promise.resolve();
  const pending = new Map();

  function clearIdle() {
    if (idleTimer) { clearTimeout(idleTimer); idleTimer = null; }
  }
  function armIdle() {
    clearIdle();
    if (idleMs > 0) idleTimer = setTimeout(() => destroy(), idleMs);
  }
  function failAll(msg) {
    for (const { reject, timer } of pending.values()) {
      clearTimeout(timer);
      reject(new Error(msg));
    }
    pending.clear();
  }
  function destroy() {
    clearIdle();
    readyPromise = null;
    if (child) {
      const c = child;
      child = null;
      try { c.stdin?.end(); } catch {}
      try { c.kill(); } catch {}
    }
    failAll('按鍵傳送服務已關閉');
  }

  function ensureHelper() {
    if (child && readyPromise) return readyPromise;
    const encoded = Buffer.from(HELPER_SCRIPT, 'utf16le').toString('base64');
    const c = spawnImpl('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-EncodedCommand', encoded], {
      windowsHide: true,
      stdio: ['pipe', 'pipe', 'pipe'],
    });
    child = c;
    let buf = '';
    let settled = false;
    readyPromise = new Promise((resolve, reject) => {
      const startupTimer = setTimeout(() => {
        if (!settled) { settled = true; destroy(); reject(new Error('按鍵傳送服務啟動逾時')); }
      }, REQUEST_TIMEOUT_MS);

      c.stdout.setEncoding('utf8');
      c.stdout.on('data', (chunk) => {
        buf += chunk;
        let idx;
        while ((idx = buf.indexOf('\n')) >= 0) {
          const line = buf.slice(0, idx).trim();
          buf = buf.slice(idx + 1);
          if (!line) continue;
          if (!settled && line === 'READY') {
            settled = true;
            clearTimeout(startupTimer);
            resolve(c);
            continue;
          }
          try {
            const res = JSON.parse(line);
            const item = pending.get(res.id) || (pending.size === 1 ? [...pending.values()][0] : null);
            if (item) {
              pending.delete(item.id);
              clearTimeout(item.timer);
              item.resolve(res);
            }
          } catch { /* 忽略非 JSON 輸出 */ }
        }
      });
      c.on('error', (err) => {
        clearTimeout(startupTimer);
        if (child === c) { child = null; readyPromise = null; }
        if (!settled) { settled = true; reject(err); }
        failAll(`無法啟動按鍵傳送服務：${err.message}`);
      });
      c.on('exit', () => {
        clearTimeout(startupTimer);
        if (child === c) { child = null; readyPromise = null; }
        if (!settled) { settled = true; reject(new Error('按鍵傳送服務意外結束')); }
        failAll('按鍵傳送服務已中止');
      });
    });
    return readyPromise;
  }

  async function sendOne(gameId, raw) {
    if (process.platform !== 'win32') return { ok: false, reason: 'platform', message: '目前僅支援在 Windows 上送出遊戲按鍵' };
    const procs = processNamesFor(gameId);
    if (!procs.length) return { ok: false, reason: 'game', message: '不支援的遊戲' };
    const combo = parseKeyCombo(raw);
    if (!combo) return { ok: false, reason: 'unsupported', message: '這個按鍵不支援點擊觸發，請直接按鍵盤或手把' };

    clearIdle();
    let res;
    try {
      const c = await ensureHelper();
      const id = nextId++;
      const payload = `${JSON.stringify({ id, procs, mods: combo.mods, keys: combo.keys })}\n`;
      res = await new Promise((resolve, reject) => {
        const timer = setTimeout(() => {
          pending.delete(id);
          reject(new Error('送出按鍵逾時'));
        }, REQUEST_TIMEOUT_MS);
        pending.set(id, { id, resolve, reject, timer });
        try { c.stdin.write(payload); } catch (e) {
          pending.delete(id);
          clearTimeout(timer);
          reject(e);
        }
      });
    } finally {
      // 逾時、失敗也要計時，不然背景的 PowerShell 會一直留著；沒開起來就不用
      if (child) armIdle();
    }
    if (res.code === 'OK') return { ok: true };
    if (CODE_ERROR[res.code]) return { ok: false, ...CODE_ERROR[res.code] };
    return { ok: false, reason: 'error', message: res.msg || '送出按鍵失敗' };
  }

  /** 依序送出按鍵（避免連點時修飾鍵上下交錯） */
  function send(gameId, raw) {
    const task = queue.then(() => sendOne(gameId, raw), () => sendOne(gameId, raw));
    queue = task.catch(() => {});
    return task;
  }

  return { send, destroy };
}

module.exports = { parseKeyCombo, tokenToVk, processNamesFor, createKeySender, EXTENDED_VK, HELPER_SCRIPT };

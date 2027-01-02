import React, { useEffect, useRef, useState } from 'react';
import { api, errText } from './common.jsx';
import { useAppearance } from './theme.js';
import { lang } from './i18n/index.js';
import { guideQuery, isVideoPage, parseVideoInput, pushRecentVideo, readRecentVideos, readVideoMemory, sameVideo, saveVideoMemory, searchUrl, siteOf, VIDEO_HOTKEYS, VIDEO_RATE_KEY, withTime } from './lib/videoUrl.js';

const PARTITION = 'persist:modhub-video';
const SHORT = { SRMI: '星鐵', ZZMI: '絕區零', WWMI: '鳴潮', EFMI: '終末地', GIMI: '原神' };
const SIZES = [['s', '小'], ['m', '中'], ['l', '大']];
const RATES = [0.75, 1, 1.25, 1.5, 2];
// 在影片網頁裡讀目前看到幾秒；廣告中不算
const READ_TIME = `(() => {
  if (document.querySelector('#movie_player.ad-showing')) return null;
  const v = [...document.querySelectorAll('video, bwp-video')].filter((x) => x.clientWidth > 0).sort((a, b) => b.clientWidth - a.clientWidth)[0];
  return v ? [location.href, v.currentTime, v.duration] : null;
})()`;
const SLEEP_MS = 10 * 60 * 1000;
const INITIAL = { opacity: 1, locked: false, only: false, playing: false, hotkeys: {}, hotkeyErrors: {}, sites: [] };

const ICON = {
  back: 'M11 6v12l-8-6zM20 6v12l-8-6z',
  play: 'M4 5v14l9-7zM15 5h2.5v14H15zM19 5h2.5v14H19z',
  forward: 'M4 6v12l8-6zM13 6v12l8-6z',
};
const Icon = ({ name }) => <svg viewBox="0 0 24 24" width="16" height="16" fill="currentColor" aria-hidden="true"><path d={ICON[name]} /></svg>;

/**
 * 攻略影片視窗（#video）：永遠在最上層的小視窗，邊玩邊看 YouTube / Bilibili
 * <webview> 掛上之後不能再卸掉或改 src（會重新載入），換頁一律用 loadURL
 */
export default function VideoWindow() {
  const [st, setSt] = useState(INITIAL);
  const [shownGame, setShownGame] = useState(null); // 最後一次叫出視窗時的遊戲
  const [game, setGame] = useState(null); // 正在播的內容屬於哪個遊戲
  const [siteId, setSiteId] = useState('');
  const [src, setSrc] = useState('');
  const [text, setText] = useState('');
  const [msg, setMsg] = useState('');
  const [failed, setFailed] = useState(null); // { reason, url }；網頁當掉是 { crashed, url }
  const [menu, setMenu] = useState(false);
  const [help, setHelp] = useState(false);
  const [rate, setRate] = useState(() => {
    try {
      const saved = Number(localStorage.getItem(VIDEO_RATE_KEY));
      return RATES.includes(saved) ? saved : 1;
    } catch { return 1; }
  });
  const [canBack, setCanBack] = useState(false);
  const [recent, setRecent] = useState([]);
  const [hover, setHover] = useState(false);
  const muted = Boolean(st.muted);
  const [typing, setTyping] = useState(false);
  const [flash, setFlash] = useState(false); // 剛進「只看影片」：工具列和提示先露出 2 秒
  const [lockHint, setLockHint] = useState(false);
  const [chip, setChip] = useState(false);
  const [look, setLook] = useState({});
  useAppearance(look);
  const web = useRef(null);
  const ready = useRef(false);
  const pending = useRef('');
  const asleep = useRef(''); // 收起太久、網頁已經放掉：叫回來時要開的網址
  const current = useRef(''); // webview 目前的網址
  const gameRef = useRef(null);
  gameRef.current = game;
  const rateRef = useRef(1);
  rateRef.current = rate;
  const shown = useRef(true);
  shown.current = st.visible !== false;

  useEffect(() => {
    const apply = (s) => s && setSt((old) => ({ ...old, ...s }));
    const loadLook = () => api.getState?.().then((s) => setLook({ theme: s.settings?.theme, fontSize: s.settings?.fontSize })).catch(() => {});
    api.videoState().then(apply).catch((e) => setMsg(errText(e)));
    loadLook();
    const offs = [
      api.onVideoState(apply),
      api.onVideoShow(({ gameId } = {}) => { if (gameId) setShownGame(gameId); loadLook(); }),
      api.onVideoHover(({ top }) => setHover(Boolean(top))),
      api.onVideoNote?.(({ message }) => setMsg(message || '')),
    ];
    window.__vwReady = true; // 主程序等這個旗標才送 video:show
    return () => { window.__vwReady = false; offs.forEach((off) => off?.()); };
  }, []);

  const go = (url) => {
    setFailed(null);
    setMsg('');
    current.current = url;
    asleep.current = '';
    if (!src) setSrc(url);
    else if (ready.current) web.current?.loadURL(url)?.catch?.(() => {}); // 失敗走 did-fail-load
    else pending.current = url;
  };

  const siteById = (id) => st.sites.find((s) => s.id === id) || st.sites[0];
  /** 這個遊戲在這個網站上次看的影片，沒有就搜尋攻略 */
  const openGame = async (gameId, wanted) => {
    if (gameRef.current && ready.current) {
      await Promise.race([keepTime(), new Promise((r) => setTimeout(r, 200))]);
    }
    const mem = readVideoMemory()[gameId] || {};
    const site = siteById(wanted || mem.site || (mem.url && siteOf(mem.url)) || siteId);
    if (!site) return;
    gameRef.current = gameId;
    setGame(gameId);
    setSiteId(site.id);
    setRecent(readRecentVideos(gameId));
    saveVideoMemory(gameId, { site: site.id });
    go(mem.url && siteOf(mem.url) === site.id ? mem.url : searchUrl(site, guideQuery(gameId, site.id, lang())));
  };

  // 第一次叫出：有東西在播就不打斷（只顯示小按鈕讓使用者自己換）
  useEffect(() => { if (shownGame && !src && !asleep.current && st.sites.length) openGame(shownGame); }, [shownGame, st.sites, src]); // eslint-disable-line react-hooks/exhaustive-deps

  // 點選單以外的地方、焦點移到影片網頁：收起選單
  useEffect(() => {
    if (!menu) return undefined;
    const shut = () => setMenu(false);
    const away = (e) => { if (!e.target.closest?.('.vw-menu, .vw-more')) shut(); };
    document.addEventListener('pointerdown', away);
    window.addEventListener('blur', shut);
    return () => { document.removeEventListener('pointerdown', away); window.removeEventListener('blur', shut); };
  }, [menu]);

  /** 現在這一頁；有記到看到幾秒就從那裡開始 */
  const resumeUrl = () => {
    const known = readVideoMemory()[gameRef.current]?.url;
    return known && sameVideo(known, current.current) ? known : current.current;
  };
  const mounted = Boolean(src);
  useEffect(() => {
    const wv = web.current;
    if (!wv) return undefined;
    // 只看影片時外層不接滑鼠（見 .vw:fullscreen），裡面真正放影片的 iframe 要自己接
    const frame = wv.shadowRoot?.querySelector('iframe');
    if (frame) frame.style.pointerEvents = 'auto';
    const applyRate = (r) => {
      if (!ready.current || r === 1) return;
      wv.executeJavaScript(`document.querySelectorAll('video, bwp-video').forEach((v)=>{v.playbackRate=${Number(r) || 1};})`).catch(() => {});
    };
    const syncBack = () => { try { setCanBack(Boolean(wv.canGoBack?.())); } catch {} };
    const onReady = () => {
      ready.current = true;
      if (pending.current) { wv.loadURL(pending.current)?.catch?.(() => {}); pending.current = ''; }
      applyRate(rateRef.current);
      syncBack();
    };
    const onTitle = (e) => {
      const url = current.current;
      if (gameRef.current && isVideoPage(url) && e?.title) {
        setRecent(pushRecentVideo(gameRef.current, url, e.title));
      }
    };
    const onStart = () => setFailed(null);
    // -3 = 被取消（換頁），不算失敗
    const onFail = (e) => { if (e.isMainFrame && e.errorCode !== -3) setFailed({ reason: e.errorDescription || `錯誤 ${e.errorCode}`, url: e.validatedURL || current.current }); };
    const onGone = (e) => {
      if (e.details?.reason === 'clean-exit') return;
      ready.current = true; // 還沒載完就當掉的不會再有 dom-ready：讓「重試」直接載入
      setFailed({ crashed: true, url: resumeUrl() });
    };
    const onNav = (e) => {
      const site = e.isMainFrame === false ? null : siteOf(e.url);
      if (!site) return;
      current.current = e.url;
      setSiteId(site);
      // 同一支影片只是網址變了（網站把 t 拿掉）：留著記住的秒數
      const known = readVideoMemory()[gameRef.current]?.url;
      saveVideoMemory(gameRef.current, isVideoPage(e.url) && !(known && sameVideo(known, e.url)) ? { site, url: e.url } : { site });
      // 不拿此時尚未更新的 wv.getTitle()，先用既有標題或網址，由 page-title-updated 補上新標題
      if (isVideoPage(e.url) && gameRef.current) setRecent(pushRecentVideo(gameRef.current, e.url, ''));
      applyRate(rateRef.current);
      syncBack();
    };
    const closeMenu = () => setMenu(false); // 點到影片就收起選單
    const events = [['dom-ready', onReady], ['did-start-loading', onStart], ['did-stop-loading', syncBack], ['did-fail-load', onFail], ['render-process-gone', onGone], ['did-navigate', onNav], ['did-navigate-in-page', onNav], ['page-title-updated', onTitle], ['focus', closeMenu]];
    events.forEach(([n, f]) => wv.addEventListener(n, f));
    return () => events.forEach(([n, f]) => wv.removeEventListener(n, f));
  }, [mounted]);

  useEffect(() => {
    setTyping(false);
    if (!st.only) {
      setFlash(false);
      if (document.fullscreenElement) document.exitFullscreen?.()?.catch?.(() => {}); // 影片離開全螢幕了，外層也要離開
      return undefined;
    }
    setMenu(false);
    document.activeElement?.blur?.();
    setFlash(true);
    const t = setTimeout(() => setFlash(false), 2000);
    return () => clearTimeout(t);
  }, [st.only]);

  useEffect(() => {
    if (!st.only) return undefined;
    const esc = (e) => { if (e.key === 'Escape') api.videoControl('only').catch(() => {}); };
    window.addEventListener('keydown', esc);
    return () => window.removeEventListener('keydown', esc);
  }, [st.only]);

  useEffect(() => {
    if (!st.locked) { setLockHint(false); return undefined; }
    setMenu(false);
    setTyping(false);
    setLockHint(true);
    const t = setTimeout(() => setLockHint(false), 3000);
    return () => clearTimeout(t);
  }, [st.locked]);

  const keepTime = async () => {
    const gameId = gameRef.current;
    try {
      if (ready.current && rateRef.current !== 1) {
        web.current?.executeJavaScript?.(`document.querySelectorAll('video, bwp-video').forEach((v)=>{if(Math.abs(v.playbackRate-${Number(rateRef.current) || 1})>0.01)v.playbackRate=${Number(rateRef.current) || 1};})`).catch(() => {});
      }
      const r = ready.current && gameId ? await web.current.executeJavaScript(READ_TIME) : null;
      const url = r && withTime(...r);
      if (url) {
        saveVideoMemory(gameId, { site: siteOf(url), url });
        setRecent(pushRecentVideo(gameId, url, '', { exact: true }));
      }
    } catch { /* 網頁剛好在換頁 */ }
  };
  useEffect(() => {
    if (!st.playing) return undefined;
    if (ready.current && rateRef.current !== 1) {
      web.current?.executeJavaScript?.(`document.querySelectorAll('video, bwp-video').forEach((v)=>{v.playbackRate=${Number(rateRef.current) || 1};})`).catch(() => {});
    }
    const t = setInterval(keepTime, 15000);
    return () => { clearInterval(t); keepTime(); }; // 暫停、收起時也記一次
  }, [st.playing]);
  // 收起太久就放掉網頁（約 400 MB），叫回來時從原本的地方接著播
  useEffect(() => {
    if (st.visible !== false) {
      if (asleep.current) go(asleep.current);
      return undefined;
    }
    if (!src) return undefined;
    const t = setTimeout(async () => {
      await keepTime();
      if (shown.current) return; // 剛好又叫出來了
      asleep.current = resumeUrl();
      ready.current = false;
      pending.current = '';
      setSrc('');
    }, SLEEP_MS);
    return () => clearTimeout(t);
  }, [st.visible, src]); // eslint-disable-line react-hooks/exhaustive-deps
  const close = async () => {
    await Promise.race([keepTime(), new Promise((r) => { setTimeout(r, 300); })]); // 網頁卡住也要關得掉
    api.videoClose();
  };

  useEffect(() => {
    if (!msg) return undefined;
    const t = setTimeout(() => setMsg(''), msg.length > 20 ? 8000 : 4000);
    return () => clearTimeout(t);
  }, [msg]);

  // 只看影片：.vw 整個是全螢幕元素（主程序叫的），工具列浮在影片上，滑鼠到上緣才出現
  const visible = !st.only || (st.locked ? lockHint : hover || menu || typing || flash || Boolean(msg));

  const submit = () => {
    const r = parseVideoInput(text, siteById(siteId));
    if (!r) return;
    if (r.error) { setMsg(r.error); return; }
    const gameId = gameRef.current || shownGame;
    gameRef.current = gameId;
    setGame(gameId);
    const site = siteOf(r.url);
    if (site) { setSiteId(site); saveVideoMemory(gameId, { site }); }
    go(r.url);
    if (r.url !== (siteById(siteId) && searchUrl(siteById(siteId), text.trim()))) setText(''); // 網址用完就清掉，搜尋字留著好改
    document.activeElement?.blur?.();
  };
  const switchSite = (id) => { if (id !== siteId) openGame(gameRef.current || shownGame, id); };
  const control = (cmd) => api.videoControl(cmd).then((r) => { if (r && !r.ok) setMsg(r.message || '這一頁沒有可以控制的影片'); }).catch((e) => setMsg(errText(e)));
  const lock = () => { setMenu(false); Promise.resolve(api.videoLock(true)).catch((e) => setMsg(errText(e))); };
  const opacity = (v) => { setSt((s) => ({ ...s, opacity: v / 100 })); api.videoSet({ opacity: v / 100 }); };
  const toggleMute = () => {
    const next = !muted;
    setSt((s) => ({ ...s, muted: next }));
    api.videoSet({ muted: next });
  };
  const pickRate = (r) => {
    setRate(r);
    try { localStorage.setItem(VIDEO_RATE_KEY, String(r)); } catch {}
    if (ready.current) web.current?.executeJavaScript?.(`document.querySelectorAll('video, bwp-video').forEach((v)=>{v.playbackRate=${r};})`).catch(() => {});
  };
  const copyUrl = () => {
    const u = current.current;
    if (!u) return;
    navigator.clipboard?.writeText(u).then(() => setMsg('已複製網址')).catch(() => setMsg('無法複製網址'));
    setMenu(false);
  };
  const toggleMenu = () => { setMenu((v) => !v); setHelp(false); };
  const key = (name) => (st.hotkeyErrors?.[name] ? '' : st.hotkeys[name] || ''); // 沒註冊成功的不要顯示成能用
  const tip = (label, name) => (key(name) ? `${label}（${key(name)}）` : label);

  const siteSeg = (cls) => (
    <div className={`seg vw-site ${cls}`}>
      {st.sites.map((s) => <button key={s.id} className={s.id === siteId ? 'active' : ''} aria-pressed={s.id === siteId} onClick={() => switchSite(s.id)}>{s.name}</button>)}
    </div>
  );
  const backBtn = (cls) => <button className={`vw-btn ${cls}`} disabled={!canBack} onClick={() => web.current?.canGoBack?.() && web.current.goBack()} title="上一頁" aria-label="上一頁">←</button>;
  const seekBack = (cls) => <button className={`vw-btn ${cls}`} onClick={() => control('back')} title={tip('退 5 秒', 'back')} aria-label="退 5 秒"><Icon name="back" /></button>;
  const seekForward = (cls) => <button className={`vw-btn ${cls}`} onClick={() => control('forward')} title={tip('進 5 秒', 'forward')} aria-label="進 5 秒"><Icon name="forward" /></button>;
  const onlyBtn = (cls) => <button className={`vw-btn ${cls} ${st.only ? 'active' : ''}`} aria-pressed={st.only} onClick={() => control('only')} title="讓影片佔滿整個小視窗（再按一次回來）">只看影片</button>;

  // 換遊戲的小按鈕只露出一下，不一直擋著畫面
  useEffect(() => {
    if (!shownGame || shownGame === gameRef.current) return undefined;
    setChip(true);
    const t = setTimeout(() => setChip(false), 8000);
    return () => clearTimeout(t);
  }, [shownGame]);

  const hints = VIDEO_HOTKEYS.filter(([name]) => name !== 'lock' && key(name));
  const other = chip && game && shownGame && shownGame !== game ? shownGame : null;

  return (
    <div className={`vw ${st.only ? 'only' : ''} ${st.locked ? 'locked' : ''}`}>
      <div className={`vw-chrome ${visible ? '' : 'away'}`}>
        {!st.locked && (
          <header className="vw-bar">
            <span className="vw-grip" title="按住拖曳視窗" aria-hidden="true">⠿</span>
            {siteSeg('vw-wide')}
            {backBtn('vw-wide')}
            <input className="vw-input" aria-label="搜尋攻略影片，或貼上網址" placeholder="搜尋攻略影片，或貼上網址" value={text}
              onChange={(e) => setText(e.target.value)} onPointerDown={() => { if (st.only) api.videoType(); }} onFocus={() => setTyping(true)} onBlur={() => setTyping(false)}
              onKeyDown={(e) => { if (e.key === 'Enter' && !e.nativeEvent.isComposing && e.keyCode !== 229) submit(); }} />
            {text && <button className="vw-btn" onClick={() => setText('')} title="清除輸入" aria-label="清除輸入">✕</button>}
            {seekBack('vw-mid')}
            <button className="vw-btn" onClick={() => control('play')} title={tip('播放／暫停', 'play')} aria-label="播放／暫停"><Icon name="play" /></button>
            {seekForward('vw-mid')}
            {muted && <button className="vw-btn active" onClick={toggleMute} title="目前靜音中，點擊取消靜音" aria-label="取消靜音">🔇</button>}
            {rate !== 1 && <button className="vw-btn active" onClick={() => pickRate(1)} title="目前倍速播放中，點擊重設為 1x">{rate}x</button>}
            {onlyBtn('vw-wide')}
            <button className={`vw-btn vw-more ${menu ? 'active' : ''}`} aria-expanded={menu} onClick={toggleMenu} title="更多" aria-label="更多">⋯</button>
            <button className="vw-btn" onClick={() => api.videoHide()} title={tip('隱藏', 'toggle')} aria-label="隱藏">—</button>
            <button className="vw-btn vw-close" onClick={close} title="關閉" aria-label="關閉">✕</button>
          </header>
        )}
        {!st.locked && menu && (
          <div className="vw-menu" onKeyDown={(e) => { if (e.key === 'Escape') setMenu(false); }}>
            <div className="vw-row vw-narrow">{siteSeg('')}{backBtn('')}</div>
            <div className="vw-row vw-tiny">{seekBack('')}{seekForward('')}</div>
            <div className="vw-row vw-narrow">{onlyBtn('')}</div>
            <label className="vw-row">透明度
              <input type="range" min="30" max="100" step="5" value={Math.round(st.opacity * 100)} onChange={(e) => opacity(Number(e.target.value))} />
              <span className="vw-num">{Math.round(st.opacity * 100)}%</span>
            </label>
            {siteId === 'bilibili' && (
              <label className="vw-row" title="彈幕會一直重畫，很吃效能；也比較擋畫面">
                <input type="checkbox" checked={Boolean(st.danmaku)} onChange={(e) => api.videoSet({ danmaku: e.target.checked })} />顯示彈幕（較吃效能）
              </label>
            )}
            <div className="vw-row">倍速
              <div className="seg">{RATES.map((r) => <button key={r} className={rate === r ? 'active' : ''} onClick={() => pickRate(r)}>{r}x</button>)}</div>
            </div>
            <div className="vw-row">大小
              <div className="seg">{SIZES.map(([id, label]) => <button key={id} onClick={() => api.videoSize(id)}>{label}</button>)}</div>
              <button className={`vw-btn ${muted ? 'active' : ''}`} aria-pressed={muted} onClick={toggleMute} title={muted ? '取消靜音' : '靜音'}>{muted ? '🔇' : '🔊'}</button>
            </div>
            <div className="vw-row">遊戲
              <div className="seg">{Object.entries(SHORT).map(([gid, label]) => <button key={gid} className={game === gid ? 'active' : ''} onClick={() => { setMenu(false); openGame(gid); }}>{label}</button>)}</div>
            </div>
            {recent.length > 0 && (
              <div className="vw-recent">
                <small className="muted">最近觀看</small>
                {recent.map((r) => (
                  <button key={r.url} className="vw-item" title={r.title} onClick={() => { setMenu(false); go(r.url); }}>{r.title}</button>
                ))}
              </div>
            )}
            <button className="vw-item" onClick={lock}>鎖定（滑鼠穿過）{key('lock') && <kbd>{key('lock')}</kbd>}</button>
            <button className="vw-item" disabled={!src} onClick={() => { setMenu(false); web.current?.reload?.(); }}>↻ 重新整理</button>
            <button className="vw-item" disabled={!src} onClick={copyUrl}>📋 複製網址</button>
            <button className="vw-item" disabled={!src} onClick={() => { setMenu(false); Promise.resolve(api.openExternal(current.current)).catch((e) => setMsg(errText(e))); }}>在瀏覽器開啟</button>
            <button className="vw-item" aria-expanded={help} onClick={() => setHelp(!help)}>快捷鍵一覽</button>
            {help && (
              <dl className="vw-keys">
                {VIDEO_HOTKEYS.map(([name, label]) => <React.Fragment key={name}><dt>{label}</dt><dd>{key(name) ? <kbd>{key(name)}</kbd> : st.hotkeyErrors?.[name] ? '被佔用' : '已停用'}</dd></React.Fragment>)}
              </dl>
            )}
          </div>
        )}
        {!st.locked && other && <button className="vw-chip" onClick={() => openGame(other)}>看{SHORT[other] || other}的攻略</button>}
        {!st.locked && st.only && flash && hints.length > 0 && <div className="vw-note vw-hint">{hints.map(([name, label]) => <span key={name}><kbd>{key(name)}</kbd> {label}</span>)}</div>}
        {lockHint && <div className="vw-note" role="status">{key('lock') ? <>已鎖定，按 <kbd>{key('lock')}</kbd> 解除</> : '已鎖定'}</div>}
        {!st.locked && msg && <div className="vw-note" role="alert">{msg}</div>}
      </div>
      {failed && !st.locked && (
        <div className="warn-box vw-failed" role="alert">
          {failed.crashed ? '影片網頁當掉了。' : <>網頁載入失敗（{failed.reason}）。請檢查網路連線。</>}
          <button className="btn small" onClick={() => go(failed.url)}>重試</button>
        </div>
      )}
      {src ? <Page ref={web} src={src} /> : <div className="empty">讀取中…</div>}
    </div>
  );
}

// src 只在第一次決定，之後用 loadURL 換頁
const Page = React.memo(React.forwardRef(({ src }, ref) => <webview ref={ref} className="vw-web" src={src} partition={PARTITION} />), () => true);

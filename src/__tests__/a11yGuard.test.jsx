// 守住兩件容易又壞掉的事：1. 能點的東西鍵盤也要按得到；2. 文字和底色的對比至少 4.5:1
import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { errText } from '../lib/errText.js';

const SRC = path.resolve(process.cwd(), 'src');
const walk = (d) => fs.readdirSync(d, { withFileTypes: true }).flatMap((x) => (x.name === '__tests__' ? [] : x.isDirectory() ? walk(path.join(d, x.name)) : [path.join(d, x.name)]));
const files = walk(SRC);

/** 取出 JSX 開頭標籤（認得大括號與字串，屬性裡的 > 不會誤判） */
function openTags(code) {
  const out = [];
  for (const m of code.matchAll(/<(div|span|li|article|section|img|tr|td|b|p)(?=[\s\n])/g)) {
    let i = m.index + m[0].length; let depth = 0; let q = '';
    for (; i < code.length; i++) {
      const c = code[i];
      if (q) { if (c === q && code[i - 1] !== '\\') q = ''; } else if (c === '"' || c === "'" || c === '`') q = c;
      else if (c === '{') depth++; else if (c === '}') depth--; else if (c === '>' && !depth) break;
    }
    out.push(code.slice(m.index, i + 1));
  }
  return out;
}

describe('鍵盤可達性', () => {
  it('role="button" 的元素都有 tabIndex 與按鍵處理', () => {
    const bad = [];
    for (const f of files.filter((x) => x.endsWith('.jsx'))) {
      for (const t of openTags(fs.readFileSync(f, 'utf8'))) {
        if (/role="button"|role: 'button'/.test(t) && !/tabIndex|keyClick\(|pressable\(/.test(t)) bad.push(`${path.basename(f)}：${t.slice(0, 90)}`);
      }
    }
    expect(bad).toEqual([]);
  });

  it('加了 onClick 的 div / span 都能用鍵盤按（只擋冒泡、點背景關閉的除外）', () => {
    const bad = [];
    for (const f of files.filter((x) => x.endsWith('.jsx'))) {
      for (const t of openTags(fs.readFileSync(f, 'utf8'))) {
        if (!/\bonClick(=|:)/.test(t) || /tabIndex|keyClick\(|pressable\(/.test(t)) continue;
        if (/className="modal-bg|className="modal|onClick=\{\(?\w*\)? => \w+\.stopPropagation\(\)\}/.test(t)) continue;
        if (path.basename(f) === 'ModCard.jsx' && t.startsWith('<article')) continue; // 清單自己處理方向鍵、空白鍵、Shift 選取
        bad.push(`${path.basename(f)}：${t.slice(0, 90)}`);
      }
    }
    expect(bad).toEqual([]);
  });
});

const css = files.filter((f) => f.endsWith('.css')).map((f) => fs.readFileSync(f, 'utf8')).join('\n').replace(/\/\*[\s\S]*?\*\//g, '');
const block = (sel) => [...css.matchAll(/([^{}]+)\{([^{}]*)\}/g)].filter((m) => m[1].split(',').some((s) => s.trim() === sel)).map((m) => m[2]).join(';');
const vars = (text) => Object.fromEntries([...text.matchAll(/(--[\w-]+):\s*(#[0-9a-f]{6})/gi)].map((m) => [m[1], m[2]]));
const DARK = vars(block(':root'));
const LIGHT = { ...DARK, ...vars(block(":root[data-theme='light']")) };
const lum = (h) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16) / 255).map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4)).reduce((s, v, i) => s + v * [0.2126, 0.7152, 0.0722][i], 0);
const ratio = (a, b) => { const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p); return (x + 0.05) / (y + 0.05); };

describe('對比 4.5:1', () => {
  for (const [name, v] of [['深色', DARK], ['淺色', LIGHT]]) {
    it(`${name}：文字色放在三種底色上，白字放在按鈕底色上`, () => {
      const low = [];
      for (const fg of ['--text', '--muted', '--accent-2', '--on', '--danger']) for (const bg of ['--bg', '--panel', '--panel-2']) if (ratio(v[fg], v[bg]) < 4.5) low.push(`${fg} / ${bg} = ${ratio(v[fg], v[bg]).toFixed(2)}`);
      if (ratio('#ffffff', v['--accent-fill']) < 4.5) low.push(`白字 / --accent-fill = ${ratio('#ffffff', v['--accent-fill']).toFixed(2)}`);
      expect(low).toEqual([]);
    });
  }

  it('放白字的底色用 --accent-fill，不用太亮的 --accent', () => {
    expect([...css.matchAll(/([^{}]+)\{([^{}]*)\}/g)].filter((m) => /background: var\(--accent\)/.test(m[2]) && /[^-]color: #fff/.test(m[2])).map((m) => m[1].trim())).toEqual([]);
  });

  it('抽卡頁固定淺底：gacha.css 寫死的文字色都夠深（自己有底色的除外）', () => {
    const own = fs.readFileSync(path.join(SRC, 'styles', 'gacha.css'), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
    const low = [];
    for (const m of own.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
      const c = /(?:^|[;\s])color:\s*(#[0-9a-f]{6})/i.exec(m[2])?.[1];
      if (!c || !/\.g-/.test(m[1]) || /\.active|\.g-gap\.strong(?!.*light)/.test(m[1])) continue; // .active 是深底
      const bg = /background:\s*(#[0-9a-f]{6})/i.exec(m[2])?.[1] || '#f3f4f6';
      if (ratio(c, bg) < 4.5) low.push(`${m[1].trim()} ${c} / ${bg} = ${ratio(c, bg).toFixed(2)}`);
    }
    expect(low).toEqual([]);
    expect(ratio(vars(block('.g-light'))['--muted'], '#f3f4f6')).toBeGreaterThan(4.5);
  });

  it('淺色主題：戰績主色、提示框裡的勾選文字', () => {
    const hero = [...css.matchAll(/data-theme='light'\] \.rec-hero[^{]*\{ --hero: (#[0-9a-f]{6})/g)].map((m) => m[1]);
    expect(hero.length).toBe(5);
    for (const h of hero) expect(ratio(h, '#ffffff')).toBeGreaterThan(4.5);
    expect(block('.warn-box .check')).not.toMatch(/color: #/);
  });

  it('停用的 MOD 卡片不能整張變淡', () => { expect(block('.card.off')).not.toMatch(/opacity/); });
});

describe('窄視窗', () => {
  it('卡片按鈕、多選列放不下時換行，清單至少留一張卡片高', () => {
    for (const sel of ['.card-actions', '.mc-tools', '.bulk-bar']) expect(block(sel), sel).toMatch(/flex-wrap: wrap/);
    expect(block('.main')).toMatch(/overflow-y: auto/);
    expect(block('.main > .grid')).toMatch(/flex: 1 0 320px/);
  });

  it('分批載入以清單自己的捲動區為準（清單下緣可能在畫面外，用視窗判斷會載不完）', () => {
    expect(fs.readFileSync(path.join(SRC, 'local', 'LocalView.jsx'), 'utf8')).toMatch(/new IntersectionObserver\([\s\S]{0,200}root: el\.parentElement/);
  });
});

describe('errText', () => {
  it('拿掉 Electron 前綴與錯誤類別', () => {
    for (const k of ['Error', 'TypeError', 'SyntaxError', 'TimeoutError']) expect(errText(new Error(`Error invoking remote method 'a:b': ${k}: 壞了`))).toBe('壞了');
    expect(errText('Nexus Error: x')).toBe('Nexus Error: x');
  });
});

describe('清單檢視', () => {
  it('中等寬度也要讓標題自己一行，不然 MOD 名稱會被說明和按鈕擠到看不見', () => {
    const css = fs.readFileSync(path.join(SRC, 'styles', 'local-enhancements.css'), 'utf8').replace(/\r\n/g, '\n');
    const at = css.indexOf('.grid.density-list .card-title, .grid.density-list .card-title-input { flex: 1 1 100%; }');
    const width = Number(/@container \(max-width: (\d+)px\)/.exec(css.slice(css.lastIndexOf('@container', at)))[1]);
    // 縮圖 84、說明 300、按鈕約 200、間距約 70：低於這個寬度時標題剩不到 150px
    expect(width).toBeGreaterThanOrEqual(800);
  });
});

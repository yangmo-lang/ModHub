import { describe, it, expect, afterEach } from 'vitest';
import { VIDEO_KEY, guideQuery, isVideoPage, parseVideoInput, pushRecentVideo, readRecentVideos, readVideoMemory, sameVideo, saveVideoMemory, siteOf, withTime } from '../lib/videoUrl.js';

const site = { id: 'youtube', search: 'https://www.youtube.com/results?search_query={q}' };
const url = (s) => parseVideoInput(s, site)?.url;
afterEach(() => localStorage.clear());

describe('parseVideoInput', () => {
  it('YouTube / Bilibili 網址，沒寫 https 也可以', () => {
    expect(url('https://www.youtube.com/watch?v=abc')).toBe('https://www.youtube.com/watch?v=abc');
    expect(url('youtu.be/abc')).toBe('https://youtu.be/abc');
    expect(url('m.youtube.com/watch?v=abc')).toBe('https://m.youtube.com/watch?v=abc');
    expect(url('http://b23.tv/xy12')).toBe('https://b23.tv/xy12');
    expect(url('m.bilibili.com/video/BV1xx411c7mD')).toBe('https://m.bilibili.com/video/BV1xx411c7mD');
    expect(url('BV1xx411c7mD')).toBe('https://www.bilibili.com/video/BV1xx411c7mD');
    expect(url('【某某攻略】 https://b23.tv/xy12')).toBe('https://b23.tv/xy12');
  });
  it('別的網站不開', () => {
    for (const s of ['https://example.com', 'example.com/a', 'youtube.com.evil.com/x', 'https://youtube.com@evil.com/', 'file:///c:/x']) {
      expect(parseVideoInput(s, site)).toEqual({ error: '只能看 YouTube 和 Bilibili' });
    }
  });
  it('一般文字用目前的網站搜尋', () => {
    expect(url(' 流螢 配隊&$& ')).toBe(`https://www.youtube.com/results?search_query=${encodeURIComponent('流螢 配隊&$&')}`);
    expect(parseVideoInput('   ', site)).toBeNull();
  });
});

describe('影片頁、搜尋字、記憶', () => {
  it('分得出影片頁', () => {
    expect(isVideoPage('https://www.youtube.com/watch?v=a')).toBe(true);
    expect(isVideoPage('https://www.bilibili.com/video/BV1xx411c7mD/')).toBe(true);
    expect(isVideoPage('https://www.bilibili.com/zh-Hans/video/BV1xx411c7mD/?spm=1')).toBe(true);
    expect(isVideoPage('https://www.youtube.com/results?search_query=a')).toBe(false);
    expect(siteOf('javascript:alert(1)')).toBeNull();
  });
  it('攻略搜尋字', () => {
    expect(guideQuery('WWMI', 'bilibili', 'zh-TW')).toBe('鸣潮 攻略');
    expect(guideQuery('SRMI', 'youtube', 'zh-TW')).toBe('崩壞：星穹鐵道 攻略');
    expect(guideQuery('SRMI', 'youtube', 'en')).toBe('Honkai: Star Rail guide');
  });
  it('讀的時候丟掉不認得的網址和網站；壞掉的資料當沒有', () => {
    localStorage.setItem(VIDEO_KEY, JSON.stringify({ A: { url: 'https://evil.com/', site: 'x' }, B: { url: 'https://youtu.be/a', site: 'youtube' } }));
    expect(readVideoMemory()).toEqual({ B: { url: 'https://youtu.be/a', site: 'youtube' } });
    saveVideoMemory('B', { site: 'bilibili' });
    expect(readVideoMemory().B).toEqual({ url: 'https://youtu.be/a', site: 'bilibili' });
    localStorage.setItem(VIDEO_KEY, '{');
    expect(readVideoMemory()).toEqual({});
  });
});

describe('看到哪裡', () => {
  it('秒數放進網址；太前面、直播、搜尋頁不記；快看完就拿掉', () => {
    expect(withTime('https://www.youtube.com/watch?v=a&t=5s', 194.7, 600)).toBe('https://www.youtube.com/watch?v=a&t=194');
    expect(withTime('https://www.bilibili.com/video/BV1/?p=2', 60, 600)).toBe('https://www.bilibili.com/video/BV1/?p=2&t=60');
    expect(withTime('https://www.youtube.com/watch?v=a&t=194', 595, 600)).toBe('https://www.youtube.com/watch?v=a');
    expect(withTime('https://www.youtube.com/watch?v=a', 10, 600)).toBeNull();
    expect(withTime('https://www.youtube.com/watch?v=a', 100, Infinity)).toBeNull();
    expect(withTime('https://www.youtube.com/results?search_query=a', 100, 600)).toBeNull();
  });
  it('同一支影片', () => {
    expect(sameVideo('https://www.youtube.com/watch?v=a&t=194', 'https://www.youtube.com/watch?v=a&pp=x')).toBe(true);
    expect(sameVideo('https://www.youtube.com/watch?v=a', 'https://www.youtube.com/watch?v=b')).toBe(false);
    expect(sameVideo('https://www.bilibili.com/video/BV1?t=60', 'https://www.bilibili.com/video/BV1/')).toBe(true);
    expect(sameVideo('https://www.bilibili.com/video/BV1?p=1', 'https://www.bilibili.com/video/BV1?p=2')).toBe(false);
    expect(sameVideo('https://www.youtube.com/', 'https://www.youtube.com/')).toBe(false);
  });
  it('pushRecentVideo 會保留既有的秒數參數不被標題更新洗掉', () => {
    pushRecentVideo('SRMI', 'https://www.youtube.com/watch?v=abc&t=120', '星鐵攻略');
    pushRecentVideo('SRMI', 'https://www.youtube.com/watch?v=abc', '星鐵攻略 - YouTube');
    expect(readRecentVideos('SRMI')[0]).toEqual({ url: 'https://www.youtube.com/watch?v=abc&t=120', title: '星鐵攻略' });
    pushRecentVideo('SRMI', 'https://www.youtube.com/watch?v=abc&t=245', '');
    expect(readRecentVideos('SRMI')[0]).toEqual({ url: 'https://www.youtube.com/watch?v=abc&t=245', title: '星鐵攻略' });
  });
});

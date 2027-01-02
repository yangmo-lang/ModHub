import { beforeEach, expect, it } from 'vitest';
import { applyJs, collectJs, forgetJs, restoreJs } from '../lib/pageTranslate.js';

const run = (code) => (0, eval)(code);
beforeEach(() => {
  delete window.__mhTr;
  Element.prototype.getBoundingClientRect = function rect() { const far = this.dataset.far; return { width: 10, height: 10, top: far ? 99999 : 0, bottom: far ? 100009 : 10 }; };
  document.body.innerHTML = '<p> 設計図 </p><p>EFO01abc</p><code>コード</code><p translate="no">名前</p><p>123</p><p data-far="1">遠い</p><script>var a</script>';
});

it('只收看得到的文字，藍圖碼與程式碼不動；換上後能還原', () => {
  const { items } = run(collectJs());
  expect(items.map((x) => x.text)).toEqual(['設計図']);
  run(applyJs([[items[0].id, '</script>"藍圖"']]));
  expect(document.querySelector('p').textContent).toBe(' </script>"藍圖" ');
  expect(run(collectJs()).items).toEqual([]);
  document.querySelector('p').firstChild.nodeValue = '新しい'; // 網頁自己改了內容
  expect(run(collectJs()).items.map((x) => x.text)).toEqual(['新しい']);
  run(restoreJs());
  expect(document.querySelector('p').textContent).toBe('新しい');
});

it('翻譯期間原文變了就不換', () => {
  const { items } = run(collectJs());
  document.querySelector('p').firstChild.nodeValue = '別の';
  run(applyJs([[items[0].id, '藍圖']]));
  expect(document.querySelector('p').textContent).toBe('別の');
});

it('句子中間有粗體：整句一起翻，還原時粗體還在；連結分開翻', () => {
  document.body.innerHTML = '<p>源石を<b>精錬炉</b>に送る<a href="#">次へ</a></p>';
  const before = document.body.innerHTML;
  const { items } = run(collectJs());
  expect(items.map((x) => x.text)).toEqual(['源石を精錬炉に送る', '次へ']);
  run(applyJs(items.map((x, i) => [x.id, ['把源石送到精煉爐', '下一頁'][i]])));
  expect(document.querySelector('p').textContent).toBe('把源石送到精煉爐下一頁');
  expect(run(collectJs()).items).toEqual([]);
  run(restoreJs());
  expect(document.body.innerHTML).toBe(before);
});

it('網頁只改了其中一段：其他段不會不見；還原拿掉又放回來的內容', () => {
  document.body.innerHTML = '<p></p>';
  const p = document.querySelector('p');
  const a = document.createTextNode('3');
  p.append(a, document.createTextNode(' items'));
  let { items } = run(collectJs());
  expect(items[0].text).toBe('3 items');
  run(applyJs([[items[0].id, '3 個']]));
  a.nodeValue = '4';
  ({ items } = run(collectJs()));
  expect(items[0].text).toBe('4 items');
  run(applyJs([[items[0].id, '4 個']]));
  p.remove();
  run(collectJs());
  document.body.append(p);
  run(restoreJs());
  expect(p.textContent).toBe('4 items');
});

it('沒翻成的下次再收；保留換行；一直變的字先不翻', () => {
  document.body.innerHTML = '<p style="white-space: pre-wrap">一行目\n二行目</p>';
  const { items } = run(collectJs());
  expect(items[0].text).toBe('一行目\n二行目');
  expect(run(collectJs()).items).toEqual([]);
  run(forgetJs([items[0].id]));
  expect(run(collectJs()).items).toHaveLength(1);
  const n = document.querySelector('p').firstChild;
  let sent = 0;
  for (let i = 0; i < 20; i++) { n.nodeValue = `残り${i}秒`; sent += run(collectJs()).items.length; }
  expect(sent).toBeLessThan(6);
  expect(n.nodeValue).toBe('残り19秒');
});

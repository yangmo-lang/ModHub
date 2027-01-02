# Bergamot Translator（離線翻譯引擎）

Firefox 內建翻譯用的引擎，原封不動放進來，沒有修改。

| 檔案 | 來源 |
|---|---|
| `bergamot-translator.js` | [mozilla-firefox/firefox](https://github.com/mozilla-firefox/firefox/tree/release/toolkit/components/translations/bergamot-translator)（v0.6.0） |
| `bergamot-translator.wasm.zst` | Mozilla Remote Settings `translations-wasm-v2` 4.0，SHA-256 `327fcfc7b7e9d95f6fa0844ebf899cfc05469872ef02d3aef5783182839a6255` |

- 原始碼：[mozilla/translations](https://github.com/mozilla/translations)、[browsermt/bergamot-translator](https://github.com/browsermt/bergamot-translator)
- 授權：Mozilla Public License 2.0（全文見 `LICENSE`）
- 翻譯模型（同樣是 MPL-2.0）不放在這裡，使用者在設定按下載才抓，見 `electron/local-translate.cjs`

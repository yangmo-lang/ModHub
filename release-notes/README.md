# 發布說明

推 tag 自動發布時，GitHub Actions 會讀 `release-notes/v<版本>.md` 當這版的變更說明（只寫條列，下載表與 SHA-256 由 `scripts/release.cjs` 加上）。

發布步驟：

1. `npm version <版本> --no-git-tag-version`
2. 新增 `release-notes/v<版本>.md`，commit 後 push 到 main
3. `git tag v<版本> && git push origin v<版本>`

Actions 會跑 lint、測試、打包、掃描 app.asar、上傳 Release，再下載回來比對。

## 程式碼簽章（選用）

在 repo 的 Settings → Secrets and variables → Actions 加上：

- `CSC_LINK`：.pfx 憑證（base64 或下載網址）
- `CSC_KEY_PASSWORD`：憑證密碼

沒有設定時照常發布，只是沒有簽章（SmartScreen 會警告）。開源專案可以向 SignPath Foundation 申請免費憑證。

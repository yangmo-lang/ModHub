# 7-Zip 26.06（x64）

解壓 MOD 用的 `7za.exe`，取自 7-Zip Extra 套件：

- 來源：https://github.com/ip7z/7zip/releases/download/26.06/7z2606-extra.7z
- 套件 SHA-256：`396c180f12d2247c24b0b1fcd482c6fc2a2700f61211ffede1061dd971f5e104`
- `7za.exe` SHA-256：`dd3757f31c97e33776f2590317d4fb12f2da075db3dbb1e3f94d0f2a01d84ffa`
- 授權：GNU LGPL 等，見 `License.txt`；原始碼在 https://github.com/ip7z/7zip

不用 npm 的 `7zip-bin`：它停在 2021 年的 21.07，有已公開的漏洞（CVE-2023-31102、CVE-2025-11001、CVE-2025-55188），而 ModHub 解的是網路上下載的檔案。
更新時換掉 `7za.exe` 與 `License.txt`，並改這裡和 `test/sevenzip.test.cjs` 的雜湊。

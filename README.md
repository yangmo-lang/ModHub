# ModHub

一體式 3DMigoto / XXMI MOD 管理器，支援崩壞：星穹鐵道、鳴潮、絕區零、終末地、原神。Windows 桌面程式（Electron + React）。

- **首頁總覽**：一頁看所有遊戲的 MOD 數、可更新數、卡池剩餘天數、抽卡保底與自動每日；即時便籤、每天定時自動簽到（國際服、國服都可以）、兌換碼
- **MOD 管理**：啟用 / 停用（可復原）、多選批次、鍵盤操作與拖曳移動、改名與自訂預覽圖、標籤與備註、衝突偵測、MOD 檢查與封存、按鍵說明與選項預設值、隨機換裝、預設組合（可分享）、線上下載安裝（GameBanana / Nexus Mods）、一鍵檢查更新、舊版備份與還原
- **啟動遊戲**：透過 XXMI 載入 MOD 並啟動，開遊戲前先檢查 MOD；Epic 版自動處理登入；可設定免 UAC 確認
- **遊戲內面板**：Alt+N 叫出置頂面板，不離開遊戲就能開關 MOD；系統匣可直接啟動遊戲、套用預設組合；也能在遊戲上面開小視窗看攻略影片
- **介面與設定**：Ctrl+K 指令面板、深色 / 淺色主題與字體大小、自訂背景、設定與資料的匯出 / 匯入、錯誤紀錄
- **圖鑑 / 前瞻 / 卡池**、**養成計算**（星鐵 / 絕區零 / 原神可從 HoYoLAB／米游社同步進度與背包，終末地可從 SKPORT／森空島同步進度與倉庫；換算要刷幾天）、**抽卡紀錄**（星鐵、絕區零、終末地、原神；含圖像化總覽、UIGF、花費統計、抽卡規劃）、**戰績**（星鐵、絕區零、終末地、原神：角色狀況與深淵類挑戰，每期存成歷史）
- **自動每日**：星鐵交給三月七小助手（March7thAssistant）、絕區零交給一條龍（OneDragon）、終末地交給 MaaEnd；在 ModHub 裡設定任務與定時（原神沒有）
- **終末地專用**：EFF 框架、AIC 藍圖（含跨服轉換）、互動地圖

## 目錄

- [下載與執行](#下載與執行)
  - [第一次使用](#第一次使用)、[程式更新](#程式更新)、[從原始碼執行](#從原始碼執行)
- [首頁總覽](#首頁總覽)
  - [每日簽到與即時便籤](#每日簽到與即時便籤)
- [MOD 管理](#mod-管理)
  - [本機 MOD](#本機-mod)：[卡片與顯示](#卡片與顯示)、[多選、鍵盤與拖曳](#多選鍵盤與拖曳)、[改名與自訂預覽圖](#改名與自訂預覽圖)、[復原](#復原)、[標籤與備註](#標籤與備註)、[衝突偵測](#衝突偵測)、[MOD 檢查與封存](#mod-檢查與封存)、[檢查更新](#檢查更新)、[按鍵說明與選項預設值](#按鍵說明與選項預設值)、[隨機換裝](#隨機換裝)
  - [角色分類](#角色分類)、[預設組合](#預設組合)、[線上下載](#線上下載gamebanana--nexus-mods)、[備份管理](#備份管理)
- [啟動遊戲](#啟動遊戲)
  - [透過 XXMI 啟動](#透過-xxmi-啟動)、[開遊戲前檢查](#開遊戲前檢查)、[Epic 版](#epic-版)、[免確認啟動](#免確認啟動工作排程)
- [遊戲內面板與系統匣](#遊戲內面板與系統匣)
- [介面與設定](#介面與設定)
  - [指令面板（Ctrl+K）](#指令面板ctrlk)、[外觀](#外觀)、[自訂背景](#自訂背景)、[匯出 / 匯入設定與資料](#匯出--匯入設定與資料)、[錯誤紀錄與診斷資訊](#錯誤紀錄與診斷資訊)
- [圖鑑、前瞻與卡池](#圖鑑前瞻與卡池)
- [養成計算](#養成計算)
  - [原神：今天能刷什麼](#原神今天能刷什麼)、[要刷幾天](#要刷幾天)、[從 HoYoLAB 同步](#從-hoyolab-同步)、[終末地：從 SKPORT 同步](#終末地從-skport-同步)
- [抽卡紀錄](#抽卡紀錄)
  - [取得紀錄](#取得紀錄)、[官方帳號登入](#官方帳號登入不用開遊戲)、[存檔、匯入與匯出](#存檔匯入與匯出)、[統計與圖像化總覽](#統計與圖像化總覽)、[花費統計](#花費統計)、[抽卡規劃](#抽卡規劃)、[UP 與歪的判斷](#up-與歪的判斷)
- [戰績](#戰績)
- [自動每日總覽](#自動每日總覽)
  - [開遊戲與交棒](#開遊戲與交棒)、[每天定時執行與排隊](#每天定時執行與排隊)、[下載官方版](#下載官方版)、[改寫工具設定檔的規則](#改寫工具設定檔的規則)
- [自動每日：星鐵三月七小助手](#自動每日星鐵三月七小助手)
- [自動每日：絕區零一條龍](#自動每日絕區零一條龍)
- [自動每日：終末地 MaaEnd](#自動每日終末地-maaend)
- [終末地專用功能](#終末地專用功能)
  - [EFF](#effendfield-framework)、[AIC 藍圖](#aic-藍圖)、[互動地圖](#互動地圖)
- [程式結構](#程式結構)
- [發布](#發布)
- [待辦](#待辦)
- [授權](#授權)

## 下載與執行

到 [GitHub Releases](https://github.com/yangmo-lang/ModHub/releases/latest) 下載：

- `ModHub-Setup-<版本>.exe`：安裝版，會自動更新
- `ModHub-<版本>-portable.exe`：免安裝版，有新版時只提示到 Releases 頁面下載

### 第一次使用

`src/Welcome.jsx`、`electron/onboarding.cjs`：

- 所有遊戲的 Mods 資料夾都找不到時，自動跳出導引
  - 在常見位置（`%APPDATA%`、`%LOCALAPPDATA%`、使用者資料夾、桌面、文件、各磁碟根目錄與 `Games`、`Program Files` 底下的 `XXMI Launcher`）找 XXMI，列出每個位置有哪些遊戲的 MOD
  - 選一個或自己選資料夾，接著帶一遍主要功能
- 看完存成設定 `onboarded`，之後不再自動跳出；「設定 → 外觀」可以重新看（也會重新尋找 XXMI）
- 本機 MOD 頁：找不到 Mods 資料夾時有「開啟設定」「自動尋找 XXMI…」；遊戲還沒有 MOD 時說明怎麼開始（線上下載、拖壓縮檔進來、直接放進 Mods 資料夾）

### 程式更新

`electron/updater.cjs`：

- 啟動後檢查一次 GitHub Releases，之後每 4 小時重查
- 打開「設定」時，若上次檢查超過 30 分鐘也會重查，並顯示上次檢查時間
- 安裝版按「下載」後在背景下載，再按「重新啟動並更新」（或下次關閉程式時）安裝；安裝包的 SHA-512 依 `latest.yml` 校驗
- 安裝版啟動 30 秒後，把已經裝好的安裝檔從 `%LOCALAPPDATA%\modhub-updater\pending\` 刪掉（還沒安裝的新版不動；差異下載用的 `installer.exe`、`current.blockmap` 保留）
- 開發模式不檢查

### 從原始碼執行

```powershell
npm install
npm start        # 打包前端後啟動
npm run dev      # 開發模式（Vite 熱更新）
npm test         # 全部單元測試（主程序 node --test + 介面 vitest；Windows 以外的系統也能跑）
npm run test:ui  # 只跑介面測試（src/__tests__，jsdom）
```

> npm 11 預設不執行套件的安裝腳本。若 `node_modules\electron\dist\electron.exe` 不存在，
> 執行 `npm install-scripts approve electron esbuild` 後重新 `npm install`。

## 首頁總覽

遊戲欄最上面的「⌂ 總覽」（`src/Overview.jsx`、`electron/overview.cjs`）：每個遊戲一張卡片

- MOD 數、啟用中、未分類、可更新（上次「檢查更新」的結果；還沒檢查過時按一下會切過去並檢查）
- 卡池：進行中的依結束時間排，剩 3 天以內標黃；接著是即將開始的
- 抽卡保底：最近更新的那個帳號，各卡池目前墊了幾抽
- 自動每日：定時開關、時間、今天跑過沒
- 原神多一欄「今天能刷」（見[原神：今天能刷什麼](#原神今天能刷什麼)）
- 星鐵 / 絕區零 / 原神多一欄「即時便籤」（見下方 [每日簽到與即時便籤](#每日簽到與即時便籤)）
- 只讀各功能存好的快取（圖鑑 / 卡池、抽卡紀錄、檢查更新結果、設定），不連網（[每日簽到與即時便籤](#每日簽到與即時便籤)除外）；卡池要先打開過該遊戲的「圖鑑 / 前瞻」
- 點數字或連結會切到那個遊戲的對應分頁（例如「可更新」直接篩出有更新的 MOD）

### 每日簽到與即時便籤

總覽最上面的「每日簽到」列（`electron/hoyo-daily.cjs`、`electron/hoyo-daily-main.cjs`、`src/HoyoDaily.jsx`）：便籤支援星鐵、絕區零、原神的國際服與國服，兌換碼只有國際服，用[抽卡紀錄的官方帳號](#官方帳號登入不用開遊戲)登入；每日簽到另外包含終末地：

- **即時便籤**（每個遊戲卡片裡）：
  - 星鐵：開拓力與回滿時間、後備開拓力、每日實訓、模擬宇宙積分、本週首領減半、派遣
  - 絕區零：電量與回滿時間、今日活躍度、刮刮卡、錄像店、懸賞委託、每週嗡嗡點
  - 原神：原粹樹脂與回滿時間、每日委託、洞天寶錢、本週首領減半、參量質變儀、派遣
  - 終末地：理智與回滿時間、每日活躍（SKPORT／森空島，和戰績同一個登入）
  - 網路讀不到時顯示上次的資料並註明時間（存在 `%APPDATA%\modhub\hoyo-notes-cache.json`）
- **每日簽到**：
  - 終末地也一起簽，走 SKPORT（國服：森空島）的 `/web/v1/game/endfield/attendance`，用[戰績](#戰績)同一個鷹角通行證登入（`records.cjs` 的 `endfieldAttendance`）；卡片顯示「SKPORT 簽到」、本月已簽天數與今天的獎勵
  - 勾「每天」並設定時間，ModHub 開著時每分鐘檢查一次，時間到了就簽所有已登入的遊戲；晚開 ModHub 也會補簽，每天最多自動簽一次，失敗不會一直重試（設定 `signScheduleEnabled`、`signScheduleTime`）
  - 「✓ 全部簽到」或單一遊戲簽到；被要求人機驗證時打開官方簽到頁，自己在網頁上簽
- **體力與卡池提醒**（`electron/reminders.cjs`，設定 `remindEnabled`，預設關）：ModHub 開著或縮在系統匣時，用 Windows 通知提醒體力再 1 小時就滿、派遣完成、卡池剩不到一天
  - 每 2 小時讀一次便籤，提醒前再讀一次確認；同一件事只提醒一次（`reminders.json`）；定時自動每日會先用掉的體力不提醒
- **兌換碼**（「🎁 兌換碼」）：選遊戲與角色，一次貼上多個碼（英數字 5–20 碼，空白、換行、逗號分開都可以）
  - 每個碼之間隔 5.5 秒（官方限制約 5 秒）
  - 成功或已經用過的碼記在 `%APPDATA%\modhub\hoyo-daily.json`，下次自動略過
  - 兌換的網址在 `hoyoverse.com` 底下，登入 cookie 在 `hoyolab.com` 底下，所以把登入分區裡的 HoYoLAB cookie 明確放進請求
- 端點與欄位參考 genshin.py（MIT）；**還沒有用真實帳號測過**

## MOD 管理

### 本機 MOD

「本機 MOD」分頁管理已經裝好的 MOD：

- 讀取 `%APPDATA%\XXMI Launcher\<SRMI|WWMI|ZZMI|EFMI|GIMI>\Mods`（終末地也可以切到 EFF，見 [EFF](#effendfield-framework)）
- 目錄慣例與 QAQ Manager 相同：`Mods\<角色>\<MOD>`，角色封面 `_cover.*`；有安裝 QAQ Manager 時讀取它的角色名單來辨識分類（唯讀）
- **3D 預覽**（卡片右鍵；原神、星鐵、絕區零、終末地（XXMI 與 EFF）、鳴潮；只換圖片的 MOD 直接看圖）：勾「用遊戲原版補上」會從社群整理的資料庫下載該角色原版的頭髮、身體、臉與貼圖（原神、星鐵、絕區零；存在 `game-parts`，可在儲存空間清掉）；絕區零、終末地沒有臉的模型可以下載，借一張星鐵的臉換上角色自己的瞳孔；沒勾的話臉和頭髮補一個通用的；金屬、光澤、遮蔽照各遊戲的 LightMap 與法線圖畫，整套塞在一張大圖的近看用原始解析度；不開遊戲看模型，會改變外觀的選項可以直接切換，按「進遊戲就用這個造型」才會改 ini 預設值（先備份）；也能把畫面存成預覽圖
- **補上預覽圖**（「⋯」選單）：替沒有預覽圖的 MOD 各用 3D 模型拍一張（只換圖片的用最大那張），已有圖的不動
- 啟用 / 停用 = 資料夾加 / 去 `DISABLED_` 前綴（3DMigoto 會略過），遊戲內按 F10 重新載入
- 刪除：確認後把 MOD 資料夾移到資源回收筒（可還原）
- 自動監看 Mods 資料夾：在檔案總管新增 / 刪除 / 改名 MOD 後，清單自動更新（`electron/watcher.cjs`）
- 找不到 Mods 資料夾或還沒有 MOD 時的說明，見[第一次使用](#第一次使用)

#### 卡片與顯示

- MOD 卡片：開關切換啟用（或雙擊預覽圖），右下角是移動 / 按鍵 / 開啟資料夾 / 刪除的圖示按鈕；未分類 MOD 的移動按鈕會醒目標示
- 搜尋（名稱、`#標籤`、備註）；篩選「全部 / 已啟用 / 已停用」，有可更新的 MOD 時多一個「有更新」
- 工具列切換「大卡片 / 小卡片 / 清單」三種密度，會記住選擇
- **多張預覽圖**：MOD 資料夾（第一層與往下 2 層）有不只一張圖片時，卡片預覽圖左右出現 ‹ › 切換、下方有小圓點；滑鼠停在圖上每 1.5 秒自動換下一張
  - 封面（`_cover`、`preview`…）排第一，最多 8 張（`electron/scanner.cjs` 的 `findPreviews`）；清單模式不顯示
- **大量 MOD 的效能**：
  - 預覽圖自動產生縮圖（`electron/thumbs.cjs`，存在 `%APPDATA%\modhub\thumbs\`，依路徑、大小、修改時間命名；超過 4000 張自動清掉最舊的）；150 KB 以下的原圖與 Electron 讀不了的格式直接用原圖
  - 一次先顯示 120 張卡片，捲到底再載入下一批；畫面外的卡片不繪製

#### 多選、鍵盤與拖曳

- **多選與批次操作**：
  - Ctrl + 點卡片、或點卡片左上角的勾選框開始多選；多選中直接點卡片就是選取，Shift + 點選一整段
  - Ctrl + A 全選目前清單，Esc 取消
  - 上方操作列：啟用、停用、移動到…、標籤…、更新（選到有更新的 MOD 時）、刪除（一次確認，移到資源回收筒）
  - 卡片的「只啟用這個」圖示按鈕：同分類其他啟用中的 MOD 全部停用（同分類還有其他啟用中的 MOD 才出現）
- **鍵盤操作**（`src/lib/kbNav.js`）：
  - 方向鍵 / Home / End 移動焦點（藍框），Shift + 方向鍵一路選取；點卡片也會把焦點移過去
  - 空白鍵切換啟用、Enter 開資料夾、Delete 刪除、F2 改名
  - 輸入框裡照常打字
- **拖曳移動**（`src/lib/dragMods.js`）：
  - 把卡片拖到左側的角色 / 分類上就移過去；拖的是已選取的卡片時一起移動
  - 拖到「尚未建立資料夾的角色」會先建立資料夾
  - 可以復原；EFF 不支援

#### 改名與自訂預覽圖

- 雙擊卡片標題直接改名（Enter 確定、Esc 取消）
  - 改的是資料夾名稱，停用中的 MOD 保留 `DISABLED_` 前綴，預設組合裡的記錄會跟著改
  - 不能用 Windows 不允許的字元或保留名稱
- 自訂預覽圖：卡片預覽圖右上角的圖片按鈕選一張圖；也可以把圖片檔拖到卡片上，或選取一張卡片後 Ctrl + V 貼上剪貼簿的圖片
  - 存成 MOD 資料夾裡的 `_cover.<副檔名>`（上限 30 MB），舊的預覽圖移到資源回收筒
- **用遊戲截圖**（`electron/screenshots.cjs`、`src/local/ShotPicker.jsx`）：按圖片按鈕先列出最近 40 張截圖，點一下就用；也可以「從檔案選…」
  - XXMI 設定的遊戲資料夾裡的截圖資料夾（例如星鐵 `StarRail_Data\ScreenShots`），也會往下 2 層找名字像 ScreenShot 的資料夾
  - `圖片\Screenshots`（Win + PrtScn）、`影片\Captures`（Xbox Game Bar）、OneDrive 的截圖資料夾
  - 「設定 → 外觀 → 截圖資料夾」可以另外指定（設定 `screenshotDir`）

#### 復原

`electron/undo.cjs`：

- 啟用 / 停用、移動、改名、批次操作、「只啟用這個」、隨機換裝之後，訊息旁邊出現「復原」按鈕，也可以按 Ctrl+Z（輸入框裡照常是文字復原）
- 這些操作都是資料夾改名，復原 = 改回原本的名稱 / 位置；預設組合的記錄跟著改回
- 最多記 30 步，只復原目前這個遊戲的；關掉 ModHub 就清空
- 刪除不在其中（從資源回收筒還原）

#### 標籤與備註

`electron/mod-tags.cjs`，存在 `%APPDATA%\modhub\mod-tags.json`：

- 卡片預覽圖右上角的標籤按鈕（滑過卡片時出現）：加標籤（Enter 確定、可以點常用標籤）、寫備註
- 多選時操作列的「標籤…」一次加到全部，或從全部移除
- 卡片顯示 `#標籤` 與備註開頭；工具列下方列出常用標籤，點一下只看這個標籤；搜尋框也能打 `#標籤` 或搜備註文字
- 啟用 / 停用不影響；改名、移動、復原時跟著走；會一起[匯出 / 匯入](#匯出--匯入設定與資料)
- EFF 的 MOD 不支援

#### 衝突偵測

`electron/conflicts.cjs`：

- 讀啟用中 MOD 的 ini，找出 `[TextureOverride…]` 用到同一個 hash 的 MOD（改到同一個模型 / 貼圖，遊戲裡通常只會顯示其中一個）
- 只看 TextureOverride（ShaderOverride 常是共用修正，算進來誤報太多）；超過 30 個 MOD 共用的 hash 視為共用資源不算；略過 `DISABLED` 開頭的 ini；依檔案修改時間快取
- 只算真的會互相蓋掉的區段：有替換或繪製（`this`、`ib`、`vb0`、`handling`、`run`…），而且沒設 `match_priority` / `allow_duplicate_hash`
  - 設了 `match_priority` 的是作者安排好可以並存的（例如終末地 EFMI 的共用貼圖只在偵測到自己的模型時替換、光錐動畫的偵測區段）
  - 只設變數（`$seen = 1`）的偵測區段不算；同一個 hash 但 `match_first_index` / `match_index_count` 不同（不同部位）也不算
- 卡片標「⚠ 衝突 N」（滑過去看是哪幾個）、左側分類顯示紅色「!」；工具列「⚠ N 組衝突」列出每一組，可以直接停用其中一個
- 同一個角色同時啟用多個 MOD 時，分類旁另有較淡的提醒
- EFF 的 MOD 不檢查

#### MOD 檢查與封存

工具列「🩺 檢查」（`electron/mod-health.cjs`，只讀）：

- 問題：ini 用到的檔案（`filename = …`）不見、`[區段` 少了右括號、`if` / `endif` 對不起來、資料夾是空的、整個 MOD 沒有 ini
- 重複：同一個線上 MOD 裝了兩份（`.modhub.json` 的來源），或 ini 內容完全相同
- 空間：全部 MOD 的總大小、各分類大小長條圖、最大的 50 個 MOD；另外提示停用中的 MOD 占了多少
- 每一列都可以開資料夾、停用、刪除（移到資源回收筒），按名稱回到清單找到它

**封存**（同一個視窗，`electron/archive.cjs`、`src/local/ArchivePanel.jsx`）：

- 列出停用超過 30 / 90 / 180 天（或所有停用中）的 MOD，大的排前面
- 封存 = 壓成 7z 放到 `%APPDATA%\modhub\archive\<遊戲>\`，檢查壓縮檔沒問題後刪掉原資料夾
- 「還原」解壓回原本的分類（停用狀態，同名就加編號）
- 停用時間記在 `%APPDATA%\modhub\mod-usage.json`（有這項功能之後才開始記；更早停用的看資料夾最後修改時間）
- 預設組合裡的 MOD 封存期間會顯示「找不到」；EFF 不支援

#### 檢查更新

工具列「⇩ 檢查更新」（`electron/mod-updates.cjs`）：

- 對從 ModHub 線上下載安裝的 MOD（有 `.modhub.json` 記錄來源），查 GameBanana / Nexus 的最後更新時間；比安裝時記錄的晚 1 分鐘以上就算有更新（和線上列表同一個規則）
- GameBanana 用只取更新時間與版本的輕量 API；Nexus 需要 API 金鑰；同時最多查 4 個
- 有更新的卡片標「有更新 版本」並出現更新按鈕；「本機 MOD」分頁顯示可更新數，篩選列多一個「有更新」
- 更新 = 挑最新的檔案（優先挑和原本檔名去掉版本號相同的），走一般的下載 → 確認安裝流程，舊版自動[備份](#備份管理)；Nexus 免費會員會打開網頁
- 結果存在 `%APPDATA%\modhub\mod-updates.json`，重開程式還在；MOD 改名或移動後用來源找回

#### 按鍵說明與選項預設值

**按鍵說明**（`electron/keybinds.cjs`）：

- 讀出 MOD 各 ini 的 `[Key…]` 區段（`key`、`back`、`type`、`condition`、`$變數 = 值`），區段上方的 `;` 註解當說明
- 卡片的按鍵按鈕顯示按鍵數，點開列出每個按鍵會切換什麼
- 遊戲內面板的卡片 / 清單顯示「⌨ 按鍵數」，Esc 先關按鍵視窗
- 略過 `DISABLED` 開頭的 ini，依檔案修改時間快取

**選項預設值**（按鍵視窗上方，`electron/mod-options.cjs`）：

- 有按鍵切換、又在 `[Constants]` 宣告的變數（例如 `global persist $swapvar = 0`）列成下拉選單，選了就改 ini 裡的初始值，進遊戲就是這個狀態
- 變數有 `persist` 時，遊戲記住的值存在 XXMI 的 `<遊戲>\d3dx_user.ini`（`$\mods\…\mod.ini\swapvar = 1`），會蓋過 ini，所以有存的話一起改
  - ini 有 `namespace = …` 時用它比對；路徑含中文時照 d3dx_user.ini 的 UTF-8 比對
- 只換數字，其餘位元組不動（GBK 等編碼的 ini 也安全）
- 第一次改之前把原檔複製成 `<檔名>.modhub-orig`，可以「還原原本的 ini」；d3dx_user.ini 裡對應的值也一起改回去（只在遊戲裡切換過的不動）；MOD 改名或搬移時，記住的值跟著換路徑
- 最好在遊戲關著時改；遊戲開著時改完按 F10，但遊戲結束時可能把記住的值寫回 d3dx_user.ini

#### 隨機換裝

工具列「🎲 隨機」（`electron/random-outfit.cjs`、`src/local/RandomDialog.jsx`）：

- 每個角色分類從它的 MOD 裡隨機挑一個啟用、其他停用；候選不只一個時不挑目前啟用的；「未分類」不動
- 可以只從某個標籤挑
- 「每次啟動前自動換一套」：每個遊戲分開（設定 `randomOnLaunch`）；透過 XXMI 開遊戲時（▶ 啟動、系統匣、自動每日）先換一套，按「▶ 啟動」時先換好再做[開遊戲前檢查](#開遊戲前檢查)
- 換完可以復原；遊戲內面板也能換（見[遊戲內面板](#遊戲內面板)）
- EFF 的 MOD 不支援

### 角色分類

- 角色名單來源（終末地英文名見下方）：
  - 星鐵 / 鳴潮 / 絕區零 / 原神：nanoka.cc（`static.nanoka.cc/manifest.json` → `static.nanoka.cc/<hsr|ww|zzz|gi>/<版本>/character.json`），用最新版本，含前瞻角色
  - 終末地：森空島 wiki（wiki.skland.com/endfield）。API 需要網頁簽名，所以用隱藏視窗載入頁面讀取干員目錄（`electron/skland.cjs`）
- 首次開啟自動同步，之後可按「↻ 同步」更新；快取在 `%APPDATA%\modhub\characters\<遊戲>\`（角色清單與頭像，離線可用）
- 以繁體中文顯示（opencc-js），資料夾名稱維持簡體以便與 QAQ 相容；搜尋繁簡皆可
- 篩選：星級、屬性、命途・武器・特性・職業；排序：實裝、星級、名稱、MOD 數
- 前瞻角色標「前瞻」（星鐵、原神依實裝日期，終末地依 wiki 標記）
- 原神旅行者依 QAQ 慣例收成「男主（空）/ 女主（熒）」，各元素合併
- 終末地英文名：同步圖鑑時順便讀官網（endfield.gryphline.com）前端資料裡的干員名稱與英文代號（`electron/endfield-en.cjs`），存在 `characters\EFMI\en-names.json`；`characters.cjs` 的手動對照表 `ENDFIELD_EN` 優先，官網改版抓不到時沿用上次的結果
- 角色資料夾比對：簡中名、英文名、QAQ 命名（`丹恒-饮月`、`刃-千治`、`男主/女主`…），忽略 `•·-` 與 `「」`
- ✎ 手動對應角色資料夾（存在設定 `manualMap`），或標記「不是角色」
- 未分類的 MOD 依名稱建議角色（例如 `baizhi_23a73 → 白芷`），可「移入」建議角色或任意分類資料夾
- 沒有 `_cover` 的角色資料夾自動顯示圖鑑頭像；「補 N 個封面」可把頭像寫成 `_cover`（QAQ 也看得到）
- 「尚未建立資料夾的角色」清單：按 ＋ 建立資料夾並放入頭像
- 絕區零頭像用 `IconRoleSelect`（`IconRoleCircle` 有部分編號是舊資源，洛克茜會錯）

### 預設組合

`electron/presets.cjs`、`src/Presets.jsx`：

- 「🗂 預設組合」：把目前「哪些 MOD 啟用」存成組合（例如日常、拍照用），之後一鍵切換；可覆蓋、改名、刪除
- 遊戲內面板與系統匣也能直接套用
- 套用 = 組合裡的 MOD 啟用、其他 MOD 停用（只改 `DISABLED_` 前綴，可還原）
- 套用前先列出要啟用 / 停用的 MOD 與找不到的 MOD，並自動把當時狀態存成「套用前的狀態」，套錯了可以切回來
- MOD 以「相對 Mods 的路徑、去掉 `DISABLED_`」辨識（例如 `流萤/SkinA`）；MOD 改名或移到其他分類後，組合裡的舊項目會列為找不到
- 組合存在 `%APPDATA%\modhub\presets.json`（每個遊戲分開）
- **分享組合**（`electron/preset-share.cjs`）：
  - 組合的「分享」匯出成 JSON 檔，記下每個 MOD 的位置、名稱與線上來源（從 ModHub 下載的才有）
  - 「匯入別人的組合…」：對照本機的 MOD（先比線上來源，再比位置，最後比名稱），列出已有、可下載、找不到
  - 「下載缺少的 N 個」：依來源一個個開始下載（原本的檔案不在了就挑最新的），下載完照平常流程確認安裝；「建立組合」存成新的組合

### 線上下載（GameBanana / Nexus Mods）

`electron/online.cjs`、`electron/sources/`、`src/Online.jsx`：

- 「線上下載」分頁：最新 / 最近更新 / 熱門、關鍵字或依角色搜尋，預設隱藏成人內容
- **說明翻譯成繁體中文**：點開 MOD 時自動翻譯說明與檔案說明（可取消「自動翻譯」改成手動按，也可「顯示原文」）
  - 簡體中文：本機用 opencc 轉繁體，不連網
  - 其他語言：送到 Google 翻譯公開端點（`translate.googleapis.com`，免金鑰），只送 MOD 網站上公開的說明文字
  - 離線翻譯（設定 →「翻譯」下載，英文、日文各約 35 MB）：在本機翻，不連網：線上 MOD 的標題、MOD 的按鍵說明，藍圖網站的網頁（工具列「翻譯網頁」）；MOD 說明優先用 Google，連不上才用離線
    - 引擎是 Firefox 的 Bergamot（`vendor/bergamot/`），在背景執行緒跑，閒置 1 分鐘就釋放記憶體（`electron/local-translate.cjs`）
    - 日文先翻成英文再翻成中文；角色名與終末地的物品、設施名稱用官方譯名（`electron/data/endfield-terms.json`，改版後用 `scripts/endfield-terms.cjs` 更新）
  - 翻譯前先把圖鑑裡的角色英文名換成中文名（例如 Firefly → 流螢）；程式開著時，同一段文字不重複翻譯（`electron/translate.cjs`）
- GameBanana（apiv11，遊戲 ID 星鐵 18366、鳴潮 20357、絕區零 19567、終末地 21842、原神 8552）：直接下載，**校驗 MD5**，顯示掃毒結果
- Nexus Mods（v2 GraphQL 瀏覽；v1 下載）：
  - 需要使用者自己的 API 金鑰（在設定裡貼上，以 Windows DPAPI 加密存放）
  - Premium 會員可直接下載；免費會員依 Nexus 規定從網頁按「Mod Manager Download」，開啟「讓 ModHub 處理 nxm:// 連結」後 ModHub 會自動接手
- 也可以把 zip / 7z / rar 拖進視窗，或按「📦 從壓縮檔安裝」
- 下載可以暫停、繼續；斷線時自動用 HTTP Range 從中斷處續傳（最多 3 次），還是失敗時工作列表有「從中斷處繼續」
- 列表第一頁會存起來（`electron/offline-cache.cjs`，`%APPDATA%\modhub\online-list-cache.json`）；網路讀不到時先顯示上次的列表並註明時間
- 安裝流程（`electron/installer.cjs`）：下載 → 解壓到暫存區（清理 `..` / 磁碟路徑、移除符號連結）→ 分析（ini 數、可執行檔、內含壓縮檔）→ 確認對話框選角色分類 → 搬進 Mods
  - 預設不安裝 .exe / .dll / .bat 等可執行檔；ModHub 不執行壓縮檔裡的任何東西
  - MOD 資料夾寫入 `.modhub.json` 記錄來源，線上列表會標「已安裝 / 有更新」
  - 更新時舊版移到 `%APPDATA%\modhub\backups\`，保留原本的啟用 / 停用狀態；旁邊放一個說明檔記錄原本的位置
- **收藏與追蹤作者**（`electron/online-favs.cjs`，存在 `%APPDATA%\modhub\online-favs.json`）：
  - 卡片右下角或詳細資料的「☆ 收藏」；「★ 收藏」分頁列出這個遊戲收藏的 MOD，上次看過之後有更新的標「有更新」（GameBanana 用輕量 API 查，Nexus 只記收藏時的時間）
  - GameBanana 的詳細資料在作者名稱旁按「＋追蹤」；「追蹤作者」分頁列出追蹤作者在這個遊戲的最新作品（`apiv11/Mod/Index` 依作者與遊戲篩選），上次看過之後新上傳的標「新」
  - Nexus 的公開 API 沒有依作者查詢，只能收藏 MOD
- **作者頁**：GameBanana 的 MOD 卡片、詳細資料和「追蹤作者」分頁裡，作者頭像與名字可以點
  - 上方是作者頭像、名字、頭銜與身分（`apiv11/Member/{id}/ProfilePage`，抓不到時只顯示名字）、在這個遊戲的 MOD 數、加入時間，可以直接追蹤或在 GameBanana 開啟
  - 下方列出作者在這個遊戲發布的 MOD（新到舊，可載入更多）
  - Nexus 的作者沒有 id，名字不能點

### 備份管理

「設定 → MOD 備份」（`electron/backups.cjs`、`src/Backups.jsx`）：

- 顯示備份份數與總大小；「管理備份」列出每一份（遊戲、原本的分類、時間、大小）
- **還原**：放回原本的分類資料夾（分類不在了就放 Mods 根目錄）；目前裝著同一個線上 MOD 時，兩份互換，等於退回上一版
- **刪除**：移到資源回收筒
- 「每個 MOD 保留最近 N 份」：選了之後馬上清理一次，之後每次更新也自動清理（預設全部保留）
- 終末地 EFF 的備份與 EFF 框架本體的備份只列出與刪除，不自動還原（按「開啟」手動處理）

「設定 → 儲存空間」（`electron/storage.cjs`、`src/StorageSettings.jsx`）顯示備份、網頁與圖片快取、其他資料各占多少；「清除快取」不會登出，也不會動到 MOD、備份和紀錄。

- 快取超過上限時自動清（`electron/cache-trim.cjs`）：主畫面 300 MB、地圖與藍圖分區各 50 MB、登入分區 25 MB（含程式碼快取）
- 超過 150 KB 的 PNG 角色頭像縮到最長邊 256 px

## 啟動遊戲

### 透過 XXMI 啟動

- 分頁列右邊的「▶ 啟動<遊戲>」：與 XXMI 的「Quick Start」捷徑相同（`XXMI Launcher.exe --nogui --xxmi <SRMI|WWMI|ZZMI|EFMI|GIMI>`），載入 MOD 並啟動遊戲
- 「XXMI」按鈕：開啟 XXMI Launcher 視窗並切到該遊戲
- 找不到 `<XXMI 資料夾>\Resources\Bin\XXMI Launcher.exe` 時不顯示這兩個按鈕
- XXMI Launcher 要求系統管理員權限。ModHub 透過 Windows Shell 啟動它（和雙擊捷徑一樣），每次都會跳出 UAC 詢問，按「否」會顯示提示；可用下面的[免確認啟動](#免確認啟動工作排程)省掉
- 設了[每次啟動前自動換一套](#隨機換裝)的遊戲，透過 XXMI 開遊戲前先隨機換裝

### 開遊戲前檢查

`electron/prelaunch.cjs`、`src/PrelaunchDialog.jsx`：

- 按「▶ 啟動」時先看啟用中的 MOD 有沒有衝突、缺檔 / ini 格式錯誤、新版
- 只讀本機檔案與上次[檢查更新](#檢查更新)的結果，不連網
- 有問題時跳出提醒，可以「先處理」或「仍然啟動」
- 「設定 → 啟動遊戲」可以關掉；從系統匣或自動每日開遊戲、只開 XXMI 視窗、EFF 模式時不檢查

### Epic 版

`electron/epic.cjs`：

- 判斷：遊戲資料夾在 `Epic Games` 底下，或 `config.ini` 的 `cps` 含 epic，就視為 Epic 版
- 問題：遊戲由 XXMI 直接執行後，要向執行中的 Epic 啟動器取得登入。啟動器沒開時拿不到憑證（`EpicChannelSDK Launcher login failed: EOS_InvalidParameters`），遊戲會自己結束，XXMI 也常等不到遊戲程序而顯示「加载失败」
- 做法：透過 XXMI 開遊戲前（▶ 啟動、系統匣、三個自動每日工具），若遊戲沒開、Epic 啟動器也沒在執行，先以 `-silent` 在背景開啟它，等程序出現再等 15 秒
  - 啟動器路徑取自 `com.epicgames.launcher` 協定的登錄，否則用預設位置
- XXMI 的「Epic Games」啟動方式只會開遊戲自己的啟動器（`launcher_epic.exe` / HYP），不會直接進遊戲，所以 XXMI 維持「直接」

### 免確認啟動（工作排程）

XXMI Launcher、三月七小助手、OneDragon、MaaEnd 都需要系統管理員權限，平常每次啟動都會跳 UAC。
「設定 → 免確認啟動」改用 Windows 工作排程啟動它們（`electron/elevated.cjs`、`electron/elevated-main.cjs`、`src/Elevated.jsx`）：

- 在工作排程器的 `\ModHub\` 資料夾建立「以最高權限執行」、沒有觸發條件的工作（`RunLevel=HighestAvailable`、`LogonType=InteractiveToken`）
- 之後 ModHub 用 `schtasks /run` 啟動，不再跳 UAC（MaaEnd 自己的開機自動啟動也是同樣做法）
- 建立的工作：
  - `XXMI-<SRMI|WWMI|ZZMI|EFMI|GIMI>`：`--nogui --xxmi`，用於「▶ 啟動」、系統匣與自動每日先開遊戲
  - `March7thAssistant`：目前選定的任務
  - `OneDragon`：目前的一條龍參數
  - `OneDragon-Close`：設定了跑完關機時才有，跑完只關遊戲的那一個
  - `MaaEnd`：目前的實例
  - 「XXMI」按鈕（只開視窗）不走工作排程
- 建立 / 更新 / 移除時，用 `Start-Process -Verb RunAs` 開一個系統管理員 PowerShell（跳一次 UAC），執行 `Register-ScheduledTask` / `Unregister-ScheduledTask`；腳本以 `-EncodedCommand` 傳遞，不寫暫存檔
- 工作的優先順序設為一般（4），避免工作排程預設的「低於標準」連帶影響遊戲
- 每次啟動前讀工作排程（`Get-ScheduledTask`，不需權限）比對執行檔、參數與最高權限
  - 設定改過（例如一條龍跑完動作、MaaEnd 實例）而不一致時，顯示「需要更新」；更新前改回原本會跳 UAC 的啟動方式
- 代價：之後這些 exe 不經確認就以系統管理員權限執行；若其他程式換掉這些 exe（例如 `%APPDATA%\XXMI Launcher` 底下的），也會被以系統管理員權限執行

## 遊戲內面板與系統匣

### 遊戲內面板

`electron/overlay.cjs`、`src/Overlay.jsx`：

- 在遊戲中按 **Alt+N**（可在「設定」改成其他組合鍵或停用）叫出置頂的小面板：搜尋、開關 MOD、切換預設組合；改完回遊戲按 F10 重新載入
- 面板預設以圖片顯示（MOD 預覽圖、角色頭像，點卡片切換啟用），也可切成清單
- **🎲 隨機換裝**：整個遊戲每個角色換一套，或按角色標題旁的 🎲 只換那個角色；用主畫面「🎲 隨機」存的標籤；換完訊息旁邊有「復原」，也有常駐的「↶ 復原」按鈕
- 自動判斷正在執行的遊戲（StarRail.exe、ZenlessZoneZero.exe、Client-Win64-Shipping.exe、Endfield.exe、GenshinImpact.exe），沒有就用 ModHub 目前的遊戲
- 再按一次快捷鍵、按 Esc 或點回遊戲就收起
- 終末地多一個「地圖」模式：面板加寬顯示互動地圖；這個模式點回遊戲不會收起，用快捷鍵或 ✕ 收起
- 自動每日的執行按鈕：星鐵「▶ 三月七」、絕區零「▶ 一條龍」、終末地「▶ MaaEnd」
- 不注入遊戲，只是一般的置頂視窗：遊戲要設為「視窗化」或「無邊框全螢幕」，獨占全螢幕時看不到
- `ModHub.exe --toggle-overlay` 也能叫出 / 收起（可綁到搖桿或其他快捷鍵工具）

### 攻略影片視窗

`electron/video-window.cjs`：

- 一個置頂、可拉大小的小視窗，在遊戲畫面上播 YouTube / Bilibili 的攻略影片，不用離開遊戲；遊戲一樣要是「視窗化」或「無邊框全螢幕」
- 快捷鍵（可改、可停用）：**Alt+V** 顯示 / 隱藏、**Alt+\\** 播放 / 暫停、**Alt+[** 倒退 5 秒、**Alt+]** 快轉 5 秒、**Alt+;** 鎖定 / 解除；第一次打開視窗後才生效，關閉視窗就放掉
- 可以調透明度、切小 / 中 / 大三種大小、「只看影片」（影片填滿小視窗，滑鼠移到上緣叫出工具列）、鎖定（滑鼠點擊穿過視窗，直接操作遊戲）
- 記得每個遊戲上次看的影片和秒數，下次接著播
- 省效能：Bilibili 預設不顯示彈幕（「⋯」可以打開）、它的畫面迴圈每秒最多 30 次；YouTube 不畫影片後面的光暈；收起 10 分鐘後放掉網頁，叫回來接著播。廣告不動
- 自動每日、匯入藍圖開始前會先收起（置頂視窗會擋住工具看畫面和點擊）
- 點回遊戲不會收起；「只看影片」時點影片或工具列不搶鍵盤焦點，角色照樣能走（在上方輸入框打字時才拿焦點；要在網頁裡打字，先離開「只看影片」）；隱藏時影片暫停
- 只能瀏覽 youtube.com、youtu.be、youtube-nocookie.com、bilibili.com、b23.tv；獨立的 `persist:modhub-video` 分區、沙箱、無 preload，只給全螢幕與寫入剪貼簿權限，不下載檔案、不擋廣告；Bilibili 可以在網站自己的頁面裡登入，ModHub 不碰；YouTube 登入要到 Google 的網頁，小視窗裡不開放
- 不注入遊戲、不錄音

### 系統匣

`electron/tray.cjs`：

- 最小化或按 ✕ 時縮到系統匣（可在「設定」分別關掉），遊戲內面板的快捷鍵仍然有效
- 點系統匣圖示開回主視窗；右鍵選單：開啟 ModHub、啟動遊戲、套用預設組合、遊戲內面板、結束 ModHub
- 「啟動遊戲」子選單：直接透過 XXMI 載入 MOD 並啟動任一支援的遊戲，或只開啟 XXMI Launcher
- 啟動失敗（找不到 XXMI、UAC 按了「否」）時，用系統匣通知顯示原因
- 「套用預設組合」子選單：依遊戲列出組合，點一下直接套用（和主視窗的「套用」相同，會先記下「套用前的狀態」），結果用系統匣通知顯示；組合有變動或滑鼠移到圖示上時選單會更新

## 介面與設定

### 語言

設定 → 外觀 → 語言：繁體中文、簡體中文、英文，選了立刻套用；沒選過就跟 Windows 走（中文以外的 Windows 用英文）。

- 程式碼一律寫繁體中文，比對、存檔都不受語言影響，只在顯示的那一刻翻譯（`electron/i18n/core.cjs`，主程序與介面共用）
  - 介面：編譯時由 `scripts/i18n-babel.cjs` 把 JSX 裡的文字包上翻譯函式，整句一起翻（`今天完成 {0} 項`）
  - 系統對話框、系統匣選單、通知：`electron/i18n/main.cjs` 在送給 Windows 之前翻譯
  - 使用者自己的內容（MOD 名稱、檔名）標 `translate="no"`，不會被翻
- 簡中：字表加台灣用語對照（`electron/i18n/t2s.json`，自動產生；手動校正在 `terms-cn.json`）
- 英文：`electron/i18n/en.json`；角色與武器用圖鑑裡的官方英文名。卡池名稱、技能說明等遊戲內容仍是中文
- 改了介面文字之後：`node scripts/i18n-extract.cjs 清單.json` 會更新簡中並列出還沒有英文的句子，補進 `en.json`；測試會檢查有沒有漏

### 指令面板（Ctrl+K）

任何畫面按 **Ctrl+K**（或遊戲欄的「🔍 搜尋」）打開指令面板（`src/CommandPalette.jsx`、`src/lib/palette.js`），輸入幾個字就能：

- 切換遊戲、跳到總覽或某個分頁
- 跳到某個角色分類，或直接找到某個 MOD（MOD 名稱、`#標籤`、備註都會比對）
- 執行常用動作：抽卡規劃（原神 / 星鐵 / 絕區零 / 終末地）、啟動遊戲、檢查 MOD 更新、預設組合、隨機換裝（用該遊戲存的標籤）、復原、重新掃描、只看衝突 / 啟用中、設定

空白分開的每個字都要符合；↑↓ 選擇、Enter 執行、Esc 關閉。

### 外觀

「設定 → 外觀」（`src/theme.js`）：

- 主題：跟隨 Windows（照「個人化 → 色彩」的應用程式模式，切換時立刻跟著變）/ 深色 / 淺色
- 字體大小：小 / 標準 / 大（整個畫面 90% / 100% / 115% 縮放，用 Electron 的 `webFrame.setZoomFactor`）
- 選了立刻套用並存檔（設定 `theme`、`fontSize`）；抽卡紀錄頁本來就是亮色報表，兩種主題都一樣
- 同一區也能設定[截圖資料夾](#改名與自訂預覽圖)、重新看[第一次使用](#第一次使用)導引

### 自訂背景

「設定 → 自訂背景」（`electron/background.cjs`）：

- 選一張 PNG / JPG / WebP / GIF / BMP / AVIF（上限 50 MB）當主視窗背景，複製一份到 `%APPDATA%\modhub\background\`，原圖移動或刪除不影響
- 換圖或「移除背景」時刪掉舊的複本
- 「介面遮罩」（0–95%）與「背景模糊」（0–30 px）拖動時即時預覽
- 有背景時遊戲欄、分類欄、工具列與 MOD 卡片改成半透明

### 匯出 / 匯入設定與資料

換電腦或重灌時用（「設定 → 匯出 / 匯入設定與資料」，`electron/data-transfer.cjs`、`src/DataTransfer.jsx`）：

- 匯出：設定、預設組合、角色手動對應、MOD 標籤與備註、抽卡紀錄、養成計畫存成一個 JSON 檔
- 不帶走：Nexus API 金鑰（用 Windows 加密，換電腦解不開）、背景圖、官方帳號登入、「上次自動每日」這類每台電腦自己的狀態，以及圖鑑等可以重新下載的快取
- 匯入：選檔後列出每一區有多少東西，勾選要匯入的項目，和目前的資料合併：
  - 抽卡紀錄：同帳號依紀錄合併，不會變少
  - 預設組合、角色手動對應、MOD 標籤：同一個組合 / 資料夾 / MOD 以匯入的為準，其他保留
  - 養成計畫：匯入檔裡有的遊戲整個換掉；匯入檔裡空的計畫不會清掉這台電腦的
  - 設定：只收介面能改的設定（路徑、系統匣、自動每日、備份保留數、背景遮罩等）
  - 設定裡的資料夾路徑（XXMI、一條龍、MaaEnd、三月七、截圖資料夾…）在這台電腦上不存在時不匯入，沿用目前的設定，完成訊息會寫出略過幾個
- 匯入前先把原本的檔案複製到 `%APPDATA%\modhub\import-backups\<時間>\`；匯入完介面自動重新載入

### 錯誤紀錄與診斷資訊

`electron/logger.cjs`：

- 程式出錯時寫進 `%APPDATA%\modhub\logs\modhub.log`：主程序未處理的例外、IPC 丟出的錯誤、介面的錯誤、子程序意外結束；超過 1 MB 換成 `modhub.1.log`
- 介面某處壞掉時顯示錯誤訊息與「重新載入」，不會整個變空白
- 「設定 → 錯誤紀錄 → 匯出診斷資訊」：版本、系統、各遊戲 Mods 資料夾是否存在、設定（不含金鑰）與最近 400 行紀錄存成文字檔；使用者資料夾與名稱會換成 `%USERPROFILE%`、`%USERNAME%`

## 圖鑑、前瞻與卡池

`electron/codex.cjs`、`src/Codex.jsx`：

- 「圖鑑 / 前瞻」分頁，資料快取在 `%APPDATA%\modhub\codex\`（6 小時，可按「↻ 更新」）
- 星鐵 / 鳴潮 / 絕區零 / 原神（nanoka.cc）：角色、光錐 / 武器 / 音擎、邦布；點開才抓中文詳細資料（`/<game>/<ver>/zh/<kind>/<id>.json`）
  - 前瞻 = 最新資料版本（測試服）有、正式服版本沒有的項目；星鐵、原神角色另看實裝日期
  - 鳴潮目前 nanoka 沒有測試服資料，所以沒有前瞻
- 終末地：官方 wiki，幹員、武器、卡池、活動用 SKPORT（國際服，官方繁中、新幹員較早出現），裝扮與情報用森空島（國服）；兩站一起讀，少一站就用另一站。項目編號沿用森空島的（本機 MOD 的對應靠它），只有 SKPORT 有的是 `sp-編號`；前瞻 = wiki 的「前瞻」標記，另列目前 UP 卡池（含剩餘時間）與活動
  - 「官方情報」只有在 wiki 頁面互動後才會載入，抓不到時就不顯示
- 詳細視窗：左邊立繪、右邊資料；內容長時右欄可捲動，「本機 MOD / 找 MOD / 在網站查看」固定在底部
  - 可跳到本機該角色的 MOD，或按「找 MOD」直接帶入線上搜尋
- **近期與未來卡池**（星鐵 / 鳴潮 / 絕區零 / 原神，`electron/schedule.cjs`）：
  - 卡池時間來自 [BannerHistory](https://bannerhistory.app/tw)：結束不到兩週、進行中、即將開始與時間未公布的卡池，標示進行中 / 即將開始 / 剩餘時間
  - 星鐵另從 [BWiki 首頁](https://wiki.biligame.com/sr/%E9%A6%96%E9%A1%B5)讀本期限時活動與光錐卡池（國服時間）
  - 卡池角色會對應到圖鑑，點了開詳細頁；來源讀不到時只顯示錯誤，不影響圖鑑其他部分

### 終末地武器基質詞條

圖鑑列出每把武器要的三個基質詞條與可刷到的重度能量淤積點（`electron/essence.cjs`），前瞻頁的新武器卡片也會顯示詞條與目標標記，並支援依刷取地點、已裝備、養成中或基質目標篩選，以及在武器卡片上直接一鍵加入／移除基質目標、在幹員詳情頁查看目前裝備武器並一鍵設定基質。資料來自 [MaaEnd](https://github.com/MaaEnd/MaaEnd)（AGPL-3.0）的 `data\EssenceFilter`，ModHub 不內含：執行時讀你安裝的 MaaEnd 和它 GitHub 上最新的，用比較新的那份（前瞻武器通常先出現在 GitHub），快取在 `%APPDATA%\modhub\codex\essence.json`（1 天）。還沒公布的詞條寫「未公布」。3★ 武器只有兩個詞條（第一、第三欄）。

## 養成計算

`electron/planner/`、`src/Planner.jsx`：

- 「養成計算」分頁：加入角色 / 光錐・武器・音擎，設定目前 → 目標的等級、突破、技能、行跡 / 節點，預設全滿
- 右側資源彙總：所需材料；填入背包數量（星鐵 / 絕區零 / 原神可[從 HoYoLAB 同步](#從-hoyolab-同步)）後顯示缺口
  - 經驗會先扣背包裡的經驗道具，再換算成要刷的數量
  - 點材料可反查是哪些目標在用
- 計畫存在 `%APPDATA%\modhub\planner\plans.json`（每個遊戲一份）
- 資料來源：
  - 星鐵 / 鳴潮 / 絕區零 / 原神：nanoka 的 `/<game>/<ver>/zh/<kind>/<id>.json`（突破、技能、行跡材料；原神含突破與天賦的摩拉）與 `item.json`（材料名稱圖示）
  - 終末地：akedata（data.akedata.wiki）遊戲資料表，下載後整理成 `planner/endfield-<版本>.json`；材料圖示用森空島 wiki 對應名稱
  - 經驗曲線與經驗道具數值：`electron/planner/exp-constants.json`（由星鐵 / 鳴潮公開遊戲設定表與絕區零、原神道具說明整理）
- 參考 CEP 終末地規劃器（end.canmoe.com）的功能設計；CEP 為 AGPL-3.0，ModHub **不含**它的程式碼或資料
- 原神升級的摩拉依經驗書 / 魔礦換算（每 5 點角色經驗、每 10 點武器經驗 1 摩拉）
- 已知限制：星鐵、鳴潮、絕區零角色升級時消耗的貨幣未計入（遊戲資料未提供）

### 送到自動每日

終末地、星鐵、絕區零可以把缺的材料直接寫進 MaaEnd、三月七小助手、OneDragon 的設定，讓它刷這些副本（`electron/farm-link.cjs` 換算、`electron/farm-main.cjs` 寫入）

- 終末地：填 MaaEnd「協議空間」的目標庫存上限（需要的總量，MaaEnd 自己比對背包）；計畫裡的武器可以順便加進「基質刷取」的目標
- 星鐵：體力計畫排在你原本的項目前面；歷戰餘響一次只能指定一個
- 絕區零：寫入體力刷本與惡名狩獵的計畫，你原本的計畫排在後面
- 這個工具刷不到的材料會另外列出；工具開著時不寫檔；套用後可以復原（到關掉 ModHub 為止，工具設定又改過就不復原）

### 原神：今天能刷什麼

- 天賦書的秘境開放日（`src/lib/giDomains.js`）：蒙德到納塔六個地區，週一 / 四、週二 / 五、週三 / 六輪流、週日全開；04:00 換日（用本機時間，亞服在台灣剛好對上）
- 養成計算的材料清單與「天數」分頁，天賦書旁邊標「今天可刷」或「週二、五」
- 首頁原神卡片多一欄「今天能刷」：今天開放的天賦書，以及養成計算裡缺、今天剛好能刷的書（`src/GiToday.jsx`）
- 武器突破材料與挪德卡萊之後的新地區還沒有內建

### 要刷幾天

資源彙總的「天數」分頁（`src/FarmDays.jsx`、`src/lib/farm.js`）：把缺的材料換算成要刷的體力和天數

- 每天可用體力預設是自然回復：原神原粹樹脂 180、星鐵開拓力 240、絕區零電量 240（可以改，例如加上喝藥）
- 每個缺的材料依用途（突破 / 技能 / 行跡 / 貨幣，`calc.cjs` 的 `uses`）和星級猜來源，例如原神只用在天賦的 2–4★ → 天賦秘境、星鐵行跡材料 → 擬造花萼（赤）；猜錯可以改，也能自訂「每次幾體力、掉幾個」，選擇存在養成存檔的 `farm`
- 秘境掉的高星材料用 3 合 1 換算成低星，所以同一套書分開算加起來就是合成後要刷的次數
- 掉落數字是社群統計的平均，只是估算；怪物掉落、採集、商店材料選「不用體力」
- 終末地目前沒有內建來源與體力數字，可以每個材料自訂

### 從 HoYoLAB 同步

`electron/planner/hoyosync.cjs`：

- 需先登入 HoYoLAB：在該遊戲的「抽卡紀錄 → 官方帳號」；原神也可以在「養成計算」左上登入（同一個登入）
  - 星鐵、絕區零、原神分開登入，分別存在 `persist:modhub-hoyolab-sr`、`persist:modhub-hoyolab`、`persist:modhub-hoyolab-gi`，可以是不同的 HoYoLAB 帳號
- 星鐵進度：HoYoLAB 遊戲工具 `event/rpgcultivate`（`avatar/list`、`calc/avatar/detail`、`calc/compute`）→ 等級、技能、已點亮行跡、裝備光錐等級
- 星鐵背包：透過隱藏的官方頁面 `act.hoyolab.com/sr/event/cultivation-tool/index.html` 呼叫 `POST /calc/compute`（帶 `uid`、`region`、`x-rpc-lang`），取得 `user_owns_materials`
  - 未擁有但官方目錄已有的角色也會嘗試查詢；失敗時在提示訊息顯示原因
- 絕區零進度：HoYoLAB 戰績 `game_record_zzz`（`avatar/basic`、`avatar/info`）→ 等級、技能（含核心技）、裝備音擎等級
- 絕區零背包：透過隱藏的官方「養成計算器」頁面 `act.hoyolab.com/zzz/gt/character-builder-h/index.html`
  - 先 `POST common/badge/v1/login/account` 取得 `e_nap_token`，再對每個養成目標呼叫 `POST event/nap_cultivate_tool/user/avatar_calc`（1 級算到滿），合併各次的 `user_owns_materials`
  - 官方只列持有 > 0 的素材：計算用到但沒列出的記為 0
  - 還沒擁有的代理人也會算（預先刷素材）；音擎掛在養成目標的代理人底下一起算，代理人不夠時用已擁有的第一個
  - 每次間隔約 1 秒，失敗重試一次（登入失效不重試）
  - 頁面開不了或計算失敗只影響背包，進度照常同步；提示訊息顯示原因
- 原神：進度與背包都用 HoYoLAB「養成計算器」`event/e20200928calculate`，在隱藏的官方頁面 `act.hoyolab.com/ys/event/calculator-sea/index.html` 裡呼叫（頁面開不了時改用登入分區直接呼叫）
  - 需先在 HoYoLAB 養成計算器開啟一次同步，否則回 -502002
- 原神進度：`v1/sync/avatar/list`（等級）、`v1/sync/avatar/detail`（天賦、裝備武器等級）；旅行者也會同步
- 原神背包：每個養成目標算一次 1 級 → 滿級、天賦 1 → 10（`v1/avatar/skill_list` + `v3/batch_compute`，每次送 8 個）
  - 持有 = `overall_consume` 的 `num - lack_num`；素材夠用時只知道「至少 num」，所以記成 num
  - 還沒擁有的角色也會算，旅行者略過；武器掛在養成目標的角色底下一起算，角色不夠時用已擁有的第一個
  - 計算失敗只影響背包，進度照常同步；提示訊息顯示原因
- 進度：突破階段依等級推算最低值（官方沒提供）；只更新「目前」，原本的目標保留（低於目前時拉高）
- 背包：只更新官方有回傳的材料，其他材料維持原本填的數量（例如絕區零官方只提供最高級經驗道具的數量，較低級的要自己填）

### 終末地：從 SKPORT 同步

`electron/planner/efsync.cjs`：終末地的「↻ 從 SKPORT 同步」，和[戰績](#戰績)共用鷹角通行證登入

- 資料來自官方「養成計算機」（`electron/planner/efcalc.cjs`，`/web/v1/game/endfield/calculate/` 的 `user-game-data`、`material-list`、`preview-data`、`rules`）；讀不到時退回 SKPORT（國服：森空島）名片，只有進度
- 有哪些幹員、武器和現在的等級也來自這裡：選角色、選武器時標「未擁有」，加入時帶入現在的等級（快取 12 小時，按同步會更新）
- 倉庫裡的材料數量一起帶入；高階培養自選箱只提示有幾個，不算進材料
- 官方的預覽幹員與武器（還沒實裝）也會列在「＋ 角色／＋ 武器」並標「前瞻」，要登入才讀得到；快取 12 小時（`planner/preview-endfield.json`），實裝後自動改用遊戲資料表

- 同步幹員的等級、突破、技能等級，天賦節點，以及武器等級（同一把有好幾支時用等級最高的）；只更新「目前」，原本的目標保留
- 官方的幹員 / 武器 id 和養成資料表是否一樣還沒用真實資料確認：先比 id，再比中英文名字；技能 id 對不上時，只有數量相同才照順序帶入

## 抽卡紀錄

支援星鐵、絕區零、終末地、原神（`electron/gacha/`、`src/Gacha.jsx`）。

### 取得紀錄

在遊戲內開啟紀錄頁面後，到「抽卡紀錄」分頁按「↻ 從遊戲更新」，或「貼上網址」：

- 終末地：讀 `%USERPROFILE%\AppData\LocalLow\{Gryphline|Hypergryph}\Endfield\sdklogs\HGWebview.log` 裡最新的 `ef-webview…/page/gacha_*?u8_token=…` 網址，呼叫 `/api/record/char`、`/api/record/weapon`（做法參考 bhaoo/endfield-gacha，MIT）
  - 新版遊戲已不再把含 token 的網址寫進日誌；日誌沒有連結或連結過期時，若已登入鷹角帳號會自動改用帳號更新
- 絕區零：讀遊戲 `ZenlessZoneZero_Data\webCaches\<版本>\Cache\Cache_Data\data_2` 裡 `auth_appid=webview_gacha` 的 authkey，呼叫官方 `getGachaLog`；另有按鈕開啟 HoYoLAB 官方調頻紀錄頁
- 星鐵：讀 `StarRail_Data\webCaches\<版本>\Cache\Cache_Data\data_2` 裡的躍遷紀錄 authkey（與 starrailstation.com 匯入說明相同的來源）
  - 遊戲資料夾來自 XXMI 設定或 `LocalLow\Cognosphere\Star Rail\Player.log`
  - 呼叫 `public-operation-hkrpg-sg.hoyoverse.com` 的 `getGachaLog`（角色 / 光錐活動、群星、始發）與 `getLdGachaLog`（聯動角色 / 光錐，gacha_type 21 / 22）
- 原神：讀 `GenshinImpact_Data`（國服 `YuanShen_Data`）`\webCaches\<版本>\Cache\Cache_Data\data_2` 裡的祈願紀錄 authkey（`electron/gacha/gi.cjs`）
  - 遊戲資料夾來自 XXMI 設定或 `LocalLow\miHoYo\Genshin Impact\output_log.txt`
  - 呼叫 `public-operation-hk4e-sg.hoyoverse.com/gacha_info/api/getGachaLog`（角色活動 301、武器活動 302、集錄 500、常駐 200、新手 100）；角色活動祈願-2（400）跟著 301 一起回傳、共用保底
- token / authkey 只在記憶體中使用，不寫入檔案；連結有效時間很短，開完紀錄頁要馬上更新

### 官方帳號登入（不用開遊戲）

「官方帳號」列按「登入」會開啟官方登入頁，帳密只輸入在官方網頁上：

- 終末地：鷹角通行證（國際服 user.gryphline.com / 國服 user.hypergryph.com）→ `cookie_store/account_token` → `as.*/user/oauth2/v2/grant` → `binding_list`（找出所有終末地角色）→ `u8_token_by_uid` → 紀錄 API
- 絕區零：HoYoLAB 登入 → `getUserGameRolesByCookieToken` → `genAuthKeyByCookieToken`（auth_appid=webview_gacha）→ `getGachaLog`（與 HoYoLAB 官方調頻查詢工具取得 authkey 的方式相同）
- 星鐵**不支援**帳號更新：
  - HoYoLAB 登入產生的 `hkrpg_global` authkey 會被 `getGachaLog` 拒絕（-100 authkey error）
  - HoYoLAB 官方躍遷紀錄工具（`sg-act-public-api.hoyolab.com/event/rpg_gacha_record`）也回「請從遊戲內打開」（2026-11 實測）
  - 所以星鐵只能「從遊戲更新」或「貼上網址」；HoYoLAB 登入仍用於[養成計算同步](#從-hoyolab-同步)
- 原神：和絕區零一樣用 `genAuthKeyByCookieToken`（game_biz=hk4e_global）試；官方若拒絕這個憑證，錯誤訊息會請你改用「從遊戲更新」
- 登入狀態留在獨立、持久的瀏覽器分區（`persist:modhub-*`，Chromium 加密保存），ModHub 檔案不存密碼或 token；「登出」會清除該分區
- 登入 cookie 在登入後、呼叫官方 API 後與關閉程式前立即寫回磁碟（Chromium 預設延遲寫入，太快關閉會遺失登入）

### 存檔、匯入與匯出

- 紀錄存在 `%APPDATA%\modhub\gacha\<遊戲>\<帳號>.json`，之後只下載新紀錄；可匯出 / 匯入 JSON
- **從離愁軒補紀錄**（終末地，`electron/gacha/lcx-window.cjs`）：補上 ModHub 開始記錄之前的卡池
  - 按鈕開啟 [離愁軒](https://wiki.lcx.cab/zmd/gacha_tracker.php) 視窗（獨立的 `persist:modhub-lcx` 分區），使用者自己登入後按「讀取並匯入」
  - ModHub 從頁面上讀出各卡池卡片（卡池名稱、日期、合計、已墊、6★ 與抽數、歪、加急、5★），清理後補到同 UID 的帳號
  - 不呼叫離愁軒 API、不保存離愁軒帳號；離愁軒只有出貨摘要，這些卡池標示「離愁軒」、沒有逐抽紀錄
- **UIGF**（星鐵 / 絕區零 / 原神）：
  - 「匯出 UIGF」輸出 [UIGF v4.0](https://uigf.org) 標準格式
  - 「匯入」可讀 UIGF v4（含多個 uid，各自合併到對應帳號）與舊的 SRGF v1；原神的 `gacha_type` 保留 400，`uigf_gacha_type` 填 301；時間依檔案的 timezone 換算，格式不符的紀錄會略過並顯示筆數
  - 終末地不在 UIGF 範圍內，仍用 ModHub JSON

### 統計與圖像化總覽

- 統計：各池總抽數、距上次最高稀有度、限定池本期大保底（終末地 120 / 武器 80）、各稀有度數量、平均出貨抽數、出貨歷史
  - 終末地的免費抽（加急招募）不累計保底，免費抽出的 6★ 也不重置保底；`gift_*` 獎勵不算抽數
- **圖像化總覽**（亮色報表風格）：總抽數、最高稀有度出率、UP 不歪率；依卡池類型分頁
  - 最近 3 期大欄位：出貨頭像、歪標記、出貨抽數、加急 / 已墊、距保底
  - 過往卡池速覽；點卡池進入單期頁（逐抽格子，T 編號）
- **平均 UP 抽數**：花掉的抽數 ÷ UP 數（免費抽出的不算）
  - 知道總抽數的卡池用付費抽數，最後扣掉目前已墊
  - 只有出貨抽數的（絕區零官方統計、離愁軒「之前」那段）用出貨抽數加總
  - 總覽分「限定角色」與「限定武器 / 光錐 / 音擎」，各卡池頁也有
- 沒有官方統計時，限定池依抽卡時間分期（6 天沒抽或超過 21 天算下一期），卡池名稱 = 該期出的 UP；保底跨期累計

### 花費統計

抽卡紀錄頁卡池分頁最後的「💰 花費」（`src/GachaSpend.jsx`、`src/lib/gachaSpend.js`）：

- 付費抽數、換算遊戲貨幣（原石 / 星瓊 / 菲林 160 一抽，終末地嵌晶玉 500 一抽）、等值台幣
- 台幣預設每抽 NT$81（原神 / 星鐵 / 絕區零最大包 6,480 = NT$3,290，不含首儲雙倍、月卡），終末地預設 0；可以改，每個遊戲分開記
- 每月抽數長條圖（限定角色 / 限定武器 / 常駐 / 其他分色，沒抽的月份也列出來）與抽最兇的 3 個月
- 只算逐抽紀錄裡的付費抽：終末地的加急尋訪、gift 不算，終末地武器池用武庫配額不換算台幣；原神 / 星鐵 / 絕區零用免費抽卡券抽的分不出來，會一起算

### 抽卡規劃

算存的抽數抽到下一個 UP 的機率（`src/GachaPlanner.jsx`、`src/lib/gachaOdds.js`）。有三個入口：

- 抽卡紀錄工具列的「🎯 抽卡規劃」：沒有紀錄也能用，上方切換角色 / 武器類卡池；有紀錄就帶入同類卡池的已墊與大保底，沒有就從 0 開始
- Ctrl+K 指令面板的「抽卡規劃」：直接打開上面那一頁
- 限定角色 / 武器池的卡池頁最上面也有折疊式的「🎯 抽卡規劃」

規劃內容：

- 輸入存了幾抽（原神 / 星鐵 / 絕區零也可以填原石 / 星瓊 / 菲林，160 換 1 抽）與想要幾個 UP（1–7）
- 目前已墊、是否大保底（最近一次出貨是歪的）、終末地本期已付費 / 已拿到 UP，從抽卡紀錄自動帶入，可以自己改
- 顯示：用這些抽拿到的機率、一半 / 九成機會要幾抽、最壞情況幾抽保證拿到（還差幾抽），以及機率曲線
- 模型：官方基礎機率 + 社群統計的軟保底，逐抽計算機率分布（不是隨機模擬）
  - 原神 / 星鐵 / 絕區零角色：0.6%、第 74 抽起每抽 +6%、90 抽保底、50% UP、歪了下次必中（原神的「捕獲明光」沒算進去，實際略高）
  - 原神武器：0.7%、第 63 抽起 +7%、80 抽；想要的那把 37.5%，定軌歪一次必中
  - 星鐵光錐 0.8%（第 66 抽起）、絕區零音擎 1%（第 65 抽起）：80 抽、75% UP、歪了下次必中
  - 終末地角色：0.8%、第 66 抽起 +5%、80 抽、50% UP、沒有大保底；特許 / 重構尋訪同一期付費第 120 抽還沒拿到 UP 時直接給（不帶到下一期）
  - 終末地武器：每抽 4%、40 抽必出 6★、25% UP、同一期第 80 抽必給 UP
- 設定（抽數、想要幾個、是否展開）每個遊戲分開存在 localStorage

### UP 與歪的判斷

- 終末地：UP 角色與立繪來自公開的 `ef-webview…/api/content`（近期卡池）
  - 查不到的舊卡池（含離愁軒補充的）由 `refineEndfieldUps` 推斷：常駐 6★ 與以前卡池的 UP 算歪
  - 其餘候選中，實裝順序（圖鑑 `meta.order`）比之前所有 UP 都新的才是本期 UP，取最新的一個，其他算歪（歪出以前的限定角色也算）；判斷不了標成未知
- 絕區零：登入 HoYoLAB 時另抓官方調頻查詢工具的統計（`/api/zzz/index`、`hist_pool_stat`、`cur_pool_stat`），含全部版本、官方 is_up 與圖示
  - 逐抽紀錄 API 只保留約 6 個月
  - 「從遊戲更新」時若 HoYoLAB 已登入同一個 uid，也會一併更新官方統計
  - 沒有官方統計時，用下方星鐵的 bannerhistory 方式判斷（自選調頻的候選算歪）
- 星鐵：逐抽紀錄有 `gacha_id`，限定池直接依卡池 id 分期，卡池名稱 = 該期出的 UP；保底跨期累計
  - 常駐 5★（姬子、瓦爾特、布洛妮婭、傑帕德、克拉拉、彥卿、白露與 7 把常駐光錐）判定為歪
  - 角色池優先對照 [bannerhistory](https://bannerhistory.app/tw/hsr-pickup-history) 的卡池歷史（執行時讀取，快取 12 小時於 `gacha\<遊戲>\_meta\bannerhistory.json`）：
    每個 gacha_id 找出期間開放中的 UP，該池抽到的 UP 名字中出最多次的是本池 UP，其他都算歪
    （3.2 起「星緣相邀」選的角色如刃、符玄、希兒，4.2 起雲璃、銀枝、銀狼，歪出來都會正確算歪）
  - 名稱比對：完全相同，或遊戲名稱包含 UP 名稱（「星神★阿哈」對「阿哈」，「刃」不會對到「千冶•刃」）
  - 讀不到 bannerhistory 或光錐池時，後來加入常駐的（例如刃）從紀錄學習（`learnStandardSince`）：
    同一個限定池出了兩個以上非常駐的名字時，出最多次的是 UP、其他是常駐；群星躍遷出過的也算常駐。
    都只從「第一次確定是常駐」的時間起算歪，它自己的限定池仍算 UP
- 原神：逐抽紀錄沒有卡池 id，限定池依 [bannerhistory](https://bannerhistory.app/tw/genshin-pickup-history) 的分期（版本上 / 下半）分組，查不到分期時依月份；保底跨期累計
  - 角色活動祈願：當時開放中的 UP 都算 UP（兩個角色活動祈願共用保底），其他 5★ 算歪；讀不到 bannerhistory 時改看是不是常駐 5★
  - 武器活動祈願：常駐 5★（迪盧克、琴、莫娜、七七、刻晴、提納里、迪希雅、夢見月瑞希與 10 把常駐武器）判定為歪

### 國服（米游社）

星鐵、絕區零、原神的「官方帳號」有兩個登入：HoYoLAB（國際服）與米游社（國服），登入一個就能用。

- 米游社登入可用在戰績、即時便籤、每日簽到、養成計算同步；兌換碼國服沒有網頁兌換，只能在遊戲裡輸入
- **抽卡紀錄**：米游社不提供網頁登入的抽卡憑證，國服請用「從遊戲更新」或「貼上網址」（終末地國服可以直接用鷹角通行證）
- 登入在獨立視窗開官方網頁 `www.miyoushe.com`，每款遊戲各自一個分區（`persist:modhub-miyoushe*`），帳密、簡訊碼、掃碼都由使用者自己操作，ModHub 不保存
- `electron/gacha/miyoushe.cjs` 把 HoYoLAB 的請求換成國服的網址、活動代碼與 DS 簽名（照 [genshin.py](https://github.com/seriaati/genshin.py)，MIT），各遊戲的查詢與整理和國際服共用；不認得的網址一律不送
- 官方要求驗證（1034 等）時，請先在米游社打開戰績或簽到頁通過驗證

## 戰績

星鐵、絕區零、終末地、原神多一個「戰績」分頁（`electron/records.cjs`、`electron/records-main.cjs`、`src/Records.jsx`），登入和[抽卡紀錄的官方帳號](#官方帳號登入不用開遊戲)共用。

- **帳號概況**：活躍天數、角色數等（星鐵另有成就數、絕區零另有繩網聲望）
- **角色狀況**：每個角色的等級、命座 / 星魂 / 影畫 / 潛能與突破、裝備的光錐 / 音擎 / 武器、技能等級，可搜尋
- **頭像角標「幾+幾」**：命座 / 星魂 / 影畫 / 潛能 + 專武的精煉 / 疊影；沒穿專武只顯示一個數字（`electron/signature.cjs`）
  - 共同條件：角色和武器都是最高稀有度（4★ / A 級角色沒有專武）
  - 絕區零：S 級音擎的 id 是「14」+ 代理人 id 去掉最後一位（例如艾蓮 1191 → 深海訪客 14119），常駐代理人也一樣
  - 星鐵：nanoka 角色資料推薦的第一把光錐就是專武，第一次遇到的 5★ 角色查一次，存在 `%APPDATA%\modhub\record-signatures.json`；查不到時只排除別人的常駐光錐；開拓者沒有專武
  - 原神：沒有公開的角色與武器對照，只排除常駐 5★ 武器（天空系列、風鷹劍、狼的末路、和璞鳶、四風原典、阿莫斯之弓）；旅行者沒有專武
  - 終末地：只看稀有度；角色潛能照遊戲（0–5），武器數字從 1 起算（一把 = 1），滿配是「5+6」
- **角色圖**（「🖼 角色圖」，`electron/records-banner.cjs`）：把角色列表產生成一張橫幅圖，有搜尋時只用搜尋結果
  - 內容：玩家資訊與概況、每個角色的頭像（角標、等級、元素色點）與武器；8 欄排版、2 倍解析度，專武加金框與金色角標
  - 先在 ModHub 裡預覽，可切換「依稀有度分段」「顯示名字」「顯示 UID」與原始大小（選擇記在本機），再「儲存 PNG」或複製到剪貼簿
  - 不顯示名字時標題改成「角色一覽」「代理人一覽」「幹員一覽」，存檔檔名改用遊戲代號
  - 可以自訂標題（原本的玩家名稱改放下面一行），也可以只挑幾位角色來做
- **自訂角色圖**（`electron/char-art.cjs`）：幫角色換成自己的圖片，配隊、展示櫃和匯出的圖都用這張；支援 PNG、JPG、WebP，每張最大 8 MB，建議 3:4 直幅；存在 `%APPDATA%\modhub\char-art\`，只在這台電腦，匯出設定不會帶走
- **配隊**（`src/Teams.jsx`、`src/lib/teams.js`）：從自己的角色挑人組隊，看立繪、武器與生效中的套裝；最多 20 隊，存在這台電腦（匯出設定時會帶走）
  - 新增時可以直接帶入挑戰紀錄用過的隊伍；絕區零可以另外選邦布
  - 「🖼 配隊圖」把全部或單獨一隊產生成圖片，和角色圖共用預覽、儲存與複製；只有一隊時大標題就是隊名，多隊時可以自己取標題
  - 套裝：絕區零、終末地、星鐵的角色資料本來就有裝備；星鐵只給單件，套裝名稱向 nanoka 查一次後存在 `%APPDATA%\modhub\relic-sets.json`（`electron/relic-sets.cjs`）；原神要多查一次 `character/detail`。舊的戰績沒有這些資料，要重新查詢一次
- **展示櫃**（`src/Showcase.jsx`、`electron/showcase*.cjs`）：輸入任何玩家的 UID，看他公開展示的角色、武器與每一件聖遺物 / 遺器 / 驅動盤 / 裝備的主副詞條，不用登入
  - 資料來自 [Enka.Network](https://enka.network/)（查詢時會把 UID 送過去），只看得到對方在遊戲裡放上展示櫃並公開的角色；依它回傳的 `ttl`，時間內重查用本機的結果
  - 可以把玩家按 ☆ 保存起來（每個遊戲最多 30 位，存在 `showcase-saved.json`，匯出設定時會帶走）：換下展示櫃的角色也會留著（每位最多 120 個）；自己戰績的 UID 第一次查就自動保存
  - **配裝圖**：把一位角色的立繪、武器、套裝與每件裝備的詞條做成一張圖，可以自訂標題，選擇要不要顯示玩家名稱與 UID
  - **和戰績連動**：戰績裡沒有套裝的角色，用自己展示櫃查到的補上；有詳細詞條的角色可以直接跳到展示櫃看
  - id 對照表在需要時從 EnkaNetwork/API-docs 下載，存在 `%APPDATA%\modhub\showcase\`，七天更新一次；最近查過的 6 位存在 `showcase.json`
  - 「×N」是那條副詞條後來強化的次數（不含一開始就有的那一次）；終末地的裝備沒有這個數字
- **挑戰紀錄**（本期與上期）：
  - 星鐵：忘卻之庭、虛構敘事、末日幻影、異相仲裁，每一層的星數、輪數 / 分數與上下半隊伍
  - 原神：深境螺旋（每一間的星數與上下半隊伍）、幻想真境劇詩（難度、每一幕的隊伍）、幽境危戰（首領與通關時間）
  - 絕區零：式輿防衛戰（第四、第五防線的評級、分數、時間）、危局強襲戰（每個首領的分數與隊伍）
- **終末地**：SKPORT（國服森空島）名片目前沒有深淵類挑戰資料，顯示干員、理智、通行證、每日活躍與地區發展
- 星鐵 / 絕區零 / 原神要在 HoYoLAB「戰績 → 設定」打開「在戰績上展示」與「角色詳情」；HoYoLAB 要求驗證時先在瀏覽器打開一次戰績頁
- **歷史**（`electron/records-history.cjs`）：每次查詢把有資料的每一期挑戰存到 `%APPDATA%\modhub\records-history.json`；「歷史」分頁依挑戰列出每一期，數字和前一期比較（▲ / ▼），點開可以看樓層與隊伍
- 查詢結果存在 `%APPDATA%\modhub\records.json`，下次打開直接顯示

## 自動每日總覽

三個遊戲的每日任務交給各自的第三方工具執行；ModHub 負責開遊戲、交棒、定時，以及在介面上調整工具的任務設定。

| 遊戲 | 工具 | 授權 | ModHub 用的命令列 |
| --- | --- | --- | --- |
| 星鐵 | [March7thAssistant](https://github.com/moesnow/March7thAssistant)（三月七小助手） | GPL-3.0 | `March7th Assistant.exe <任務>` |
| 絕區零 | [ZenlessZoneZero-OneDragon](https://github.com/OneDragon-Anything/ZenlessZoneZero-OneDragon)（一條龍） | GPL-3.0 | `OneDragon-Launcher.exe -o …`（或集成啟動器 `OneDragon-RuntimeLauncher.exe`） |
| 終末地 | [MaaEnd](https://github.com/MaaEnd/MaaEnd)（介面是 [MXU](https://github.com/MistEO/MXU)） | AGPL-3.0 | `MaaEnd.exe --autostart -i <實例> [-q]` |

- 工具由使用者自己安裝；ModHub **不含**它們的程式碼，只用公開的命令列入口啟動，並讀寫它們的設定檔
- 這些工具會模擬操作遊戲（滑鼠、鍵盤、前景視窗），可能違反遊戲條款，風險自負
- 主畫面選星鐵、絕區零或終末地時多一個「**自動每日**」分頁，三個工具的分頁都有：
  - 工具資料夾：設定優先，沒設定時自動尋找（找法見各工具章節）
  - 開遊戲方式：預設由 ModHub 透過 XXMI 開，也可交給工具自己開（見[開遊戲與交棒](#開遊戲與交棒)）
  - 每天定時執行，並顯示下次定時時間（見[每天定時執行與排隊](#每天定時執行與排隊)）
  - 任務清單：勾選要跑的任務（一條龍與 MaaEnd 也能調整順序）；任務旁的「⚙ 設定」展開該任務的細項設定
  - 沒裝時可下載官方版（見[下載官方版](#下載官方版)）
- 遊戲內面板也有執行按鈕（「▶ 三月七」「▶ 一條龍」「▶ MaaEnd」）

### 開遊戲與交棒

選「透過 XXMI」（預設）且遊戲還沒開時：

1. ModHub 先透過 XXMI 開遊戲（和「▶ 啟動」相同，會載入 MOD；Epic 版先開 Epic 啟動器，見[Epic 版](#epic-版)）
2. 等遊戲**視窗**出現，再等 20 秒讓遊戲開始載入
3. 啟動工具；工具看到遊戲已開，就不會自己再開一個

為什麼要等視窗：只看到遊戲程序就交棒時，遊戲視窗還沒出來，工具會判定尚未開啟遊戲而自己再開一個。
這樣開的遊戲沒有透過 XXMI 載入 MOD，Epic 版直接執行 exe 還會缺少登入參數而結束。

- 用 `tasklist /fi "WINDOWTITLE eq …"` 查視窗標題（跨權限也查得到、不受系統語系影響）
- 星鐵找「崩坏：星穹铁道」/「崩壞：星穹鐵道」/「Honkai: Star Rail」/「StarRail*」、絕區零找「ZenlessZoneZero」/「绝区零」、終末地找「Endfield*」
- 4 分鐘內沒出現就停止，不啟動工具
- 遊戲已經開著時直接啟動工具

啟動工具時，有[免確認啟動](#免確認啟動工作排程)的工作就用工作排程（不跳 UAC）；否則三月七小助手與 MaaEnd 以 `runas` 啟動（跳 UAC），OneDragon 經 Windows Shell 啟動（和雙擊一樣，需要系統管理員權限時跳 UAC）。

### 執行結果

絕區零與終末地交給工具後，ModHub 會讀工具自己留下的紀錄（唯讀，`electron/daily-result.cjs`）：OneDragon 的 `config\<實例>\app_run_record\*.yml`（只算啟用的任務）、MaaEnd 的 `history\*.json`。

- 「自動每日」分頁顯示「上次結果」：成功、失敗、沒執行的項目
- 每 30 秒看一次，紀錄完整、工具程序結束或超過 4 小時就回報；有失敗、沒執行或完全沒紀錄時發系統通知，定時啟動失敗也會通知

### 每天定時執行與排隊

定時迴圈在 `electron/daily-queue.cjs`，三個工具共用：

- ModHub 開著時（含縮在系統匣）每 30 秒檢查一次；到了設定時間的 30 分鐘內啟動，超過 30 分鐘才開 ModHub 就不補跑（「設定」勾了「錯過定時的話補跑」則當天都會補跑一次）
- 同一個定時每天只觸發一次：觸發時就記下（`m7aLastScheduleKey`、`odLastScheduleKey`、`meLastScheduleKey`），之後失敗也不重試，以免一直跳 UAC
- 定時紀錄與手動執行分開，手動執行不影響當天的定時
- 手動執行（分頁或遊戲內面板的按鈕）不排隊：別的工具在跑就提示並不開，否則馬上開始
- 剛打開定時、改時間或勾「錯過補跑」時，今天已經過了的時間不會馬上執行，從下一次開始
- 一條龍（含依序執行的定時）設定了跑完關機，但 3 小時內還有別的定時、或這次是補跑時，這次只關閉遊戲並通知

三個工具同時跑會互相搶畫面而一起失敗（例如一條龍跑超過一小時，撞到 MaaEnd 的定時），所以定時會排隊：

- 定時到了，若其他工具（`OneDragon*`、`MaaEnd.exe`、`March7th Assistant.exe`）還在執行，或 ModHub 正在替另一個工具開遊戲、等視窗，就先等它結束再開始，畫面提示正在等誰
- 最多等 3 小時，超過就放棄這次並通知。工具已跑完、只是視窗還開著的不算執行中
- 等待中關掉 ModHub，3 小時內重開會接著排；隔更久就不補跑並通知

### 下載官方版

工具沒裝時，「自動每日」分頁可從 GitHub 最新版下載官方檔案到「下載」資料夾：

| 工具 | 下載的檔案 | 下載後 |
| --- | --- | --- |
| 三月七小助手 | 含 `Full` 的 `.zip` / `.7z` 完整包（沒有就取第一個壓縮檔） | 自己解壓縮到全英文路徑，打開 `March7th Launcher.exe` 完成初次設定 |
| OneDragon | `*-Installer.exe` | 自己雙擊安裝（需要系統管理員權限） |
| MaaEnd | `MaaEnd-win-x86_64-v*.zip`（ARM 版選 aarch64） | 自己解壓縮 |

- 下載前先顯示檔名、版本與大小，確認後才下載
- GitHub 有提供 SHA-256 時，下載後比對，不符就刪除
- ModHub 只下載，不解壓縮也不執行；裝好後回「自動每日」選資料夾

### 改寫工具設定檔的規則

ModHub 直接讀寫各工具自己的設定檔，三個工具的規則相同：

- 只改 ModHub 管的欄位，其他欄位與清單外的項目原樣保留
- 第一次寫入前備份成 `<原檔名>.modhub-bak`
- 工具執行中不寫入（OneDragon、MaaEnd 會把記憶體裡的設定蓋回去，所以要先關閉它們）

## 自動每日：星鐵三月七小助手

`electron/m7a.cjs`、`electron/m7a-main.cjs`、`electron/m7a-settings.cjs`、`src/M7aDaily.jsx`、`src/M7aTasks.jsx`

- 命令列：`March7th Assistant.exe <任務>`
  - 預設 `main`（完整運行，依任務清單的勾選執行）
  - 可選 `daily`、`power`、`routine`、`currencywars`、`divergent`、`universe`、`fight`、`forgottenhall`、`purefiction`、`apocalyptic`、`redemption`
- 資料夾偵測：設定優先 → `%LOCALAPPDATA%\March7thAssistant\installs.json`（小助手啟動時自動登記的路徑）→ 各磁碟與使用者資料夾下名稱含 `March7th` / `m7a` / `三月七` 的資料夾
- 分頁上可一鍵開啟 `March7th Launcher.exe`（小助手的圖形啟動器）與 `config.yaml` 所在位置
- 執行前若 `config.yaml` 的 `game_path` 是空的，自動從 XXMI 補上 `StarRail.exe`（不覆蓋已有設定）
- 小助手已在執行時不會再啟動，提示等任務完成或先關閉視窗

### 任務清單與細項設定

- 讀寫 `userdata\config.yaml`（相容舊版根目錄的 `config.yaml`），只更新白名單內的欄位；小助手的圖形啟動器開著時會自動重新載入
- **全域設定**：完成後動作（`after_finish`）、自動戰鬥與二倍速檢測、自動調整解析度、即時日誌浮窗、完成後暫停視窗、失敗後直接退出
- **14 項任務**，任務旁的「⚙ 設定」展開細項；副本名稱與掉落物 / 對應角色讀自安裝目錄的 `assets\config\instance_names.json`，轉成繁體顯示：
  - 清理開拓力：體力計畫 `power_plan`（新增 / 刪除 / 次數 / 排序）、預設副本與目標、培養目標、後備開拓力 / 燃料 / 助燃券、自動切隊、支援角色、進本傳送
  - 歷戰餘響（週本）、每日實訓、領取獎勵（8 項細項）、活動與雙倍掉落、遺器清理與分解、資產管理（每月兌換與三星光錐疊加）
  - 貨幣戰爭（每週積分）、差分宇宙（每週積分）、模擬 / 差分宇宙（固定次數）、鋤大地、忘卻之庭、虛構敘事、末日幻影（含星啟模式與關卡範圍）
- 深淵配隊成員、多帳號切換與通知推送等進階項目，請按「開啟啟動器」在 March7th Launcher 裡設定

## 自動每日：絕區零一條龍

`electron/onedragon.cjs`、`electron/onedragon-main.cjs`、`src/AutoDaily.jsx`、`src/OneDragonTasks.jsx`

- 啟動檔：`OneDragon-Launcher.exe`，或 WithRuntime 壓縮包的集成啟動器 `OneDragon-RuntimeLauncher.exe`
  - 兩個用同一套命令列參數；都有時和 OneDragon 自己一樣優先用集成啟動器
- 命令列：`OneDragon-Launcher.exe -o [-c] [-s 60 | --sleep | --hibernate] [-i 實例]`
- 資料夾偵測：設定優先 → 各磁碟根目錄與使用者資料夾下名稱含 OneDragon 的資料夾（裡面有任一個啟動檔）
- 跑完之後：預設關閉遊戲；可選不動作 / 關機 / 睡眠 / 休眠
- 帳號實例：OneDragon 的帳號實例編號，多個用逗號分隔

### 開遊戲

- Epic 版請維持預設的「透過 XXMI」：交給 OneDragon 開時，它直接執行 exe 會缺少 Epic 啟動參數（`epic_check_launch_param: launch param not exists`）而在載入時自行結束
- **遊戲路徑**（`electron/onedragon-game.cjs`）：OneDragon 不會自己找遊戲，`config\<實例>\game_account.yml` 的 `game_path` 沒設定時「打開遊戲」會失敗
  - ModHub 從 XXMI 設定的絕區零資料夾（或遊戲的 `Player.log`）找到 `ZenlessZoneZero.exe`，每次執行一條龍前，替 `game_path` 是空的實例補上這一行
  - 這個檔案也存帳號密碼：只改這一行、其他內容原樣保留、不讀出也不顯示；已設定的路徑不覆蓋；OneDragon 開著時不寫
  - 「自動每日」分頁顯示各實例的路徑狀態
- **遊戲區服**：OneDragon 依 `game_region` 決定要找的視窗標題（國服 / B 服找「绝区零」、其他找「ZenlessZoneZero」）。沒設定時當成國服，國際服的遊戲開著也找不到、會一直重開遊戲
  - ModHub 依遊戲資料夾的 `config.ini`（`uapc` 的 `nap_global` / `nap_cn`、`cps` 含 bilibili）分國服 / B 服 / 國際服
  - 國際服再用 ModHub 抽卡紀錄的絕區零 UID 開頭分區：10 美服、13 亞服、15 歐服、17 港澳台服；沒有紀錄時預設港澳台服（細分只影響 OneDragon 用帳密登入時選的伺服器）
  - 只在 `game_region` 這一行不存在（從沒設定過）時補上；已設定但國服 / 國際服和遊戲不符時，只在畫面上提醒

### 任務清單

`electron/onedragon-tasks.cjs`（用 js-yaml）：

- 讀寫 OneDragon 自己的設定：`config\one_dragon.yml`（帳號實例 `instance_list`）與 `config\<idx 兩位數>\one_dragon\_group.yml`（`app_list: [{ app_id, enabled }]`，順序 = 執行順序）
- 勾選每日簽到、錄像店營業、咖啡店、體力刷本、活躍度獎勵、麗都城募、麗都周紀等任務，並調整順序
- 任務名稱與一條龍預設任務，從安裝目錄的 `src\zzz_od\application\**\*_const.py`（`APP_ID`、`APP_NAME`、`DEFAULT_GROUP`）以文字讀取，讀不到用內建名單
- 沒有 `_group.yml` 時 ModHub 自己建立（有舊版 `one_dragon_app.yml` 就先遷移），不必先打開 OneDragon
- 只改 `app_list`

### 任務設定

任務旁的「⚙ 設定」寫 `config\<idx>\one_dragon\<app_id>.yml`，只改列出的欄位。OneDragon 各任務設定畫面上的項目都能在 ModHub 調整：

- 一般欄位由 `electron/onedragon-settings.cjs` 的定義表產生（欄位、預設值、選項值與 OneDragon 的 `*_config.py` 一致，名稱改成繁中），表單在 `src/OneDragonSettingsForm.jsx`
  - 錄像店：傳送地點、代理人 1 / 2；咖啡店：傳送地點、結束後執行體力計畫；每日簽到：簽到地點
  - 體力刷本：循環執行、跳過計畫、每日重置、恢復電量、啟用多倍活動（實戰模擬室、區域巡防）；惡名狩獵：週期挑戰開始日、循環執行
  - 驅動盤拆解：拆解等級、全部已棄置；情報板：預備編隊、自動戰鬥、刷滿經驗；真·拿命驗收：每日次數、預備編隊
  - 零號業績速刷：目標配隊（類型或代理人）、自動戰鬥、每天次數
  - 迷失之地：副本、刷取目標、每週 / 每天次數、挑戰配置；枯萎之都：副本、每週 / 每天次數、額外刷取與方式、挑戰配置
  - 隨便觀：自動託管、飲茶仙、派遣時長與 4 個副本優先、製造坊下拉次數、好物鋪、邦巢購買與最低價格、德豐大押（百寶通 / 雲紋徽開關與優先順序）
  - 鋤大地：自動戰鬥、路線名單、界面消失處理與預警時間、路線重試、每日循環次數、每輪最少佔用時長
  - 式輿防衛戰：配隊清單（預備編隊、應付弱點屬性、參與劇變節點）、劇變節點上限
  - 兌換碼：OneDragon 內建的（唯讀）與自己加的兌換碼（全域 `config\redemption_codes.yml`，到期日 YYYYMMDD）
- 選項讀自安裝目錄：
  - 代理人：`game_data\agent.py`
  - 預備編隊：`config\<idx>\team.yml`，不足 20 個補「编队N」
  - 自動戰鬥：`config\auto_battle`
  - 挑戰配置：`config\lost_void_challenge`、`config\hollow_zero_challenge`
  - 空洞副本：`compendium_data.yml` 的 作战 → 零号空洞
  - 鋤大地路線：`config\world_patrol_route_list` 的 name
- **副本計畫**（體力刷本、惡名狩獵，`electron/onedragon-apps.cjs`）：
  - 新增 / 刪除 / 排序計畫與次數；選項讀自 `assets\game_data\compendium_data.yml` 的「训练」分頁，惡名狩獵只用「恶名狩猎」分類
  - 選單與計畫標註掉落物（`mission_type_name_display` / `mission_name_display`）
  - 每筆計畫的「⚙ 設定」可調卡片數（實戰模擬室）、等級與 Buff（惡名狩獵）、預備編隊、自動戰鬥（遊戲內配隊時）、已完成次數
  - 新計畫用 OneDragon 的預設戰鬥設定

### 繁體中文遊戲畫面

OneDragon 只支援遊戲文字為简体中文 / English（用 OCR 比對簡體字，例如「训练」）。
「自動每日」分頁可安裝 ModHub 自己寫的外掛 `<OneDragon>\plugins\modhub_zh_tw\`（`electron/onedragon-plugin/`、`electron/onedragon-zhtw.cjs`）：

- OneDragon 載入外掛時，把 OCR 模型（`onnxocr.onnx_paddleocr.ONNXPaddleOcr.ocr`）輸出的文字逐字繁轉簡
- 對照表 `t2s.json` 安裝時用 opencc-js 產生（OpenCC 字典，Apache-2.0），排除本身就是簡體轉換結果的字（例如「么」不會變成「幺」）
- 逐字轉換後，再把繁中用詞不同的名稱換成 OneDragon 資料裡的寫法（例如地圖的「錄影帶店」→「录像店」，情報板才傳送得到「录像店 房间」）
- 外掛有新版時，「自動每日」分頁提示更新
- 外掛是 `INTERNAL_APP`，不會出現在一條龍任務
- `plugins\` 在 OneDragon 的 .gitignore 裡，不會被它啟動時的程式更新（`force_update`）蓋掉；也不修改 OneDragon 本身的檔案
- 移除 = 移到資源回收筒

## 自動每日：終末地 MaaEnd

`electron/maaend.cjs`、`electron/maaend-main.cjs`、`src/MaaEndDaily.jsx`、`src/MaaEndTasks.jsx`

- 命令列（MXU 提供）：`MaaEnd.exe --autostart -i <實例> [-q]`
  - `-i` 指定要自動執行的實例（= MaaEnd 的分頁）
  - `-q` 執行完自動關閉 MaaEnd（分頁上的「跑完關閉 MaaEnd」，預設勾選）
- 資料夾偵測：設定優先 → 各磁碟根目錄與使用者資料夾下名稱含 MaaEnd 的資料夾
- MaaEnd 只允許開一個：已經開著時再啟動只會叫出舊視窗、不會自動執行，所以 ModHub 會先檢查並提示關閉

### 開遊戲

- 由 ModHub 透過 XXMI 開時，MaaEnd 用視窗名稱抓已開的遊戲
- 也可交給 MaaEnd 的「啟動遊戲（PC）」前置任務（`__MXU_PRETASK__LaunchGamePC`）：它會自己從登錄檔找官方啟動器、Epic 版用 Epic 連結，不需要路徑
- 這個前置任務必須打開且伺服器正確（預設國服），但在 ModHub 的任務清單不顯示，所以執行前 ModHub 自動打開它並設定伺服器 `LaunchGamePCRegion`：
  - 優先順序：手動指定 → 依終末地資料夾判斷 → 沿用 MaaEnd 原本的設定
  - 資料夾判斷：`Epic Games` → Epic、`steamapps` → Steam、bilibili → B 服、TapTap → TapTap、Gryphline / GRYPHLINK → 國際服、Hypergryph → 國服
  - 已經是想要的設定就不寫檔

### 任務清單與任務設定

`electron/maaend-tasks.cjs`、`src/MaaEndTasks.jsx`：讀寫 MaaEnd 的 `config\mxu-MaaEnd.json`（`instances[].tasks[]`）

- 可勾選、調整順序、新增 / 移除任務
- 任務旁的「⚙ 設定」展開該任務的所有選項：開關、下拉、多選、數值 / 文字輸入，含選到某個選項後才出現的子選項
- 定義讀自安裝目錄的 `interface.json`（JSONC）與它 import 的 `tasks\*.json`（`task[]`、`option{}`），名稱與說明用 `locales\interface\zh_tw.json`；依實例的控制器 / 資源過濾
- 值的格式與 MaaEnd 相同（`{type:'select',caseName}`、`{type:'checkbox',caseNames}`、`{type:'switch',value}`、`{type:'input',values}`）
  - 只寫改過的值，沒改的沿用 MaaEnd 的預設值（`default_case`、`input.default`）
  - 輸入值依定義的 `verify` 正規式檢查，錯誤訊息用 MaaEnd 的 `pattern_msg`
  - 熱鍵與密碼欄位留在 MaaEnd 裡設定
- 勾選時同時更新 `enabled` 與 `enabledByController[控制器]`；新任務的 id 為 7 碼隨機英數，選項用預設值
- 啟動遊戲的前置任務（`__MXU_PRETASK__*`）與切換帳號（`AccountSwitch`）不顯示也不能改
- 只改 `instances[].tasks`

### 繁體中文遊戲畫面

MaaEnd 多數畫面有列繁體寫法，但每次更新都會有幾個只列簡體（例如 v3.7 的「周年庆典月卡」「收集线索」），OCR 也常把繁體讀成繁簡混雜，繁中遊戲就卡在那個畫面。
「自動每日」分頁的「繁體中文遊戲畫面」（`electron/maaend-ocrfix.cjs`，預設安裝，可移除）：

- `nodes.json` 與 `tasks` 的 `expected` 清單裡，每條中文比對字都補一條「每個字繁體、簡體都算對」的規則
- 補不到的：任務選項的 `attach` 商品名稱由 MaaEnd 的輔助程式自己比對，OCR 繁簡混讀時（例如「武陵精锻助劑」）仍要靠它重試
- 清單完全沒有繁體時，再多認台灣用語（「设置」→「設定」）
- 刪好友、分解基質、切換帳號、檢查畫面設定這幾類不補：認不出來是安全的那一邊
- 只新增、可精確移除；MaaEnd 更新蓋掉後自動補回
- 曾試過把 OCR 字典繁轉簡，但兩岸用詞不同（「按下任意位置繼續」與「点击任意位置继续」），反而兩邊都比對不到，已停用
- 看到舊版留下的 `keys.txt.modhub-bak` 會自動還原（`electron/maaend-zhtw.cjs`）

### OCR 誤讀補丁

`electron/maaend-ocrfix.cjs`：繁中遊戲有些字 OCR 會讀成繁簡混雜，MaaEnd 列的繁、簡寫法都對不上。

- 例：行動手冊標題常被讀成「行動手册」，MaaEnd 一直以為還沒進到行動手冊，每日獎勵反覆退出重進直到失敗
- 目前補上的誤讀：
  - 「行動手冊」→「行動手册」（每日獎勵）
  - 「本地區倉儲節點」→「本地区倉儲節點」（送貨委託切回倉儲頁籤）
  - 「交易」→「ぐ勿」（據點貿易的交易按鈕偶爾只畫出字的下半截）
- 在 `resource*\pipeline\nodes.json` 含有原比對字的 `expected` 陣列裡，緊接著補一行誤讀寫法；只新增、保留縮排與換行，可精確移除
- 改完必須還是合法 JSON 才寫入
- `tasks\**\*.json` 的 `pipeline_override` 會整個蓋掉 `expected` 清單，另外補繁體寫法：「员养成」→「員養成」、「武器养成」→「武器養成」、含「小时」的比對字加一份「小時」（補在原行之前；讀不懂的檔案跳過）
- MaaEnd 更新資源會蓋掉，所以 ModHub 每次執行 MaaEnd 前重新套用；失敗不影響執行

### 繞過隱藏 UID 的 MOD 檢查

MaaEnd v3.4.0 起已移除這項檢查（[MaaEnd#7619](https://github.com/MaaEnd/MaaEnd/pull/7619)），新版不需要繞過：

- `nodes.json` 裡找不到這個節點時不改它
- 「自動每日」分頁只顯示說明；之前勾過的仍保留勾選框，勾著時下面的 EFMI MOD 修正照常執行

以下是 v3.4.0 之前的做法。`electron/maaend-bypass.cjs`：MaaEnd 每個任務開始前用 OCR 看畫面左下角的 UID（`__SceneImageCheckMod`），看不到（例如 Advanced HUD Control 的 `$hide_uid`）就跳提示並中止。勾選這個選項後：

- 把這個節點的 `next` 從 `[…Success, …FailedFinish]` 改成 `[…Success, EmptyNode]`（MaaEnd 自己的空節點，與它的 Windows 浮水印檢查相同寫法），檢查不通過也繼續
- 只改 `resource*\pipeline\nodes.json` 這一行，第一次備份成 `nodes.json.modhub-bak`；取消勾選時精確改回；格式和預期不同時不改
- MaaEnd 更新會蓋掉這個修改，所以每次執行前重新套用
- 同時掃描啟用中的終末地 EFMI MOD（略過 `DISABLED` 開頭）（`fixHudTitleMask`）：
  - 發現 `global $uid_extended_hider = 1`（例如 Advanced HUD Control 的預設值）時自動改為 `0`，首次修改前備份 `.modhub-bak`
  - 這個值會遮擋左上角「貴重品庫」「行動手冊」等頁面標題，導致 MaaEnd OCR 失敗

### 基質刷取目標

可以在 ModHub 挑武器當 MaaEnd「基質刷取」任務的目標（`electron/maaend-essence.cjs`），能挑哪些以你安裝的 MaaEnd（AGPL-3.0，執行時讀取定義）為準。除了可從戰績角色武器或養成清單武器一鍵加入，目標列與地點選擇也會提示同地點可順便鎖定的自有／養成武器，並可在理智任務排在前面時一鍵把基質刷取移到最前；自動每日的任務列下方也會直接顯示目前的基質目標與自選地點摘要。第一次切到指定武器時會關閉「把其他基質標記為廢棄」，要用可自己打開。MaaEnd 開著時不寫入。

MaaEnd 的目標清單只有已收錄的五星、六星，程式也只替五星以上鎖定基質。選四星、或 MaaEnd 還沒收錄的前瞻武器時（`electron/maaend-extra.cjs`），ModHub 在 `data\EssenceFilter\weapons_output.json` 加一份那把武器的副本（自己的編號 `wpn_modhub_…`、星級至少 5；沒收錄的資料來自 MaaEnd 的 GitHub），並在 `tasks\AutoEssence\AutoEssence.json`「目標選擇」附帶的參數加上副本的編號。原本的武器資料和 MaaEnd 的設定都不改，所以更新蓋掉其中任何一個檔案時，最多是不刷這幾把。取消目標就拿掉，MaaEnd 更新後自動補回，MaaEnd 收錄之後改用它自己的清單。這些目標是全部實例共用的。

刷取地點預設由 MaaEnd 自己選（能刷到最多目標的）。自選時（`meEssencePlaces`）ModHub 在 `data\EssenceFilter\locations.json` 把沒選的地點的 `level_id` 加上 `modhub_off_`，MaaEnd 不認得就會跳過；改回自動就還原，更新蓋掉時也只是回到自動選。只影響「目標選擇」。

## 終末地專用功能

### EFF（Endfield Framework）

[EFF](https://github.com/ssice-a/EFF)（[GameBanana](https://gamebanana.com/tools/24565)）是終末地另一套 MOD 載入框架（`electron/eff.cjs`、`electron/eff-main.cjs`）：
裝在遊戲資料夾（`Endfield.exe` 旁），MOD 放在 `plugin\mods\<MOD>\`（`mod.ini` 有 `[Mod] format=`、`*.effres`），和 XXMI 分開管理。

- 終末地「本機 MOD」左上角切換 **XXMI / EFF**；EFF 沿用同一套卡片、搜尋、啟用 / 停用、刪除到資源回收筒
- 角色分組依 MOD 內容判斷（`mod.ini` 裡替換目標 `target.path=…/actor/<類型>/<代號>/`，例如 `laevat` → 萊萬汀）
- 停用：EFF 會讀取 `plugin\mods` 底下所有資料夾、不認 `DISABLED_` 前綴
  - 所以停用是把整個 MOD 資料夾移到 `plugin\mods_disabled\`（相對路徑與 `state.ini` 一起移動），啟用再移回來
  - 遊戲內按 F10 重新載入
- 按鍵與滑桿（只讀不改）：
  - EFF 也支援舊式 `[Key…]`，同樣列出
  - Ins 面板的滑桿 `[ControlN]`（`variable`、`label`、`min`、`max`）：卡片的按鍵按鈕把滑桿數一起算進去，視窗裡列出範圍與 `state.ini` 裡目前的值（沒調整過顯示 `[Constants]` 的預設值）
- 遊戲資料夾：預設讀 XXMI 設定裡終末地的 `game_folder`，可在「設定」另外指定
- 安裝 / 更新 EFF 本體：
  - 從 GitHub Releases 下載 `EFF_v<版本>_dll.zip`，比對 GitHub 提供的 SHA-256
  - 檢查內容只有 `d3dcompiler_47.dll`、`vulkan-1.dll` 與 `plugin\`；遊戲執行中會拒絕
  - 被覆蓋的舊檔先備份到 `%APPDATA%\modhub\backups\eff\`，保留使用者的 `plugin\eff.ini` 與所有 MOD
  - 版本從 `eff.dll` 的版本資源讀取
- 從壓縮檔 / 線上下載安裝時偵測到 EFF MOD，安裝視窗會問要裝到 EFF（`plugin\mods`）還是 XXMI；若壓縮檔其實是 EFF 本體，會提示改用「安裝 EFF」
- EFF 為 AGPL-3.0：ModHub **不含**它的程式碼，只依公開文件與檔案結構相容；框架本體在使用者要求時才從官方 Releases 下載

### AIC 藍圖

`electron/blueprint.cjs`：

- 選終末地時多一個「藍圖」分頁：依國服 / 亞服 / 歐美服列出畢業藍圖碼，按「複製」後在遊戲 AIC 藍圖介面貼上；另列教學影片與基地一圖流圖片
- 資料來源：[終末地一圖流](https://ef.yituliu.cn/aic/blueprint)，內容採 CC BY-NC 4.0（前端程式碼 GPL-3.0）。ModHub **不內建也不複製**這些內容：
  - 執行時讀取他們公開 repo（`Arknights-yituliu/ef-frontend-v1`）的 `app/pages/aic/blueprint.vue`，以純文字解析出藍圖碼（不執行任何程式碼）
  - 快取在 `%APPDATA%\modhub\blueprints\`（6 小時）
  - 畫面上標示來源、授權與變更（名稱轉繁體，藍圖碼不改）
  - 讀取失敗時顯示上次的快取，並在畫面上說明原因
- 一圖流改版的因應：
  - 解析不依賴固定排版（欄位順序、型別註記、陣列寫法改變都能讀）
  - 預設位置讀不到時，先試上次成功的位置，再列出 repo 檔案樹找含 `blueprint` 的檔案（`aic/` 優先），找到就改讀新位置並在畫面上標示

#### 跨服轉換

`electron/bp-convert.cjs`、`src/BlueprintConvert.jsx`：

- 藍圖分頁上方切換「藍圖庫 / 更多網站 / 跨服轉換」；藍圖庫裡每個藍圖碼也有「轉換」按鈕，會把碼帶到跨服轉換
- 「更多網站」：在 ModHub 裡直接打開其他社群藍圖網站的網頁（Talos Pioneers、EndfieldTools、GameWith、Gamerch、Hongshan Academy），自己瀏覽、按網站上的複製；ModHub 不抓取、不轉載他們的內容（有的網站條款明文禁止）。複製到別的伺服器的碼時按「轉換剛複製的碼」帶去跨服轉換，剪貼簿只在按下時讀一次，而且只認藍圖碼
- 「匯入遊戲」（`electron/maaend-import.cjs`、`src/BlueprintImport.jsx`）：貼上藍圖碼或整段攻略文字（藍圖庫、轉換結果、更多網站也能按「＋匯入」加進清單，最多 50 個），交給 [MaaEnd](https://github.com/MaaEnd/MaaEnd) 內建的「匯入藍圖」任務逐一貼進遊戲、存到共享藍圖。要先開好遊戲並進入世界，只支援電腦版；會跳系統管理員權限詢問，期間不要動滑鼠。ModHub 在 MaaEnd 設定裡暫時加一個實例，跑完拿掉，不改你自己的實例，也不算成每日的執行結果。MaaEnd 只回報任務有沒有跑完，存了幾張請到遊戲裡確認
- 選來源與目標伺服器（國服 / 亞服 / 歐美服）、貼上藍圖碼，按「轉換」產生目標伺服器的新藍圖碼；「預覽」先看藍圖名稱、大小與設施數量
  - 國服碼以 `EF01` 開頭，亞服 / 歐美服以 `EFO01` 開頭；貼上的碼和來源對不上時自動改來源
  - 新的碼要經過遊戲的分享審核，畫面每 3 秒更新進度，完成後可直接複製
  - 顯示目標伺服器可用的轉換帳號數；可展開「其他玩家最近轉換的藍圖」
- 一次貼上整段攻略文字（或在「匯入遊戲」按「全部轉換」）會排隊轉換：轉換服務是免費的，ModHub 一次只送一個、每次最多 10 個，送太快時等一下再試；「匯入遊戲」清單裡的舊碼會原地換成新碼
- 轉換服務：[AKEBluePrint](https://blueprint.akedata.wiki/)（API `blueprint-api.akedata.wiki`），由該服務用自己的遊戲帳號讀取來源藍圖、在目標伺服器重新分享。ModHub 只呼叫它公開的介面，不內建它的程式；藍圖碼會送到該服務
- 自己送出的任務記在 `%APPDATA%\modhub\blueprints\conversions.json`（最多 50 筆），關掉再開會接著追蹤還沒完成的任務

### 互動地圖

`electron/maps.cjs`、`src/MapView.jsx`：

- 選終末地時多一個「互動地圖」分頁（遊戲內面板也有「地圖」模式），內嵌 [zmdmap.com](https://www.zmdmap.com/) 的網頁；ModHub 不內建地圖內容
- 用 Electron `<webview>`（網站禁止 iframe 內嵌），獨立的 `persist:zmdmap` 分區、沙箱、無 preload
- 只能瀏覽 zmdmap.com；點到其他網站的連結改用系統瀏覽器開啟，網站要求的權限（定位、通知等）一律拒絕
- 切到其他分頁時保留地圖狀態，不會重新載入

## 程式結構

`test/` 有主程序的單元測試，`src/__tests__/` 有介面的單元測試（vitest + Testing Library），`npm test` 兩個都跑。

**electron/**（主程序）

| 檔案 | 用途 |
| --- | --- |
| `main.cjs` | 視窗、`modimg://` 圖片協定（只允許 Mods、角色頭像與背景圖等 ModHub 管的資料夾）、設定、透過 XXMI 開遊戲的流程、各功能的註冊 |
| `preload.cjs` | 提供給前端的 `window.modhub` API |
| `config.cjs` | 遊戲定義、設定檔（存在 Electron userData） |
| `logger.cjs` | 錯誤紀錄檔與診斷資訊 |
| `updater.cjs` | 程式自動更新 |
| `onboarding.cjs` | 第一次使用：在常見位置找 XXMI Launcher |
| `overview.cjs` | 首頁總覽（讀各功能的快取） |
| `background.cjs` | 自訂背景圖（複製、清理、遮罩與模糊數值） |
| `data-transfer.cjs` | 設定與資料的匯出 / 匯入（合併、匯入前備份） |
| `mods-main.cjs` | 本機 MOD 的 IPC：掃描、啟用 / 停用、分類與角色對應、預設組合、刪除、批次操作、衝突、備份、總覽、改名、自訂預覽圖 |
| `scanner.cjs` | 掃描 Mods（含多張預覽圖）與啟用 / 停用 |
| `watcher.cjs` | 監看 Mods 資料夾 |
| `thumbs.cjs` | 預覽圖縮圖快取（`modimg://` 帶 `w=` 時產生 JPEG 縮圖） |
| `screenshots.cjs` | 找遊戲 / Windows 的截圖資料夾，換預覽圖時列出最近的截圖 |
| `undo.cjs` | 本機 MOD 操作的復原紀錄 |
| `mod-tags.cjs` | MOD 標籤與備註 |
| `conflicts.cjs` | MOD 衝突偵測（ini 的 TextureOverride hash） |
| `mod-health.cjs` | MOD 檢查（缺檔、ini 格式、重複）與占用空間 |
| `archive.cjs` | 封存久沒用的 MOD（7z）、停用時間紀錄 |
| `mod-updates.cjs` | 本機 MOD 檢查更新 |
| `keybinds.cjs` | 讀 MOD 的按鍵設定 |
| `mod-options.cjs` | MOD 選項預設值（ini `[Constants]` 與 d3dx_user.ini） |
| `random-outfit.cjs` | 隨機換裝 |
| `presets.cjs` | 預設組合 |
| `preset-share.cjs` | 預設組合的分享檔（匯出、對照本機、缺少的 MOD） |
| `characters.cjs`、`skland.cjs`、`endfield-en.cjs` | 角色圖鑑同步（nanoka.cc、森空島 wiki；終末地英文名讀官網） |
| `online.cjs`、`sources/`（`gamebanana.cjs`、`nexus.cjs`） | 線上瀏覽與下載 |
| `online-favs.cjs` | 線上下載的收藏與追蹤作者 |
| `installer.cjs`、`net.cjs` | 解壓與安裝、共用網路工具（斷線、逾時、429 / 5xx 自動重試：`retryFetch`、`withRetry`） |
| `offline-cache.cjs` | 網路讀不到時改用上次成功的結果（線上列表、即時便籤） |
| `hoyo-daily.cjs`、`hoyo-daily-main.cjs` | HoYoLAB 即時便籤、每日簽到（含定時，終末地走 SKPORT）、兌換碼 |
| `backups.cjs` | 更新時被取代的舊版：列出、還原、清理 |
| `texture-look.cjs` | 抽樣看貼圖內容，分辨顏色貼圖和發光圖、雜訊圖、遮罩（終末地 3D 預覽用） |
| `game-parts.cjs` | 3D 預覽的原版部位：從 GitHub 的 GI／SR／ZZ-Model-Importer-Assets 認角色、找出 MOD 沒換的部位、下載並轉成精簡快取（不隨程式附帶） |
| `model-eff.cjs`、`face-maker.cjs` | EFF 格式的模型；替沒附臉、頭髮的 MOD 補上通用的臉與頭髮（形狀由公式產生，不含遊戲模型） |
| `model3d.cjs` | 讀 MOD 的 3D 模型（原神、星鐵、絕區零、終末地、鳴潮）：照 ini 的預設開關決定畫哪些；畫面在 `src/lib/modelView.js`、`src/lib/modelShaders.js`、`src/lib/dds.js` |
| `translate.cjs` | MOD 說明翻譯、名詞保護 |
| `local-translate.cjs`、`local-translate-worker.cjs`、`translate-main.cjs` | 離線翻譯：下載模型、背景執行緒、IPC |
| `launcher.cjs`、`epic.cjs` | 透過 XXMI 啟動、Epic 版處理 |
| `prelaunch.cjs` | 開遊戲前檢查（衝突、缺檔、有新版） |
| `elevated.cjs`、`elevated-main.cjs` | 免確認啟動（工作排程） |
| `overlay.cjs`、`tray.cjs` | 遊戲內面板、系統匣（圖示在 `assets/`） |
| `video-window.cjs` | 攻略影片視窗（置頂小視窗、快捷鍵、播放控制） |
| `codex.cjs`、`schedule.cjs` | 圖鑑 / 前瞻、卡池時間表與活動 |
| `planner/` | 養成計算：`index.cjs`（IPC 與快取）、`calc.cjs`（材料計算）、`nanoka.cjs` / `endfield.cjs`（資料轉換）、`hoyosync.cjs`（HoYoLAB 同步）、`exp-constants.json` |
| `gacha/` | 抽卡紀錄：`index.cjs`（IPC 與存檔）、`hsr.cjs` / `zzz.cjs` / `gi.cjs` / `endfield.cjs`（各遊戲 API）、`login.cjs`（官方帳號登入）、`stats.cjs`、`visual.cjs`（圖像化總覽）、`uigf.cjs`、`lcx.cjs` / `lcx-window.cjs`（離愁軒） |
| `records.cjs`、`records-main.cjs` | 戰績：HoYoLAB 戰績（DS 簽名）與 SKPORT 名片（cred + HMAC 簽名）的查詢與整理成共用格式；IPC 與 `records.json` 快取 |
| `records/` | 戰績各遊戲實作：`shared.cjs`（共用常數、格式化、DS 簽名）、`hsr.cjs`、`zzz.cjs`、`gi.cjs`、`endfield.cjs`（`records.cjs` 是入口） |
| `signature.cjs` | 戰績頭像角標的專武判定（星鐵專武對照存在 `record-signatures.json`） |
| `records-banner.cjs` | 戰績角色圖：產生橫幅 HTML，在離屏視窗排版後截圖成 PNG |
| `records-history.cjs` | 戰績歷史：每期挑戰紀錄的合併與上期比較 |
| `daily-queue.cjs` | 自動每日的定時迴圈與排隊（避免三個工具同時跑） |
| `m7a.cjs`、`m7a-main.cjs`、`m7a-settings.cjs` | 星鐵三月七小助手：偵測與命令列、啟動與定時、任務設定讀寫 |
| `onedragon.cjs`、`onedragon-main.cjs` | 絕區零一條龍：偵測與命令列、啟動與定時 |
| `onedragon-tasks.cjs`、`onedragon-apps.cjs`、`onedragon-settings.cjs` | 一條龍任務清單、副本計畫、各任務設定 |
| `onedragon-game.cjs` | 補上一條龍的遊戲路徑與區服 |
| `onedragon-zhtw.cjs`、`onedragon-plugin/` | 一條龍繁中外掛 |
| `maaend.cjs`、`maaend-main.cjs` | 終末地 MaaEnd：偵測與命令列、啟動與定時 |
| `maaend-tasks.cjs` | MaaEnd 任務清單與選項 |
| `maaend-bypass.cjs` | 繞過隱藏 UID 的 MOD 檢查（MaaEnd v3.4.0 起已移除這項檢查） |
| `maaend-zhtw.cjs` | 還原舊版 ModHub 改過的 OCR 字典 |
| `maaend-ocrfix.cjs` | MaaEnd 繁中 OCR 誤讀補丁（例如「行動手册」「本地区倉儲節點」） |
| `eff.cjs`、`eff-main.cjs` | 終末地 EFF |
| `blueprint.cjs`、`bp-convert.cjs`、`maps.cjs` | 終末地 AIC 藍圖、藍圖跨服轉換、互動地圖 |

**src/**（React 介面）

| 檔案 | 用途 |
| --- | --- |
| `main.jsx`、`App.jsx` | 進入點；主畫面（遊戲欄、分頁切換、對話框、開遊戲流程） |
| `styles.css`、`theme.js` | 樣式入口（依層疊順序匯入 `styles/`）；外觀（主題與字體大小） |
| `styles/base.css`、`styles/online.css`、`styles/codex-planner.css`、`styles/gacha.css`、`styles/features.css`、`styles/daily.css`、`styles/local-enhancements.css`、`styles/theme-and-records.css`、`styles/records.css`、`styles/a11y.css` | 各功能區塊的樣式 |
| `common.jsx`、`hooks.js` | 共用元件（例如任務列的「⚙ 設定」與上移 / 下移按鈕）；提示訊息、大小與時間格式 |
| `Welcome.jsx` | 第一次使用導引 |
| `Overview.jsx`、`GiToday.jsx`、`HoyoDaily.jsx` | 首頁總覽；原神「今天能刷」；每日簽到、便籤與兌換碼 |
| `CommandPalette.jsx` | Ctrl+K 指令面板 |
| `Settings.jsx` | 設定視窗（路徑、Nexus 金鑰、系統匣、遊戲內面板快捷鍵、外觀、自訂背景、錯誤紀錄、程式更新等） |
| `Backups.jsx`、`DataTransfer.jsx` | 設定裡的備份管理；匯出 / 匯入設定與資料 |
| `local/LocalView.jsx`、`local/Sidebar.jsx` | 本機 MOD 頁：工具列、多選操作列、卡片、衝突清單；左側分類 |
| `local/useModInsights.js` | 檢查更新與衝突的狀態 |
| `local/HealthDialog.jsx`、`local/ArchivePanel.jsx` | MOD 檢查結果；封存 |
| `local/TagDialog.jsx`、`local/RandomDialog.jsx`、`local/ShotPicker.jsx` | 標籤與備註；隨機換裝；截圖當預覽圖 |
| `ModCard.jsx` | 本機 MOD 卡片（預覽圖輪播、啟用開關、圖示按鈕） |
| `Picker.jsx` | 選角色：手動對應分類資料夾，或把未分類 MOD 移進去 |
| `KeysDialog.jsx` | 按鍵說明與選項預設值 |
| `Presets.jsx` | 預設組合（含分享與匯入） |
| `PrelaunchDialog.jsx` | 開遊戲前檢查的提醒視窗 |
| `Online.jsx`、`Jobs.jsx` | 線上下載（瀏覽、收藏、追蹤作者、作者頁、說明翻譯）；下載 / 安裝佇列與安裝確認 |
| `Elevated.jsx` | 免確認啟動設定 |
| `Overlay.jsx` | 遊戲內面板 |
| `Codex.jsx` | 圖鑑 / 前瞻與卡池 |
| `Planner.jsx`、`FarmDays.jsx` | 養成計算；「要刷幾天」 |
| `Gacha.jsx`、`GachaSpend.jsx`、`GachaPlanner.jsx` | 抽卡紀錄與圖像化總覽；花費統計；抽卡規劃 |
| `Records.jsx` | 戰績（角色狀況、深淵類挑戰與歷史） |
| `useDailyToasts.js` | 自動每日的提示訊息 |
| `M7aDaily.jsx`、`M7aTasks.jsx` | 星鐵三月七小助手：分頁、任務清單與細項設定 |
| `AutoDaily.jsx`、`OneDragonTasks.jsx`、`OneDragonSettingsForm.jsx` | 絕區零一條龍：分頁與副本計畫、任務清單、任務設定表單 |
| `MaaEndDaily.jsx`、`MaaEndTasks.jsx` | 終末地 MaaEnd：分頁、任務清單與選項 |
| `EffBar.jsx`、`Blueprint.jsx`、`BlueprintConvert.jsx`、`BlueprintSites.jsx`、`MapView.jsx` | 終末地 EFF 狀態與安裝；AIC 藍圖；藍圖跨服轉換；互動地圖（主視窗與遊戲內面板共用） |
| `lib/localMods.js` | 本機 MOD 的純函式（分類排序、篩選、多選） |
| `lib/kbNav.js`、`lib/dragMods.js` | 本機 MOD 的鍵盤操作、拖曳移動 |
| `lib/palette.js` | 指令面板的搜尋排序 |
| `lib/farm.js`、`lib/giDomains.js` | 要刷幾天的換算；原神天賦書開放日 |
| `lib/gachaSpend.js`、`lib/gachaOdds.js` | 抽卡花費統計；抽卡規劃的機率分布計算 |
| `__tests__/`、`test-setup.js` | 介面單元測試；測試用的 localStorage 替身 |

**scripts/release.cjs**：發布流程（見下方）

## 發布

打包後（`scripts/fuses.cjs`）會拿掉 `dxcompiler.dll`（只有 WebGPU 用得到，約 25 MB）。

```powershell
npm version <版本> --no-git-tag-version          # 之後 commit、push
npm run release -- --notes changes.md            # 測試、建置、掃描 app.asar、產生發布說明（不上傳）
npm run release -- --notes changes.md --publish  # 另外建立 GitHub Release、上傳四個檔案並下載回來比對
```

- `changes.md` 只寫這版的變更條列；下載表與 SHA-256 由腳本加上，輸出在 `release/v<版本>/release-notes.md`
- 上傳的四個檔案：`ModHub-Setup-<版本>.exe`、`.blockmap`、`latest.yml`、`ModHub-<版本>-portable.exe`
- 個人資料掃描的樣式在執行時從這台電腦取得（帳號名稱、家目錄、git email），不寫進 repo

## 待辦

- 終末地新角色的英文名已改成同步圖鑑時從官網自動取得；名字是常見英文單字的角色仍要手動補 `electron/translate.cjs` 的 `AMBIGUOUS`（翻譯時不替換）
- 專業挑戰室 / 惡名狩獵的掉落物：OneDragon 的資料沒有，未標示

## 授權

ModHub 以 [MIT 授權](LICENSE) 釋出。

- March7thAssistant（GPL-3.0）、OneDragon（GPL-3.0）、MaaEnd / MXU（AGPL-3.0）、EFF（AGPL-3.0）都是使用者自己安裝的獨立程式：ModHub 只啟動它們、讀寫它們的設定檔，**不含**也不散布它們的程式碼
- 打包的第三方套件各自依其授權：React、electron-updater、js-yaml、node-unrar-js、pinyin-pro、three.js、uqr（MIT）、opencc-js（MIT 與 Apache-2.0）
  - `vendor/7zip/7za.exe` 是 7-Zip 26.06（GNU LGPL，部分 BSD；授權全文在同一個資料夾的 `License.txt`）
  - `vendor/bergamot/` 是 Firefox 的翻譯引擎 Bergamot（MPL-2.0，未修改；來源與授權全文在同一個資料夾）；翻譯模型由使用者按下載後才從 Mozilla 取得
- 遊戲名稱、角色名稱與圖片屬於各自的權利人（HoYoverse、庫洛、鷹角網路等）；ModHub 是非官方工具，與上述公司無關
- 圖鑑、卡池等資料於執行時從 nanoka.cc、森空島 wiki、BannerHistory、BWiki、akedata 與官方 API 讀取；互動地圖是內嵌 zmdmap.com 的網頁，不隨程式散布

# dsh-switchman

[English](./README.md) | [简体中文](./README.zh.md) | **繁體中文** | [日本語](./README.ja.md) | [한국어](./README.ko.md) | [Español](./README.es.md) | [Français](./README.fr.md) | [Deutsch](./README.de.md) | [Italiano](./README.it.md) | [Português](./README.pt.md) | [Русский](./README.ru.md)

## 工作階段指令

在「設定 → dsh-switchman → 指令」以 Markdown 編輯器填寫系統提示詞之前與之後的文字。新工作階段會固定設定，後續修改不影響既有工作階段。一般預設將兩段文字放在系統層；後指令在首次組裝及重建時位於末尾，後來新增的系統片段仍可能排在其後。完整提示詞預設則使用獨立的「首則使用者訊息之前」欄位，預設 switchman 編排也屬於使用者層，優先級低於系統指令。Switchman 摺疊會保護此使用者訊息，但 DSH 原生壓縮可能改寫或移除它。指令會佔用上下文；快照儲存區無法使用或損壞時，工作階段可能無法啟動或繼續。

> **switchman 家族**，同一作者、同一套調度理念：[opencode-switchman](https://github.com/mrzturn/opencode-switchman)（OpenCode 原版）· [zcode-switchman](https://github.com/mrzturn/zcode-switchman)（ZCode 移植）· **dsh-switchman**（本儲存庫，DeepSeek Harness 版）。

![dsh-switchman — 上下文水位驅動轉轍器，把任務丟進對的車道](docs/assets/hero.svg)

> 上下文裝上水錶，任務自己找車道。

## 為什麼需要它

用 DSH 幹活久了有兩件煩心事：一是對話越聊越重，上下文被歷史撐到幾十萬 token，模型開始忘事、變慢、變貴，手動 /compact 又丟細節；二是代理真要委派時，理由往往不對——任務重、或者並行現成——新開的子代理把對話早就知道的東西重推一遍，省下的還不夠貼進去的。

dsh-switchman 是一個 [DeepSeek Harness](https://github.com/deepseek-ai/deepseek-harness)（DSH）外掛。裝上之後，主模型仍然親自幹活——只是幹得更聰明：輕的雜務丟給便宜的車道，急事難事由意圖路由送到合適的模型，真正值得親自動手的才留給自己；削掉贅肉、蒸餾本質——消化過的對話折成精煉摘要，水位計盯著每一筆開銷，上下文一路輕裝；確有必要時才拉常駐隊友上船——只為上下文衛生、第二視角或你明確要求而委派時，才在共享任務看板上分工，自己退到調度與驗收。它不是新模型，是一套掛在 DSH 上的調度規程加一個設定頁，一共做十件事：

**1. 自動上下文裁剪：對話越聊越長，成本始終壓平。** 手動 `/compact` 要人等、丟細節、還把供應商的 prompt 快取打穿。裁剪引擎把這些全部自動化：消化過的對話段落在閒置邊界折成緊湊的確定性摘要（由 side 模型執筆；緊急壓力下改為無模型的機械折疊），此後每個發出的請求都從摺疊狀態重建——摘要塊頂替被摺疊的段落，活著的尾部一字不動。落盤的對話日誌永不改寫，串流中的請求也決不碰。摺疊只增不減、重建是確定性的，因此兩次摺疊之間序列化前綴逐位元組不變，供應商快取持續命中；任何內部故障一律 fail-open 回退為透明直通——絕不發出損壞的請求。四檔全自動（成長閘門／預算線／壓力／緊急）之外還有一檔 advisory，由模型自己動手折疊——機制詳見文末「自動上下文裁剪」一節。

**2. 上下文水位：長對話不撐爆。** 每輪即時統計對話 token，三條水位線逐級加碼：80k（soft，可調）要求更窄的讀取——只有大批量低價值攝入可委派，從不因壓力大而委派；100k（hard）收緊單次讀取預算、引導收尾；200k（force）自動交接——寫交接文件（附加式對話日誌本身就是完整備份）、壓縮上下文、喚醒續跑，任務不斷線。交接那一刻還在跑的背景子代理也不會丟：id、任務、報告路徑都寫進交接文件，續跑的對話知道去哪收報告，不會重複派工；每個子代理另帶獨立硬上限，到頂寫完 HANDOFF 摘要退場。水位線讀的是裁剪後的視圖——模型真正看到的東西——所以折疊得再兇的對話也不會被釘死在高水位上。沒有摺疊引擎（裁剪關閉或僅量測）時，階梯不是照原樣套用，而是從同樣三個值推導——force 保留 90%，hard 取 hard 值與推導後 force 一半中較小者，soft 取 soft 值與工作階段起始 + 20k 中較早到達者（`wmNoFoldTiers` = `derive`；`inherit` 按填寫值原樣使用）——並且 soft、hard 兩線放行一個狹窄的派工許可：需要多個工具步驟的自包含子任務、或原始輸出較大的讀取，現在可以委派，而關鍵路徑上的讀取、決策與驗證仍留在手裡。摺疊開啟時，這些線除這一狹窄條款外不攜帶任何派工文本。自動干預不合手時：`/ctx-pause` 停掉全部水位動作（量測照跑），`/ctx-resume` 隨時恢復——重啟後也會自己回來；`/ctx-handover` 不等水位到頂，直接發起同一場交接。 達到自身水位的子代理會把任務交接出去——這從來不是工作的終點：父對話的上下文裡會帶著一行執行期提示，寫明是哪個子代理、確立了什麼、還剩什麼，並附上下一次派工要用的精確標籤，而規則把續跑定為一項義務。續跑預設派全新的子代理（僅當摺疊開啟且其上下文處於自身 soft 線或以下時，才沿用同一個子代理）；連續三次續跑都沒有讓剩餘量縮減，就會停掉該提示行並詢問使用者。摺疊開啟時，子代理的 soft 和 hard 線保持靜默——摺疊引擎負責管理上下文——而且單個讀取結果各自受限（`wmFoldReadCapTokens`，20000 tokens）：超大的 `read` / `glob` / `grep` 會截到上限並附上給出下一步 `offset` / `limit` 的提示，同一輪內繼續讀取、不會拒絕任何後續讀取，`bash` 計數但從不截斷。

**3. 意圖路由：訊息一進來，模型自己就位。** 給會話選上「自動（意圖路由）」，每條使用者訊息先由一個小分類模型判型，落到最合適的候選上——每個候選帶一行能力備註，供判斷參考。決定按輪生效：信心不足或快取視窗還開著，就沿用當前模型（它的 prompt 快取繼續吃）；只有信心足夠、或當前模型不在候選之列時才切換。切換在調用層靜默完成，會話裡不會出現「已切換模型」的噪音；輸入框上方的膠囊即時顯示當前路由與信心。分類器用小型決策模型或通用聊天模型都行；候選、閾值與快取視窗隨時在設定頁調整。

**4. Agent Teams 模式：從單幹到帶團隊。** 預設開啟，裝完即注入團隊規程；想回輕量單幹，隨時可關。設定頁兩個獨立開關： **代理團隊模式**——打開後注入團隊規程（自優先編排：預設在本對話內完成，僅在需要上下文衛生或第二視角時才委派 + 分級驗證 + 共享任務板紀律），並自動啟用 DSH 的 Agent Teams：主模型可以拉常駐隊友（`spawn_teammate`）、往共享任務板派工（`team_task_*`）、和隊友互傳訊息。組團隊有明確紀律——每輪按三個結構性約束標籤判定（可並行子任務／權限邊界／能力缺口），命中至少兩個即滿足常駐團隊的結構性前提——是否委派仍由自優先規則判定，一旦委派，團隊是首選通道；未命中則在需要委派時無狀態 subagent 單發仍是預設通道，團隊只在明確要求時組建，任務再重、讀得再多、上下文壓力再大，都不是委派理由。再關掉開關，團隊條款零殘留，也不會撤走正在執行的對話裡的團隊工具。 **同步子代理模型白名單**——DSH 有張「允許 Agent 為子代理選擇模型」的授權白名單：池裡選了但沒授權的路線，點名派發會被拒（團隊模式下會標 ⚠）。打開這個開關，六個池的聯集整體寫入那張白名單——switchman 做唯一事實來源，不用兩邊重複設定。白名單按「新建對話」快照生效，同步只對之後新開的對話起作用。

**5. 六個派發池：什麼活配什麼模型。** 先按任務類別挑泳道——泳道裡裝著什麼，從不決定選哪條泳道：輕量池（便宜夠用、容錯的批次產出）、機械池（有正確性門檻的規則化工作——程式碼機改、遷移、腳手架、測試生成、腳本化查詢）、主力池（需要判斷力的自包含子任務）、高難池（為已定決定找另一個模型給第二意見——絕不是「這活太重，交出去」）、多模態池（僅當會話模型讀不了輸入時）、複審池（對成品的批評：獨立複審或對抗式複審）。這些類別只作用於自優先規則本就允許的派工，不構成新的委派理由。設定頁裡勾候選、排優先順序、標 S/A/B/C 級，還能給每條路線單獨釘選思考強度——強度下拉來自該模型真實支援的級別，不是通用三級。主模型每輪提示詞裡都帶著 `[SWITCHMAN:POOLS]` 區塊——泳道類別加上你排好序的表——先挑泳道，再按表內所列順序取該泳道的條目。執行模式三態：關閉 / 建議 / enforce（enforce = 池外模型直接拒絕）。

**6. 語言偏好：問一次，記一輩子。** 回覆、程式碼註解、文件三種語言各一個下拉，作用域可選全域或按專案（`.switchman/lang.json`）。不設也行——首次用到時用你 DSH 介面的語言問一次，記住後每個對話自動遵守。

**7. 介面語言：外掛自己也說你的話。** 設定頁頂部的「介面」區裡一個「介面語言」下拉（設定鍵 `uiLocale`）：自動（跟隨 DeepSeek Harness 應用程式語言；出廠預設為簡體中文），或手動選任一內建介面語言——選項一律顯示語言原名、不作翻譯。它只切換本外掛自己的介面（徽章、首頁面板、設定頁），不動 DSH 應用程式語言：選中即即時預覽、無須重新啟動，儲存後記住、下次啟動自動還原，任何失敗都回退到應用程式語言；字典全部內建在外掛包裡，無須下載。

**8. 分級驗證：改完必查。** 每個改動都在寫它的對話裡驗證；動了核心 / 安全 / 資料一致性邏輯、或波及對話沒讀過的程式碼，交 tester 驗證；超過 300 行、或動了這類邏輯的，再交一個 reviewer 獨立複審。複審模型錨定「寫出這份 diff 的代理」所用的模型來選，盡量避開；池裡實在避不開時，會在結論裡聲明 DOWNGRADED。你說一句「不要用團隊」，它立刻退回單幹。

**9. `/vision`：純文字模型也能處理圖。** 主力模型讀不了圖時，DSH 會在入口直接拒掉帶圖訊息。貼上圖、輸入 `/vision 這張圖錯在哪`，圖片會被交給多模態池的模型去讀，結論回到目前對話。輸入框上方會提前提示「目前模型不支援讀圖」；直接傳圖被拒時，自動改寫成 `/vision` 重送一次，不用手動重來；多模態池沒設時指令會拒絕並給出設定指引。

**10. 編輯失敗糾正回饋：失敗的編輯自己會解釋。** 當字面替換（`edit` / `str_replace_editor`）以「找不到 old_str」或「命中多處」失敗時，外掛就地診斷檔案（唯讀、絕不寫入），攔下原生錯誤並改寫成自糾錯回饋：old_str 是真缺失（檔案在你讀取後已被改動），還是被行尾空白 / 縮排漂移所誤（附精確修正錨點）；多命中時逐處列出帶行號的有界摘錄；`edit` 工具額外附帶 `replace_all` 提示；同一檔案第三次同類失敗後追加「換策略」提示。預設開啟（`editFeedbackEnabled`）；診斷盡力而為——任何內部失敗都會原樣透傳原生錯誤。

只有一個模型也值得裝——自動裁剪、水位控制和分級驗證與模型數量無關，單模型長對話同樣受益。意圖路由要有多個模型候選才發揮作用，隊伍擴編前先關著。

## 隨附技能

- **db-query**——MySQL / Redis 唯讀核驗：跑 SQL 核對資料、查快取鍵 / TTL、跨庫一致性檢查，拒絕一切寫入。首次使用需初始化（見下）。
- **git-commit-message**——產生規範的 commit 文案，只出文字，從不替你 git。
- **requirement-docs**——需求分析 / PRD / 設計文件的統一規範，產出歸檔到 `docs/requirements-and-design/`。
- **sharp-review**（犀利評審）——對想法、方案、設計或決策做對抗式評審：先框定前提，列出真實弱點（最多 5 個，不湊數）並各帶證據與最便宜的補救，再看替代路徑、事前驗屍，以「繼續 / 改一處再繼續 / 停」收尾。只在點名時載入；程式碼 diff 不走這裡。
- **advisory-modes**（顧問模式）——五種按需的思考模板，輸出結構固定：先澄清再回答（思考搭子）、從目標倒推（含戰略顧問）、行家視角、決策對比（決策參謀）、挖乾貨。只在點名其一時載入，不是預設行為。

## 快速上手

**前置要求**：DSH 0.4.0-rc.1 或更新版本（`engines.dsh` = `>=0.4.0-rc.1`，預先發布版本也計入）。在更舊的執行環境上，外掛管理器會把該範圍回報為未滿足的要求，並阻止安裝與啟用——1.18.0 之後的版本都無法在那裡安裝。

1. **安裝**——任意對話裡讓 agent 執行，或在 Web 外掛管理頁：

   ```
   plugin_manager: install_bundle  target=dsh-switchman
   ```

   或從本機 checkout 安裝（link 方式；更新後需 `remove_bundle` + `install_bundle` 重裝）：

   ```
   plugin_manager: install_bundle  target=/path/to/dsh-switchman
   ```

   或在終端機用 `dsh` 指令——按執行方式選對應的 profile：

   ```bash
   dsh plugin --profile web add dsh-switchman      # Web GUI
   dsh plugin --profile desktop add dsh-switchman   # 桌面應用
   ```

2. **重新啟動 DSH**——完全退出應用程式再打開（重新整理頁面不算），用戶端模組表才能識別本 bundle。

3. **設定**——設定 → dsh-switchman，或首頁側邊欄的「Switchman 調度中心」。設定就一頁，長這樣，從上往下過一遍就設完了：

   每個頁籤預設收合，設定到哪個就點開哪個，裡面有截圖和說明。

   <details>
   <summary>通用</summary>

   ![dsh-switchman 設定頁「通用」頁籤](docs/assets/tabs/general-zh-TW.png)

   - **介面**——外掛自己的介面語言。圖中下拉停在「繁體中文」——切換的即時預覽；出廠預設是簡體中文（`uiLocale` = `zh`）；「自動」跟隨 DSH 應用程式語言。選定語言當場整頁切換，儲存後記住，隨時切回「自動」。
   - **語言**——代理產出物的語言。作用域圖中為「全域（本 profile）」（也可按專案，各自讀 `.switchman/lang.json`）；回覆 / 程式碼註解 / 文件三個下拉圖中都定在繁體中文，每項顯示為「原生語名（標籤）」，如「繁體中文 (zh-TW)」，每項下方有「目前：…」狀態行。全不設也行，首次用到問一次、記住即用。

   </details>

   <details>
   <summary>指令</summary>

   ![dsh-switchman 設定頁「指令」頁籤](docs/assets/tabs/instructions-zh-TW.png)

   - **指令**——三個 Markdown 欄位：放在系統提示詞之前、之後，以及第一則使用者訊息之前（這個使用者層欄位就是整段提示詞預設所用的那個）的文字。新對話會凍結目前內容；Switchman 摺疊會保護它，但 DSH 原生壓縮仍可能改寫。

   </details>

   <details>
   <summary>派發</summary>

   ![dsh-switchman 設定頁「派發」頁籤](docs/assets/tabs/dispatch-zh-TW.png)

   - **派發池**——六張卡片單列排列：輕量、機械、主力、高難、多模態、複審。卡片按供應商分組勾候選模型；勾上「手動排序」變成編號優先清單，用 ↑ ↓ ✕ 調順序；每條路線可釘思考強度（預設「跟隨泳道」）。頂部彙總行即時更新，圖中即「已設定 4/6 池 · 已排名 14 項 · 模式 建議」。
   - **能力排序 + 執行模式**——六池選中模型的聯集按能力排序、最強在前（圖中 glm-5.3 錨 S 級、glm-5.3-flash 錨 A 級），可調序、可刪減；執行模式建議 / enforce（enforce = 池外模型直接拒絕）。

   </details>

   <details>
   <summary>意圖</summary>

   ![dsh-switchman 設定頁「意圖」頁籤](docs/assets/tabs/intent-zh-TW.png)

   - **意圖識別**——主開關、分類器小模型路由、分類器類型（chat / systemone）、獨立候選清單（每項附一句能力描述）、快取視窗 / 信心閾值 / 分類逾時 / 歷史訊息預算、可選備援模型。開啟後模型選擇器出現「自動（意圖識別）」入口，輸入框上方顯示目前路由模型與信心 chip。

   </details>

   <details>
   <summary>約束</summary>

   ![dsh-switchman 設定頁「約束」頁籤](docs/assets/tabs/constraints-zh-TW.png)

   - **約束**——P0 諮詢層：`[SWITCHMAN:CONSTRAINTS]` 標籤列及其技能標註表、技能登錄目錄（預設 `<cwd>/.dsh-switchman/skills/`）、`[SWITCHMAN:POOLS-FEEDBACK]` 與 `[SWITCHMAN:POOLS-DIFF]` 兩段、派發結果可觀測、編輯失敗的糾正回饋。僅供諮詢：派發行為不變。

   </details>

   <details>
   <summary>水位</summary>

   ![dsh-switchman 設定頁「水位」頁籤](docs/assets/tabs/watermark-zh-TW.png)

   - **上下文水位**——三級閾值（圖中 80000 / 100000 / 200000）、單次讀取預算（3500）、hard 級行為（限流放行 / 攔截）、自動交接開關、子代理獨立上限和「未啟用摺疊時的檔位」選擇器（`wmNoFoldTiers`：依規則推導——預設——或沿用上方數值），都在這區。底部一行指令：`/ctx-pause` 暫停干預 · `/ctx-resume` 恢復 · `/ctx-handover` 立即交接（它會把對話引導到閒置邊界再壓縮，結果可能要等幾分鐘）。 摺疊開啟時，**摺疊模式讀取上限**（`wmFoldReadCapTokens`，20000）限定單個 `read` / `glob` / `grep` 結果可回傳的內容——超大的結果連同提示被截斷，本輪後續讀取照常進行（`bash` 計數但從不截斷）。

   </details>

   <details>
   <summary>裁剪</summary>

   ![dsh-switchman 設定頁「裁剪」頁籤](docs/assets/tabs/trim-zh-TW.png)

   - **上下文裁剪**——裁剪模式與自動裁剪開關、階梯摺疊（T1 / T2 / T3）、依預算壓縮、受保護的任務意圖、增長 / 增量 / 壓力 / 緊急四類閾值、摘要模型與摺疊備援模型，以及除錯日誌。

   </details>

   <details>
   <summary>團隊</summary>

   ![dsh-switchman 設定頁「團隊」頁籤](docs/assets/tabs/teams-zh-TW.png)

   - **代理團隊**——團隊模式與白名單同步兩個開關，預設全開；圖中為開啟狀態，開關下方有同步狀態行。

   </details>

   <details>
   <summary>MCP</summary>

   ![dsh-switchman 設定頁「MCP」頁籤](docs/assets/tabs/mcp-zh-TW.png)

   - **MCP**——DSH 的 MCP 管理器：列出目前設定檔可用的每個伺服器，各帶測試、重啟、編輯、移除四個操作，另有一個新增表單。這個頁籤的變更即時儲存、即時生效。

   </details>

   <details>
   <summary>技能</summary>

   ![dsh-switchman 設定頁「技能」頁籤](docs/assets/tabs/skills-zh-TW.png)

   - **技能**——DSH 從原生技能目錄（`.dsh/skills`、`.agents/skills`、`~/.dsh/skills`、`~/.agents/skills`）讀到的技能，內建的兩個（`advisory-modes`、`sharp-review`）有標註；可以就地開關、編輯、刪除，或新建一個。

   </details>
    <details>
    <summary>記憶</summary>

    ![dsh-switchman 設定頁，記憶頁籤](docs/assets/tabs/memory-zh-TW.png)

    - **記憶** — 頂部三個開關（啟用、允許代理寫入、索引上限）隨頁面儲存；下方的記憶管理分「已歸檔 / 待歸檔 / 回收站」三個視圖列出某一專案的記憶，可置頂 / 編輯 / 遺忘，支援勾選批次處理；點視圖旁的「新增記憶」才展開新增表單，儲存後自動收起，手動建立的記憶直接進「已歸檔」；改動即時儲存。 專案下拉的每一行顯示該層的**待收納**數量，選擇器旁醒目提示有待處理的記憶；旁邊的**記憶語言**選擇器設定新寫入條目所用的語言（全域預設，單一專案可覆寫）；頁面上有未儲存改動時，側欄「調度中心」入口顯示紅點。

     </details>

     <details>
     <summary>專案資料夾</summary>

     ![dsh-switchman 設定頁，專案資料夾頁籤](docs/assets/tabs/projects-zh-TW.png)

     - **專案資料夾** — 頂部開關隨頁面儲存；下方管理器列出每個工作區的主目錄、關聯資料夾及各自的存取層級（唯讀 / 可編輯），可為每個工作區透過「新增資料夾」（原生目錄選擇器）新增資料夾，並透過層級選單和「移除」管理；變更即時儲存。

     </details>

 4. **驗證**——對話標頭出現 ⚡「自主決策」徽章（旁邊 ◇ 顯示目前對話模型）；或者直接問模型「你系統提示詞最後一段的標題是什麼」，答案應提到 dsh-switchman 規程。

**db-query 首次使用初始化**（腳本相依裝在技能目錄內，不污染專案）：

```bash
bash <安裝目錄>/skills/db-query/scripts/setup.sh
```

**分類器選型建議**：若要在本機部署決策模型，建議用 Ollama 執行 `d3:4b-mxfp8`：分類器類型選「決策端點（systemone）」，端點填 `http://127.0.0.1:11434/v1/systemone`，模型名稱填 `d3:4b-mxfp8`。若走 LLM 目錄的 chat 分類器，建議選雲端小模型，或不帶思考（推理）能力的本機小模型——關閉思考可同時壓低延遲與分類逾時失敗率。

## 預設配置

以下為新安裝後的全部預設值（權威來源：`host/config.js` 的 zod schema）。

**介面與語言**：`uiLocale` = `zh`（簡體中文，出廠預設；`auto` 跟隨 DSH 應用程式語言）；`langScope` = `project`；`langConversation` = `zh-CN`，`langComments/Docs` = 空（出廠預設；清空後首次對話問一次後記住；註解與文件語言跟隨對話語言）。

**派發池**：六條泳道（economy/mechanical/main/hard/vision/review）候選均為空（= 用系統預設模型，不干預）；手動排序與 effort 釘選均為關/空；`dispatchEnforce` = `advice`（建議不強制）。

**上下文水位**：soft `80000` / hard `100000` / force `200000` tokens；單次讀取預算 `3500`；超預算行為 `cap`（截斷加警告）；`wmAutoHandover` = 開（force 級自動寫交接文件+壓縮）；子代理硬上限 = 開（共享 200k）；無摺疊引擎時三檔由這些值推導——force × 0.9，hard = min(hard, 推導後 force 的一半)，soft = min(soft, 工作階段起始 + 20k)——只會提前，不會延後（`wmNoFoldTiers` = `derive`；`inherit` 按填寫值原樣使用）。 摺疊開啟時，子代理的 soft/hard 線保持靜默，單次結果讀取上限 `wmFoldReadCapTokens` = `20000` tokens 適用於 `read` / `glob` / `grep`（超大的結果截到上限並附上給出下一步 `offset` / `limit` 的提示；本輪後續不拒絕任何讀取；`bash` 計數，從不截斷）。交接續跑：子代理給出的 `partial` HANDOFF 會在父對話中打開一條執行期提醒，直到續跑的子代理真正啟動（被 DSH 拒絕的派工會讓它留在原地）或使用者回合開始；連續 3 次續跑都看不出剩餘量在縮減——未逐項列出的清單永遠看不出來——就 STOP 並詢問使用者，使用者回合會把該計數歸零重來。

**Agent Teams**：`teamsMode` = 開；`syncWhitelist` = 開（兩者相互獨立）。

**編輯失敗回饋**：`editFeedbackEnabled` = 開（對原生編輯工具失敗做唯讀診斷改寫；關閉時原生錯誤原樣透傳）。

**意圖識別**（預設不可用，需設定分類器 + 至少一個候選 + 打開主開關）：`intentEnabled` = 關（關閉時 Auto 入口隱藏，已選 Auto 的對話走備援鏈）；分類器路由未設定；分類器類型 `chat`；候選清單空（預置分類需填模型才參與路由）；快取視窗 `300` 秒 / 切換信心閾值 `80` / 分類逾時 `60000` ms；歷史 `6` 則 / `1200` 字元；選用的 `intentFallbackRoute` 未設定（日後設定時，其專屬 effort 取模型預設）；`intentContextWindow` = `250000`。

**上下文裁剪**：`trimEnabled` = 開；`trimMode` = `auto`（提醒＋摺疊工具＋閒置邊界自動摺疊：增長閘門 / 預算線 / 壓力 / 緊急）；增長閘門 `22500` token + 增量 `55000` token；預算線開（壓縮目標 = 目前 × `0.5`，以池預算為上限）；壓力 `45%` / 緊急 `90%`；advisory 提醒 `50%` / `80%`；保護尾部 `6` 則；摺疊節奏上限每小時 `30` 次；side model 未設定（跟隨對話的服務商/模型，而非該對話呼叫的 effort）；沒有明確的 effort 固定值時，取模型中繼資料裡已啟用的最低推理級別，純切換式模型選 `off`，推理不受支援或中繼資料不可用時省略 effort（模型預設）。階梯蒸餾共用同一套路由與策略；設定了 fold 備援路由時，它有獨立的 effort 固定值，預設值同樣依模型而定。**階梯摺疊開啟**——T2 蒸餾累積的 T1 摘要（8000 token 質量、≥3 區塊），T3 蒸餾 T2（6000 token 質量、≥2 區塊）；引擎絕不向模型顯示水位、百分比或進度數字——詳見下文「自動上下文裁剪」一節與 [docs/ladder-fold.md](./docs/ladder-fold.md)。

**開箱要點**：① 意圖識別開箱不可用是有意設計，三步開啟（分類器、候選、開關）；② Auto 有效視窗開箱即為 250000——護欄保證 0.8×視窗 ≥ force 級（200000），核心壓縮線（200000）恰好落在平滑交接線（200000）上；③ 開箱最有感的是水位三件套：80k 收窄讀取 / 100k 收斂讀取 / 200k 自動交接（寫文件+壓縮），無須任何設定。

## 記憶

設定 → dsh-switchman → **記憶**頁籤（預設開啟：`memoryEnabled`）給模型一份持久的、以檔案為本的記憶。記憶是帶 YAML frontmatter 的 Markdown 檔案，存放於 `<DSH_HOME>/.dsh-switchman/memory/` 下：`projects/global/` 放處處適用的內容，`projects/<key>/` 按專案分目錄——鍵由倉庫目錄名加其 Git common 目錄的短雜湊組成（linked worktree 共用同一專案；倉庫之外使用工作階段目錄）。每條記憶有名稱、類型（`user`、`feedback`、`project`、`reference`、`other`）、一行描述與不超過 4 KB 的內文。功能開啟後，每一步都會帶上一份簡短索引——目前專案與全域記憶的名稱、描述、類型、來源與日期，最多 `memoryInjectMax` 行（預設 `12`，`0` = 不注入）——模型按需以 `sw_memory_get`、`sw_memory_list`、`sw_memory_save`、`sw_memory_forget` 讀取或寫入：每個工作階段最多儲存 5 次，疑似密鑰的內容在所有寫入路徑都會被拒絕。關閉 `memoryAgentWrite` 後代理對記憶唯讀，只有本頁籤可編輯。

頁籤裡的**記憶管理**列出某一專案的記憶，分**已歸檔**（注入模型的内容）、**待歸檔**（已存但不注入：模型寫的記憶落在這裡，在本頁籤歸檔、或之後另一個工作階段再次儲存同一條後才進入索引——同一工作階段重複儲存不算）與**回收站**三個視圖，每列帶勾選框：點擊名稱閱讀內文，在該列**置頂** / **編輯** / **遺忘**——遺忘需要點第二次，並把條目移入**回收站**，可在那裡還原或永久刪除——點視圖旁的「新增記憶」才展開新增表單，儲存後自動收起；在這裡手動建立的記憶直接進「已歸檔」（未置頂）。 勾選多列即可批次處理——歸檔、取消歸檔、置頂、遺忘、還原或永久刪除；批次遺忘與批次永久刪除也要點第二次，每一列的請求都帶各自的衝突戳。**編輯**也會展開保留的歷史版本（最近 5 版）；若儲存時條目已被別處改動，會以衝突拒絕而不是覆蓋。所有改動即時儲存，不影響頁面級儲存。新增路由位於 `/api/dsh-switchman/memory`：`projects`、`trash`、`history`（GET），集合與 `status`（POST），`item`（GET / PUT / DELETE），`restore` 與 `purge`（POST）。 `language`（GET / PUT）讀取或設定某一層的記憶語言。下拉裡的數量來自 `projects`：每行帶有 `inbox`（尚未收納的條目數）、`memoryLanguage`（本層設定：`""` 未設定，`auto` 由模型決定，或白名單中的語言代碼）與 `effectiveLanguage`（本層實際生效的語言：自身設定，否則為全域設定，`""` 表示由模型決定）。該設定是偏好而非內容——不帶戳、後寫覆寫——並作為尾部上下文的一行注入，頭部靜態段的位元組保持不變。

## 專案資料夾

設定 → dsh-switchman → **專案資料夾**頁籤（預設開啟：`projectFoldersEnabled`）讓模型了解一個工作區實際涵蓋的目錄。DSH 工作區只有一個主目錄，但一個專案往往橫跨多個儲存庫——前端在這裡，API 在那裡，共用套件又在別處。將這些資料夾關聯到工作區，並為每個資料夾指定存取層級：

- **唯讀** — 模型在每個工作階段中都能看到並讀取該資料夾；其中的 `edit`、`write`、`str_replace_editor`, `apply_patch` 和 `ssh_download` 會被拒絕，命令也不能以它作為工作目錄。
- **可編輯** — 在唯讀基礎上允許寫入：該資料夾會登記為工作階段沙箱的可寫入根目錄（恢復或分支後會重新登記），命令也可以從中執行（shell 工具的 `workdir`，以及新終端的工作目錄）。

此後每個工作階段都會攜帶一行簡短的 `[SWITCHMAN:PROJECT-FOLDERS]` 標記，列出主目錄及每個資料夾的層級，子代理也會繼承。開關隨頁面儲存；下方清單單獨儲存——「新增資料夾」會開啟原生目錄選擇器（與主目錄相同或包含主目錄的資料夾會被拒絕），層級選單和「移除」會立即寫入；若另一分頁同時修改，則會重新載入而不會覆寫。由 DSH 自行附加至工作區的資料夾（0.4 環境資源）會列為**可編輯**，僅供感知（由 DSH 自行附加，這裡不能更改其層級）。工作階段標頭中的 **專案資料夾 · N** 徽章顯示目前工作階段的資料夾（懸停可查看路徑和層級），點擊可開啟此頁籤。

已知限制：這兩個層級建立在 DSH 全有或全無的可寫入根目錄機制及外掛自身的防護之上，因此 `cd <folder> && …` 命令文字、以重新導向或 `tee` 寫入資料夾、`cua_run_code` 中的原始檔案系統存取，以及 Windows 程序隔離，都無法在**唯讀**層級下被阻止；未知的 MCP 或外掛工具不在防護範圍內；由主機指定自身工作目錄的工作階段既不取得授權也不受防護。

## 技能

「設定 → dsh-switchman → **技能**」頁籤列出原生技能目錄（`.dsh/skills`、`.agents/skills`、`~/.dsh/skills`、`~/.agents/skills`）中的技能——直接讀取磁碟，任何位置新增的技能都會立即出現——以及全域技能註冊表解析到的技能和 dsh-switchman 隨附的技能——全部自動發現，無需手動登錄。每列都有一個開關：檔案系統技能透過在它自己的 frontmatter 中寫入 `disable-model-invocation` / `user-invocable` 來停用（重新啟用會還原停用前檔案裡的內容；檔案裡手寫的開關不會被移除），dsh-switchman 隨附的技能透過外掛設定來啟停；註冊表會自行感知變更，無需重新啟動即生效。**dsh-switchman 隨附的技能帶有標記，只能啟用或停用，不能刪除。**由外掛註冊到全域註冊表、或位於唯讀位置（軟體包、應用程式包、`.system`）的技能會標明鎖定原因，無法在此修改。由代理程式預設自行新增的技能——預設內建的技能目錄及其內部的外掛，例如 `office`、`computer-use`——屬於該預設的工作階段，不在此列出。

點擊技能名稱可檢視它的描述、使用時機、提供者、檔案、可呼叫方和正文。你自己的技能（位於可寫的 skills 目錄下）可以在列內**編輯**（描述與正文；其餘 frontmatter 鍵保持不變）或**刪除**（按鈕要求再點一次確認）。**新技能在列表下方的表單中建立**：名稱為小寫字母、數字和單一連字號，再加上描述與 Markdown 正文；儲存為 `~/.dsh/skills/<名稱>/SKILL.md`，並立即進入上方列表。**重新掃描**會重新讀取註冊表。每次變更都即時單獨儲存，不會讓頁面級儲存變成未儲存狀態。新增路由位於 `/api/dsh-switchman/`：`skills`（GET）、`skills-toggle`、`skills-create`、`skills-update`、`skills-delete`。

## MCP 伺服器

「設定 → dsh-switchman → **MCP**」頁籤管理 DSH 的 MCP 伺服器——與原生 `mcp-manager` 持有的是同一份清單（支援 stdio 與 streamable-HTTP 兩種傳輸，可設定環境變數、請求標頭、逾時與工具載入方式），因此伺服器在原生設定中同樣可見，儲存其他頁籤也不會讓它們離線。該頁籤獨立儲存：**儲存**按鈕只寫入這份清單，未儲存的修改不會混入頁面級儲存，頁籤上的圓點表示有未儲存變更。**檢測**直接依表單內容驗證並啟動一台伺服器而無需先儲存（結果列出可用工具或失敗原因）；已儲存的伺服器可以就地**重新啟動**，狀態徽標跟隨管理器的即時狀態。名稱需符合 `[A-Za-z0-9_-]{1,32}`；若儲存時清單已被他處修改，會提示衝突並顯示目前清單，而不會直接覆寫。

頁籤頂端是**本 profile 宣告的全部 MCP 伺服器清單**——管理器設定、`@deepseek-ai/dsh-mcp-manager/server` 行與外掛註冊的伺服器——並顯示各自來源與即時狀態。設定條目可在行內停用、用行內表單編輯或刪除；每次修改都即時單獨儲存，走同一套衝突圍欄。伺服器行可在此編輯，但停用需透過該行自身的 `disabled` 欄位，且只有 profile 自己插入的行才能刪除；外掛註冊的伺服器在此唯讀（可檢測與重新啟動，條目須在所屬外掛的設定處管理）。**新伺服器在區塊下方的表單中新增**：新卡片在儲存前留在下方，儲存後移入上方清單，之後在上方編輯。已連線或最近一次檢測通過的伺服器在名稱後帶綠色勾號，失敗或異常的帶紅色驚嘆號；**重新掃描**會立即重讀清單，並在按鈕旁提示成功或失敗。

## 自動上下文裁剪

長對話也能保持便宜：已被消化掉的對話區間會被折疊成緊湊的確定性摘要——全自動完成，且不破壞服務商提示詞快取。在閒置邊界上，裁剪引擎（`host/context-trim/`）挑出值得折疊的區間，由 side model 寫出摘要（僅在緊急壓力下才改走無 side model 呼叫的機械折疊），並把 fold 提交進該對話的折疊狀態。此後每個出站請求都從該狀態重建——摘要塊頂替被折疊的區間，活動尾部原樣保留。儲存的對話從不被改寫，也絕不在串流過程中動手。

自動化層級（`trimMode`）：

- **`off`**——只測量：用量與快取命中取樣照常執行；無橫幅、無折疊。
- **`advisory`**——對話模型自己折疊：向其暴露 `ctx_trim_fold` 與 `ctx_trim_status` 工具和協定頭。對話壓力達到有效視窗的 `trimAdvisoryPercent` 時，引擎將一次性固定摺疊提醒作為 `user/message` 後綴追加到即時對話 surface 尾端（不修改本次派發的 system 頭）——升級到 critical 立即重發，壓力回落到線下後清除。壓力到達臨界線時，引擎自身會執行一次機械救援摺疊（90 秒冷卻，`trimCriticalRelief` = 開）。
- **`auto`**（預設）——以上全部，外加閒置邊界上的自動摺疊，分四級：增長閘門（自上次摺疊後的低谷起算的增長 > `trimGrowthTokens`——該錨點保證高位摺疊後閘門依然有效——且連續可壓縮增量 ≥ `trimIncrementTokens`）、預算線（`trimBudgetEnabled`，預設開啟：min(池預算, 目前 × `compressBudgetRatio`) 的絕對上限，介於壓力與增長之間、與增長閘門共享增量下限，接住已提交 fold 留在預算之上的視圖）、壓力級（上下文視窗的 `trimPressurePercent`）、緊急級（`trimEmergencyPercent`——帶獨立冷卻的機械摺疊）。

核心鍵如下——完整鍵集（另有 `trimAdvisoryRepeatMs`、`trimLadderEnabled` 與 ladder 閾值、`trimBudgetEnabled`、`compressBudgetRatio`、`trimProtectTaskIntent`）位於 設定 → dsh-switchman；預設值出自 `host/config.js`：

| 鍵 | 預設值 | 含義 |
| --- | --- | --- |
| `trimEnabled` | `true` | 總開關。關閉後折疊與度量全部停用（監聽器退化為純透傳）。 |
| `trimMode` | `auto` | `off` 只測量 / `advisory` 模型自折 / `auto` 系統自動折。 |
| `trimGrowthTokens` | `22500` | 增長閘門：出站 view 自上次 fold 以來增長到該值即觸發折疊。 |
| `trimIncrementTokens` | `55000` | 閘門搭檔：連續可壓縮增量也須達到該規模。 |
| `trimPressurePercent` | `45` | 壓力級：view 用量達到上下文視窗該百分比即折疊。 |
| `trimEmergencyPercent` | `90` | 緊急級：到該百分比強制機械折疊（無 side model 呼叫）。 |
| `trimAdvisoryPercent` | `50` | advisory 提醒線：壓力達到有效視窗的該百分比時，引擎提醒模型立即用 `ctx_trim_fold` 摺疊（僅 advisory 模式）。 |
| `trimAdvisoryCriticalPercent` | `80` | critical 提醒線：跨入該檔立即重發提醒（檔位變化），且 critical 檔每 45 秒重發一次，而非 120 秒的 `trimAdvisoryRepeatMs` 同檔節流。 |
| `trimWindowTokens` | `0` | 視窗上限：壓力與緊急檔按 min(模型視窗, 上限) 計算。`0` = 跟隨 `wmForceTokens`。 |
| `trimCriticalRelief` | `true` | advisory 臨界紓緩：到達 critical 線時引擎自行執行一次機械（緊急檔式）摺疊，90 秒冷卻。 |
| — | — | trim 百分比與輸入框旁的上下文面板不可直接比較：trim 按最近一次實付 prompt（max(view, wire)）除以有效視窗（含上限）計算，面板顯示的是計量器對下一次 prompt 的預測值除以模型全視窗。 |
| `trimProtectedTail` | `6` | 最後 N 則訊息永不折疊。 |
| `trimMaxFoldsPerHour` | `30` | 每滾動小時 side model 折疊的節奏上限（緊急級豁免）。 |
| `trimSideModel` | 未設定 | 寫摘要的 side model 路由。留空 = 跟隨對話目前 provider/model，不繼承呼叫的 effort；ladder distillation 也使用此路由。摘要 effort 可獨立手動固定；未固定時依模型 metadata 建議最低啟用的 reasoning 層級，僅有開/關選項時選 off。不支援 reasoning 或 metadata 不可用時不傳 effort，沿用模型/配接器預設行為。 |
| `trimFoldFallbackModel` | 未設定 | 摘要 side model 失敗時摺疊改用的重試路由；壓力檔仍失敗則退回機械摺疊。留空 = 無備援。手動選擇的折疊備援模型可獨立固定 effort；未設定時依與摘要模型相同的模型 metadata 規則建議，metadata 缺失則使用該模型預設值。盡量選擇冷卻、風控與並行餘量充足的路由。 |
| `trimStateDir` | 未設定 | 折疊狀態目錄覆蓋。留空 = `<dshHome>/.dsh-switchman/state/trim/`。 |
| `surfaceFold` | `true` | 把已提交的 fold 送上對話表面（shadow-price 計量事件 + `surfaceOp` replace 事件對）。關閉則維持僅拼接的 view。 |

**觸發路徑。** 級別檢查在閒置邊界上執行；在閒置狀態事件不可達的宿主上，兜底改為在每次模型串流完成後也檢查一次（每個對話節流為每 60 秒至多評估一次）。每個決策——fold 與 no-op 皆然——都會作為一行帶時間戳的 `key=value` 附加進裁剪狀態目錄（見 `trimStateDir`）下的 `decisions.log`，為 fold 留下離線稽核軌跡；列詞彙（`view-applied`、fold 決策/結果列、`surface-replace`、`surface-replace skipped reason=…`）收錄於 [docs/context-trim.md](./docs/context-trim.md)。

**線上真值與穩態。** 決策列攜帶 `view=<n>`，回應落地後還會帶上 `wire=<n>`——真實的廠商提示詞（未快取輸入 + 快取讀取 + 快取寫入，從串流的 usage 事件取樣得到）。view 估算只統計 messages 陣列，而且總是比線上讀數小一個固定額外開銷（實測 ≈ 17.3k：系統提示詞 + 工具 schema + persona），所以壓力級與緊急級按 `max(view, wire)` 評估，只有 `wire` 才是提示詞大小的讀數。150k 視窗下，實測鋸齒波（真實對話、預設值）在每次 fold 剛結束時線上 ≈ 40–44k ↔ 下次 fold 時 64–97.5k（佔視窗的 ≈27%–65%），每 ~25k 原始增長摺疊一次，上限由壓力級而非視窗釘在 97.5k。若 `view` 持續攀升卻從不出現 `surface-replace` 列，就去讀跳過列（`incomplete-seqs`、`no-service`、`compaction-lock`）。

**宿主壓縮紀元。** fold 引用錨定在訊息 id 與內容雜湊上，因此宿主自身的壓縮一旦替換了重發歷史，整本帳就會同時老化：所有塊都無法定位，view 靜默回退為原始歷史（fail-open——決策日誌會記錄 `view-applied applied=0`），外掛在下一次請求時把增長基線重錨到壓縮後的視圖。宿主壓縮因此是兜底的裁剪層，外掛 fold 負責單一宿主紀元內的細粒度工作。 部分派發改用完全凍結的請求陣列或選項物件（目前的 agent loop 會深凍結裝配好的請求）；對這類派發，`injectView` 會在決策日誌裡報告結果：`nothing-to-apply`（沒有定位到 fold 塊——原始歷史本身就是 view）、`in-place`/`swapped`（fold view 已隨請求送出）或 `none`（fold 存在但凍結的派發帶不動它——線上送出原始歷史）。**Surface replace 是可用時的發送路徑**（`surfaceFold`，預設開啟）：在序列的 `agent/turn-stopping` 邊界外加一次閒置清掃，外掛追加宿主風格的 shadow-price 計量事件與一條攜帶 `surfaceOp {op:'replace', startSeq, endSeq}` 的 `user/message` 替換事件，`sourceEventSeqs` 覆蓋被遮蔽的每個表面節點——與宿主自身壓縮用的是同一機制——已提交的 fold 由此從源頭直達線上，凍結派發也不例外。當某對話近期派發都記錄 `none` 時，外掛把 view 當作僅供計量：水位改用服務商上報的計數（force 檔與自動交接照常運作）。fold 只有在 surface 管道也不可用時才暫停——依據的是持久的能力探測（有存活對話暴露 `append`/`surface.nodes`、且沒有未關閉的壓縮鎖），而非近期時間窗，因此重啟不再把引擎凍住。只有當該對話從未成功發出過任何 surface 替換時，裁剪橫幅才以 `wire=raw` 標記該行；已發出過區塊的對話在重啟之後保持安靜。沒有 surface 機制的宿主（或開關關閉時）保持的正是這套舊行為。

**fold 如何保住快取命中。** 每次 fold 都要為前綴重付一次；目標是攤銷成本，不是滿分命中率。引擎守住快取契約：fold 只附加——frontier 只前進，凍結區永不再改；view 由（歷史, 折疊狀態）確定性重建，因此兩次 fold 之間序列化前綴位元組不變，服務商快取持續命中；fold 邊界絕不把 assistant 的 tool-call 與其 tool 結果拆開；最後 `trimProtectedTail` 則訊息豁免；一切皆 fail-open——內部出錯退化為透傳，絕不產生壞請求。

**壓縮仲裁（1.11.16 起移除）。** 預設層的 `auto: false` 仲裁曾用來關停 DSH 的自動壓縮，讓裁剪引擎成為唯一語義裁剪器。1.11.16 起 bundle 不再做任何預設修改，DSH 的自動壓縮（步間壓力線、溢出重試、切換模型時的壓縮）恢復為出廠兜底，位於裁剪層更早、確定性的摺疊梯隊之後；裁剪層已內建對宿主壓縮 epoch 的防禦（壓縮後重錨基線，壓縮鎖開啟期間暫停摺疊）。手動 `/compact` 照常可用，force 級交接（借用的正是這條手動路徑）不受影響。

**階梯（v1.11）：T1/T2/T3 分層摺疊。** 每次對原始區間的 fold 都產生一個 T1 區塊。當 T1 摘要本身累積到一定規模（≥3 個區塊、摘要質量 ≥8000 token），引擎會把它們蒸餾成「一個」T2 區塊；T2 再以同樣方式凝縮成 T3——已摺疊的底部不再隨每次 fold 增長，因此長達一個月的對話也不會持續向上漂移。被消化掉的區塊會停用（絕不刪除），所以覆蓋範圍仍可表達、帳本仍可檢查。蒸餾走同一個 side model，有獨立的 120 秒節奏，並以質量閘門保持稀少（每次蒸餾都會從其錨點起改寫線上內容——質量閘門就是刻意讓這項成本保持稀少）。

**不向模型洩露。** 引擎絕不向對話模型透露水位、填充百分比、視窗大小或增長數字——判斷始終植根於任務（被告知「你已到 20%」的模型會錨定在「看起來還健康」上而拒絕摺疊）。模型「可以」按需查看的是 `ctx_trim_status`：帶真實大小的具體可壓縮區間。所有計量都存在於 `decisions.log` 與設定頁徽章——人類通道。advisory 模式的壓力提醒是刻意的例外：在 `advisory` 模式下由模型主導摺疊，因此引擎確實會透過明確的指令通道告知它壓力與摺疊線。

**fork 繼承。** 被 fork 的對話（子代理 fork）按 copy-on-fork 繼承父對話的折疊狀態——但僅當父狀態存在且子對話歷史確實能解析到父 frontier；否則子對話從乾淨狀態起步。每個子對話只繼承一次，跨重啟冪等。

**水位讀的是 view。** 水位橫幅報的是出站 view 的 token 數（折疊後模型真正看到的部分），不再是儲存側計數，重度折疊的對話因此不會再把水位釘死在 hard 級。

## 運作原理

- Host 半（`index.js` + `host/`）注入位元組恆定的系統提示詞段（語言 / 泳道 / 水位協定 / 團隊），即時水位線改走尾部 runtime-context 快照通道（只附加、不改寫提示詞頭部，廠商 prompt cache 不受影響）、讀取預算與 enforce 雙閘、四個斜線指令（ctx 三件套 + `/vision`）。設定儲存後下一輪提示詞組裝即生效，無須重新啟動。在 PTC 對話（程式化工具呼叫）中，PTC 守衛會作為最後一節渲染，重申每個被點名的工具都必須在 `run_code` 程式內呼叫（`await tools.name(args)`）；當規程或技能目錄直接點名工具時，`unknown tool` 拒絕因此變得罕見得多（提示詞層面的緩解，而非硬性保證）。
- Client 半（`client.js`）渲染設定頁、對話標頭的 ⚡ 徽章與 ◇ 模型標識、交接進行中的動態提示；設定快照經 Host 路由家族讀寫。
- 首頁側邊欄的「Switchman 調度中心」入口，點一下即以中央面板開啟同一設定頁；原設定入口保留。
- `cordis.patch.yml` 自 1.11.16 起只保留 insert 行：bundle 不再修改任何出廠預設——自優先規程於執行期以靜態 system-prompt section（`switchman:doctrine`，order 10200，即原 persona suffix 所在槽位）注入到每個工作階段（自訂預設同樣生效），DSH 預設升級不可能再破壞工作階段建立。Agent Teams 工具本體來自出廠 bundle，開啟團隊模式時自動啟用。

## 維護須知

- 1.11.16 起 DSH 升級後無需再做任何同步：bundle 攜帶零預設覆蓋，出廠預設的變化不可能影響它（1.11.16 之前「每次預設變化都要重新同步複刻的外掛清單」的維護負擔隨之退役）。
- 協定行（全部 `[SWITCHMAN:*]` 標籤：LANG、POOLS、POOLS-FEEDBACK、POOLS-DIFF、WATERMARK、TEAMS、CONSTRAINTS、SKILLS、TRIM、PTC、PTC-LEDGER、VISION、HANDOVER、HANDOVER-REFRESH）刻意保持英文且位元組穩定——不要在地化。
- `npm pack --dry-run` 應保持稽核過的形態（89 個檔案 / 打包後 ~771 kB，解壓後 ~2.4 MB，1.16.0 時點）。`docs/` 不進包（未列入 `package.json files`）；而全部 11 個 README 檔案（英文加上 10 份 `README.*` 譯本）一律由 npm 隨包發佈。
- **零執行期依賴——硬性不變量。** 宿主側套件（`@deepseek-ai/schemastery`、cordis 等）只允許宣告為 `peerDependencies`，由執行中的 DSH 用它自己的副本滿足。一般 `dependencies` 會被實際安裝進 profile 工作區（`<profile>/node_modules/…`），從而對同處 profile 的其他外掛遮蔽宿主副本——1.7.0 把 schemastery 宣告為一般依賴時，正是這個機制讓 dshmarket 外掛市集崩潰（一個行程裡出現兩份 schemastery，市集產生的 schema 與宿主不再同類）。`scripts/validate.mjs` 會在 `dependencies` 再次出現時直接失敗；因此安裝、升級、解除安裝 dsh-switchman 都不會再影響 dshmarket 或任何其他社群套件在執行期解析到的模組。

## 致謝

分層摺疊設計（T1/T2/T3）的靈感來自 [billion-context](https://github.com/ranxianglei/billion-context)——感謝開源這個想法。

## 下載量

自首次發布以來的 npm 累計下載量 — 資料來自官方 [npm downloads API](https://api.npmjs.org/)，由 GitHub Actions 每日自動重繪（[圖表腳本](scripts/downloads-chart.mjs)）：

![dsh-switchman 的 npm 累計下載量](docs/assets/downloads.svg)

## License

MIT

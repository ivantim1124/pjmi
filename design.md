# Design — PJMI 2026 系統

PJMI 生態系（`pjmi.dpdns.org`、`school.`、`seating.`、`tools.`、`competitions.`、`englishword.`）共用的視覺規範。2026-12 起取代舊的「Editorial Studio」米色紙張與朱紅配色。新頁面或改版前先讀這份檔案；各子站複製色票到自己的 CSS，不互相引用檔案。

## 原則
- 清楚、安靜、可讀。資訊優先，裝飾為零。
- 同一組色票、字體、圓角與間距，讓六個站看起來是同一個社團。
- 功能不因改版變動：運算、API、表單欄位與列印版面維持原樣。

## 色票（淺深色跟隨系統）
所有顏色都用 `tokens.css` 的語意 token，**不寫死色碼**；深色以 `@media screen and (prefers-color-scheme: dark)` 覆寫，列印一律淺色。

| Token | 淺色 | 深色 | 用途 |
| --- | --- | --- | --- |
| `--bg` | `#f5f5f7` | `#0b0b0e` | 頁面底色 |
| `--surface` | `#ffffff` | `#17171c` | 卡片、面板、輸入框 |
| `--surface-2` | `#fafafc` | `#1f1f26` | 表頭、次要區塊 |
| `--ink` | `#1d1d1f` | `#f5f5f7` | 主要文字 |
| `--ink-2` | `#424245` | `#c8c8d0` | 次要文字 |
| `--muted` | `#6e6e73` | `#9a9aa4` | 說明、時間、網址 |
| `--line` / `--line-strong` | `#e3e3e8` / `#c9c9d1` | `#2a2a33` / `#3b3b46` | 邊框 |
| `--brand` | `#3550e0` | `#8da2ff` | 主色：主按鈕、連結、焦點 |
| `--brand-hover` | `#2840c2` | `#aebcff` | 主色 hover／active |
| `--brand-soft` | `#e9edff` | `#1c2347` | 圖示底、選取狀態 |
| `--danger` / `--warn` / `--ok` | `#c4261d` / `#a85b00` / `#16794a` | `#ff7b72` / `#ffb35c` / `#5fd394` | 錯誤／提醒／成功（各有 `-soft` 淺底） |

主色改為靛藍，取代舊的青綠。主色使用面積應小於版面 10%。狀態標籤使用低飽和淺底。共用元件寫法見 `design-kit.css`。

## 字體
- 內文與標題：`"Noto Sans TC", "PingFang TC", "Microsoft JhengHei", system-ui, sans-serif`，標題 `700`，內文 `400`／`500`。
- 數字、座號、網址、計時器：`"JetBrains Mono", ui-monospace, monospace` 並 `font-variant-numeric: tabular-nums`。
- 不使用襯線標題、不使用斜體標題。
- 字級：內文 16px（最小 14px）；標題 `clamp()` 縮放；行高內文 1.6。

## 形狀與間距
- 間距採 4px 倍數：4、8、12、16、24、32、48、64。
- 卡片圓角 `20px`；按鈕與輸入框圓角 `12px`；膠囊與標籤 `999px`。
- 邊框 1px `--line`；陰影僅用於 hover 的卡片（`0 1px 2px` + 柔和外陰影）。
- 觸控目標最小 `44px`。

## 元件
- **頂部列**：半透明材質 sticky（`--nav-bg` + `backdrop-filter`），捲動後才出現細底線，左側品牌（`PJMI` 方塊 + 「鎮高機研」+ 頁面名稱），右側返回主站。
- **主按鈕**：`--brand` 底、白字，`min-height: 44px`。
- **次按鈕**：`--surface` 底、`--line-strong` 邊框、`--ink` 字。
- **輸入框**：白底、`--line-strong` 邊框，focus 時 2px `--focus` 外框。
- **卡片**：白底、1px 邊框、12px 圓角；hover 僅加深邊框與微陰影。
- **表格**：表頭 `--surface-2`，數字靠右並使用等寬字體。
- **頁尾**：一行細字，含版權與瀏覽統計。

## 互動
- 小回饋 `160ms`、`cubic-bezier(0.2, 0.7, 0.2, 1)`；大型位移用 `--spring` `cubic-bezier(0.32, 0.72, 0, 1)`（不回彈）。
- Hover 效果只在 `@media (hover: hover) and (pointer: fine)` 內生效。
- 按下回饋：`transform: translateY(1px)`。
- `:focus-visible` 使用 2px `--focus` 外框，不做過渡。
- `prefers-reduced-motion: reduce` 時關閉位移與動畫。

## 版面與斷點
- 內容最大寬 `1120px`（主站）；工具型頁面可用左側清單加右側面板。
- 斷點：`560px`（兩欄）、`900px`（三欄）。手機單欄，最小支援 `360px`。
- 座位圖等寬內容在手機上橫向捲動，不破版。

## 列印
- A4 座位表、名條、存證信函與收據必須保留 `@media print` 版面，列印時隱藏導覽與按鈕。

## 禁止
- 漸層色塊、紫色漸層、裝飾用 emoji、霓虹陰影。玻璃材質只用於頂部選單與下拉面板（`backdrop-filter`）。
- 舊的米色紙張底、朱紅主色、舊青綠主色、Newsreader 襯線標題。
- 為了外觀放寬 CSP 或加入 inline script／inline style。
- 新增 Google Fonts 以外的外部字型或 CDN。

## 各站與語氣
| 站 | 版型 |
| --- | --- |
| 主站 `pjmi.dpdns.org` | 採 Apple 式設計：頂部固定選單（半透明材質；桌機碰到分類會展開下拉選單並顯示該分類站台，手機為自頂端滑下的選單；底部有閱讀進度線）+ 置中大字首屏（搜尋、四個常用入口）+ 數字概況 + 依用途分四組的大圓角卡片目錄（小工具箱為便當盒大卡片，內含工具直達連結）。搜尋可輸入站台、工具或細項名稱，Enter 直接跳到對應位置。支援系統深色模式。動畫使用臨界阻尼的 `cubic-bezier(0.32, 0.72, 0, 1)`，按下即時縮放回饋，捲動進場用 CSS `animation-timeline: view()`，並完整支援 `prefers-reduced-motion`／`reduced-transparency`／`contrast`。所有站台共用同一套 token、頂部選單材質與動態 |
| 成績計算室 `school.` | 單欄表單 + 結果面板 |
| 座位安排 `seating.` | 操作列 + 教室座位格 + 名單側欄 |
| 小工具箱 `tools.` | 工具清單 + 工具面板 |
| 比賽專區 `competitions.` | 狀態分段篩選 + 比賽卡片列表 |
| 單字練習 `englishword.` | 獨立子專案，維持既有設計 |

文案使用繁體中文，語氣直接、不加形容詞包裝。按鈕文字使用動詞（「開啟招生系統」「回到主頁」）。

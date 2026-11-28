# PJMI 小工具箱 (`tools.pjmi.dpdns.org`)

獨立部署於 Cloudflare Worker + Static Assets 的瀏覽器本機工具組，所有運算皆於使用者裝置內執行，不上傳檔案或文字至伺服器。

## 內建工具
1. **PDF 壓縮**（`#pdf`）：透過本機 `pdfjs-dist` 與 `pdf-lib` 重新渲染與壓縮影像。
2. **計時器**（`#timer`）：時／分／秒倒數、常用預設時間與提示音。
3. **碼錶**（`#stopwatch`）：毫秒級分圈（Lap）計時與最快／最慢圈標記。
4. **蕃茄鐘**（`#pomodoro`）：專注／短休息／長休息階段切換與本機累積紀錄。
5. **文字計數**（`#text-counter`）：字元、中文、英文單詞、UTF-8 位元組、預估閱讀時間與文字清理工具。
6. **存證信函產生器**（`#legal-letter`）：中華郵政標準每頁 20 格 × 10 列自動分頁排版與 A4 列印。
7. **收據產生器**（`#receipt`）：免用統一發票／社團收據產生，含新台幣國字大寫轉換與單雙聯列印。
8. **QR Code 產生器**（`#qrcode`）：支援網址文字、Wi-Fi、Email、電話，匯出 PNG／SVG。

## 本機建置與部署

```bash
cd tools-worker
npm install
npm test
npm run build
npx wrangler deploy
```

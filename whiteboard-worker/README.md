# PJMI 共享白板

正式網址：<https://whiteboard.pjmi.dpdns.org>

匿名使用者共用同一張白板。已完成的筆跡以 Durable Object SQLite 儲存，線上人數依目前 WebSocket 連線即時更新。

畫布把筆跡分段索引，只載入目前視野附近的歷史筆畫。歷史畫面在背景 Worker 上分層繪製，裝置不支援 OffscreenCanvas 時使用分時主執行緒備援。渲染品質可選自動、高畫質或省電。

## 本機預覽

    ../tools-worker/node_modules/.bin/wrangler dev --local

## 部署

在此目錄執行：

    ../tools-worker/node_modules/.bin/wrangler deploy

Wrangler 設定會將 Worker 部署至 whiteboard.pjmi.dpdns.org，並建立 SQLite Durable Object 資料庫。筆跡存在該 Durable Object，重新部署不會清除白板內容。

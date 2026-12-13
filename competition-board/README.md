# PJMI 比賽看板

這是一個獨立的 Astro 子專案，公開頁面與管理介面部署到 Cloudflare Pages，資料存放在 Cloudflare D1。

Google 試算表的管理者連線檢查入口已預備；正式環境狀態請以管理頁為準。比賽內容仍保留在 D1，正式網域的瀏覽計數由網路防護 Worker 提供；Script 與設定請看 [`設定指南`](../integrations/google-sheets/設定指南.md)。

## 建議網址

- 公開看板：`https://competitions.pjmi.dpdns.org/`
- 管理介面：`https://competitions.pjmi.dpdns.org/admin/`

「比賽看板」是中文顯示名稱；DNS 子網域使用 `competitions`，比較容易輸入、分享，也避免 IDN/Punycode 在不同裝置上顯示不一致。

## Cloudflare 設定順序

1. 在 Cloudflare Workers & Pages 建立 Pages 專案，連結 GitHub `ivantim1124/pjmi`。
2. Root directory 必須設為 `competition-board`，Build command 設為 `npm install && npm run build`。
3. Build output directory 設為 `dist`。不能只在指令中 `cd` 而保持根目錄空白，否則 Pages 自動部署可能漏掉專案的 `functions/`，導致管理 API 回傳 404。
4. Pages 專案完成第一次部署後，在 Custom domains 加入 `competitions.pjmi.dpdns.org`。
5. 在 DNS 建立 `competitions` 的 CNAME，指向 Cloudflare Pages 提供的 `*.pages.dev` 網址。
6. 建立 D1：

   ```bash
   cd competition-board
   npx wrangler login
   npx wrangler d1 create pjmi-competitions
   ```

   把指令回傳的 `database_id` 填入 `wrangler.toml`，取代 `REPLACE_WITH_D1_DATABASE_ID`。

7. 初始化資料表：

   ```bash
   npx wrangler d1 execute pjmi-competitions --remote --file=./schema.sql
   ```

   每次 `schema.sql` 增加新的 `CREATE TABLE IF NOT EXISTS` 或索引後，都可以安全地重新執行同一條指令。登入限速功能需要 `admin_login_attempts` 資料表；若尚未手動執行，新版 Pages Function 也會在首次登入時以 `IF NOT EXISTS` 自動建立，不會修改既有比賽資料。

8. 在 Pages 專案的 Settings → Variables and Secrets → Production 加入兩個加密變數：
   - `ADMIN_PASSWORD`：你自行設定的管理密碼。
   - `ADMIN_SESSION_SECRET`：長且隨機的登入工作階段密鑰，可用 `openssl rand -hex 32` 產生。

   這兩個值不要提交到 GitHub，也不要貼在公開訊息中。儲存後重新部署 Pages 專案。

管理頁會顯示密碼登入畫面；只有登入成功的工作階段可以讀取、新增、編輯或刪除資料。公開看板不需要登入，也不需要 Cloudflare Zero Trust。

## 座位安排

座位安排已移至獨立 Cloudflare Worker 專案 [`../seating-worker`](../seating-worker/README.md)，不再由這個比賽看板 Pages 專案提供頁面、導覽或 API。PJMI 主站仍保留「座位安排」快速連結。

## 本機預覽

```bash
npm install
npm run dev
```

Astro 頁面可以直接預覽；正式環境的資料來自 Cloudflare D1，管理 API 需要 Pages Functions、D1 與兩個登入變數都設定完成。

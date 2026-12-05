# 成績計算室

`school.pjmi.dpdns.org` 使用 Cloudflare Worker Static Assets，沿用小工具箱的網路防護。所有分數在瀏覽器本機計算，不儲存或上傳。及格門檻預設 60 分，可自行修改；對照分數向上取至小數第二位。

部署：`cd school-worker && ../tools-worker/node_modules/.bin/wrangler deploy`。

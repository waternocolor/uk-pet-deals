# UK Pet Deals (`uk-pet-deals`) V1

英國犬貓高齡照護與機能保健品特價監控系統（TypeScript + SQLite + Telegram + 靜態網頁輸出）。

## 設計與英國合規原則
- **零暴力爬蟲**：嚴格遵守英國合規與平台條款，不對 Amazon UK 進行未經授權的網頁爬蟲。V1 採用可插拔的 `PriceCollector` 介面，內建安全的 `SafeMockCollector` 與授權夥伴 JSON Feed 轉接器（日後可無縫對接 Awin UK Product Datafeed 或官方 PA-API）。
- **真實單位成本比價**：自動換算 `unit_price_gbp = price_gbp / pack_size`（如 `£/錠`、`£/kg`、`£/包`），防止縮水式假特價。
- **英國 ASA / CAP 揭露與獸醫免責**：每則推播與靜態頁面均固定附加 `#ad | Contains affiliate links. 價格與庫存以商家頁面為準。` 與獸醫諮詢提醒。
- **無痛降級啟動**：未設定 `AI_API_KEY` 時自動降級為純規則結構化短評；支援 `--dry-run` 在未填寫 Telegram Token 時完整驗證流程。

## 快速啟動

```bash
# 1. 型別檢查
npx tsc --noEmit

# 2. 建立 SQLite 資料庫並寫入 15 款英國高齡犬貓照護商品與 30 天歷史價格
npx tsx src/seed.ts

# 3. Dry-run 驗證完整流程（不實際發送 Telegram，於終端機印出推播內容並生成 docs/index.html）
npx tsx src/index.ts --dry-run

# 4. 正式推播（請先複製 .env.example 為 .env 並填入 TELEGRAM_BOT_TOKEN 與 TELEGRAM_CHAT_ID）
npx tsx src/index.ts
```

## 免費部署靜態清單（`docs/index.html`）
- **GitHub Pages**：在 GitHub Repository → `Settings` → `Pages`，將 Build Source 設為 `Deploy from a branch` → `main` 分支的 `/docs` 資料夾即可上線。
- **Cloudflare Pages**：連結儲存庫後，將 Build output directory 設為 `docs` 即可自動發布。

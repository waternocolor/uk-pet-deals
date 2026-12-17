import Database from 'better-sqlite3';
import fs from 'node:fs';
import path from 'node:path';
import {
  formatUnitPrice,
  speciesLabel,
  UK_AFFILIATE_DISCLOSURE,
  VET_SAFETY_REMINDER_GENERAL,
} from './analyzer.js';
import {
  calculateUnitPrice,
  DB_PATH,
  PriceHistoryRow,
  ProductRow,
  PROJECT_ROOT,
  roundGbp,
} from './db.js';

export const DOCS_DIR = path.join(PROJECT_ROOT, 'docs');
export const OUTPUT_HTML_PATH = path.join(DOCS_DIR, 'index.html');

interface SiteDealCard {
  product: ProductRow;
  dealPriceGbp: number;
  dealUnitPriceGbp: number;
  avg30dPriceGbp: number;
  avg30dUnitPriceGbp: number;
  savingsGbp: number;
  discountPct: number;
  packSize: number;
  packUnit: string;
  recordedAt: string;
  isCurrentlyActive: boolean;
}

function escapeHtml(raw: string): string {
  return raw
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

/**
 * Opens SQLite in strict READONLY mode and queries valid deals (>= 15% below 30-day average)
 * observed within the last 30 days, generating a mobile-friendly static page at `docs/index.html`.
 */
export function exportStaticSite(
  dbPath: string = DB_PATH,
  outputPath: string = OUTPUT_HTML_PATH,
  minDiscountPct = 15
): { dealCount: number; outputPath: string } {
  if (!fs.existsSync(dbPath)) {
    throw new Error(`找不到資料庫檔案：${dbPath}，請先執行 npx tsx src/seed.ts`);
  }

  const roDb = new Database(dbPath, { readonly: true, fileMustExist: true });

  try {
    const products = roDb
      .prepare<[], ProductRow>('SELECT * FROM products ORDER BY category, name')
      .all();

    const history30dStmt = roDb.prepare<[string, string], PriceHistoryRow>(`
      SELECT *
      FROM price_history
      WHERE product_id = ?
        AND recorded_at >= ?
        AND in_stock = 1
      ORDER BY recorded_at ASC, id ASC
    `);

    const now = new Date();
    const cutoff30dIso = new Date(now.getTime() - 30 * 24 * 60 * 60 * 1000).toISOString();
    const cards: SiteDealCard[] = [];

    for (const product of products) {
      const rows = history30dStmt.all(product.id, cutoff30dIso);
      if (rows.length < 2) continue;

      const latest = rows[rows.length - 1];

      // Find lowest valid in-stock unit price observed in the past 30 days
      let bestRow = latest;
      for (const r of rows) {
        const rUnit = calculateUnitPrice(r.price_gbp, r.pack_size);
        const bestUnit = calculateUnitPrice(bestRow.price_gbp, bestRow.pack_size);
        if (rUnit <= bestUnit) {
          bestRow = r;
        }
      }

      // Baseline 30-day average excluding the deal snapshot
      const baselineRows = rows.filter((r) => r.id !== bestRow.id);
      if (baselineRows.length === 0) continue;

      let sumPrice = 0;
      let sumUnit = 0;
      for (const r of baselineRows) {
        sumPrice += r.price_gbp;
        sumUnit += calculateUnitPrice(r.price_gbp, r.pack_size);
      }

      const avgPrice = roundGbp(sumPrice / baselineRows.length, 2);
      const avgUnit = roundGbp(sumUnit / baselineRows.length, 4);
      const dealUnit = calculateUnitPrice(bestRow.price_gbp, bestRow.pack_size);

      const unitDiscountPct = roundGbp(((avgUnit - dealUnit) / avgUnit) * 100, 1);
      const totalDiscountPct = roundGbp(((avgPrice - bestRow.price_gbp) / avgPrice) * 100, 1);

      if (Math.min(unitDiscountPct, totalDiscountPct) < minDiscountPct) {
        continue;
      }

      const latestUnit = calculateUnitPrice(latest.price_gbp, latest.pack_size);
      const latestDiscountPct = roundGbp(((avgUnit - latestUnit) / avgUnit) * 100, 1);

      cards.push({
        product,
        dealPriceGbp: roundGbp(bestRow.price_gbp, 2),
        dealUnitPriceGbp: dealUnit,
        avg30dPriceGbp: avgPrice,
        avg30dUnitPriceGbp: avgUnit,
        savingsGbp: roundGbp(avgPrice - bestRow.price_gbp, 2),
        discountPct: unitDiscountPct,
        packSize: bestRow.pack_size,
        packUnit: bestRow.pack_unit,
        recordedAt: bestRow.recorded_at,
        isCurrentlyActive: latestDiscountPct >= minDiscountPct,
      });
    }

    cards.sort((a, b) => b.discountPct - a.discountPct);

    const html = renderHtml(cards, now);
    const outDir = path.dirname(outputPath);
    if (!fs.existsSync(outDir)) {
      fs.mkdirSync(outDir, { recursive: true });
    }
    fs.writeFileSync(outputPath, html, 'utf8');

    return { dealCount: cards.length, outputPath };
  } finally {
    roDb.close();
  }
}

function renderHtml(cards: SiteDealCard[], generatedAt: Date): string {
  const generatedStr = generatedAt.toISOString().replace('T', ' ').slice(0, 16) + ' UTC';
  const categories = Array.from(new Set(cards.map((c) => c.product.category)));

  const categoryButtonsHtml = [
    `<button class="chip active" data-filter-cat="all">全部特價 (${cards.length})</button>`,
    ...categories.map(
      (cat) =>
        `<button class="chip" data-filter-cat="${escapeHtml(cat)}">${escapeHtml(cat)}</button>`
    ),
  ].join('\n          ');

  const cardsHtml =
    cards.length === 0
      ? `<div class="empty-state">最近 30 天暫無低於均價 15% 以上的有效特價紀錄。</div>`
      : cards
          .map((c) => {
            const p = c.product;
            const unitNow = formatUnitPrice(c.dealUnitPriceGbp, c.packUnit);
            const unitAvg = formatUnitPrice(c.avg30dUnitPriceGbp, c.packUnit);
            const dateShort = c.recordedAt.slice(0, 10);
            const vetBadge =
              p.is_vet_advised === 1
                ? `<span class="badge badge-vet">🩺 處方／臨床營養配方（須先諮詢獸醫）</span>`
                : '';
            const statusBadge = c.isCurrentlyActive
              ? `<span class="badge badge-live">● 現正特價</span>`
              : `<span class="badge badge-past">近 30 日特價紀錄</span>`;

            return `
        <article class="card" data-cat="${escapeHtml(p.category)}" data-species="${escapeHtml(p.species)}">
          <div class="card-top">
            <div class="badges">
              ${statusBadge}
              <span class="badge badge-cat">${escapeHtml(p.category)}</span>
              <span class="badge badge-species">${escapeHtml(speciesLabel(p.species))}</span>
              ${vetBadge}
            </div>
            <div class="discount-pill">-${c.discountPct.toFixed(1)}%</div>
          </div>

          <h2 class="product-title">${escapeHtml(p.name)}</h2>
          <p class="product-meta">品牌：<strong>${escapeHtml(p.brand)}</strong> ｜ 商家：<strong>${escapeHtml(p.merchant)}</strong> ｜ 規格：<strong>${c.packSize} ${escapeHtml(c.packUnit)}</strong></p>

          <div class="price-box">
            <div class="price-main">
              <span class="price-label">特價總額</span>
              <div class="price-row">
                <span class="price-now">£${c.dealPriceGbp.toFixed(2)}</span>
                <span class="price-avg">30日均價 £${c.avg30dPriceGbp.toFixed(2)}</span>
              </div>
              <span class="price-save">立省 £${c.savingsGbp.toFixed(2)}</span>
            </div>
            <div class="unit-box">
              <span class="price-label">真實單位成本比較</span>
              <span class="unit-now">${escapeHtml(unitNow)}</span>
              <span class="unit-avg">30日平均 ${escapeHtml(unitAvg)}</span>
            </div>
          </div>

          ${p.notes ? `<p class="product-notes">${escapeHtml(p.notes)}</p>` : ''}

          <div class="card-footer">
            <a class="cta-btn" href="${escapeHtml(p.affiliate_url)}" target="_blank" rel="sponsored noopener noreferrer">
              前往 ${escapeHtml(p.merchant)} 查看優惠 (#ad) →
            </a>
            <div class="card-disclosure">
              <span>紀錄日期：${escapeHtml(dateShort)}</span>
              <span>${escapeHtml(UK_AFFILIATE_DISCLOSURE)}</span>
            </div>
          </div>
        </article>`;
          })
          .join('\n');

  return `<!DOCTYPE html>
<html lang="zh-Hant-GB">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>UK Senior Pet Deals｜英國高齡犬貓照護與保健品特價雷達</title>
  <meta name="description" content="追蹤英國常見高齡犬貓關節保健、口腔清潔、腸胃益生菌與處方低敏糧的真實單位成本與近期特價紀錄。" />
  <style>
    :root {
      --bg: #f6f8f7;
      --surface: #ffffff;
      --text: #1c2826;
      --muted: #5a6b68;
      --border: #dfe6e4;
      --brand: #1b6b5a;
      --brand-soft: #e6f3f0;
      --accent: #c84b31;
      --accent-soft: #fdece8;
      --vet-bg: #fff6e5;
      --vet-text: #8a5300;
    }
    * { box-sizing: border-box; }
    body {
      margin: 0;
      font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, "Noto Sans TC", sans-serif;
      background: var(--bg);
      color: var(--text);
      line-height: 1.55;
      -webkit-font-smoothing: antialiased;
    }
    .container {
      max-width: 960px;
      margin: 0 auto;
      padding: 16px;
    }
    .compliance-bar {
      background: #233330;
      color: #eef5f3;
      font-size: 0.82rem;
      padding: 10px 16px;
      text-align: center;
    }
    header {
      padding: 20px 0 12px;
    }
    h1 {
      margin: 0 0 8px;
      font-size: 1.55rem;
      color: #132220;
      letter-spacing: -0.01em;
    }
    .subtitle {
      margin: 0;
      color: var(--muted);
      font-size: 0.95rem;
    }
    .meta-updated {
      margin-top: 6px;
      font-size: 0.8rem;
      color: var(--muted);
    }
    .safety-notice {
      margin: 14px 0 18px;
      padding: 12px 14px;
      background: var(--vet-bg);
      border-left: 4px solid #d98a00;
      border-radius: 8px;
      font-size: 0.86rem;
      color: var(--vet-text);
    }
    .filters {
      display: flex;
      flex-wrap: wrap;
      gap: 8px;
      margin-bottom: 18px;
    }
    .chip {
      border: 1px solid var(--border);
      background: var(--surface);
      color: var(--text);
      padding: 7px 14px;
      border-radius: 999px;
      font-size: 0.86rem;
      cursor: pointer;
      transition: all 0.15s ease;
    }
    .chip.active, .chip:hover {
      background: var(--brand);
      color: #fff;
      border-color: var(--brand);
    }
    .grid {
      display: grid;
      grid-template-columns: 1fr;
      gap: 16px;
    }
    @media (min-width: 720px) {
      .grid {
        grid-template-columns: repeat(2, 1fr);
      }
    }
    .card {
      background: var(--surface);
      border: 1px solid var(--border);
      border-radius: 14px;
      padding: 18px;
      display: flex;
      flex-direction: column;
      box-shadow: 0 2px 8px rgba(19, 34, 32, 0.04);
    }
    .card-top {
      display: flex;
      justify-content: space-between;
      align-items: flex-start;
      gap: 8px;
      margin-bottom: 10px;
    }
    .badges {
      display: flex;
      flex-wrap: wrap;
      gap: 6px;
    }
    .badge {
      font-size: 0.75rem;
      padding: 3px 9px;
      border-radius: 6px;
      font-weight: 600;
    }
    .badge-live { background: var(--brand-soft); color: var(--brand); }
    .badge-past { background: #eef1f0; color: var(--muted); }
    .badge-cat { background: #edf2f7; color: #2d3748; }
    .badge-species { background: #f3effb; color: #553c9a; }
    .badge-vet { background: var(--vet-bg); color: var(--vet-text); }
    .discount-pill {
      background: var(--accent-soft);
      color: var(--accent);
      font-weight: 800;
      font-size: 0.95rem;
      padding: 4px 10px;
      border-radius: 8px;
      white-space: nowrap;
    }
    .product-title {
      margin: 4px 0 6px;
      font-size: 1.08rem;
      line-height: 1.35;
    }
    .product-meta {
      margin: 0 0 12px;
      font-size: 0.84rem;
      color: var(--muted);
    }
    .price-box {
      display: grid;
      grid-template-columns: 1fr 1fr;
      gap: 10px;
      background: #f9fbfa;
      border: 1px solid #e7eeec;
      border-radius: 10px;
      padding: 12px;
      margin-bottom: 12px;
    }
    .price-main, .unit-box {
      display: flex;
      flex-direction: column;
    }
    .unit-box {
      border-left: 1px solid var(--border);
      padding-left: 12px;
    }
    .price-label {
      font-size: 0.74rem;
      color: var(--muted);
      margin-bottom: 2px;
    }
    .price-row {
      display: flex;
      align-items: baseline;
      gap: 6px;
      flex-wrap: wrap;
    }
    .price-now {
      font-size: 1.3rem;
      font-weight: 800;
      color: var(--brand);
    }
    .price-avg {
      font-size: 0.78rem;
      color: var(--muted);
      text-decoration: line-through;
    }
    .price-save {
      font-size: 0.78rem;
      color: var(--accent);
      font-weight: 600;
      margin-top: 2px;
    }
    .unit-now {
      font-size: 1.08rem;
      font-weight: 700;
      color: var(--text);
      margin-top: 2px;
    }
    .unit-avg {
      font-size: 0.78rem;
      color: var(--muted);
      margin-top: 2px;
    }
    .product-notes {
      margin: 0 0 14px;
      font-size: 0.85rem;
      color: #364542;
      flex-grow: 1;
    }
    .card-footer {
      margin-top: auto;
    }
    .cta-btn {
      display: block;
      width: 100%;
      text-align: center;
      background: var(--brand);
      color: #ffffff;
      text-decoration: none;
      font-weight: 600;
      font-size: 0.92rem;
      padding: 10px 14px;
      border-radius: 9px;
      transition: opacity 0.15s ease;
    }
    .cta-btn:hover { opacity: 0.92; }
    .card-disclosure {
      margin-top: 8px;
      display: flex;
      flex-direction: column;
      gap: 2px;
      font-size: 0.73rem;
      color: var(--muted);
    }
    footer {
      margin: 32px 0 20px;
      padding-top: 16px;
      border-top: 1px solid var(--border);
      font-size: 0.8rem;
      color: var(--muted);
    }
    .empty-state {
      padding: 36px;
      text-align: center;
      background: var(--surface);
      border-radius: 12px;
      color: var(--muted);
    }
  </style>
</head>
<body>
  <div class="compliance-bar">
    <strong>UK Affiliate Disclosure:</strong> ${escapeHtml(UK_AFFILIATE_DISCLOSURE)}
  </div>

  <div class="container">
    <header>
      <h1>🐾 英國犬貓高齡照護與機能保健品特價清單</h1>
      <p class="subtitle">自動換算「真實單位成本（£/錠、£/kg、£/g）」，僅收錄低於過去 30 日均價 ≥ 15% 的有效折扣。</p>
      <div class="meta-updated">最後更新時間：${escapeHtml(generatedStr)} ｜ 收錄最近 30 天有效特價：${cards.length} 款</div>
    </header>

    <div class="safety-notice">
      ${escapeHtml(VET_SAFETY_REMINDER_GENERAL)} 標示「處方／臨床營養配方」之商品，僅供已獲註冊獸醫（RCVS Vet）診斷建議之毛孩選購。
    </div>

    <nav class="filters" aria-label="商品分類篩選">
      ${categoryButtonsHtml}
    </nav>

    <main class="grid" id="deal-grid">
      ${cardsHtml}
    </main>

    <footer>
      <p><strong>英國合規與免責聲明（UK ASA / CAP &amp; Veterinary Disclaimer）：</strong></p>
      <p>1. 商業合作揭露：本頁包含聯盟行銷連結（Affiliate Links, 標示為 <code>#ad</code>）。當您點擊連結並完成購買時，本站可能獲得少量推廣分潤，但不會增加您的購買價格。</p>
      <p>2. 價格與庫存準確性：所有英鎊（GBP）報價、規格與單位成本均基於歷史資料自動換算，商家可能隨時調整售價或庫存，請以商家結帳頁面顯示為準。</p>
      <p>3. 非獸醫醫療建議：本站整理之商品資訊僅供日常比價參考，不構成任何獸醫診斷或醫療建議。高齡犬貓若有腎臟、關節、甲狀腺或腸胃等健康狀況，請先諮詢英國註冊獸醫。</p>
    </footer>
  </div>

  <script>
    (function () {
      var buttons = document.querySelectorAll('[data-filter-cat]');
      var cards = document.querySelectorAll('.card');
      buttons.forEach(function (btn) {
        btn.addEventListener('click', function () {
          var target = btn.getAttribute('data-filter-cat');
          buttons.forEach(function (b) { b.classList.remove('active'); });
          btn.classList.add('active');
          cards.forEach(function (card) {
            var match = target === 'all' || card.getAttribute('data-cat') === target;
            card.style.display = match ? 'flex' : 'none';
          });
        });
      });
    })();
  </script>
</body>
</html>
`;
}

// Allow running directly via `npx tsx src/export-site.ts`
const isDirectRun =
  process.argv[1] &&
  import.meta.url.endsWith(process.argv[1].replace(/\\/g, '/').split('/').pop() ?? '');

if (isDirectRun) {
  const { dealCount, outputPath } = exportStaticSite();
  console.log(`🌐 靜態網頁已生成: ${outputPath}（共收錄 ${dealCount} 款最近 30 天有效特價商品）`);
}

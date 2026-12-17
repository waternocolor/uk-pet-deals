import 'dotenv/config';
import { findQualifiedDeals, generateDealSummary } from './analyzer.js';
import {
  AuthorizedJsonFeedCollector,
  ingestCollectedQuotes,
  PriceCollector,
  SafeMockCollector,
} from './collectors.js';
import { closeDb, initDb, ProductRow } from './db.js';
import { exportStaticSite } from './export-site.js';
import { notifyDeals } from './notifier.js';

function resolveCollector(db: ReturnType<typeof initDb>): PriceCollector {
  const partnerFeedUrl = process.env.PARTNER_FEED_URL?.trim();
  if (process.env.COLLECTOR_SOURCE === 'partner-json' && partnerFeedUrl) {
    return new AuthorizedJsonFeedCollector(partnerFeedUrl);
  }
  return new SafeMockCollector(db);
}

async function main(): Promise<void> {
  const dryRun = process.argv.includes('--dry-run');
  const hasAiKey = Boolean(process.env.AI_API_KEY?.trim());

  console.log('🐾 ==============================================================');
  console.log('   UK Senior Pet Care & Supplement Deals Monitor V1 (uk-pet-deals)');
  console.log(`   執行模式: ${dryRun ? 'DRY-RUN（僅印出預計推播內容）' : 'LIVE（實際推播 Telegram）'}`);
  console.log(`   短評引擎: ${hasAiKey ? '輕量 AI 短評（含規則降級保護）' : '純規則結構化模板（未設定 AI_API_KEY，自動無痛降級）'}`);
  console.log('==============================================================\n');

  const db = initDb();
  let shouldCloseWriter = true;

  try {
    const products = db.prepare<[], ProductRow>('SELECT * FROM products ORDER BY id').all();
    if (products.length === 0) {
      throw new Error('資料庫尚無商品資料，請先執行：npx tsx src/seed.ts');
    }

    // Step 1: 更新價格 (Compliant Collector Pipeline)
    const collector = resolveCollector(db);
    console.log(`[1/5] 🔄 更新價格（資料源: ${collector.name}，商品數: ${products.length}）...`);
    const quotes = await collector.collectQuotes(products);
    const ingestStats = ingestCollectedQuotes(db, quotes);
    console.log(
      `      ↳ 採集報價 ${quotes.length} 筆｜新增歷史快照 ${ingestStats.inserted} 筆｜1 小時內同價略過 ${ingestStats.unchangedSkipped} 筆\n`
    );

    // Step 2: 比價篩選與 7 日去重
    console.log('[2/5] 📊 計算真實單位成本（£/單位）並執行 30 日均價比對（門檻 ≥ 15% off & 7 日內未推播）...');
    const report = findQualifiedDeals(db, { minDiscountPct: 15, dedupDays: 7 });
    console.log(
      `      ↳ 評估總數: ${report.totalEvaluated} 款｜未達 15% 降幅: ${report.belowThresholdCount} 款｜7 日去重略過: ${report.dedupSkipped.length} 款｜符合新推播: ${report.qualifiedDeals.length} 款`
    );

    for (const skipped of report.dedupSkipped) {
      console.log(
        `      🔕 [7日去重生效] 略過 ${skipped.product.name} (-${skipped.discountPct.toFixed(1)}%，上次推播於 ${skipped.lastSentAt.slice(0, 10)})`
      );
    }
    console.log('');

    // Step 3: 產出合規短評
    console.log(`[3/5] ✍️ 產出英國合規折扣短評（共 ${report.qualifiedDeals.length} 則）...`);
    for (const deal of report.qualifiedDeals) {
      deal.summary = await generateDealSummary(deal.product, deal.stats);
    }
    console.log('      ↳ 短評產出完成（已附加 #ad 聯盟揭露與獸醫諮詢安全提醒）\n');

    // Step 4: 推播通知 (Telegram or --dry-run)
    console.log('[4/5] 📣 執行推播通知流程...');
    const notifyStats = await notifyDeals(db, report.qualifiedDeals, { dryRun });
    console.log(
      `      ↳ 推播統計: 目標 ${notifyStats.attempted} 則｜實際發送 ${notifyStats.sent} 則｜Dry-Run 印出 ${notifyStats.dryRunPrinted} 則｜失敗 ${notifyStats.failed} 則\n`
    );

    // Close read-write connection before opening read-only connection in static site exporter
    closeDb();
    shouldCloseWriter = false;

    // Step 5: 更新靜態網頁 docs/index.html
    console.log('[5/5] 🌐 唯讀查詢最近 30 天有效特價並生成靜態網頁...');
    const siteResult = exportStaticSite();
    console.log(
      `      ↳ 已生成 ${siteResult.outputPath}（收錄最近 30 天內有效特價商品共 ${siteResult.dealCount} 款）\n`
    );

    console.log('🎉 全部流程執行完畢！');
  } finally {
    if (shouldCloseWriter) {
      closeDb();
    }
  }
}

main().catch((err) => {
  console.error('❌ 執行過程發生錯誤:', err instanceof Error ? err.message : err);
  process.exitCode = 1;
});

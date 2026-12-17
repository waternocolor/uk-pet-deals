import Database from 'better-sqlite3';
import { DealCandidate } from './analyzer.js';

export interface NotifyOptions {
  dryRun: boolean;
  botToken?: string;
  chatId?: string;
}

export interface NotifyResult {
  attempted: number;
  sent: number;
  dryRunPrinted: number;
  failed: number;
}

/**
 * Pushes formatted deal summaries via Telegram Bot API using native fetch.
 * In `--dry-run` mode, prints the exact payload to stdout without hitting Telegram
 * and without writing to `sent_alerts` so subsequent live runs remain unaffected.
 */
export async function notifyDeals(
  db: Database.Database,
  deals: DealCandidate[],
  options: NotifyOptions
): Promise<NotifyResult> {
  const result: NotifyResult = {
    attempted: deals.length,
    sent: 0,
    dryRunPrinted: 0,
    failed: 0,
  };

  if (deals.length === 0) {
    console.log('ℹ️ 本次無符合推播條件的新特價商品。');
    return result;
  }

  const insertAlertStmt = db.prepare(`
    INSERT INTO sent_alerts (
      product_id, price_gbp, unit_price_gbp, avg_30d_price_gbp, discount_pct, summary_text, channel, sent_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
  `);

  if (options.dryRun) {
    console.log(`\n🧪 [DRY-RUN 模式] 預計推播 ${deals.length} 則 Telegram 折扣快報（不實際發送 API、不寫入 sent_alerts）：`);
    console.log('='.repeat(78));

    deals.forEach((deal, idx) => {
      const text = deal.summary ?? '';
      console.log(`\n📨 [預計推播 #${idx + 1}/${deals.length}] 商品 ID: ${deal.product.id}`);
      console.log('-'.repeat(78));
      console.log(text);
      console.log('-'.repeat(78));
      result.dryRunPrinted++;
    });

    console.log('='.repeat(78));
    return result;
  }

  const botToken = options.botToken?.trim() || process.env.TELEGRAM_BOT_TOKEN?.trim();
  const chatId = options.chatId?.trim() || process.env.TELEGRAM_CHAT_ID?.trim();

  if (!botToken || !chatId) {
    throw new Error(
      '缺少 TELEGRAM_BOT_TOKEN 或 TELEGRAM_CHAT_ID 環境變數。若僅測試流程，請加上 --dry-run 參數執行。'
    );
  }

  const endpoint = `https://api.telegram.org/bot${botToken}/sendMessage`;

  for (const deal of deals) {
    const text = deal.summary ?? '';
    try {
      const res = await fetch(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          chat_id: chatId,
          text,
          disable_web_page_preview: true,
        }),
      });

      if (!res.ok) {
        const errBody = await res.text();
        throw new Error(`Telegram HTTP ${res.status}: ${errBody}`);
      }

      insertAlertStmt.run(
        deal.product.id,
        deal.stats.current_price_gbp,
        deal.stats.current_unit_price_gbp,
        deal.stats.avg_30d_price_gbp,
        deal.stats.discount_pct,
        text,
        'telegram',
        new Date().toISOString()
      );
      result.sent++;
      console.log(`✅ 已推播至 Telegram: ${deal.product.name} (-${deal.stats.discount_pct.toFixed(1)}%)`);
    } catch (err) {
      result.failed++;
      const msg = err instanceof Error ? err.message : String(err);
      console.error(`❌ 推播失敗 [${deal.product.id}]: ${msg}`);
    }
  }

  return result;
}

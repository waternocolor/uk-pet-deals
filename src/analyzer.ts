import Database from 'better-sqlite3';
import { calculateUnitPrice, PriceHistoryRow, ProductRow, roundGbp } from './db.js';

export const UK_AFFILIATE_DISCLOSURE =
  '#ad | Contains affiliate links. 價格與庫存以商家頁面為準。';

export const VET_SAFETY_REMINDER_GENERAL =
  '⚠️ 照護提醒：保健品僅供日常營養輔助；若高齡毛孩有慢性病、用藥中或醫療需求，購買前請先諮詢註冊獸醫（Vet）。';

export const VET_SAFETY_REMINDER_PRESCRIPTION =
  '🩺 處方提醒：本品屬獸醫處方／臨床營養配方，購買與餵食前請務必確認已經註冊獸醫診斷與建議，並定期追蹤健康指標。';

export interface PriceStats {
  current_price_gbp: number;
  current_unit_price_gbp: number;
  pack_size: number;
  pack_unit: string;
  avg_30d_price_gbp: number;
  avg_30d_unit_price_gbp: number;
  min_30d_price_gbp: number;
  max_30d_price_gbp: number;
  savings_gbp: number;
  discount_pct: number; // Percentage drop based on true unit price vs 30d avg unit price
  sample_count_30d: number;
  recorded_at: string;
}

export interface DealCandidate {
  product: ProductRow;
  stats: PriceStats;
  summary?: string;
}

export interface AnalysisReport {
  totalEvaluated: number;
  belowThresholdCount: number;
  dedupSkipped: Array<{ product: ProductRow; discountPct: number; lastSentAt: string }>;
  qualifiedDeals: DealCandidate[];
}

export function formatUnitPrice(unitPriceGbp: number, packUnit: string): string {
  const formatted =
    unitPriceGbp < 1 ? `£${unitPriceGbp.toFixed(3)}` : `£${unitPriceGbp.toFixed(2)}`;
  return `${formatted}/${packUnit}`;
}

export function speciesLabel(species: ProductRow['species']): string {
  switch (species) {
    case 'dog':
      return '高齡犬';
    case 'cat':
      return '高齡貓';
    case 'both':
      return '高齡犬貓';
  }
}

/**
 * Evaluates all products in SQLite:
 * 1. Calculates true unit cost (unit_price_gbp = price_gbp / pack_size).
 * 2. Compares current price & unit cost against the past 30-day average (requires >= 15% drop).
 * 3. Deduplicates against `sent_alerts` within the past 7 days.
 */
export function findQualifiedDeals(
  db: Database.Database,
  options: { minDiscountPct?: number; dedupDays?: number } = {}
): AnalysisReport {
  const minDiscountPct = options.minDiscountPct ?? 15;
  const dedupDays = options.dedupDays ?? 7;

  const products = db.prepare<[], ProductRow>('SELECT * FROM products ORDER BY category, id').all();

  const latestPriceStmt = db.prepare<[string], PriceHistoryRow>(`
    SELECT *
    FROM price_history
    WHERE product_id = ?
    ORDER BY recorded_at DESC, id DESC
    LIMIT 1
  `);

  const history30dStmt = db.prepare<[string, number, string], PriceHistoryRow>(`
    SELECT *
    FROM price_history
    WHERE product_id = ?
      AND id != ?
      AND recorded_at >= ?
    ORDER BY recorded_at ASC
  `);

  const recentAlertStmt = db.prepare<[string, string], { sent_at: string }>(`
    SELECT sent_at
    FROM sent_alerts
    WHERE product_id = ?
      AND sent_at >= ?
    ORDER BY sent_at DESC
    LIMIT 1
  `);

  const now = new Date();
  const cutoff30dIso = new Date(now.getTime() - 30 * 24 * 60 * 60 * 1000).toISOString();
  const cutoffDedupIso = new Date(now.getTime() - dedupDays * 24 * 60 * 60 * 1000).toISOString();

  const qualifiedDeals: DealCandidate[] = [];
  const dedupSkipped: AnalysisReport['dedupSkipped'] = [];
  let belowThresholdCount = 0;

  for (const product of products) {
    const latest = latestPriceStmt.get(product.id);
    if (!latest || latest.in_stock !== 1) {
      continue;
    }

    const historyRows = history30dStmt.all(product.id, latest.id, cutoff30dIso);
    if (historyRows.length === 0) {
      continue;
    }

    const currentUnitPrice = calculateUnitPrice(latest.price_gbp, latest.pack_size);

    let sumPrice = 0;
    let sumUnitPrice = 0;
    let minPrice = Number.POSITIVE_INFINITY;
    let maxPrice = Number.NEGATIVE_INFINITY;

    for (const row of historyRows) {
      sumPrice += row.price_gbp;
      const rowUnit = calculateUnitPrice(row.price_gbp, row.pack_size);
      sumUnitPrice += rowUnit;
      if (row.price_gbp < minPrice) minPrice = row.price_gbp;
      if (row.price_gbp > maxPrice) maxPrice = row.price_gbp;
    }

    const avg30dPrice = roundGbp(sumPrice / historyRows.length, 2);
    const avg30dUnitPrice = roundGbp(sumUnitPrice / historyRows.length, 4);

    if (avg30dUnitPrice <= 0 || avg30dPrice <= 0) {
      continue;
    }

    const unitDiscountPct = roundGbp(
      ((avg30dUnitPrice - currentUnitPrice) / avg30dUnitPrice) * 100,
      1
    );
    const totalDiscountPct = roundGbp(
      ((avg30dPrice - latest.price_gbp) / avg30dPrice) * 100,
      1
    );

    // Require BOTH unit cost and pack price to drop >= 15% (guards against shrinkflation)
    const effectiveDiscountPct = Math.min(unitDiscountPct, totalDiscountPct);

    if (effectiveDiscountPct < minDiscountPct) {
      belowThresholdCount++;
      continue;
    }

    // Check 7-day deduplication in sent_alerts
    const recentAlert = recentAlertStmt.get(product.id, cutoffDedupIso);
    if (recentAlert) {
      dedupSkipped.push({
        product,
        discountPct: unitDiscountPct,
        lastSentAt: recentAlert.sent_at,
      });
      continue;
    }

    const stats: PriceStats = {
      current_price_gbp: roundGbp(latest.price_gbp, 2),
      current_unit_price_gbp: currentUnitPrice,
      pack_size: latest.pack_size,
      pack_unit: latest.pack_unit,
      avg_30d_price_gbp: avg30dPrice,
      avg_30d_unit_price_gbp: avg30dUnitPrice,
      min_30d_price_gbp: roundGbp(minPrice, 2),
      max_30d_price_gbp: roundGbp(maxPrice, 2),
      savings_gbp: roundGbp(avg30dPrice - latest.price_gbp, 2),
      discount_pct: unitDiscountPct,
      sample_count_30d: historyRows.length,
      recorded_at: latest.recorded_at,
    };

    qualifiedDeals.push({ product, stats });
  }

  // Sort deals by highest discount percentage first
  qualifiedDeals.sort((a, b) => b.stats.discount_pct - a.stats.discount_pct);

  return {
    totalEvaluated: products.length,
    belowThresholdCount,
    dedupSkipped,
    qualifiedDeals,
  };
}

function buildRuleBasedSummary(product: ProductRow, priceStats: PriceStats): string {
  const targetGroup = speciesLabel(product.species);
  const currentUnitStr = formatUnitPrice(priceStats.current_unit_price_gbp, priceStats.pack_unit);
  const avgUnitStr = formatUnitPrice(priceStats.avg_30d_unit_price_gbp, priceStats.pack_unit);
  const safetyLine =
    product.is_vet_advised === 1
      ? VET_SAFETY_REMINDER_PRESCRIPTION
      : VET_SAFETY_REMINDER_GENERAL;

  const notePoint = product.notes
    ? `• 適用情境：${product.notes}`
    : `• 適用情境：英國常見${targetGroup}${product.category}日常照護補給。`;

  return [
    `🐾 【${product.category}｜${targetGroup}】${product.name}`,
    `• 商家與規格：${product.merchant}（${priceStats.pack_size} ${priceStats.pack_unit}）`,
    `• 現價與降幅：£${priceStats.current_price_gbp.toFixed(2)}（較 30 日均價 £${priceStats.avg_30d_price_gbp.toFixed(2)} 省 £${priceStats.savings_gbp.toFixed(2)}，約 -${priceStats.discount_pct.toFixed(1)}%）`,
    `• 真實單位成本：${currentUnitStr}（過去 30 日平均 ${avgUnitStr}）`,
    notePoint,
    `🔗 優惠連結：${product.affiliate_url}`,
    safetyLine,
    UK_AFFILIATE_DISCLOSURE,
  ].join('\n');
}

/**
 * Generates a concise UK-compliant deal summary.
 * Automatically degrades to deterministic rule-based template when AI_API_KEY is absent or fails.
 */
export async function generateDealSummary(
  product: ProductRow,
  priceStats: PriceStats
): Promise<string> {
  const apiKey = process.env.AI_API_KEY?.trim();
  if (!apiKey) {
    return buildRuleBasedSummary(product, priceStats);
  }

  const baseUrl = (
    process.env.AI_API_BASE_URL?.trim() ||
    'https://generativelanguage.googleapis.com/v1beta/openai'
  ).replace(/\/+$/, '');
  const model = process.env.AI_MODEL?.trim() || 'gemini-2.5-flash';

  const safetyLine =
    product.is_vet_advised === 1
      ? VET_SAFETY_REMINDER_PRESCRIPTION
      : VET_SAFETY_REMINDER_GENERAL;

  const currentUnitStr = formatUnitPrice(priceStats.current_unit_price_gbp, priceStats.pack_unit);
  const avgUnitStr = formatUnitPrice(priceStats.avg_30d_unit_price_gbp, priceStats.pack_unit);

  const prompt = [
    '你是一位嚴謹、克制的英國高齡犬貓照護選品助理。請根據以下真實價格數據撰寫 2~3 句繁體中文短評（不可誇大療效、不可宣稱治癒疾病）：',
    `商品：${product.name} (${product.brand})`,
    `分類：${product.category} / 對象：${speciesLabel(product.species)}`,
    `商家：${product.merchant} / 規格：${priceStats.pack_size} ${priceStats.pack_unit}`,
    `現價：£${priceStats.current_price_gbp.toFixed(2)}（30日均價 £${priceStats.avg_30d_price_gbp.toFixed(2)}，降幅 -${priceStats.discount_pct.toFixed(1)}%）`,
    `單位成本：${currentUnitStr}（30日均價 ${avgUnitStr}）`,
    `背景說明：${product.notes ?? '無'}`,
  ].join('\n');

  try {
    const response = await fetch(`${baseUrl}/chat/completions`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${apiKey}`,
      },
      body: JSON.stringify({
        model,
        temperature: 0.2,
        max_tokens: 220,
        messages: [{ role: 'user', content: prompt }],
      }),
    });

    if (!response.ok) {
      throw new Error(`AI API HTTP ${response.status}`);
    }

    const data = (await response.json()) as {
      choices?: Array<{ message?: { content?: string } }>;
    };
    const aiText = data.choices?.[0]?.message?.content?.trim();

    if (!aiText) {
      return buildRuleBasedSummary(product, priceStats);
    }

    return [
      `🐾 【${product.category}｜${speciesLabel(product.species)}】${product.name}`,
      `💰 現價 £${priceStats.current_price_gbp.toFixed(2)}（-${priceStats.discount_pct.toFixed(1)}%｜單位成本 ${currentUnitStr} vs 30日均 ${avgUnitStr}）`,
      `📝 短評：${aiText}`,
      `🔗 優惠連結（${product.merchant}）：${product.affiliate_url}`,
      safetyLine,
      UK_AFFILIATE_DISCLOSURE,
    ].join('\n');
  } catch (err) {
    const reason = err instanceof Error ? err.message : String(err);
    console.warn(`[Analyzer] AI_API_KEY 呼叫失敗 (${reason})，已自動降級為純規則版短評。`);
    return buildRuleBasedSummary(product, priceStats);
  }
}

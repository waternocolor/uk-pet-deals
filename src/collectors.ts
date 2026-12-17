import Database from 'better-sqlite3';
import { calculateUnitPrice, ProductRow, PriceHistoryRow } from './db.js';

/**
 * Pluggable Collector Interface (UK Compliance First)
 *
 * V1 strictly prohibits unauthorized scraping of Amazon UK or bypassing anti-bot protections.
 * Future live collectors should ONLY connect to:
 *   1. Authorized affiliate product datafeeds (e.g. Awin UK CSV/JSON feeds for Zooplus UK, VioVet, Pets at Home)
 *   2. Official APIs with explicit partner credentials (e.g. Amazon Creators / PA-API 5.0)
 */
export interface CollectedQuote {
  product_id: string;
  price_gbp: number;
  pack_size: number;
  pack_unit: string;
  in_stock: boolean;
  source: string;
  recorded_at: string;
}

export interface PriceCollector {
  readonly name: string;
  collectQuotes(products: ProductRow[]): Promise<CollectedQuote[]>;
}

/**
 * SafeMockCollector
 * Reads the latest seeded benchmark quotes from SQLite (or simulates a safe feed sync)
 * so the V1 pipeline runs end-to-end without making unauthorized external web requests.
 */
export class SafeMockCollector implements PriceCollector {
  public readonly name = 'safe-mock-feed-v1';

  constructor(private readonly db: Database.Database) {}

  async collectQuotes(products: ProductRow[]): Promise<CollectedQuote[]> {
    const latestStmt = this.db.prepare<[string], PriceHistoryRow>(`
      SELECT *
      FROM price_history
      WHERE product_id = ?
      ORDER BY recorded_at DESC, id DESC
      LIMIT 1
    `);

    const nowIso = new Date().toISOString();
    const quotes: CollectedQuote[] = [];

    for (const product of products) {
      const latest = latestStmt.get(product.id);
      if (!latest) continue;

      quotes.push({
        product_id: product.id,
        price_gbp: latest.price_gbp,
        pack_size: latest.pack_size,
        pack_unit: latest.pack_unit,
        in_stock: latest.in_stock === 1,
        source: this.name,
        recorded_at: nowIso,
      });
    }

    return quotes;
  }
}

/**
 * AuthorizedJsonFeedCollector
 * Ready-to-use adapter for authorized partner JSON feeds (e.g. self-hosted Awin feed mirror).
 */
export class AuthorizedJsonFeedCollector implements PriceCollector {
  public readonly name = 'authorized-partner-json-feed';

  constructor(private readonly feedUrl: string) {}

  async collectQuotes(products: ProductRow[]): Promise<CollectedQuote[]> {
    const res = await fetch(this.feedUrl, {
      headers: {
        Accept: 'application/json',
        'User-Agent': 'uk-pet-deals-feed-client/1.0 (+compliant-affiliate-feed)',
      },
    });

    if (!res.ok) {
      throw new Error(`Partner JSON feed returned HTTP ${res.status}`);
    }

    const payload = (await res.json()) as Array<{
      id: string;
      price_gbp: number;
      pack_size?: number;
      pack_unit?: string;
      in_stock?: boolean;
    }>;

    const byId = new Map(payload.map((item) => [item.id, item]));
    const nowIso = new Date().toISOString();
    const quotes: CollectedQuote[] = [];

    for (const product of products) {
      const entry = byId.get(product.id);
      if (!entry || typeof entry.price_gbp !== 'number') continue;

      quotes.push({
        product_id: product.id,
        price_gbp: entry.price_gbp,
        pack_size: entry.pack_size ?? product.pack_size,
        pack_unit: entry.pack_unit ?? product.pack_unit,
        in_stock: entry.in_stock ?? true,
        source: this.name,
        recorded_at: nowIso,
      });
    }

    return quotes;
  }
}

/**
 * Persists newly collected quotes into price_history.
 * Skips inserting a duplicate snapshot if the latest record is within the last 60 minutes
 * and has the exact same price & stock status, keeping 30-day averages clean.
 */
export function ingestCollectedQuotes(
  db: Database.Database,
  quotes: CollectedQuote[]
): { inserted: number; unchangedSkipped: number } {
  const latestStmt = db.prepare<[string], PriceHistoryRow>(`
    SELECT *
    FROM price_history
    WHERE product_id = ?
    ORDER BY recorded_at DESC, id DESC
    LIMIT 1
  `);

  const insertStmt = db.prepare(`
    INSERT INTO price_history (
      product_id, price_gbp, pack_size, pack_unit, unit_price_gbp, in_stock, source, recorded_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
  `);

  let inserted = 0;
  let unchangedSkipped = 0;

  const tx = db.transaction((items: CollectedQuote[]) => {
    for (const q of items) {
      const latest = latestStmt.get(q.product_id);
      if (latest) {
        const ageMs =
          new Date(q.recorded_at).getTime() - new Date(latest.recorded_at).getTime();
        const samePrice = Math.abs(latest.price_gbp - q.price_gbp) < 0.001;
        const sameStock = (latest.in_stock === 1) === q.in_stock;

        if (samePrice && sameStock && ageMs >= 0 && ageMs < 60 * 60 * 1000) {
          unchangedSkipped++;
          continue;
        }
      }

      const unitPrice = calculateUnitPrice(q.price_gbp, q.pack_size);
      insertStmt.run(
        q.product_id,
        q.price_gbp,
        q.pack_size,
        q.pack_unit,
        unitPrice,
        q.in_stock ? 1 : 0,
        q.source,
        q.recorded_at
      );
      inserted++;
    }
  });

  tx(quotes);
  return { inserted, unchangedSkipped };
}

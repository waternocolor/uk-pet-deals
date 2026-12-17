import Database from 'better-sqlite3';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

export const PROJECT_ROOT = path.resolve(__dirname, '..');
export const DATA_DIR = path.join(PROJECT_ROOT, 'data');
export const DB_PATH = path.join(DATA_DIR, 'uk-pet-deals.db');

export interface ProductRow {
  id: string;
  name: string;
  brand: string;
  species: 'dog' | 'cat' | 'both';
  category: string;
  merchant: string;
  pack_size: number;
  pack_unit: string;
  rrp_gbp: number | null;
  product_url: string;
  affiliate_url: string;
  is_vet_advised: number; // 1 = prescription / clinical formula, 0 = general care
  notes: string | null;
  created_at: string;
  updated_at: string;
}

export interface PriceHistoryRow {
  id: number;
  product_id: string;
  price_gbp: number;
  pack_size: number;
  pack_unit: string;
  unit_price_gbp: number;
  in_stock: number;
  source: string;
  recorded_at: string;
}

export interface SentAlertRow {
  id: number;
  product_id: string;
  price_gbp: number;
  unit_price_gbp: number;
  avg_30d_price_gbp: number;
  discount_pct: number;
  summary_text: string;
  channel: string;
  sent_at: string;
}

let dbInstance: Database.Database | null = null;

export function roundGbp(value: number, decimals = 4): number {
  const factor = 10 ** decimals;
  return Math.round(value * factor) / factor;
}

export function calculateUnitPrice(priceGbp: number, packSize: number): number {
  if (packSize <= 0) {
    throw new Error(`Invalid pack_size: ${packSize}. Must be > 0.`);
  }
  return roundGbp(priceGbp / packSize, 4);
}

export function initDb(customPath: string = DB_PATH): Database.Database {
  if (dbInstance && customPath === DB_PATH) {
    return dbInstance;
  }

  const dir = path.dirname(customPath);
  if (!fs.existsSync(dir)) {
    fs.mkdirSync(dir, { recursive: true });
  }

  const db = new Database(customPath);
  db.pragma('journal_mode = WAL');
  db.pragma('foreign_keys = ON');

  db.exec(`
    CREATE TABLE IF NOT EXISTS products (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      brand TEXT NOT NULL,
      species TEXT NOT NULL CHECK (species IN ('dog', 'cat', 'both')),
      category TEXT NOT NULL,
      merchant TEXT NOT NULL,
      pack_size REAL NOT NULL CHECK (pack_size > 0),
      pack_unit TEXT NOT NULL,
      rrp_gbp REAL,
      product_url TEXT NOT NULL,
      affiliate_url TEXT NOT NULL,
      is_vet_advised INTEGER NOT NULL DEFAULT 0,
      notes TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS price_history (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      product_id TEXT NOT NULL,
      price_gbp REAL NOT NULL CHECK (price_gbp >= 0),
      pack_size REAL NOT NULL CHECK (pack_size > 0),
      pack_unit TEXT NOT NULL,
      unit_price_gbp REAL NOT NULL CHECK (unit_price_gbp >= 0),
      in_stock INTEGER NOT NULL DEFAULT 1,
      source TEXT NOT NULL,
      recorded_at TEXT NOT NULL,
      FOREIGN KEY (product_id) REFERENCES products(id) ON DELETE CASCADE
    );

    CREATE INDEX IF NOT EXISTS idx_price_history_product_time
      ON price_history(product_id, recorded_at DESC);

    CREATE TABLE IF NOT EXISTS sent_alerts (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      product_id TEXT NOT NULL,
      price_gbp REAL NOT NULL,
      unit_price_gbp REAL NOT NULL,
      avg_30d_price_gbp REAL NOT NULL,
      discount_pct REAL NOT NULL,
      summary_text TEXT NOT NULL,
      channel TEXT NOT NULL DEFAULT 'telegram',
      sent_at TEXT NOT NULL,
      FOREIGN KEY (product_id) REFERENCES products(id) ON DELETE CASCADE
    );

    CREATE INDEX IF NOT EXISTS idx_sent_alerts_product_time
      ON sent_alerts(product_id, sent_at DESC);
  `);

  if (customPath === DB_PATH) {
    dbInstance = db;
  }
  return db;
}

export function closeDb(): void {
  if (dbInstance) {
    dbInstance.close();
    dbInstance = null;
  }
}

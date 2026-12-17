import { calculateUnitPrice, closeDb, DB_PATH, initDb } from './db.js';

interface SeedProductSpec {
  id: string;
  name: string;
  brand: string;
  species: 'dog' | 'cat' | 'both';
  category: '關節保健' | '口腔清潔' | '腸胃保健' | '處方/低敏飼料';
  merchant: string;
  pack_size: number;
  pack_unit: string;
  rrp_gbp: number;
  base_30d_price_gbp: number;
  current_price_gbp: number;
  product_url: string;
  affiliate_url: string;
  is_vet_advised: number;
  notes: string;
  simulate_recent_alert_days_ago?: number; // For testing 7-day deduplication
}

const SEED_PRODUCTS: SeedProductSpec[] = [
  // === 1. 關節保健 (Joint Care) ===
  {
    id: 'yumove-senior-dog-120',
    name: 'YuMOVE Joint Care Senior Dog Supplement',
    brand: 'YuMOVE',
    species: 'dog',
    category: '關節保健',
    merchant: 'Zooplus UK',
    pack_size: 120,
    pack_unit: '錠',
    rrp_gbp: 39.99,
    base_30d_price_gbp: 32.5,
    current_price_gbp: 24.7, // ~24.0% off -> Triggers alert
    product_url: 'https://www.zooplus.co.uk/shop/dogs/supplements_specialty_food/bones_joints/yumove',
    affiliate_url: 'https://www.awin1.com/cread.php?awinmid=2642&awinaffid=000000&ued=https%3A%2F%2Fwww.zooplus.co.uk%2Fyumove-senior-120',
    is_vet_advised: 0,
    notes: '含綠唇貽貝（ActivEase Green Lipped Mussel）、葡萄糖胺與玻尿酸，英國高齡犬關節日常保養常備款。',
  },
  {
    id: 'yumove-senior-cat-60',
    name: 'YuMOVE Joint Care Senior Cat Capsules',
    brand: 'YuMOVE',
    species: 'cat',
    category: '關節保健',
    merchant: 'Pets at Home',
    pack_size: 60,
    pack_unit: '膠囊',
    rrp_gbp: 21.5,
    base_30d_price_gbp: 18.8,
    current_price_gbp: 18.0, // ~4.3% off -> Filtered out (<15%)
    product_url: 'https://www.petsathome.com/product/yumove-joint-care-for-senior-cats',
    affiliate_url: 'https://www.awin1.com/cread.php?awinmid=2557&awinaffid=000000&ued=https%3A%2F%2Fwww.petsathome.com%2Fyumove-senior-cat-60',
    is_vet_advised: 0,
    notes: '無魚腥味灑粉膠囊設計，方便混入高齡貓濕糧補充關節營養。',
  },
  {
    id: 'seraquin-omega-dog-60',
    name: 'Seraquin Omega Joint Supplement for Senior Dogs',
    brand: 'Boehringer Ingelheim',
    species: 'dog',
    category: '關節保健',
    merchant: 'VioVet',
    pack_size: 60,
    pack_unit: '錠',
    rrp_gbp: 31.9,
    base_30d_price_gbp: 26.4,
    current_price_gbp: 20.99, // ~20.5% off -> Triggers alert
    product_url: 'https://www.viovet.co.uk/Seraquin-Joint-Supplement-Tablets-for-Dogs-Cats',
    affiliate_url: 'https://www.awin1.com/cread.php?awinmid=3812&awinaffid=000000&ued=https%3A%2F%2Fwww.viovet.co.uk%2Fseraquin-omega-60',
    is_vet_advised: 0,
    notes: '添加薑黃素（Curcuminoids）與 Omega-3 脂肪酸的咀嚼錠，適口性佳。',
  },
  {
    id: 'synoquin-efa-large-dog-120',
    name: 'Synoquin EFA Joint Supplement Large Breed Senior Dog',
    brand: 'VetPlus',
    species: 'dog',
    category: '關節保健',
    merchant: 'PetDrugsOnline',
    pack_size: 120,
    pack_unit: '錠',
    rrp_gbp: 68.0,
    base_30d_price_gbp: 54.5,
    current_price_gbp: 43.6, // ~20.0% off, BUT alerted 2 days ago -> Filtered out by 7-day dedup!
    product_url: 'https://www.petdrugsonline.co.uk/synoquin-efa-joint-supplement-for-dogs',
    affiliate_url: 'https://www.awin1.com/cread.php?awinmid=6319&awinaffid=000000&ued=https%3A%2F%2Fwww.petdrugsonline.co.uk%2Fsynoquin-efa-120',
    is_vet_advised: 0,
    notes: '英國獸醫診所常見高階關節配方，含 Dexahan 磷蝦油與高純度軟骨素。',
    simulate_recent_alert_days_ago: 2,
  },

  // === 2. 口腔清潔 (Dental & Oral Care) ===
  {
    id: 'plaqueoff-powder-180g',
    name: 'ProDen PlaqueOff Dental Care Powder for Dogs & Cats',
    brand: 'Swedencare',
    species: 'both',
    category: '口腔清潔',
    merchant: 'Zooplus UK',
    pack_size: 180,
    pack_unit: 'g',
    rrp_gbp: 36.5,
    base_30d_price_gbp: 29.8,
    current_price_gbp: 22.35, // ~25.0% off -> Triggers alert
    product_url: 'https://www.zooplus.co.uk/shop/dogs/dog_grooming_care/dental_care/plaqueoff',
    affiliate_url: 'https://www.awin1.com/cread.php?awinmid=2642&awinaffid=000000&ued=https%3A%2F%2Fwww.zooplus.co.uk%2Fplaqueoff-180g',
    is_vet_advised: 0,
    notes: '天然北大西洋褐藻粉大罐家庭號，適合不便麻醉洗牙的高齡犬貓日常拌食維護口腔（甲狀腺異常毛孩請先問獸醫）。',
  },
  {
    id: 'virbac-vet-aquadent-500ml',
    name: 'Virbac Vet Aquadent Fresh Dental Water Additive',
    brand: 'Virbac',
    species: 'both',
    category: '口腔清潔',
    merchant: 'VioVet',
    pack_size: 500,
    pack_unit: 'ml',
    rrp_gbp: 19.99,
    base_30d_price_gbp: 15.6,
    current_price_gbp: 14.8, // ~5.1% off -> Filtered out
    product_url: 'https://www.viovet.co.uk/Vet-Aquadent-Anti-Plaque-Solution',
    affiliate_url: 'https://www.awin1.com/cread.php?awinmid=3812&awinaffid=000000&ued=https%3A%2F%2Fwww.viovet.co.uk%2Fvet-aquadent-500ml',
    is_vet_advised: 0,
    notes: '飲水添加型潔牙液，適合抗拒刷牙的高齡犬貓輔助清新口氣。',
  },
  {
    id: 'logic-oral-hygiene-gel-70g',
    name: 'Logic Oral Hygiene Enzymatic Dental Gel',
    brand: 'Ceva',
    species: 'both',
    category: '口腔清潔',
    merchant: 'PetDrugsOnline',
    pack_size: 70,
    pack_unit: 'g',
    rrp_gbp: 14.5,
    base_30d_price_gbp: 10.9,
    current_price_gbp: 9.7, // ~11.0% off -> Filtered out (<15%)
    product_url: 'https://www.petdrugsonline.co.uk/logic-oral-hygiene-gel-for-dogs-cats',
    affiliate_url: 'https://www.awin1.com/cread.php?awinmid=6319&awinaffid=000000&ued=https%3A%2F%2Fwww.petdrugsonline.co.uk%2Flogic-gel-70g',
    is_vet_advised: 0,
    notes: '多酵素免漱口潔牙凝膠，可塗抹於牙齦或混於指套輕刷。',
  },

  // === 3. 腸胃保健 (Digestive & Gut Care) ===
  {
    id: 'purina-fortiflora-dog-30',
    name: 'Purina Pro Plan Veterinary Diets FortiFlora Canine Probiotic',
    brand: 'Purina Pro Plan',
    species: 'dog',
    category: '腸胃保健',
    merchant: 'Zooplus UK',
    pack_size: 30,
    pack_unit: '包',
    rrp_gbp: 31.0,
    base_30d_price_gbp: 25.5,
    current_price_gbp: 19.89, // ~22.0% off -> Triggers alert
    product_url: 'https://www.zooplus.co.uk/shop/dogs/supplements_specialty_food/stomach_intestines/fortiflora',
    affiliate_url: 'https://www.awin1.com/cread.php?awinmid=2642&awinaffid=000000&ued=https%3A%2F%2Fwww.zooplus.co.uk%2Ffortiflora-dog-30',
    is_vet_advised: 0,
    notes: '獨立小包 SF68 活性益生菌粉，幫助高齡犬維持腸道菌叢平衡與食慾。',
  },
  {
    id: 'purina-fortiflora-cat-30',
    name: 'Purina Pro Plan Veterinary Diets FortiFlora Feline Probiotic',
    brand: 'Purina Pro Plan',
    species: 'cat',
    category: '腸胃保健',
    merchant: 'Zooplus UK',
    pack_size: 30,
    pack_unit: '包',
    rrp_gbp: 31.0,
    base_30d_price_gbp: 25.2,
    current_price_gbp: 24.99, // ~0.8% off -> Filtered out
    product_url: 'https://www.zooplus.co.uk/shop/cats/supplements_specialty_cat_food/gastro_intestinal/fortiflora',
    affiliate_url: 'https://www.awin1.com/cread.php?awinmid=2642&awinaffid=000000&ued=https%3A%2F%2Fwww.zooplus.co.uk%2Ffortiflora-cat-30',
    is_vet_advised: 0,
    notes: '高適口性貓用益生菌灑粉，也常作為挑嘴高齡貓的誘食營養補充。',
  },
  {
    id: 'protexin-pro-kolin-advanced-30ml',
    name: 'Protexin Pro-Kolin Advanced Digestive Paste for Dogs',
    brand: 'Protexin Veterinary',
    species: 'dog',
    category: '腸胃保健',
    merchant: 'VioVet',
    pack_size: 30,
    pack_unit: 'ml',
    rrp_gbp: 18.5,
    base_30d_price_gbp: 14.8,
    current_price_gbp: 11.99, // ~19.0% off -> Triggers alert
    product_url: 'https://www.viovet.co.uk/Protexin-Pro-Kolin-Advanced-for-Dogs-Cats',
    affiliate_url: 'https://www.awin1.com/cread.php?awinmid=3812&awinaffid=000000&ued=https%3A%2F%2Fwww.viovet.co.uk%2Fpro-kolin-advanced-30ml',
    is_vet_advised: 0,
    notes: '刻度針筒設計益生菌與蒙脫石黏土膏，適合高齡犬突發軟便或換糧期居家常備。',
  },
  {
    id: 'dorwest-tree-barks-powder-200g',
    name: 'Dorwest Tree Barks Powder Digestive Supplement',
    brand: 'Dorwest Herbs',
    species: 'both',
    category: '腸胃保健',
    merchant: 'Pets at Home',
    pack_size: 200,
    pack_unit: 'g',
    rrp_gbp: 24.8,
    base_30d_price_gbp: 21.5,
    current_price_gbp: 20.5, // ~4.7% off -> Filtered out
    product_url: 'https://www.petsathome.com/product/dorwest-tree-barks-powder-for-dogs-and-cats',
    affiliate_url: 'https://www.awin1.com/cread.php?awinmid=2557&awinaffid=000000&ued=https%3A%2F%2Fwww.petsathome.com%2Fdorwest-tree-barks-200g',
    is_vet_advised: 0,
    notes: '英國老牌滑榆樹皮與白楊樹皮溫和草本粉，適合腸胃敏感的高齡犬貓。',
  },

  // === 4. 處方/低敏飼料 (Prescription & Hypoallergenic Senior Diets) ===
  {
    id: 'royal-canin-renal-dog-7kg',
    name: 'Royal Canin Veterinary Health Nutrition Renal Dry Dog Food',
    brand: 'Royal Canin Veterinary',
    species: 'dog',
    category: '處方/低敏飼料',
    merchant: 'Zooplus UK',
    pack_size: 7,
    pack_unit: 'kg',
    rrp_gbp: 56.99,
    base_30d_price_gbp: 48.9,
    current_price_gbp: 39.99, // ~18.2% off -> Triggers alert (Vet Advised)
    product_url: 'https://www.zooplus.co.uk/shop/dogs/dry_dog_food/royal_canin_vet_diet/renal',
    affiliate_url: 'https://www.awin1.com/cread.php?awinmid=2642&awinaffid=000000&ued=https%3A%2F%2Fwww.zooplus.co.uk%2Frc-renal-dog-7kg',
    is_vet_advised: 1,
    notes: '低磷與調整蛋白質含量的犬用腎臟處方乾糧（僅限經獸醫診斷建議之高齡犬使用）。',
  },
  {
    id: 'hills-kd-kidney-cat-3kg',
    name: "Hill's Prescription Diet k/d Kidney Care Senior Cat Dry Food",
    brand: "Hill's Prescription Diet",
    species: 'cat',
    category: '處方/低敏飼料',
    merchant: 'PetDrugsOnline',
    pack_size: 3,
    pack_unit: 'kg',
    rrp_gbp: 42.5,
    base_30d_price_gbp: 35.8,
    current_price_gbp: 27.99, // ~21.8% off -> Triggers alert (Vet Advised)
    product_url: 'https://www.petdrugsonline.co.uk/hills-prescription-diet-feline-k-d-kidney-care',
    affiliate_url: 'https://www.awin1.com/cread.php?awinmid=6319&awinaffid=000000&ued=https%3A%2F%2Fwww.petdrugsonline.co.uk%2Fhills-kd-cat-3kg',
    is_vet_advised: 1,
    notes: '專為慢性腎臟照護設計的貓用處方糧，含 ActivBiome+ Kidney Defense 配方（須經獸醫評估）。',
  },
  {
    id: 'james-wellbeloved-senior-cat-4kg',
    name: 'James Wellbeloved Senior Cat Turkey & Rice Hypoallergenic Dry Food',
    brand: 'James Wellbeloved',
    species: 'cat',
    category: '處方/低敏飼料',
    merchant: 'Pets at Home',
    pack_size: 4,
    pack_unit: 'kg',
    rrp_gbp: 31.99,
    base_30d_price_gbp: 27.5,
    current_price_gbp: 24.2, // ~12.0% off -> Filtered out (<15%)
    product_url: 'https://www.petsathome.com/product/james-wellbeloved-senior-turkey-and-rice-dry-cat-food',
    affiliate_url: 'https://www.awin1.com/cread.php?awinmid=2557&awinaffid=000000&ued=https%3A%2F%2Fwww.petsathome.com%2Fjw-senior-cat-4kg',
    is_vet_advised: 0,
    notes: '單一火雞肉蛋白來源低敏高齡貓糧，不含常見穀物麩質與人工色素。',
  },
  {
    id: 'lilys-kitchen-senior-salmon-dog-7kg',
    name: "Lily's Kitchen Senior Recipe Salmon & Trout Grain-Free Dry Dog Food",
    brand: "Lily's Kitchen",
    species: 'dog',
    category: '處方/低敏飼料',
    merchant: 'Zooplus UK',
    pack_size: 7,
    pack_unit: 'kg',
    rrp_gbp: 61.0,
    base_30d_price_gbp: 54.0,
    current_price_gbp: 52.49, // ~2.8% off -> Filtered out
    product_url: 'https://www.zooplus.co.uk/shop/dogs/dry_dog_food/lilys_kitchen/senior',
    affiliate_url: 'https://www.awin1.com/cread.php?awinmid=2642&awinaffid=000000&ued=https%3A%2F%2Fwww.zooplus.co.uk%2Flilys-senior-dog-7kg',
    is_vet_advised: 0,
    notes: '無穀鮭魚與鱒魚低敏配方，內含葡萄糖胺與綠唇貽貝輔助高齡犬日常活動力。',
  },
];

/**
 * Deterministic daily price wave (-1.5% to +1.5%) around base_30d_price_gbp
 * so historical averages are realistic, reproducible, and verifiable.
 */
function deterministicHistoricalPrice(basePrice: number, index: number, dayOffset: number): number {
  const wave = Math.sin((index + 1) * 1.7 + dayOffset * 0.65) * 0.015;
  const raw = basePrice * (1 + wave);
  return Math.round(raw * 100) / 100;
}

export function runSeed(): void {
  const db = initDb();
  const now = new Date();
  const nowIso = now.toISOString();

  const clearTx = db.transaction(() => {
    db.exec('DELETE FROM sent_alerts;');
    db.exec('DELETE FROM price_history;');
    db.exec('DELETE FROM products;');
  });
  clearTx();

  const insertProduct = db.prepare(`
    INSERT INTO products (
      id, name, brand, species, category, merchant,
      pack_size, pack_unit, rrp_gbp, product_url, affiliate_url,
      is_vet_advised, notes, created_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);

  const insertPrice = db.prepare(`
    INSERT INTO price_history (
      product_id, price_gbp, pack_size, pack_unit, unit_price_gbp, in_stock, source, recorded_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
  `);

  const insertSentAlert = db.prepare(`
    INSERT INTO sent_alerts (
      product_id, price_gbp, unit_price_gbp, avg_30d_price_gbp, discount_pct, summary_text, channel, sent_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
  `);

  let totalHistoryRows = 0;
  let simulatedAlerts = 0;

  const seedTx = db.transaction(() => {
    SEED_PRODUCTS.forEach((p, idx) => {
      insertProduct.run(
        p.id,
        p.name,
        p.brand,
        p.species,
        p.category,
        p.merchant,
        p.pack_size,
        p.pack_unit,
        p.rrp_gbp,
        p.product_url,
        p.affiliate_url,
        p.is_vet_advised,
        p.notes,
        nowIso,
        nowIso
      );

      // Past 30 days (Day -30 to Day -1)
      for (let daysAgo = 30; daysAgo >= 1; daysAgo--) {
        const ts = new Date(now.getTime() - daysAgo * 24 * 60 * 60 * 1000).toISOString();
        const histPrice = deterministicHistoricalPrice(p.base_30d_price_gbp, idx, daysAgo);
        const histUnitPrice = calculateUnitPrice(histPrice, p.pack_size);

        insertPrice.run(
          p.id,
          histPrice,
          p.pack_size,
          p.pack_unit,
          histUnitPrice,
          1,
          'seed-30d-history',
          ts
        );
        totalHistoryRows++;
      }

      // Current latest snapshot (Day 0 / Today)
      const currentUnitPrice = calculateUnitPrice(p.current_price_gbp, p.pack_size);
      insertPrice.run(
        p.id,
        p.current_price_gbp,
        p.pack_size,
        p.pack_unit,
        currentUnitPrice,
        1,
        'seed-latest-quote',
        nowIso
      );
      totalHistoryRows++;

      // Optional: simulate a recent sent alert within 7 days to verify deduplication
      if (typeof p.simulate_recent_alert_days_ago === 'number') {
        const alertTs = new Date(
          now.getTime() - p.simulate_recent_alert_days_ago * 24 * 60 * 60 * 1000
        ).toISOString();
        const discountPct =
          Math.round(((p.base_30d_price_gbp - p.current_price_gbp) / p.base_30d_price_gbp) * 1000) /
          10;

        insertSentAlert.run(
          p.id,
          p.current_price_gbp,
          currentUnitPrice,
          p.base_30d_price_gbp,
          discountPct,
          '[Seed 測試紀錄] 此商品於 2 天前已推播過，用於驗證 7 日去重機制。',
          'telegram',
          alertTs
        );
        simulatedAlerts++;
      }
    });
  });

  seedTx();

  console.log('✅ Seed 完成！');
  console.log(`   📁 資料庫位置: ${DB_PATH}`);
  console.log(`   🐾 寫入商品數: ${SEED_PRODUCTS.length} 款（涵蓋關節保健、口腔清潔、腸胃保健、處方/低敏飼料）`);
  console.log(`   📈 歷史價格筆數: ${totalHistoryRows} 筆（每款 30 天歷史價格 + 今日最新報價）`);
  console.log(`   🔕 模擬近期已推播紀錄: ${simulatedAlerts} 筆（用於測試 7 天內不重複推播）`);
}

// Allow running directly via `npx tsx src/seed.ts`
const isDirectRun =
  process.argv[1] &&
  import.meta.url.endsWith(process.argv[1].replace(/\\/g, '/').split('/').pop() ?? '');

if (isDirectRun) {
  try {
    runSeed();
  } finally {
    closeDb();
  }
}

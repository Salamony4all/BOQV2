/**
 * Shared product-level price-range tier classification (mirrors SQL 20261201_01).
 * Multi-range brands (Danube Home, Home Centre, Raha, Cloud Nine by Raha) span budgetary,
 * mid, and high ranges based on each product's OMR-normalized price and itemType.
 */

const FX_TO_OMR = {
  OMR: 1.0,
  USD: 0.385,
  EUR: 0.42,
  GBP: 0.49,
  AED: 0.105,
  SAR: 0.103,
  QAR: 0.106,
  KWD: 1.25,
  BHD: 1.02,
};

const MULTI_TIER_BRAND_SLUGS = new Set([
  'danube-home',
  'danube home',
  'home-centre',
  'home centre',
  'raha',
  'cloud-nine-by-raha',
  'cloud nine by raha',
]);

export function normalizeTierName(raw = 'mid') {
  const t = String(raw || 'mid').toLowerCase().trim();
  if (t === 'budgetary' || t === 'budget' || t === 'economy' || t === 'low') return 'budgetary';
  if (t === 'high' || t === 'premium' || t === 'luxury') return 'high';
  return 'mid';
}

export function priceToOmr(price, currency = 'OMR') {
  const num = Number(price);
  if (!Number.isFinite(num) || num <= 0) return 0;
  const fx = FX_TO_OMR[String(currency || 'OMR').toUpperCase().trim()] ?? 0.385;
  return num * fx;
}

function classifyByRange(priceOmr, midFloor, highFloor) {
  if (priceOmr < midFloor) return 'budgetary';
  if (priceOmr <= highFloor) return 'mid';
  return 'high';
}

/**
 * Resolve effective tier ('budgetary' | 'mid' | 'high') for a single product.
 * Prefers explicit `product_tier`/`productTier`, then derives from OMR price + itemType,
 * and falls back to `brandBudgetTier`.
 */
export function resolveProductTier(product = {}, brandBudgetTier = 'mid', brandNameOrSlug = '') {
  const explicit = product?.product_tier || product?.productTier || product?.brand_tier;
  if (explicit) return normalizeTierName(explicit);

  const fallbackTier = normalizeTierName(brandBudgetTier);
  const priceOmr = priceToOmr(product?.price, product?.currency || 'OMR');
  if (priceOmr <= 0) return fallbackTier;

  const itemType = String(product?.item_type || product?.itemType || '').toLowerCase().trim();
  if (itemType === 'single-bed') return classifyByRange(priceOmr, 130, 260);
  if (itemType === 'double-bed' || itemType === 'bunk-bed') return classifyByRange(priceOmr, 140, 300);
  if (itemType === 'mattress') return classifyByRange(priceOmr, 125, 290);
  if (itemType === 'bedside-table') return classifyByRange(priceOmr, 35, 75);
  if (itemType === 'dresser') return classifyByRange(priceOmr, 105, 180);
  if (itemType === 'wardrobe') return classifyByRange(priceOmr, 160, 350);

  const brandKey = String(brandNameOrSlug || product?.brand_slug || product?.brand_name || product?.brand || '').toLowerCase().trim();
  if (MULTI_TIER_BRAND_SLUGS.has(brandKey)) {
    return classifyByRange(priceOmr, 120, 280);
  }
  return fallbackTier;
}
